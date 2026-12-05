import { installForecastTasks, PrivateOperationForecast, type ForecastTask } from './private-operation-forecast.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ClientHeldRuntime } from '@resonance/node';
import {
  occurrenceDigest, setClientHeldDiagnosticObserver,
  type ClientHeldSemanticEvent,
} from '@resonance/core';
import type { PrivateDestinationDiagnosticEvent, PrivateForwardDiagnosticEvent } from '@resonance/relay';

export type AttributionRole = 'entry-owner' | 'entry-requester' | 'destination' | 'desktop-owner' | 'desktop-requester';
type Scope = { sequence: number; incarnation: number; label: string; parentTaskSequence?: number; logicalScopeGroup?: number; destinationGroup?: number };
type Semantic = Pick<ClientHeldSemanticEvent, 'observerId' | 'observerRole' | 'sequence' | 'frameKind' | 'innerLayer'
  | 'phase' | 'direction' | 'trafficClass' | 'outcome' | 'frameBytes' | 'frameDigest' | 'exchangeDigest' | 'costs' | 'transportLifecycle'>
  & Partial<Pick<ClientHeldSemanticEvent, 'operationKind' | 'observedAtMicros'>>;
type ScopeResult = Scope & { startedAtMs: number; finishedAtMs: number; outcome: 'ok' | 'forward-failed' | 'discovery-refused' | 'other';
  handoffStatus?: 'delivered' | 'refused' | 'expired' | 'busy' | 'cancelled' | 'attempted' | 'unsupported' | 'unconfirmed' | 'unrecognized';
  handoffAcknowledged?: boolean };
const HANDOFF_STATUSES = new Set(['delivered', 'refused', 'expired', 'busy', 'cancelled', 'attempted', 'unsupported', 'unconfirmed']);
type DiagnosticFailure = 'socket-before-upgrade' | 'observer' | 'forecast' | 'collector-limit' | 'duplicate-scope' | 'drain';
export function classifyDiagnosticError(error: unknown): DiagnosticFailure {
  return error instanceof Error && error.message === 'Diagnostic socket tuple unavailable before upgrade'
    ? 'socket-before-upgrade' : 'observer';
}
export type AttributionMessage = { kind: 'semantic'; event: Semantic; scope?: Scope }
  | { kind: 'forecast-task'; task: ForecastTask } | { kind: 'runtime'; result: ScopeResult } | { kind: 'observer-error'; category?: DiagnosticFailure };
const LABELS = new Set(['publication-submit', 'publication-lookup', 'search', 'offline-deposit', 'offline-ack-fetch',
  'offline-target', 'offline-fetch', 'offline-ack', 'content-request', 'content-response', 'content-poll', 'content-ack', 'content-handoff']);
const stamp = () => performance.timeOrigin + performance.now();
function reduced(event: ClientHeldSemanticEvent): Semantic {
  const { observerId, observerRole, sequence, frameKind, innerLayer, phase, direction, trafficClass, outcome,
    frameBytes, frameDigest, exchangeDigest, costs, transportLifecycle, operationKind, observedAtMicros } = event;
  return { observerId, observerRole, sequence, frameKind, innerLayer, phase, direction, trafficClass, outcome,
    frameBytes, frameDigest, exchangeDigest, costs, transportLifecycle, operationKind, observedAtMicros };
}

/** Fixture-only scope binding. No request identities, endpoints or key are sent to the relay protocol. */
export function installDesktopPrivateAttribution(): void {
  const encoded = process.env.RESONANCE_TEST_ATTRIBUTION_KEY;
  if (!encoded) return;
  if (!/^[a-f0-9]{64}$/.test(encoded)) throw new Error('Invalid local attribution key');
  const key = Buffer.from(encoded, 'hex');
  const incarnation = Number(process.env.RESONANCE_TEST_ATTRIBUTION_INCARNATION);
  delete process.env.RESONANCE_TEST_ATTRIBUTION_KEY;
  const scope = new AsyncLocalStorage<Scope>();
  let sequence = 0, count = 0, overflow = false;
  const send = (payload: AttributionMessage) => {
    if (++count > 12_000) {
      if (!overflow) { overflow = true; process.send?.({ type: 'private-attribution', payload: { kind: 'observer-error', category: 'collector-limit' } }); }
      return;
    }
    process.send?.({ type: 'private-attribution', payload });
  };
  setClientHeldDiagnosticObserver(event => send({ kind: 'semantic', event: reduced(event), scope: scope.getStore() }),
    { digestKey: key, onError: error => send({ kind: 'observer-error', category: classifyDiagnosticError(error) }) });
  key.fill(0);
  const prototype = ClientHeldRuntime.prototype as unknown as { request(...args: unknown[]): Promise<unknown> };
  const forecast = process.env.RESONANCE_TEST_FORECAST_TRACE === '1'
    ? installForecastTasks(prototype, incarnation, task => send({ kind: 'forecast-task', task }), () => send({ kind: 'observer-error', category: 'forecast' })) : undefined;
  const groups = new Map<string, number>();
  const destinations = new Map<string, number>();
  const request = prototype.request;
  prototype.request = function (...args) {
    const candidate = String(args[3]).split(':')[0];
    const label = LABELS.has(candidate) ? candidate : 'other';
    const context: Scope = { sequence: ++sequence, incarnation, label };
    if (forecast) {
      const existing = String(args[3]);
      if (!groups.has(existing) && groups.size < 12_000) groups.set(existing, groups.size + 1);
      context.logicalScopeGroup = groups.get(existing);
      const target = args[0] as { relayId?: string; relayUrl?: string };
      if (typeof target?.relayId === 'string' && typeof target.relayUrl === 'string') {
        const name = JSON.stringify([target.relayId, target.relayUrl]);
        if (!destinations.has(name) && destinations.size < 12_000) destinations.set(name, destinations.size + 1);
        context.destinationGroup = destinations.get(name);
      }
      context.parentTaskSequence = forecast.current()?.sequence;
    }
    const startedAtMs = stamp();
    return scope.run(context, async () => {
      try {
        const result = await request.apply(this, args);
        const detail = label === 'content-handoff' ? result as { status?: unknown; acknowledged?: unknown } : undefined;
        send({ kind: 'runtime', result: { ...context, startedAtMs, finishedAtMs: stamp(), outcome: 'ok',
          ...(detail ? { handoffStatus: HANDOFF_STATUSES.has(String(detail.status)) ? detail.status as ScopeResult['handoffStatus'] : 'unrecognized',
            handoffAcknowledged: detail.acknowledged === true } : {}) } });
        return result;
      } catch (error) {
        const text = error instanceof Error ? error.message : '';
        const outcome = text.includes('private_forward_failed') ? 'forward-failed'
          : /rate_limited|discovery capacity|private_request_rejected/.test(text) ? 'discovery-refused' : 'other';
        send({ kind: 'runtime', result: { ...context, startedAtMs, finishedAtMs: stamp(), outcome } });
        throw error;
      }
    });
  };
}

type Raw = { role: AttributionRole; event: Semantic; scope?: Scope };
type Failure = { role: AttributionRole; event: PrivateForwardDiagnosticEvent };
type Gate = { event: PrivateDestinationDiagnosticEvent; observedAtMs: number };
type SocketCounts = { sent: { messages: number; bytes: number; digest: string }; received: { messages: number; bytes: number; digest: string } };

/** Bounded evaluator state. Digests/socket labels are used only for in-memory equality, never exported. */
export class PrivateForwardAttribution {
  private forecast = new PrivateOperationForecast();
  private raw: Raw[] = [];
  private failures: Failure[] = [];
  private gates: Gate[] = [];
  private scopes = new Map<string, ScopeResult>();
  private aggregates = new Map<string, Record<string, any>>();
  private lifecycles = new Map<string, Record<string, any>>();
  private sockets = new Map<string, SocketCounts>();
  private socketEvidence = new Map<string, { role: AttributionRole; observerRole: string; phases: Set<string>; directions: Set<string>; terminalOutcomes: Set<string>; scope?: Scope; termination: unknown; lifecycle: boolean; wireMessages: number | null }>();
  private closed = new Set<string>();
  private records = 0;
  private observerErrors = 0;
  private errorGroups = new Map<string, number>();
  private drains: { role: string; incarnation: number; started: number; remaining: number }[] = [];
  drain(role: string, incarnation: number, result?: { started: number; remaining: number }) {
    if (!result || !Number.isSafeInteger(result.started) || !Number.isSafeInteger(result.remaining)
      || result.started < 0 || result.remaining < 0 || this.drains.length >= 32) { this.error(); return; }
    this.drains.push({ role, incarnation, started: result.started, remaining: result.remaining });
    if (result.remaining) this.error('collector', 'drain');
  }
  private overflow = false;
  private duplicateLifecycles = 0;
  private occurrenceMismatches = 0;
  private key: Uint8Array;
  constructor(key: Uint8Array, private readonly maxRecords = 12_000) { this.key = new Uint8Array(key); }
  error(role: AttributionRole | 'collector' = 'collector', category: DiagnosticFailure = 'observer') {
    this.observerErrors++;
    const key = role + '/' + category;
    this.errorGroups.set(key, (this.errorGroups.get(key) ?? 0) + 1);
  }
  private take(): boolean { if (++this.records <= this.maxRecords) return true; this.overflow = true; return false; }
  message(role: AttributionRole, message: AttributionMessage) {
    if (message.kind === 'semantic') this.semantic(role, message.event, message.scope);
    else if (message.kind === 'forecast-task') { if (this.take()) this.forecast.task(role, message.task); }
    else if (message.kind === 'runtime') {
      if (!this.take()) return;
      const result = message.result;
      this.forecast.outcome(role, result);
      const name = this.scopeKey(role, result);
      if (this.scopes.has(name)) this.error(role, 'duplicate-scope');
      else this.scopes.set(name, result);
    } else this.error(role, message.category);
  }
  private scopeKey(role: string, scope: Scope) { return `${role}:${scope.incarnation}:${scope.sequence}`; }
  semantic(role: AttributionRole, event: Semantic, scope?: Scope) {
    if (!this.take()) return;
    this.forecast.semantic(role, event, scope);
    const group = [role, event.observerRole, event.frameKind, event.innerLayer ?? 'none', event.phase,
      event.direction, event.trafficClass, event.outcome].join(':');
    let aggregate = this.aggregates.get(group);
    if (!aggregate) {
      aggregate = { role, observerRole: event.observerRole, frameKind: event.frameKind, layer: event.innerLayer ?? null,
        phase: event.phase, direction: event.direction, trafficClass: event.trafficClass, outcome: event.outcome,
        events: 0, messageBytes: 0, costs: Object.fromEntries(Object.keys(event.costs).map(key => [key, 0])) };
      this.aggregates.set(group, aggregate);
    }
    aggregate.events++; aggregate.messageBytes += event.frameBytes;
    for (const [name, value] of Object.entries(event.costs)) aggregate.costs[name] += value;
    const socketKey = `${role}:${event.observerId}`;
    let evidence = this.socketEvidence.get(socketKey);
    if (!evidence) {
      evidence = { role, observerRole: event.observerRole, phases: new Set(), directions: new Set(), terminalOutcomes: new Set(),
        scope, termination: null, lifecycle: false, wireMessages: null };
      this.socketEvidence.set(socketKey,evidence);
    }
    if (event.frameKind === 'raw') { evidence.phases.add(event.phase); evidence.directions.add(event.direction); }
    if (event.frameKind === 'terminal') evidence.terminalOutcomes.add(event.outcome);
    if (event.frameKind === 'lifecycle' && event.transportLifecycle) {
      evidence.lifecycle = true; evidence.termination = event.transportLifecycle.termination ?? null;
      const wire = event.transportLifecycle.wire;
      evidence.wireMessages = wire ? wire.sent.messages + wire.received.messages : null;
    }
    if (event.frameKind === 'raw') {
      let socket = this.sockets.get(socketKey);
      if (!socket) {
        socket = { sent: { messages: 0, bytes: 0, digest: '' }, received: { messages: 0, bytes: 0, digest: '' } };
        this.sockets.set(socketKey, socket);
      }
      const outbound = event.observerRole !== 'relay-inbound';
      const direction = (event.direction === 'client_to_relay') === outbound ? 'sent' : 'received';
      const counts = socket[direction]; counts.messages++; counts.bytes += event.frameBytes;
      counts.digest = occurrenceDigest(counts.digest, event.frameBytes, event.frameDigest, this.key);
      if (event.phase === 'destination-forward' || event.phase === 'private-entry-request') this.raw.push({ role, event, scope });
    }
    if (event.frameKind === 'lifecycle' && event.transportLifecycle) {
      if (this.closed.has(socketKey)) { this.duplicateLifecycles++; return; }
      this.closed.add(socketKey);
      const life = event.transportLifecycle;
      const id = `${role}:${event.observerRole}:${life.byteBoundary ?? 'unknown'}`;
      let total = this.lifecycles.get(id);
      if (!total) {
        total = { role, observerRole: event.observerRole, byteBoundary: life.byteBoundary ?? 'unknown', sockets: 0,
          socketBytes: 0, upgradeBytes: 0, upgradeMissing: 0, openBytes: 0, openMissing: 0,
          wireValid: 0, wireInvalid: 0, sent: { messages: 0, dataPayloadBytes: 0, controls: 0 },
          received: { messages: 0, dataPayloadBytes: 0, controls: 0 },
          separateHttpHandshakeBytes: null, separateWebSocketFramingBytes: null, separateControlBytes: null };
        this.lifecycles.set(id, total);
      }
      total.sockets++; total.socketBytes += life.closeBytes;
      if (life.upgradeBytes === null) total.upgradeMissing++; else total.upgradeBytes += life.upgradeBytes;
      if (life.openBytes === null) total.openMissing++; else total.openBytes += life.openBytes;
      if (life.wire?.valid) total.wireValid++; else total.wireInvalid++;
      const counts = this.sockets.get(socketKey);
      for (const direction of ['sent', 'received'] as const) {
        const wire = life.wire?.[direction];
        if (wire) {
          total[direction].messages += wire.messages; total[direction].dataPayloadBytes += wire.payloadBytes;
          total[direction].controls += wire.controls;
        }
        if (!wire || wire.messages !== (counts?.[direction].messages ?? 0)
          || wire.payloadBytes !== (counts?.[direction].bytes ?? 0) || wire.digest !== (counts?.[direction].digest ?? '')) this.occurrenceMismatches++;
      }
    }
  }
  failure(role: AttributionRole, event: PrivateForwardDiagnosticEvent) { if (this.take()) this.failures.push({ role, event }); }
  gate(event: PrivateDestinationDiagnosticEvent) { if (this.take()) this.gates.push({ event, observedAtMs: stamp() }); }
  finish() {
    const rows = this.gates.map((gate, index) => {
      const incoming = this.raw.filter(row => row.role === 'destination' && row.event.phase === 'destination-forward'
        && row.event.observerId === gate.event.localSocketId && row.event.direction === 'client_to_relay');
      const entries = incoming.length === 1 ? this.raw.filter(row => row.role.startsWith('entry-')
        && row.event.observerRole === 'relay-outbound' && row.event.direction === 'client_to_relay'
        && row.event.phase === 'destination-forward' && row.event.frameDigest === incoming[0].event.frameDigest) : [];
      const repeatedIncoming = incoming.length === 1 ? this.raw.filter(row => row.role === 'destination'
        && row.event.phase === 'destination-forward' && row.event.direction === 'client_to_relay'
        && row.event.frameDigest === incoming[0].event.frameDigest).length : incoming.length;
      const repeatedEntryExchange = entries.length === 1 ? this.raw.filter(row => row.role.startsWith('entry-')
        && row.event.observerRole === 'relay-outbound' && row.event.direction === 'client_to_relay'
        && row.event.phase === 'destination-forward' && row.event.exchangeDigest === entries[0].event.exchangeDigest).length : entries.length;
      const entryFailures = entries.length === 1 ? this.failures.filter(row => row.role === entries[0].role
        && row.event.localSocketId === entries[0].event.observerId) : [];
      const desktops = entries.length === 1 ? this.raw.filter(row => row.role.startsWith('desktop-')
        && row.event.phase === 'private-entry-request' && row.event.direction === 'client_to_relay'
        && row.event.exchangeDigest === entries[0].event.exchangeDigest) : [];
      const target = desktops.length === 1 && desktops[0].scope ? this.scopes.get(this.scopeKey(desktops[0].role, desktops[0].scope)) : undefined;
      const matchingDestinationGates = gate.event.localSocketId
        ? this.gates.filter(row => row.event.localSocketId === gate.event.localSocketId).length : 0;
      const duplicate = matchingDestinationGates > 1 || repeatedIncoming > 1 || repeatedEntryExchange > 1
        || entryFailures.length > 1 || desktops.length > 1;
      const evidenceMissing = this.overflow || this.observerErrors > 0;
      const uniqueObserved = !duplicate && !evidenceMissing && matchingDestinationGates === 1
        && incoming.length === 1 && entries.length === 1 && entryFailures.length === 1 && desktops.length === 1 && !!target;
      return { gateSequence: index + 1, gate: gate.event.gate, gateCause: gate.event.cause,
        observedAtMs: gate.observedAtMs, retryAfterMs: gate.event.retryAfterMs ?? null,
        join: uniqueObserved ? 'unique-observed' : evidenceMissing ? 'unknown' : duplicate ? 'ambiguous' : 'unknown',
        uniqueness: { destinationGates: matchingDestinationGates, destinationFrames: incoming.length, matchingDestinationFrames: repeatedIncoming, entryFrames: entries.length,
          matchingEntryExchanges: repeatedEntryExchange, entryFailures: entryFailures.length,
          desktopFrames: desktops.length, runtimeScopes: target ? 1 : 0 },
        role: uniqueObserved ? desktops[0].role : 'unknown', operation: uniqueObserved ? target!.label : 'unknown',
        incarnation: uniqueObserved ? target!.incarnation : null, runtimeSequence: uniqueObserved ? target!.sequence : null,
        runtimeStartedAtMs: uniqueObserved ? target!.startedAtMs : null, runtimeFinishedAtMs: uniqueObserved ? target!.finishedAtMs : null,
        runtimeOutcome: uniqueObserved ? target!.outcome : null,
        entryStage: entries.length === 1 && entryFailures.length === 1 ? entryFailures[0].event.stage : null,
        entryPeerClose: entries.length === 1 && entryFailures.length === 1 ? entryFailures[0].event.peerClose ?? null : null };
    });
    const missingLifecycle = [...this.sockets.keys()].filter(key => !this.closed.has(key)).length;
    const dispositionGroups = new Map<string, any>();
    for (const [key,evidence] of this.socketEvidence) {
      const raw=this.sockets.get(key);
      const dataMessages=(raw?.sent.messages ?? 0)+(raw?.received.messages ?? 0);
      const classification = !evidence.lifecycle ? (dataMessages > 0 ? 'DATA-without-lifecycle' : 'non-DATA-events-without-lifecycle')
        : dataMessages > 0 ? 'DATA-with-lifecycle'
        : evidence.wireMessages === 0 ? 'zero-DATA-closed' : 'closed-with-unobserved-or-unknown-DATA';
      const scopeResult=evidence.scope ? this.scopes.get(this.scopeKey(evidence.role,evidence.scope)) : undefined;
      const shape={role:evidence.role,observerRole:evidence.observerRole,classification,
        rawPhases:[...evidence.phases].sort(),rawDirections:[...evidence.directions].sort(),
        terminalOutcomes:[...evidence.terminalOutcomes].sort(),runtimeMethod:evidence.scope?.label ?? null,
        runtimeOutcome:scopeResult?.outcome ?? null,termination:evidence.termination};
      const group=JSON.stringify(shape);
      const prior=dispositionGroups.get(group) ?? {...shape,sockets:0,observedDataMessages:0,observedDataBytes:0};
      prior.sockets++;prior.observedDataMessages+=dataMessages;
      prior.observedDataBytes+=(raw?.sent.bytes ?? 0)+(raw?.received.bytes ?? 0);
      dispositionGroups.set(group,prior);
    }
    const complete = !this.overflow && !this.observerErrors && !missingLifecycle && !this.duplicateLifecycles && !this.occurrenceMismatches
      && [...this.lifecycles.values()].every(row => row.wireInvalid === 0);
    const result = { schemaVersion: 2, qualifiedCoverage: false, completeness: { complete, overflow: this.overflow, observedRecords: this.records,
      maxRecords: this.maxRecords, observerErrors: this.observerErrors, missingLifecycle, duplicateLifecycles: this.duplicateLifecycles,
      occurrenceMismatches: this.occurrenceMismatches },
      attribution: { destinationGateRecords: rows.length, joinScope: 'observed frames and runtime scopes only',
        targetSocketLifecycleCoverage: 'not separately exported', uniqueObserved: rows.filter(row => row.join === 'unique-observed').length,
        ambiguous: rows.filter(row => row.join === 'ambiguous').length, unknown: rows.filter(row => row.join === 'unknown').length, rows },
      runtimeOutcomes: [...this.scopes.entries()].map(([key, result]) => ({ role: key.startsWith('desktop-owner:') ? 'desktop-owner' : 'desktop-requester', ...result })),
      observerErrorCounts: Object.fromEntries(this.errorGroups),
      contentHandoff: {
        activation: 'Explicit experimental desktop/client/runtime/relay flags required; default off',
        attempts: [...this.scopes.values()].filter(row => row.label === 'content-handoff').length,
        declaredOutcomes: Object.fromEntries([...HANDOFF_STATUSES, 'unrecognized', 'error'].map(status => [status,
          [...this.scopes.values()].filter(row => row.label === 'content-handoff'
            && (row.handoffStatus ?? 'error') === status).length])),
        independentlyAcknowledged: [...this.scopes.values()].filter(row => row.label === 'content-handoff' && row.handoffAcknowledged).length,
        interpretation: 'Transport-returned status only; socket lifecycle completeness and destination registration remain separate',
      },
      socketDrain: this.drains, socketDisposition: { boundary: 'Observed semantic callbacks and optional actual close event; no inferred closure or zero-DATA exemption',
        missingLifecycleDefinition: 'At least one raw DATA event with no lifecycle callback; cannot be classified zero-DATA',
        groups: [...dispositionGroups.values()] },
      operationForecast: this.forecast.finish(),
      messageAggregates: [...this.aggregates.values()], socketAggregates: [...this.lifecycles.values()],
      accounting: { hopEndpoint: 'relay-inbound only; other endpoints are duplicate corroboration',
        messageBytes: 'WebSocket DATA message bytes; nested semantic layers remain separate',
        socketBytes: 'Observed API read+write counters at declared boundary; not packet capture or TLS ciphertext',
        unavailable: ['separate HTTP handshake bytes', 'separate WebSocket framing bytes', 'separate control bytes', 'packet retransmission'] } };
    this.key.fill(0); this.raw = []; this.failures = []; this.gates = []; this.scopes.clear();
    this.sockets.clear(); this.socketEvidence.clear(); this.closed.clear(); this.aggregates.clear(); this.lifecycles.clear();
    return result;
  }
}

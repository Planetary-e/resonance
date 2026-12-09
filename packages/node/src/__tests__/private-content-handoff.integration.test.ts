import { policyObserverFixture } from '../../../relay/src/__tests__/fixtures/policy-observer-fixture.js';
import { createAdmissionPolicyQuery } from '@resonance/core/admission-policy-query';
import WebSocket from 'ws';
import * as core from '@resonance/core';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.js';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createContentPollRequestV1, createAdmissionRequestBindingV2,
  type ContentPollRequestV1, type ContentDeliveryAckV1,
  encodeBase64, decodeUTF8, sign, verifyContentPollRequestV1,
  createContentDeliveryAckV1, parseContentChannelOperationV2, parseMessage, verifyMessage, createMessage,
  relayTlsClientOptions,
  createPairwiseChannelId, deriveSharedSecret, generateIdentity,
  generateLeasedIndexKeyMaterialV1, generateRelationshipKeyMaterial,
  setClientHeldDiagnosticObserver, verifyAdmissionCapabilityV2, verifyLeasedIndexV1,
  type AdmissionCapabilityV2, type ClientHeldSemanticEvent, type LeasedIndexV1,
} from '@resonance/core';
import { createRelayServer, RateLimiter, type RelayServer } from '@resonance/relay';
import { ClientHeldRuntime } from '../client-held-runtime.js';
import { ContentGrantStore } from '../content-grant-store.js';
import { deriveClientHeldContentStoreKey } from '../config.js';
import { createRelayClient, type AdmissionCapabilityProviderV2, type AdmissionCapabilityRequestContextV2 } from '../relay-client.js';
import { PRIVATE_OPERATION_DEADLINE_MS } from '../private-operation.js';
import { createHandoffAdmission } from './fixtures/dec026-configured-admission.js';

const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const provider: AdmissionCapabilityProviderV2 = Object.assign((context: AdmissionCapabilityRequestContextV2): AdmissionCapabilityV2 => ({
  version: 2, kind: 'admission-capability', scheme: 'live-test-v1', issuer: 'community:test',
  token: digest(`token:${context.requestBinding}`), requestProof: digest(context.requestBinding),
}), { assertMaintenanceDestination: () => {} });
const receipts: unknown[] = [];
const cleanups: Array<() => Promise<void>> = [];
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
function category(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  return ['counterparty_offline', 'poll_expired', 'disconnected', 'fenced', 'consent'].find(value => text.includes(value)) ?? 'other';
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks(); setClientHeldDiagnosticObserver(undefined);
});
afterAll(() => {
  const output = process.env.RESONANCE_TEST_CONTENT_HANDOFF_OUTPUT;
  if (output) {
    const result = JSON.stringify({ schemaVersion: 1, qualifiedCoverage: false, persistentSession: false,
      runtimeSourceSha256: createHash('sha256').update(readFileSync(join(__dirname, '../client-held-runtime.ts'))).digest('hex'),
      privateDeadlineMs: PRIVATE_OPERATION_DEADLINE_MS,
      accounting: 'Observed relay-inbound DATA/TLS-plaintext API counters; not reconciled packets or a workload forecast',
      localPreparationScope: 'Trusted bounded local providers only; measured cutoff cannot preempt synchronous blocking', receipts,
    }, null, 2) + '\n';
    if (receipts.length > 32 || Buffer.byteLength(result) > 1024 * 1024) throw new Error('Bounded handoff evidence overflow');
    writeFileSync(output, result, { flag: 'wx' });
  }
});

async function fixture(name: string, { mode = 'immediate', enabled = true, senderCeiling = true, successorTtl = 1000, configured = false, configuredAllowance = 12 }:
  { mode?: 'immediate' | 'delay' | 'never' | 'reject' | 'late'; enabled?: boolean; senderCeiling?: boolean; successorTtl?: number; configured?: boolean; configuredAllowance?: number } = {}) {
  const holdP2 = false;
  const admissionEntered = deferred(), lateGrant = deferred(), handoffEntered = deferred();
  let handoffPoll: ContentPollRequestV1 | undefined, handoffAck: ContentDeliveryAckV1 | undefined;
  const handoffStatuses: string[] = [];
  const budgets: Array<{ remainingMs: number; transportMarginMs: number }> = [];
  const controls: { beforeHandoff?: () => Promise<void>; policyContext?: any; policyAtRead?: number;
    capabilityDelayMs?: number; capabilityFailure?: boolean; policyQueryMode?: 'delay' | 'never' } = {};
  let policyReads = 0, policyPrepares = 0, policyQueries = 0;
  const localPreparation: Array<{ elapsedMs: number; limitMs: number }> = [];
  let credentials: Awaited<ReturnType<typeof createHandoffAdmission>> | undefined;
  const root = mkdtempSync(join(tmpdir(), 'dec026-rendezvous-'));
  const identity = generateIdentity();
  const ownerRoot = join(root, 'owner');
  const peerKey = randomBytes(32);
  let owner: ClientHeldRuntime | undefined;
  let peer: ContentGrantStore | undefined;
  const relays: RelayServer[] = [];
  const clients: ReturnType<typeof createRelayClient>[] = [];
  const flights: Promise<unknown>[] = [];
  const p2Release = deferred(), p2Dispatched = deferred();
  const registrations = [deferred(), deferred()];
  const events: Array<{ event: string; elapsedMs: number }> = [];
  const started = performance.now();
  const event = (value: string) => events.push({ event: value, elapsedMs: Math.round((performance.now() - started) * 1000) / 1000 });
  const bytes = { entry: { data: 0, socket: 0, sockets: 0 }, destination: { data: 0, socket: 0, sockets: 0 } };
  const charges: Record<string, { checks: number; chargedUnits: number; refused: number }> = {};
  const admission: Record<string, number> = {};
  let observerErrors = 0, pollCalls = 0, sendCalls = 0, receiveCount = 0;
  const pollLabels = new Map<string, number>();
  let channelId = '';
  const operations = new Map<string, string>();
  let deliveryMap: Map<string, any> | undefined;
  const nativeSet = Map.prototype.set;
  vi.spyOn(Map.prototype, 'set').mockImplementation(function (this: Map<unknown, unknown>, key: unknown, value: any) {
    const result = nativeSet.call(this, key, value);
    if (value?.digest && value?.channelId === channelId && typeof value.acknowledged === 'boolean') deliveryMap = this as Map<string, any>;
    if (value && key === value.pollId && value.channelId === channelId && typeof value.deliver === 'function') {
      const number = pollLabels.get(value.pollId);
      if (number) { event(`P${number}-registered`); registrations[number - 1]?.resolve(); }
      else if (name === 'bounded-verifier-jobs') event(`bound-P${events.filter(row => row.event.startsWith('bound-P')).length}-registered`);
    }
    return result;
  });
  const discoveryGates = new Map<RateLimiter, string>();
  const nativeCharge = RateLimiter.prototype.checkMany;
  vi.spyOn(RateLimiter.prototype, 'checkMany').mockImplementation(function (this: RateLimiter, key, action, count) {
    if (configuredAllowance === 64 && action === 'discovery') discoveryGates.set(this, key);
    const allowed = nativeCharge.call(this, key, action, count);
    const row = charges[action] ??= { checks: 0, chargedUnits: 0, refused: 0 };
    row.checks++; if (allowed) row.chargedUnits += count; else row.refused++;
    return allowed;
  });
  setClientHeldDiagnosticObserver(() => {}, { digestKey: randomBytes(32), onError: () => observerErrors++ });
  const observe = (role: keyof typeof bytes) => (value: ClientHeldSemanticEvent) => {
    if (value.observerRole !== 'relay-inbound') return;
    if (value.frameKind === 'raw') bytes[role].data += value.frameBytes;
    if (value.frameKind === 'lifecycle' && value.transportLifecycle) {
      bytes[role].socket += value.transportLifecycle.closeBytes; bytes[role].sockets++;
    }
  };
  cleanups.push(async () => {
    p2Release.resolve();
    await owner?.stop();
    for (const client of clients) client.disconnect();
    await Promise.allSettled(flights);
    peer?.close();
    for (const relay of relays.reverse()) await relay.stop({ graceful: false });
    await credentials?.close();
    rmSync(root, { recursive: true, force: true });
  });
  for (const role of ['entry', 'destination'] as const) {
    const spent = new Map<string, string>();
    const relay = createRelayServer({
      port: 0, host: role === 'entry' ? '127.0.0.1' : '::1', persistDir: join(root, role), identityPassphrase: 'synthetic rendezvous fixture passphrase', privateEntryMix: false, privateReplyMix: false, experimentalContentHandoff: role === 'destination' && enabled,
      tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
        key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
      diagnosticObserver: observe(role), diagnosticObserverError: () => observerErrors++,
      policyQuery: role === 'destination' ? async () => {
        policyQueries++;
        if (controls.policyQueryMode === 'never') await new Promise<void>(() => {});
        else await sleep(3000);
        throw new Error('Control policy observation never becomes usable');
      } : undefined,
      admissionVerifier: { async verifyAndSpend(capability, context) {
        if (role === 'destination' && handoffPoll && context.requestBinding === createAdmissionRequestBindingV2('mailbox-fetch', handoffPoll)) {
          event('P2-admission-start'); admissionEntered.resolve();
          if (mode === 'delay') await sleep(250);
          if (mode === 'never') await new Promise<void>(() => {});
          if (mode === 'late') await lateGrant.promise;
          if (mode === 'reject') return { status: 'rejected' as const };
          event('P2-admission-grant');
        }
        admission[context.action] = (admission[context.action] ?? 0) + 1;
        if (configured) {
          if (role !== 'destination' || !credentials) throw new Error('Configured destination is unavailable');
          return credentials.destinationVerifier.verifyAndSpend(capability, context);
        }
        if (!verifyAdmissionCapabilityV2(capability) || capability.requestProof !== digest(context.requestBinding)
          || capability.token !== digest(`token:${context.requestBinding}`)) return { status: 'rejected' as const };
        const previous = spent.get(capability.token);
        if (previous) return { status: previous === context.requestBinding ? 'replay' as const : 'rejected' as const };
        spent.set(capability.token, context.requestBinding); return { status: 'accepted' as const };
      } },
      relayDiscovery: { endpoints: [role === 'entry' ? 'wss://127.0.0.1:0/' : 'wss://[::1]:0/'], reachability: 'direct', supportedGroups: ['public'],
        storage: { capacityBytes: 32 * 1024 * 1024, availableBytes: 16 * 1024 * 1024 } },
    });
    relays.push(relay); await relay.start();
  }
  expect(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
  const route = { relayUrl: `wss://[::1]:${relays[1].getListeningPort()}/`,
    privateEntryUrls: [`wss://127.0.0.1:${relays[0].getListeningPort()}/`], fallbackUrls: [],
    privateTraffic: { batchWindowMs: 10, jitterMs: 0 }, experimentalContentHandoff: senderCeiling,
    contentHandoffDiagnostic(value: { remainingMs: number; transportMarginMs: number }) { budgets.push({ remainingMs: value.remainingMs, transportMarginMs: value.transportMarginMs }); },
    contentHandoffPreparationDiagnostic(value: { elapsedMs: number; limitMs: number }) { localPreparation.push(value); } };
  if (configured) credentials = await createHandoffAdmission(join(root, 'admission'), route.relayUrl, configuredAllowance);
  const receiverBase = credentials?.receiverProvider ?? provider;
  const receiverProvider: AdmissionCapabilityProviderV2 = Object.assign((context: AdmissionCapabilityRequestContextV2) => {
    if (handoffPoll && context.requestBinding === createAdmissionRequestBindingV2('mailbox-fetch', handoffPoll)) {
      if (controls.capabilityDelayMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, controls.capabilityDelayMs);
      if (controls.capabilityFailure) throw new Error('Local successor capability unavailable');
    }
    return receiverBase(context);
  }, {
    assertMaintenanceDestination: (url: string) => receiverBase.assertMaintenanceDestination?.(url),
    assertCurrent: (context: AdmissionCapabilityRequestContextV2) => receiverBase.assertCurrent?.(context),
    policyObservers: () => ++policyReads >= (controls.policyAtRead ?? Infinity) ? controls.policyContext : receiverBase.policyObservers?.(),
    preparePolicyObservation: () => { policyPrepares++; return controls.policyContext ? createAdmissionPolicyQuery(controls.policyContext) : receiverBase.preparePolicyObservation?.(); },
  });
  const senderProvider = credentials?.senderProvider ?? provider;
  owner = await ClientHeldRuntime.start({ directory: ownerRoot, identity, admissionWallet: { provider: () => receiverProvider },
    ...(holdP2 ? { contentPollMs: PRIVATE_OPERATION_DEADLINE_MS } : {}),
    autoSchedule: false, experimentalContentHandoff: true, transportFactory(destination, capability) {
      const client = createRelayClient({ ...route, relayUrl: destination.relayUrl, admissionCapabilityProvider: capability });
      clients.push(client);
      return { ...client,
        async pollContent(request) {
          const number = ++pollCalls; pollLabels.set(request.pollId, number); event(`P${number}-dispatched`);
          if (number === 2) {
            p2Dispatched.resolve();
            if (holdP2) {
              event('P2-held');
              await Promise.all([sleep(250), p2Release.promise]);
              event('P2-released');
            }
          }
          return client.pollContent(request);
        },
        async handoffContentOperation(ack, poll, signal) {
          if (successorTtl !== 1000) {
            const { signature: _signature, ...body } = poll;
            body.expiresAt = body.createdAt + successorTtl;
            const canonical = '{' + Object.keys(body).sort().map(key => JSON.stringify(key) + ':' + JSON.stringify((body as any)[key])).join(',') + '}';
            poll = { ...body, signature: encodeBase64(sign(decodeUTF8('resonance:content-operation-poll:v1\n' + canonical), recipientKeys.signingKeyPair.secretKey)) };
            expect(verifyContentPollRequestV1(poll)).toBe(true);
          }
          handoffAck = ack; handoffPoll = poll; const number = ++pollCalls;
          pollLabels.set(poll.pollId, number); event(`P${number}-handoff-dispatched`); event('recipient-ACK-start'); handoffEntered.resolve();
          await controls.beforeHandoff?.();
          const result = await client.handoffContentOperation!(ack, poll, signal);
          handoffStatuses.push(result.status); event(`handoff-${result.status}`); return result;
        },
        async acknowledgeContentOperation(request) { event('recipient-ACK-start'); const ack = await client.acknowledgeContentOperation(request); event('recipient-ACK-complete'); return ack; },
      };
    } });
  const publication = await owner.publish({ originalBytes: new TextEncoder().encode('synthetic authorized original'),
    groupId: 'public', itemType: 'offer', derivationId: 'rendezvous-control', fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(7),
    selectedRelays: [{ relayId: relays[1].getRelayDescriptor()!.relayId, relayUrl: route.relayUrl }],
    createdAt: Date.now(), expiresAt: Date.now() + 86400000 });
  expect(publication.state, JSON.stringify(publication.errors)).toBe('ready');
  const internal = owner as any;
  const index = internal.publications.get(publication.publicationId).store.currentOperation() as LeasedIndexV1;
  expect(verifyLeasedIndexV1(index)).toBe(true);
  const senderKeys = generateLeasedIndexKeyMaterialV1();
  const recipientKeys = generateRelationshipKeyMaterial(), senderRelationship = generateRelationshipKeyMaterial();
  channelId = createPairwiseChannelId(`match_${'M'.repeat(43)}`, recipientKeys.relationshipId, senderRelationship.relationshipId);
  const shared = deriveSharedSecret(recipientKeys.channelKeyPair.secretKey, senderRelationship.channelKeyPair.publicKey);
  await owner.registerContentChannel({ channelId, localPublicationId: publication.publicationId,
    partnerPublicationId: senderKeys.publicationId, localRelationshipKeys: recipientKeys,
    partnerRelationshipId: senderRelationship.relationshipId,
    partnerRelationshipKey: Buffer.from(senderRelationship.signingKeyPair.publicKey).toString('base64'), sharedKey: shared });
  peer = ContentGrantStore.open({ path: join(root, 'requester.json'), encryptionKey: peerKey });
  peer.registerChannel({ channelId, localPublicationId: senderKeys.publicationId, partnerPublicationId: publication.publicationId,
    publicationKeys: senderKeys, localRelationshipKeys: senderRelationship,
    partnerRelationshipId: recipientKeys.relationshipId, partnerRelationshipKey: Buffer.from(recipientKeys.signingKeyPair.publicKey).toString('base64'), sharedKey: shared });
  const content = internal.content as ContentGrantStore;
  const receive = content.receiveRequest.bind(content);
  vi.spyOn(content, 'receiveRequest').mockImplementation((raw, now) => {
    const result = receive(raw, now); receiveCount++; event(`${operations.get(raw) ?? 'unknown'}-durable-${result.status}`); return result;
  });
  const sender = createRelayClient({ ...route, admissionCapabilityProvider: senderProvider }); clients.push(sender);
  const prepared = ['M1', 'M2'].map((label, sequence) => {
    const now = Date.now() + sequence;
    const id = peer!.createRequest({ channelId, index, createdAt: now, expiresAt: now + 60000 });
    const raw = peer!.prepareRequest(id).operationBytes; operations.set(raw, label); return { id, raw, label };
  });
  function read() {
    const flight = internal.track((epoch: number) => internal.pollContentChannel(channelId, epoch, { remaining: 1 })) as Promise<void>;
    flights.push(flight); flight.catch(() => {}); return flight;
  }
  async function send(number: number) {
    const message = prepared[number - 1]; sendCalls++; event(`${message.label}-send`);
    const began = performance.now();
    try {
      const result = await sender.sendContentOperation(message.raw);
      expect(result.status).toBe('ok'); peer!.markRequestSent(message.id); event(`${message.label}-sender-ok`);
      return { outcome: 'ok', elapsedMs: performance.now() - began };
    } catch (error) {
      const outcome = category(error);
      event(`${message.label}-sender-${outcome}`);
      if (number === 2 && outcome === 'counterparty_offline') p2Release.resolve();
      return { outcome, elapsedMs: performance.now() - began };
    }
  }
  async function finish(result: Record<string, unknown>, expectedRequests: number) {
    p2Release.resolve(); await owner!.stop();
    for (const client of clients) client.disconnect(); await Promise.allSettled(flights);
    const reopened = ContentGrantStore.open({ path: join(ownerRoot, 'client-held-content.json'), encryptionKey: deriveClientHeldContentStoreKey(identity) });
    const durableRequests = reopened.listRequests().length; reopened.close(); expect(durableRequests).toBe(expectedRequests);
    for (const { label } of prepared.slice(0, expectedRequests)) {
      const persisted = events.findIndex(row => row.event === `${label}-durable-received`);
      const ack = events.findIndex((row, i) => i > persisted && row.event === 'recipient-ACK-start');
      const senderOK = events.findIndex(row => row.event === `${label}-sender-ok`);
      expect(persisted).toBeGreaterThanOrEqual(0);
      expect(ack).toBeGreaterThan(persisted);
      expect(senderOK).toBeGreaterThan(ack);
    }
    await sleep(20); expect(observerErrors).toBe(0);
    const receipt = { name, ...result, sendCalls, recipientPollInvocations: pollCalls, receiveCalls: receiveCount,
      durableRequestsAfterReopen: durableRequests, events, bytes, handoffStatuses, senderBudgets: budgets, localPreparation,
      policyPreparation: { contextReads: policyReads, queryPrepares: policyPrepares, networkQueries: policyQueries }, fixedWindowCharges: charges, admissionChecks: admission,
      bytesBoundary: 'Each relay-inbound endpoint once: DATA and TLS plaintext API counters, not packets/ciphertext',
      senderDeadlineMs: PRIVATE_OPERATION_DEADLINE_MS, helperSenderRetries: 0, configuredAdmission: credentials?.stats() };
    receipts.push(receipt); return receipt;
  }
  async function rawFrame(frame: unknown) {
    return new Promise<core.Message>((resolve, reject) => {
      const socket = new WebSocket(route.relayUrl, relayTlsClientOptions);
      const timer = setTimeout(() => { socket.terminate(); reject(new Error('Raw control deadline')); }, 10_000);
      socket.on('error', error => { clearTimeout(timer); socket.terminate(); reject(error); });
      socket.on('open', () => socket.send(JSON.stringify(frame)));
      socket.on('message', data => {
        clearTimeout(timer); socket.close(); const message = parseMessage(data.toString());
        if (!verifyMessage(message)) reject(new Error('Invalid raw control signature')); else resolve(message);
      });
    });
  }
  const direct = createRelayClient({ relayUrl: route.relayUrl, admissionCapabilityProvider: senderProvider, experimentalContentHandoff: senderCeiling }); clients.push(direct);
  const directReceiver = createRelayClient({ relayUrl: route.relayUrl, admissionCapabilityProvider: receiverProvider, contentHandoffPreparationDiagnostic: value => localPreparation.push(value) }); clients.push(directReceiver);
  return { owner, peer, content, channelId, read, send, event, events, registrations, p2Dispatched, p2Release,
    admissionEntered, lateGrant, handoffEntered, controls, handoffStatuses,
    handoff: () => ({ ack: handoffAck!, poll: handoffPoll! }),
    configuredStats: () => credentials?.stats(),
    ...(configuredAllowance === 64 ? { configuredControl: {
      inventory: () => credentials!.inventory(),
      gates: () => structuredClone(charges),
      appendRequest() {
        const label = `M${prepared.length + 1}`, now = Date.now();
        const id = peer!.createRequest({ channelId, index, createdAt: now, expiresAt: now + 60_000 });
        const raw = peer!.prepareRequest(id).operationBytes;
        operations.set(raw, label); prepared.push({ id, raw, label }); return prepared.length;
      },
      exhaustOwnerLocally() {
        const before = credentials!.inventory()[0];
        for (let i = 0; i < before.available; i++) {
          const request = createContentPollRequestV1({ channelId, createdAt: Date.now(), expiresAt: Date.now() + 1000 }, recipientKeys);
          receiverProvider({ relayUrl: route.relayUrl, action: 'mailbox-fetch', requestBinding: createAdmissionRequestBindingV2('mailbox-fetch', request) });
        }
        return before.available;
      },
      saturateObservedGatesLocally() {
        // Synthetic competing load, unchanged default 60-unit discovery gates.
        for (const [gate, key] of discoveryGates) {
          for (let i = 0; i <= 60; i++) if (!nativeCharge.call(gate, key, 'discovery', 1)) break;
        }
        return discoveryGates.size;
      },
      async receiveGrantedResponse(requestId: string) {
        const client = createRelayClient({ ...route, admissionCapabilityProvider: senderProvider }); clients.push(client);
        const now = Date.now();
        const poll = createContentPollRequestV1({ channelId, createdAt: now, expiresAt: now + 1000 }, senderRelationship);
        pollLabels.set(poll.pollId, 98);
        const receiving = client.pollContent(poll); flights.push(receiving); void receiving.catch(() => {});
        await vi.waitFor(() => expect(events.some(row => row.event === 'P98-registered')).toBe(true));
        const granting = owner!.grantContent({ requestId, expiresAt: Date.now() + 30_000 });
        flights.push(granting); void granting.catch(() => {});
        const raw = await receiving;
        const received = peer!.receiveResponse(raw, Date.now());
        const ack = createContentDeliveryAckV1({ operationBytes: raw, createdAt: Date.now(), expiresAt: Date.now() + 1000 }, senderRelationship);
        expect((await client.acknowledgeContentOperation(ack)).status).toBe('ok');
        expect((await granting).status).toBe('granted');
        return received;
      },
    } } : {}),
    policyStats: () => ({ reads: policyReads, prepares: policyPrepares, queries: policyQueries }),
    localPreparation,
    async foreignPayload() {
      const foreign = createPairwiseChannelId(`match_${'B'.repeat(43)}`, recipientKeys.relationshipId, senderRelationship.relationshipId);
      await owner!.registerContentChannel({ channelId: foreign, localPublicationId: publication.publicationId,
        partnerPublicationId: senderKeys.publicationId, localRelationshipKeys: recipientKeys,
        partnerRelationshipId: senderRelationship.relationshipId, partnerRelationshipKey: Buffer.from(senderRelationship.signingKeyPair.publicKey).toString('base64'), sharedKey: shared });
      peer!.registerChannel({ channelId: foreign, localPublicationId: senderKeys.publicationId, partnerPublicationId: publication.publicationId,
        publicationKeys: senderKeys, localRelationshipKeys: senderRelationship, partnerRelationshipId: recipientKeys.relationshipId,
        partnerRelationshipKey: Buffer.from(recipientKeys.signingKeyPair.publicKey).toString('base64'), sharedKey: shared });
      const now = Date.now(); const id = peer!.createRequest({ channelId: foreign, index, createdAt: now, expiresAt: now + 60_000 });
      return peer!.prepareRequest(id).operationBytes;
    },
    replayHandoff: () => directReceiver.handoffContentOperation!(handoffAck!, handoffPoll!),
    signingIdentity: () => loadOrCreateRelayIdentity(join(root, 'destination'), 'synthetic rendezvous fixture passphrase'),
    rawHandoff: (malformed: boolean) => rawFrame({ type: core.CONTENT_HANDOFF_FRAME_TYPE,
      request: { requestId: handoffPoll!.pollId, ack: handoffAck!, poll: malformed ? { invalid: true } : handoffPoll },
      admission: { invalid: true } }),
    async invalidCeiling(offset: number) {
      const operation = parseContentChannelOperationV2(prepared[0].raw);
      return (await rawFrame({ type: core.CONTENT_SEND_FRAME_TYPE, operationBytes: prepared[0].raw,
        admission: senderProvider({ relayUrl: route.relayUrl, action: 'mailbox-deposit', requestBinding: createAdmissionRequestBindingV2('mailbox-deposit', operation) }),
        releaseBy: Date.now() + offset })).payload as core.AckPayload;
    },
    async directBoundedAdmissionCycles(count: number) {
      const outcomes: string[] = [];
      for (let i = 0; i < count; i++) {
        if (!prepared[i]) {
          const label = `M${i + 1}`, now = Date.now();
          const id = peer!.createRequest({ channelId, index, createdAt: now, expiresAt: now + 60_000 });
          const raw = peer!.prepareRequest(id).operationBytes; operations.set(raw, label); prepared.push({ id, raw, label });
        }
        const initial = createContentPollRequestV1({ channelId, createdAt: Date.now(), expiresAt: Date.now() + 1000 }, recipientKeys);
        const receiver = directReceiver.pollContent(initial); flights.push(receiver); void receiver.catch(() => {});
        // Observe actual destination registration, never assume dispatch means ready.
        await vi.waitFor(() => expect(events.some(row => row.event === `bound-P${i}-registered`)).toBe(true));
        const sending = direct.sendContentOperation(prepared[i].raw).then(result => { event(`${prepared[i].label}-sender-ok`); return result; });
        flights.push(sending); void sending.catch(() => {});
        const raw = await receiver; content.receiveRequest(raw, Date.now());
        const ack = createContentDeliveryAckV1({ operationBytes: raw, createdAt: Date.now(), expiresAt: Date.now() + 5000 }, recipientKeys);
        handoffPoll = createContentPollRequestV1({ channelId, createdAt: Date.now(), expiresAt: Date.now() + 1000 }, recipientKeys);
        event('recipient-ACK-start');
        const result = await directReceiver.handoffContentOperation!(ack, handoffPoll);
        outcomes.push(result.status); expect((await sending).status).toBe('ok');
      }
      return outcomes;
    },
    async compete() {
      const poll = createContentPollRequestV1({ channelId, createdAt: Date.now(), expiresAt: Date.now() + 1000 }, recipientKeys);
      pollLabels.set(poll.pollId, 99);
      const flight = directReceiver.pollContent(poll); flights.push(flight); void flight.catch(() => {});
      await vi.waitFor(() => expect(events.some(row => row.event === 'P99-registered')).toBe(true));
    },
    confirmAck: () => directReceiver.acknowledgeContentOperation(handoffAck!),
    async duplicateSend() { try { return (await direct.sendContentOperation(prepared[0].raw)).message; } catch (error) { return error instanceof Error ? error.message : 'other'; } },
    fillRetained() {
      if (!deliveryMap) throw new Error('Expected actual live delivery map');
      const template = [...deliveryMap.values()][0];
      while (deliveryMap.size < 256) nativeSet.call(deliveryMap, `msg_${randomBytes(32).toString('base64url')}`, {
        ...template, acknowledged: true, operationBytes: null, sender: undefined, timer: undefined, handoffAttempt: undefined });
    },
    finish, pollCount: () => pollCalls, async dispatchP2IfNeeded() { if (pollCalls === 1) read(); await p2Dispatched.promise; } };
}


it('admits and registers P2 before releasing M1, despite a 250ms admission delay', async () => {
  const f = await fixture('admitted-order', { mode: 'delay' });
  const reading = f.read(); await f.registrations[0].promise;
  const first = await f.send(1); expect(first.outcome).toBe('ok');
  const registered = f.events.findIndex(row => row.event === 'P2-registered');
  const released = f.events.findIndex(row => row.event === 'M1-sender-ok');
  expect(registered).toBeGreaterThanOrEqual(0); expect(released).toBeGreaterThan(registered);
  expect((await f.send(2)).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['delivered']);
  await f.finish({ M1: first, M2: 'ok', actualRegistrationBeforeM1Release: true }, 2);
}, 20000);

it.each(['reject', 'never', 'late'] as const)('preserves independent M1 on %s admission and never buffers M2 offline', async mode => {
  const f = await fixture(`admission-${mode}`, { mode });
  const reading = f.read(); await f.registrations[0].promise;
  const first = await f.send(1); expect(first.outcome).toBe('ok');
  expect(first.elapsedMs).toBeLessThan(10000); await reading;
  expect(f.handoffStatuses).toEqual(['refused']);
  if (mode === 'late') { f.lateGrant.resolve(); await sleep(30); }
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  const second = await f.send(2); expect(second.outcome).toBe('counterparty_offline');
  await f.finish({ M1: first, M2: second, lateGrantCreatedNoPoll: true }, 1);
}, 20000);

it('keeps duplicate ACK/sender retry from releasing M1 while admission is pending', async () => {
  const f = await fixture('pending-duplicates', { mode: 'late' });
  const reading = f.read(); await f.registrations[0].promise;
  let released = false;
  const sending = f.send(1).then(result => { released = true; return result; });
  await f.admissionEntered.promise;
  expect(await f.duplicateSend()).toBe('handoff_pending');
  expect((await f.confirmAck()).status).toBe('ok');
  expect(released).toBe(false);
  f.lateGrant.resolve(); expect((await sending).outcome).toBe('ok');
  expect((await f.send(2)).outcome).toBe('ok'); await reading;
  const repeated = await f.replayHandoff(); expect(repeated.status).toBe('attempted');
  expect(f.events.filter(row => row.event === 'P2-registered')).toHaveLength(1);
  await f.finish({ duplicateM1: 'handoff_pending', duplicateACK: 'ok', repeatedHandoff: repeated.status }, 2);
}, 20000);

it.each(['consent', 'stop'] as const)('cancels a pending handoff on %s while preserving already committed M1', async action => {
  const f = await fixture(`cancel-${action}`, { mode: 'late' });
  const reading = f.read().catch(() => {}); await f.registrations[0].promise;
  const sending = f.send(1); await f.admissionEntered.promise;
  const stopped = action === 'stop' ? f.owner!.stop() : f.owner!.setContentConsent(f.channelId, false);
  expect((await sending).outcome).toBe('ok');
  f.lateGrant.resolve(); await stopped; await reading; await sleep(20);
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  expect((await f.send(2)).outcome).toBe('counterparty_offline');
  await f.finish({ cancellation: action, M1: 'ok', P2: 'not-registered' }, 1);
}, 20000);

it('consumes admitted P2 at the existing retained-delivery capacity without resurrecting M1', async () => {
  const f = await fixture('retained-capacity');
  const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  f.fillRetained(); expect((await f.send(2)).outcome).toBe('ok'); await reading;
  await f.finish({ injectedAcknowledgedMetadata: true, M1: 'ok', M2: 'ok', retainedLimit: 256 }, 2);
}, 20000);

it('falls back to the exact old ACK when the experiment is explicitly unsupported', async () => {
  const f = await fixture('unsupported', { enabled: false });
  const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['unsupported']);
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  expect((await f.send(2)).outcome).toBe('counterparty_offline');
  await f.finish({ M1: 'ok', successor: 'unsupported', scalarDowngrade: 'signed-explicit-refusal' }, 1);
}, 20000);

it('refuses a competing successor without sacrificing the durable M1 ACK', async () => {
  const f = await fixture('competing-poll');
  const reading = f.read(); await f.registrations[0].promise; await f.compete();
  expect((await f.send(1)).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['busy']);
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  await f.finish({ M1: 'ok', successor: 'busy', competingPollActuallyRegistered: true }, 1);
}, 20000);

it('cannot register a grant after the signed successor expiry', async () => {
  const f = await fixture('expired-successor', { mode: 'delay', successorTtl: 150 });
  const reading = f.read(); await f.registrations[0].promise;
  expect((await f.send(1)).outcome).toBe('ok'); await reading; await sleep(260);
  expect(f.handoffStatuses.every(status => status === 'expired' || status === 'refused')).toBe(true);
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  expect((await f.send(2)).outcome).toBe('counterparty_offline');
  await f.finish({ M1: 'ok', successor: 'not-registered', signedPollLifetimeMs: 150 }, 1);
}, 20000);

it('preserves a legacy sender without pretending its unknown deadline permits a handoff', async () => {
  const f = await fixture('legacy-sender', { senderCeiling: false });
  const reading = f.read(); await f.registrations[0].promise;
  expect((await f.send(1)).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['refused']);
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  await f.finish({ M1: 'ok', successor: 'no-sender-release-ceiling' }, 1);
}, 20000);

it.each(['lost-response', 'wrong-ack'] as const)('confirms only the old ACK after %s without inventing successor readiness', async fault => {
  const f = await fixture(fault, { mode: 'reject' });
  const identity = f.signingIdentity();
  const encrypt = core.createPrivateResponseV1;
  let altered = false;
  vi.spyOn(core, 'createPrivateResponseV1').mockImplementation((plaintext, ...args) => {
    const message = parseMessage(Buffer.from(plaintext).toString());
    if (!altered && (message.payload as any)?.kind === 'content-handoff') {
      altered = true;
      if (fault === 'lost-response') return Promise.reject(new Error('Injected reply loss'));
      const payload = { ...(message.payload as any), ackId: `rpc_${'X'.repeat(43)}` };
      plaintext = Buffer.from(core.serializeMessage(createMessage(message.type, payload, identity)));
    }
    return encrypt(plaintext, ...args);
  });
  try {
    const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok'); await reading;
    expect(altered).toBe(true); expect(f.handoffStatuses).toEqual(['unconfirmed']);
    expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
    expect((await f.send(2)).outcome).toBe('counterparty_offline');
    await f.finish({ M1: 'ok', successor: 'unconfirmed', fault, successorRetry: false }, 1);
  } finally { identity.secretKey.fill(0); }
}, 20000);

it('bounds never-answering verifier jobs while still completing the ninth independently durable M1', async () => {
  const f = await fixture('bounded-verifier-jobs', { mode: 'never' });
  const outcomes = await f.directBoundedAdmissionCycles(9);
  expect(outcomes).toEqual([...Array(8).fill('refused'), 'busy']);
  expect(f.events.filter(row => row.event === 'P2-admission-start')).toHaveLength(8);
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  await f.finish({ directResourceControl: true, actualUnsettledVerifierJobs: 8, ninthSuccessor: 'busy', independentM1Successes: 9 }, 9);
}, 20000);

it('rejects sender ceilings outside the hard budget/skew range before any effect', async () => {
  const f = await fixture('ceiling-guards');
  const reading = f.read(); await f.registrations[0].promise;
  for (const offset of [20_000, -2_000]) expect(await f.invalidCeiling(offset)).toMatchObject({ status: 'error', message: 'release_budget_invalid' });
  expect((await f.send(1)).outcome).toBe('ok'); expect((await f.send(2)).outcome).toBe('ok'); await reading;
  await f.finish({ invalidCeilingsRejectedBeforeEffect: 2, M1: 'ok', M2: 'ok' }, 2);
}, 20000);

it.each([true, false])('commits valid M1 independently when P2/admission input is invalid (malformed P2: %s)', async malformed => {
  const f = await fixture(malformed ? 'malformed-successor' : 'invalid-successor-admission');
  const release = deferred(); f.controls.beforeHandoff = () => release.promise;
  const reading = f.read(); await f.registrations[0].promise;
  const sending = f.send(1); await f.handoffEntered.promise;
  try {
    const response = await f.rawHandoff(malformed);
    expect(response.payload).toMatchObject({ kind: 'content-handoff', acknowledged: true, status: 'refused' });
    expect((await sending).outcome).toBe('ok');
  } finally { release.resolve(); await reading; }
  expect(f.handoffStatuses).toEqual(['attempted']);
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  await f.finish({ M1: 'ok', invalidSuccessor: true, repeatedAttempt: 'attempted' }, 1);
}, 20000);

it.each(['delay', 'never'] as const)('uses immediate old ACK instead of %s network policy preparation', async mode => {
  const f = await fixture(`policy-prepare-${mode}`), policy = await policyObserverFixture();
  cleanups.push(async () => policy.close());
  f.controls.beforeHandoff = async () => {
    f.controls.policyContext = policy.context; f.controls.policyAtRead = f.policyStats().reads + 1; f.controls.policyQueryMode = mode;
  };
  const reading = f.read(); await f.registrations[0].promise; const first = await f.send(1); await reading;
  expect(first.outcome).toBe('ok'); expect(first.elapsedMs).toBeLessThan(2000);
  expect(f.handoffStatuses).toEqual(['unsupported']);
  expect(f.policyStats()).toMatchObject({ prepares: 0, queries: 0 });
  expect(f.events.some(row => row.event === 'P2-admission-start')).toBe(false);
  await f.finish({ M1: first, localPolicyPreparationGuard: true, avoidedNetworkPolicyMode: mode }, 1);
}, 20000);

it('rechecks a policy context that appears only after route discovery', async () => {
  const f = await fixture('policy-prepare-context-race'), policy = await policyObserverFixture();
  cleanups.push(async () => policy.close());
  f.controls.beforeHandoff = async () => { f.controls.policyContext = policy.context; f.controls.policyAtRead = f.policyStats().reads + 2; };
  const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['unsupported']); expect(f.policyStats()).toMatchObject({ prepares: 0, queries: 0 });
  await f.finish({ M1: 'ok', contextRecheckedBeforePolicyNetworkWork: true }, 1);
}, 20000);

it('confirms M1 after a slow local successor capability preparation exceeds the fixed cutoff', async () => {
  const f = await fixture('local-prepare-budget'); f.controls.capabilityDelayMs = 150;
  const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['unsupported']);
  expect(f.localPreparation.some(row => row.elapsedMs >= 150 && row.limitMs === 100)).toBe(true);
  expect(f.events.some(row => row.event === 'P2-admission-start')).toBe(false);
  await f.finish({ M1: 'ok', localPreparationCutoffMs: 100, injectedLocalDelayMs: 150 }, 1);
}, 20000);

it.each(['private', 'direct'] as const)('confirms independent M1 after local P2 preparation fails in the %s client', async kind => {
  const f = await fixture(`local-prepare-failed-${kind}`);
  f.controls.capabilityFailure = true;
  const gate = deferred(); if (kind === 'direct') f.controls.beforeHandoff = () => gate.promise;
  const reading = f.read(); await f.registrations[0].promise; const sending = f.send(1);
  if (kind === 'direct') {
    await f.handoffEntered.promise;
    try { expect((await f.replayHandoff()).status).toBe('unconfirmed'); } finally { gate.resolve(); }
  }
  expect((await sending).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['unconfirmed']);
  expect(f.events.some(row => row.event === 'P2-admission-start')).toBe(false);
  await f.finish({ M1: 'ok', localCapabilityFailure: true, client: kind }, 1);
}, 20000);

it('rejects a valid relay-signed successor from a different registered channel before durable effects', async () => {
  const f = await fixture('wrong-successor-channel'), foreign = await f.foreignPayload(), identity = f.signingIdentity();
  const encrypt = core.createPrivateResponseV1; let altered = false;
  vi.spyOn(core, 'createPrivateResponseV1').mockImplementation((plaintext, ...args) => {
    const message = parseMessage(Buffer.from(plaintext).toString());
    if (!altered && (message.payload as any)?.kind === 'content-handoff' && (message.payload as any)?.status === 'delivered') {
      altered = true;
      plaintext = Buffer.from(core.serializeMessage(createMessage(message.type, { ...(message.payload as any), operationBytes: foreign }, identity)));
    }
    return encrypt(plaintext, ...args);
  });
  try {
    const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
    const sending = f.send(2); await reading;
    expect(altered).toBe(true); expect(f.handoffStatuses).toEqual(['unconfirmed']);
    expect(f.owner!.listContentRequests()).toHaveLength(1);
    await f.finish({ M1: 'ok', M2: 'not-acknowledged', wrongChannelRejectedBeforeStore: true }, 1);
    expect((await sending).outcome).not.toBe('ok');
  } finally { identity.secretKey.fill(0); }
}, 20000);

it('orders an admitted successor with real configured blind tokens and durable wallets', async () => {
  const f = await fixture('configured-admitted-order', { configured: true, mode: 'delay' });
  const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  expect(f.events.findIndex(row => row.event === 'P2-registered')).toBeLessThan(f.events.findIndex(row => row.event === 'M1-sender-ok'));
  expect((await f.send(2)).outcome).toBe('ok'); await reading;
  expect(f.handoffStatuses).toEqual(['delivered']);
  expect(f.localPreparation.every(row => row.elapsedMs <= row.limitMs)).toBe(true);
  const receipt = await f.finish({ M1: 'ok', M2: 'ok', configuredBlindAdmission: true, actualRegistrationBeforeM1Release: true }, 2);
  expect(receipt.configuredAdmission).toMatchObject({ 'mailbox-deposit:accepted': 2, 'mailbox-fetch:accepted': 2 });
}, 30000);

it('deduplicates an acknowledged exact M2 replay without another delivery or blind spend', async () => {
  const f = await fixture('configured-acknowledged-exact-replay', { configured: true });
  const reading = f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  expect((await f.send(2)).outcome).toBe('ok'); await reading;
  const before = f.configuredStats(); expect((await f.send(2)).outcome).toBe('ok');
  expect(f.configuredStats()).toEqual(before);
  await f.finish({ M1: 'ok', M2: 'ok', acknowledgedExactReplayCalls: 1, sameOriginalSenderDeadline: false,
    automaticSenderRetries: 0, additionalBlindSpend: 0 }, 2);
}, 30000);


describe('configured 64-token content control', () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => {
    // Issuing 128 genuine RSA blind tokens is setup work, separate from the
    // unchanged content-operation deadline and the test's 45-second bound.
    f = await fixture('configured-64-scope-denial-inventory', { configured: true, configuredAllowance: 64 });
  }, 120_000);

  it('separates configured 64-token content scope/denial, offline, cooldown and local inventory exhaustion', async () => {
    const control = f.configuredControl!;
    // Original role allocation: independent 64-token owner/requester wallets, no refill.
    expect(control.inventory().map(row => row.total)).toEqual([64, 64]);
    const reading = f.read(); await f.registrations[0].promise;
    expect((await f.send(1)).outcome).toBe('ok'); expect((await f.send(2)).outcome).toBe('ok'); await reading;
    const requests = f.owner!.listContentRequests(); expect(requests).toHaveLength(2);
    expect(requests.every(row => row.channelId === f.channelId && row.direction === 'inbound')).toBe(true);
    await f.owner!.denyContent(requests[0].requestId);
    await expect(f.owner!.grantContent({ requestId: requests[0].requestId, expiresAt: Date.now() + 1000 })).rejects.toThrow('denied');
    expect(f.peer!.receivedContent(requests[0].requestId)).toBeUndefined();
    const received = await control.receiveGrantedResponse(requests[1].requestId);
    expect(received.requestId).toBe(requests[1].requestId);
    expect(Buffer.from(received.originalBytes!).toString()).toBe('synthetic authorized original');
    expect(f.peer!.receivedContent(requests[0].requestId)).toBeUndefined();
    // A fresh send with no pending recipient poll is a verified offline response,
    // while both wallets still contain available tokens and no rate gate refused.
    const third = control.appendRequest();
    expect((await f.send(third)).outcome).toBe('counterparty_offline');
    expect(control.inventory().every(row => row.available > 0)).toBe(true);
    expect(Object.values(control.gates()).every(row => row.refused === 0)).toBe(true);
    // Exhaust only the local wallet with bounded, never-transmitted reservations.
    // This is a distinct negative, not evidence that historical failures exhausted it.
    const reservedOffline = control.exhaustOwnerLocally(); expect(reservedOffline).toBeGreaterThan(0);
    expect(control.inventory()[0]).toEqual({ available: 0, reserved: 64, total: 64 });
    const beforeEmpty = { admission: f.configuredStats(), gates: control.gates() };
    await expect(f.read()).rejects.toThrow('no unreserved tokens');
    expect(f.configuredStats()).toEqual(beforeEmpty.admission);
    expect(Object.values(control.gates()).every(row => row.refused === 0)).toBe(true);
    // Contact discovery may precede wallet preparation and remains charged.
    const emptyDiscoveryUnits = (control.gates().discovery?.chargedUnits ?? 0) - (beforeEmpty.gates.discovery?.chargedUnits ?? 0);
    expect(control.inventory()[1].available).toBeGreaterThan(0);
    const beforeCooldown = f.configuredStats();
    expect(control.saturateObservedGatesLocally()).toBeGreaterThan(0);
    const fourth = control.appendRequest();
    expect((await f.send(fourth)).outcome).not.toBe('ok');
    expect(Object.values(control.gates()).some(row => row.refused > 0)).toBe(true);
    expect(f.configuredStats()).toEqual(beforeCooldown);
    await f.finish({ configuredBlindAdmission: true, allowancePerRole: 64, deniedOriginalDisclosed: false,
      grantExactOriginal: true, offlineWithInventory: true, injectedCooldown: true, localOnlyReservations: reservedOffline,
      exhaustedBeforeApplicationForwarding: true, emptyDiscoveryUnits, historicalCausation: false }, 2);
  }, 45000);
});

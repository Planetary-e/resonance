import WebSocket from 'ws';
import { createRelayServer } from '@resonance/relay';
import { createRelayClient } from '@resonance/node';
import { MatchingEngine } from '../../../relay/src/matching-engine.js';
import { ClientSocketDiagnostics } from '../../../node/src/client-held-diagnostic-socket.js';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  semanticCosts,
  createLeasedIndexSearchRequestV1,
  generateSigningKeyPair,
  createRelayPeerRequestV1,
  createRelayPeerRequestFrameV1,
  serializeRelayPeerRequestFrameV1,
  parseRelayPeerResponseFrameV1,
  isRelayPeerResponseActiveV1,
  occurrenceDigest,
  emptyOccurrences,
  diagnosticDigest,
  diagnosticOperationKind,
  diagnosticPhase,
  setClientHeldDiagnosticObserver,
  type ClientHeldSemanticEvent,
  type DiagnosticSocketTuple,
} from '@resonance/core';
import {
  INTEGRATED_OPERATIONS,
  INTEGRATED_PUBLICATIONS,
  contentRequestNeedsDrive,
  exchangeIntegratedContent,
  createIntegratedClientHeldChannel,
  expectedPairTokenCount,
  fixedEmbedding,
  fixedFingerprint,
  fixtureText,
  integratedOperationErrorDetails,
  integratedSearchDetails,
  isIntegratedQualificationShape,
  isSessionPreflightModeAllowed,
  operationKind,
  summarizeIntegratedOperations,
  waitForIntegratedApi,
  writeIntegratedArtifact,
  type IntegratedOperationRecord,
} from '../client-held-integrated-fixtures.js';
import {
  IntegratedEdgeProxy,
  measureIntegratedFrontendDemand,
  reconcileIntegratedSemanticLedger,
  summarizeIntegratedNetwork,
  type IntegratedEdgeConnection,
  type IntegratedSemanticEdge,
} from '../client-held-integrated-network.js';
import { observeRelaySocket } from '../../../relay/src/client-held-diagnostic-socket.js';
import { IntegratedLocalHttpTelemetry, IntegratedSemanticEventSink } from '@resonance/node';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

async function echoEndpoint(): Promise<{ server: Server; port: number }> {
  const server = createServer(socket => socket.pipe(socket));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Echo endpoint unavailable');
  return { server, port: address.port };
}

async function closeServer(server: Server): Promise<void> {
  if (server.listening) await new Promise<void>(accept => server.close(() => accept()));
}

const frontTuple: DiagnosticSocketTuple = { localAddress: 'client', localPort: 1000, remoteAddress: 'proxy', remotePort: 2000 };
const backTuple: DiagnosticSocketTuple = { localAddress: 'proxy', localPort: 3000, remoteAddress: 'relay', remotePort: 4000 };
const zeroCosts = () => ({
  signedApplicationRequestBytes: 0,
  signedApplicationResponseBytes: 0,
  admissionCapabilityBytes: 0,
  policyRequestBytes: 0,
  policyCertificateBytes: 0,
  policyProofBytes: 0,
  issuanceBytes: 0,
  ackBytes: 0,
  jsonSyntaxBytes: 0,
  base64ExpansionBytes: 0,
  hpkeFramingBytes: 0,
  paddingExpansionBytes: 0,
});

function physicalConnection(overrides: Partial<IntegratedEdgeConnection> = {}): IntegratedEdgeConnection {
  return {
    connectionId: 1,
    observedAtMicros: 100,
    closedAtMicros: 200,
    clientBytesRead: 100,
    clientBytesWritten: 100,
    authoritativeBytes: 200,
    backendConnected: true,
    complete: true,
    clientTuple: frontTuple,
    relayTuple: backTuple,
    lifecycle: { acceptedBytes: 0, backendConnectedBytes: 0, closedBytes: 200 },
    ...overrides,
  };
}

function semanticEvent(
  observerRole: ClientHeldSemanticEvent['observerRole'],
  socket: DiagnosticSocketTuple,
  sequence: number,
): ClientHeldSemanticEvent {
  return {
    schemaVersion: 1,
    frameKind: 'raw',
    observerId: observerRole,
    observerRole,
    sequence,
    observedAtMicros: 150,
    operationKind: 'publish',
    exchangeDigest: 'exchange-digest',
    frameDigest: 'frame-digest',
    phase: 'private-entry-request',
    destinationDigest: null,
    outcome: observerRole === 'desktop-client' ? 'sent' : 'received',
    trafficClass: 'cold',
    direction: 'client_to_relay',
    socket,
    frameBytes: 100,
    costs: zeroCosts(),
  };
}

function terminalEvent(sequence = 2, observedAtMicros = 150): ClientHeldSemanticEvent {
  return {
    ...semanticEvent('desktop-client', frontTuple, sequence),
    frameKind: 'terminal',
    terminal: true,
    outcome: 'accepted',
    direction: 'local_only',
    frameBytes: 0,
    frameDigest: 'terminal-digest',
    observedAtMicros,
  };
}

function lifecycleEvent(
  observerRole: ClientHeldSemanticEvent['observerRole'],
  socket: DiagnosticSocketTuple,
  sequence: number,
  observedAtMicros = 150,
  observerId: string = observerRole,
): ClientHeldSemanticEvent {
  return {
    ...semanticEvent(observerRole, socket, sequence),
    frameKind: 'lifecycle',
    transportLifecycle: { byteBoundary: 'socket-stream', upgradeBytes: 0, openBytes: 0, closeBytes: 200, frames: 1, wire: {
      valid: true,
      sent: observerRole === 'desktop-client' ? { messages: 1, payloadBytes: 100, digest: occurrenceDigest('', 100, 'frame-digest'), controls: 0 } : emptyOccurrences(),
      received: observerRole === 'relay-inbound' ? { messages: 1, payloadBytes: 100, digest: occurrenceDigest('', 100, 'frame-digest'), controls: 0 } : emptyOccurrences(),
    } },
    observerId,
    operationKind: 'control',
    phase: 'shutdown',
    outcome: 'received',
    direction: 'local_only',
    frameBytes: 0,
    frameDigest: `${observerId}-lifecycle`,
    observedAtMicros,
  };
}

function validLedgerInput() {
  setClientHeldDiagnosticObserver(() => {}, { digestKey: new Uint8Array(32).fill(31) });
  return {
    edges: [{ relayIndex: 0, complete: true, coverageMismatches: [], connections: [physicalConnection()] }] as IntegratedSemanticEdge[],
    events: [
      semanticEvent('desktop-client', frontTuple, 1),
      semanticEvent('relay-inbound', backTuple, 1),
      terminalEvent(),
      lifecycleEvent('desktop-client', frontTuple, 3),
      lifecycleEvent('relay-inbound', backTuple, 2),
    ],
  };
}

describe('DEC-025 integrated resource fixtures', () => {
  it('reconciles actual two-hop private WSS emitters with one signed-inner request and response charge', async () => {
    const events: ClientHeldSemanticEvent[] = [], errors: unknown[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(31), onError: error => errors.push(error) });
    const entryFrames: ClientHeldSemanticEvent[] = [], destinationFrames: ClientHeldSemanticEvent[] = [];
    const relays: ReturnType<typeof createRelayServer>[] = [], proxies: IntegratedEdgeProxy[] = [];
    let client: ReturnType<typeof createRelayClient> | undefined;
    try {
      for (const [index, host] of ['127.0.0.1', '::1'].entries()) {
        const reservation = createServer(); reservation.listen(0, host); await once(reservation, 'listening');
        const bound = reservation.address(); if (!bound || typeof bound === 'string') throw new Error('Expected TCP address');
        const port = bound.port; await new Promise<void>(resolve => reservation.close(() => resolve()));
        const proxy = await IntegratedEdgeProxy.start(index, port, host); proxies.push(proxy);
        const directory = mkdtempSync(join(tmpdir(), 'resonance-private-proxy-')); directories.push(directory);
        const relay = createRelayServer({ port, host, persistDir: directory, identityPassphrase: 'private proxy diagnostic identity',
          diagnosticObserver: event => { events.push(event); (index === 0 ? entryFrames : destinationFrames).push(event); }, diagnosticObserverError: error => errors.push(error),
          tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')), key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
          relayDiscovery: { endpoints: [proxy.endpoint], reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1000000, availableBytes: 900000 } },
        });
        await relay.start(); relays.push(relay);
      }
      expect(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
      client = createRelayClient({ relayUrl: proxies[1].endpoint, privateEntryUrls: [proxies[0].endpoint], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
      await client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64), itemType: 'need', k: 5, threshold: 0.9 });
      const matching = vi.spyOn(MatchingEngine.prototype, 'search');
      try {
        const request = createLeasedIndexSearchRequestV1({ groupId: 'public', itemType: 'need', fingerprintEpoch: 'pilot-static-v1',
          fingerprint: new Uint8Array(64), limit: 5, createdAt: Date.now(), expiresAt: Date.now() + 10_000 }, generateSigningKeyPair());
        expect(await client.searchLeasedIndexes(request)).toEqual([]);
        expect(matching).toHaveBeenCalledTimes(1);
        expect(matching.mock.calls[0]?.[5]).toBe(request.requestId);
        expect(matching.mock.calls[0]?.[4]).toBe('public\npilot-static-v1');
      } finally { matching.mockRestore(); }
      client.disconnect();
      await expect.poll(() => proxies.every(proxy => proxy.snapshot().complete)).toBe(true);
      const ledger = reconcileIntegratedSemanticLedger(proxies.map((proxy, relayIndex) => ({ relayIndex, ...proxy.snapshot() })), events);
      const frontend = (desktop: ClientHeldSemanticEvent[], entry: ClientHeldSemanticEvent[], destination = destinationFrames) =>
        measureIntegratedFrontendDemand([desktop], [{ relayIndex: 5, isEntry: true, events: entry },
          { relayIndex: 0, isEntry: false, events: destination }]);
      const measured = frontend(events, entryFrames);
      expect(measured).toMatchObject({ observedExchanges: 2, incomplete: 0, inconsistent: 0, unverifiedDestination: 0 });
      expect(measured.rows).toHaveLength(2);
      expect(measured.rows[0].sentUs).toBe(0);
      for (const row of measured.rows) {
        expect(row).toMatchObject({ desktopSlot: 0, entrySlot: 5, destinationSlot: 0, operationKind: 'search' });
        expect(row.receivedUs).toBeGreaterThan(row.sentUs);
        expect(row.authenticatedUs).toBeGreaterThanOrEqual(row.receivedUs);
      }
      expect(frontend(events.filter(event => !event.terminal), entryFrames).rows.map(r => r.authenticatedUs)).toEqual([null, null]);
      const noDestinations = frontend(events, entryFrames, []);
      expect(noDestinations.unverifiedDestination).toBe(2);
      expect(noDestinations.rows.map(r => r.destinationSlot)).toEqual([null, null]);
      const request = entryFrames.find(e => e.frameKind === 'raw' && e.phase === 'private-entry-request'
        && e.observerRole === 'relay-inbound')!;
      for (const [result, reason] of [
        [frontend(events, entryFrames.filter(e => e !== request)), 'incomplete'],
        [frontend(events, [...entryFrames, request]), 'inconsistent'],
        [frontend(events, entryFrames.map(e => e === request ? { ...e, frameDigest: 'altered' } : e)), 'inconsistent'],
      ] as const) {
        expect(result[reason]).toBe(1);
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0].receivedUs).toBe(measured.rows[1].receivedUs - measured.rows[1].sentUs);
      }
      expect(errors).toEqual([]);
      expect(ledger.failures, JSON.stringify(ledger.failures)).toEqual([]);
      const signed = events.filter(event => event.observerRole === 'desktop-client' && event.frameKind === 'inner' && event.innerLayer === 'signed-application' && event.operationKind === 'search');
      expect(signed.map(event => event.phase)).toEqual(['application-request', 'application-response', 'application-request', 'application-response']);
      for (const cost of ['signedApplicationRequestBytes', 'signedApplicationResponseBytes'] as const) {
        const expected = signed.reduce((sum, event) => sum + event.costs[cost], 0);
        expect(expected).toBeGreaterThan(0);
        expect(ledger.totals.costsByOperationKind.search[cost]).toBe(expected);
      }
      expect(events.filter(event => event.frameKind === 'raw' && event.observerRole === 'desktop-client' && event.operationKind === 'search').every(event => event.costs.signedApplicationRequestBytes === 0 && event.costs.signedApplicationResponseBytes === 0)).toBe(true);
    } finally { client?.disconnect(); for (const proxy of proxies) await proxy.stop(); for (const relay of relays.reverse()) await relay.stop({ graceful: false }); }
  });

  it('reconciles an actual WSS exchange through the authoritative TCP proxy boundary', async () => {
    const events: ClientHeldSemanticEvent[] = [];
    const errors: unknown[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(31), onError: error => errors.push(error) });
    const directory = mkdtempSync(join(tmpdir(), 'resonance-proxy-diagnostic-')); directories.push(directory);
    const relay = createRelayServer({ port: 0, host: '127.0.0.1', persistDir: directory, identityPassphrase: 'proxy diagnostic test identity',
      diagnosticObserver: event => events.push(event), diagnosticObserverError: error => errors.push(error),
      tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')), key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
      relayDiscovery: { endpoints: ['wss://127.0.0.1:0/'], reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1000000, availableBytes: 900000 } },
    });
    await relay.start();
    const proxy = await IntegratedEdgeProxy.start(0, relay.getListeningPort()!, '127.0.0.1');
    const client = new WebSocket(proxy.endpoint, { perMessageDeflate: false });
    const request = createRelayPeerRequestV1({ supportedGroups: ['public'], maxPeers: 1, createdAt: Date.now(), expiresAt: Date.now() + 10000 });
    const diagnostic = new ClientSocketDiagnostics(client, 'contact-discovery', 'discovery', request.requestId);
    const closed = once(client, 'close');
    try {
      await once(client, 'open');
      const message = once(client, 'message');
      const raw = serializeRelayPeerRequestFrameV1(createRelayPeerRequestFrameV1(request));
      diagnostic.sent(raw); client.send(raw);
      const [data] = await message;
      diagnostic.received(data.toString());
      const parsed = parseRelayPeerResponseFrameV1(data.toString());
      expect(isRelayPeerResponseActiveV1(parsed.response, request, Date.now())).toBe(true);
      client.close(1000, 'done'); await closed;
      await expect.poll(() => proxy.snapshot().complete).toBe(true);
      diagnostic.terminal('accepted'); // validation metadata may finish after final close
      const snapshot = proxy.snapshot();
      const ledger = reconcileIntegratedSemanticLedger([{ relayIndex: 0, ...snapshot }], events);
      expect(errors).toEqual([]);
      expect(ledger.failures, JSON.stringify({ failures: ledger.failures, physical: snapshot.connections, lifecycle: events.filter(event => event.frameKind === 'lifecycle') })).toEqual([]);
      expect(ledger.valid).toBe(true);
      expect(ledger.semanticBytes).toBeGreaterThan(0);
      expect(ledger.transportResidualBytes).toBeGreaterThan(0);
    } finally { client.terminate(); await proxy.stop(); await relay.stop({ graceful: false }); }
  });

  it('uses real Node HTTP semantics for split, coalesced, and keepalive traffic', async () => {
    const sink = new IntegratedSemanticEventSink();
    setClientHeldDiagnosticObserver(sink.record, {
      digestKey: new Uint8Array(32).fill(31),
      onError: sink.recordError,
    });
    const local = new IntegratedLocalHttpTelemetry(sink);
    const agent = new http.Agent({ keepAlive: true });
    let delayed: http.ServerResponse | undefined;
    const server = http.createServer((request, response) => {
      response.setHeader('content-type', 'application/json');
      const chunks: Buffer[] = [];
      request.on('data', chunk => { chunks.push(Buffer.from(chunk)); });
      request.once('end', () => {
        const id = JSON.parse(Buffer.concat(chunks).toString('utf8')).requestId;
        if (id === 'coalesced-1') {
          delayed = response;
          return;
        }
        if (id === 'coalesced-2' && delayed) {
          delayed.end(JSON.stringify({ accepted: true }));
        }
        response.end(JSON.stringify({ accepted: true }));
      });
    });
    local.instrument(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as { port: number }).port;
    const call = (id: string) => new Promise<void>((resolve, reject) => {
      const request = http.request({
        host: '127.0.0.1', port, path: '/api/search', method: 'POST', agent,
      }, response => {
        response.resume();
        response.once('end', () => resolve());
      });
      request.on('error', reject);
      request.write(`{"requestId":"${id}","text":"split-`);
      request.write('body","password":"do-not-emit"}');
      request.end();
    });
    try {
      await call('split-1');
      await call('split-2');

      const socket = connect(port, '127.0.0.1');
      await once(socket, 'connect');
      let responses = '';
      socket.on('data', chunk => { responses += chunk.toString(); });
      const raw = (id: string) => {
        const body = JSON.stringify({ requestId: id, text: 'coalesced-user-text' });
        return `POST /api/search HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: keep-alive\r\n\r\n${body}`;
      };
      socket.write(`${raw('coalesced-1')}${raw('coalesced-2')}`);
      while ((responses.match(/HTTP\/1\.1 200 OK/g) ?? []).length < 2) await once(socket, 'data');
      socket.destroy();

      await local.close();
      const snapshot = local.snapshot();
      expect(snapshot.complete).toBe(true);
      expect(snapshot.localConnections.every(connection => connection.complete)).toBe(true);
      expect(snapshot.physicalBytes).toBeGreaterThan(0);
      const events = sink.snapshot().events;
      const requests = events.filter(event => event.direction === 'local_request' && event.frameKind === 'raw');
      const responsesSeen = events.filter(event => event.direction === 'local_response' && event.frameKind === 'raw');
      const terminalResponses = events.filter(event => event.direction === 'local_response' && event.frameKind === 'terminal');
      expect(requests).toHaveLength(4);
      expect(responsesSeen).toHaveLength(4);
      expect(terminalResponses).toHaveLength(4);
      const applicationEvents = [...requests, ...responsesSeen, ...terminalResponses];
      expect(new Set(applicationEvents.map(event => event.exchangeDigest)).size).toBe(4);
      for (const request of requests) {
        expect(responsesSeen.some(response => response.exchangeDigest === request.exchangeDigest)).toBe(true);
        expect(terminalResponses.some(response =>
          response.exchangeDigest === request.exchangeDigest && response.outcome === 'accepted')).toBe(true);
      }
      expect(applicationEvents.every(event => event.operationKind === 'search')).toBe(true);
      expect(events.reduce((sum, event) => sum + event.frameBytes, 0)).toBeLessThanOrEqual(snapshot.physicalBytes);
      expect(JSON.stringify(events)).not.toContain('do-not-emit');
      expect(JSON.stringify(events)).not.toContain('coalesced-user-text');
      expect(sink.snapshot().evidenceFailed).toBe(false);
      for (const connection of snapshot.localConnections) {
        expect(connection.lifecycle.backendConnectedBytes).toBeNull();
        expect(connection.lifecycle.closedBytes).toBe(connection.authoritativeBytes);
        expect(connection.lifecycle.acceptedBytes).toBeLessThanOrEqual(connection.authoritativeBytes);
      }
      const edge = { relayIndex: 0, complete: snapshot.complete, coverageMismatches: [], connections: snapshot.localConnections };
      const ledger = reconcileIntegratedSemanticLedger([edge], events);
      expect(ledger.failures).toEqual([]);
      expect(ledger.valid).toBe(true);
      expect(ledger.physicalBytes).toBe(snapshot.physicalBytes);

      const malformed = structuredClone(edge);
      Reflect.deleteProperty(malformed.connections[0], 'lifecycle');
      const incomplete = reconcileIntegratedSemanticLedger([malformed], events);
      expect(incomplete.valid).toBe(false);
      expect(incomplete.failures).toContainEqual({ reason: 'missing_connection_lifecycle', connection: '0:1' });

    } finally {
      agent.destroy();
      await local.close();
      await closeServer(server);
      setClientHeldDiagnosticObserver(undefined);
    }
  });

  it('keeps enabled relay observers behavior-neutral and emits no plaintext', () => {
    const socket = new EventEmitter() as any;
    socket.ping = () => true;
    socket.pong = () => true;
    socket.close = () => true;
    const writes: unknown[] = [];
    socket.send = (raw: unknown) => { writes.push(raw); return true; };
    const events: ClientHeldSemanticEvent[] = [];
    const key = new Uint8Array(32).fill(7);
    observeRelaySocket(socket, {
      localAddress: 'relay', localPort: 4000, remoteAddress: 'proxy', remotePort: 3000,
    } as Socket, event => { events.push(event); }, false, undefined, key);
    const raw = JSON.stringify({ type: 'search_request', requestId: 'request-1', secret: 'do-not-emit' });
    socket.emit('message', Buffer.from(raw), false);
    expect(socket.send(raw)).toBe(true);
    expect(writes).toEqual([raw]);
    expect(events).toHaveLength(2);
    expect(events.map(event => event.operationKind)).toEqual(['search', 'search']);
    expect(JSON.stringify(events)).not.toContain('do-not-emit');
    expect(events.every(event => event.frameDigest.startsWith('hmac-sha512:'))).toBe(true);
    expect(diagnosticDigest('known-content', key)).not.toBe(diagnosticDigest('known-content', new Uint8Array(32).fill(8)));
    expect(JSON.stringify(events)).not.toContain(Buffer.from(key).toString('base64'));
  });

  it('isolates throwing observers and bounds event retention without changing socket behavior', () => {
    const socket = new EventEmitter() as any;
    socket.ping = () => true;
    socket.pong = () => true;
    socket.close = () => true;
    socket.send = () => true;
    const errors: unknown[] = [];
    observeRelaySocket(socket, {
      localAddress: 'relay', localPort: 4000, remoteAddress: 'proxy', remotePort: 3000,
    } as Socket, () => { throw new Error('observer failed'); }, false, error => { errors.push(error); }, new Uint8Array(32).fill(9));
    const raw = JSON.stringify({ type: 'search_request', requestId: 'request-1' });
    expect(() => socket.emit('message', Buffer.from(raw), false)).not.toThrow();
    expect(socket.send(raw)).toBe(true);
    expect(errors).toHaveLength(2);

    const sink = new IntegratedSemanticEventSink(1);
    sink.record(semanticEvent('desktop-client', frontTuple, 1));
    sink.record(semanticEvent('desktop-client', frontTuple, 2));
    expect(sink.snapshot()).toMatchObject({ overflow: true, evidenceFailed: true });
    expect(sink.snapshot().events).toHaveLength(1);
  });

  it('retains bounded observer failure reasons independently of the failing exception text or name', () => {
    const sink = new IntegratedSemanticEventSink();
    const privateError = new Error('an exception containing private application data');
    privateError.name = 'a private name';
    sink.recordError(privateError);
    sink.recordError(new Error('Diagnostic socket tuple unavailable before upgrade'));
    sink.recordError(new Error('Local HTTP message has no immutable connection'));
    expect(sink.snapshot()).toMatchObject({
      evidenceFailed: true,
      observerErrors: ['observer', 'socket-before-upgrade', 'local-http-identity-unavailable'],
    });
  });

  it('reconciles valid semantic events to physical bytes and retains transport residual', () => {
    const input = validLedgerInput();
    const inner = {
      ...semanticEvent('desktop-client', frontTuple, 4),
      frameKind: 'inner',
      innerLayer: 'signed-application',
      direction: 'local_only',
      frameBytes: 0,
      costs: { ...zeroCosts(), signedApplicationRequestBytes: 64, admissionCapabilityBytes: 20 },
    } as ClientHeldSemanticEvent;
    const innerResponse = {
      ...inner,
      phase: 'application-response',
      costs: { ...zeroCosts(), signedApplicationResponseBytes: 32 },
    } as ClientHeldSemanticEvent;
    input.events.push(inner, {
      ...inner,
      observerId: 'relay-inbound',
      observerRole: 'relay-inbound',
      sequence: 3,
      socket: backTuple,
    }, {
      ...innerResponse,
      sequence: 5,
    }, {
      ...innerResponse,
      observerId: 'relay-inbound',
      observerRole: 'relay-inbound',
      sequence: 4,
      socket: backTuple,
    });
    const ledger = reconcileIntegratedSemanticLedger(input.edges, input.events);
    expect(ledger).toMatchObject({
      valid: true,
      physicalBytes: 200,
      semanticBytes: 100,
      transportResidualBytes: 100,
      failures: [],
    });
    expect(ledger.connections[0]).toMatchObject({
      physicalBytes: 200,
      semanticBytes: 100,
      transportResidualBytes: 100,
      events: 9,
    });
    expect(ledger.totals.costsByOperationKind.publish.signedApplicationRequestBytes).toBe(64);
    expect(ledger.totals.costsByOperationKind.publish.signedApplicationResponseBytes).toBe(32);
    expect(ledger.totals.costsByOutcome.accepted.admissionCapabilityBytes).toBe(20);
  });

  it('uses canonical endpoints and lifecycle time to resolve sequential tuple reuse', () => {
    const reverse = (tuple: DiagnosticSocketTuple): DiagnosticSocketTuple => ({
      localAddress: tuple.remoteAddress,
      localPort: tuple.remotePort,
      remoteAddress: tuple.localAddress,
      remotePort: tuple.localPort,
    });
    const input = validLedgerInput();
    input.edges[0].connections[0].clientTuple = reverse(frontTuple);
    input.edges[0].connections[0].relayTuple = reverse(backTuple);
    let ledger = reconcileIntegratedSemanticLedger(input.edges, input.events);
    expect(ledger.valid).toBe(true);

    input.edges[0].connections.push(physicalConnection({
      connectionId: 2,
      observedAtMicros: 300,
      closedAtMicros: 400,
      clientTuple: reverse(frontTuple),
      relayTuple: reverse(backTuple),
    }));
    const laterClient = semanticEvent('desktop-client', frontTuple, 1);
    laterClient.observerId = 'later-client';
    laterClient.observedAtMicros = 350;
    const laterRelay = semanticEvent('relay-inbound', backTuple, 1);
    laterRelay.observerId = 'later-relay';
    laterRelay.observedAtMicros = 350;
    const laterTerminal = terminalEvent(2, 350);
    laterTerminal.observerId = 'later-client';
    const later = [
      laterClient,
      laterRelay,
      laterTerminal,
      lifecycleEvent('desktop-client', frontTuple, 3, 350, 'later-client'),
      lifecycleEvent('relay-inbound', backTuple, 2, 350, 'later-relay'),
    ];
    input.events.push(...later);
    ledger = reconcileIntegratedSemanticLedger(input.edges, input.events);
    expect(ledger.valid).toBe(true);
    expect(ledger.physicalBytes).toBe(400);
    expect(ledger.semanticBytes).toBe(200);
    expect(ledger.totals.byPhase['private-entry-request']).toBe(200);

    const ambiguous = validLedgerInput();
    ambiguous.edges[0].connections.push(physicalConnection({ connectionId: 2 }));
    ledger = reconcileIntegratedSemanticLedger(ambiguous.edges, ambiguous.events);
    expect(ledger.valid).toBe(false);
    expect(ledger.failures.some(failure => failure.reason === 'ambiguous_connection')).toBe(true);
  });

  it('rejects paired trailing omission, duplicates, substitution and reordering against unchanged wire summaries', () => {
    for (const kind of ['omission', 'duplicate', 'substitution', 'reorder']) {
      const input = validLedgerInput();
      if (kind === 'omission') {
        input.edges[0].connections[0].authoritativeBytes = 300;
        input.edges[0].connections[0].lifecycle.closedBytes = 300;
        for (const event of input.events.filter(value => value.frameKind === 'lifecycle')) {
          const life = event.transportLifecycle!; life.closeBytes = 300; life.frames = 2;
          const data = event.observerRole === 'desktop-client' ? life.wire!.sent : life.wire!.received;
          data.messages = 2; data.payloadBytes = 200; data.digest = occurrenceDigest(data.digest, 100, 'trailing');
        }
      } else if (kind === 'duplicate') {
        for (const role of ['desktop-client', 'relay-inbound'] as const) {
          const original = input.events.find(event => event.frameKind === 'raw' && event.observerRole === role)!;
          input.events.push({ ...original, sequence: 2 });
          for (const event of input.events) if (event.observerRole === role && event.frameKind !== 'raw') event.sequence++;
        }
      } else if (kind === 'substitution') {
        for (const event of input.events) if (event.frameKind === 'raw') event.frameDigest = 'substitute';
      } else {
        // Both ends report the same altered order, counts and byte totals.
        for (const role of ['desktop-client', 'relay-inbound'] as const) {
          const original = input.events.find(event => event.frameKind === 'raw' && event.observerRole === role)!;
          input.events.push({ ...original, sequence: 2, frameDigest: 'second' });
          for (const event of input.events) if (event.observerRole === role && event.frameKind !== 'raw') event.sequence++;
          const life = input.events.find(event => event.frameKind === 'lifecycle' && event.observerRole === role)!.transportLifecycle!;
          life.frames = 2;
          const data = role === 'desktop-client' ? life.wire!.sent : life.wire!.received;
          data.messages = 2; data.payloadBytes = 200;
          data.digest = occurrenceDigest(occurrenceDigest('', 100, 'second'), 100, 'frame-digest');
        }
      }
      const ledger = reconcileIntegratedSemanticLedger(input.edges, input.events);
      expect(ledger.valid, kind).toBe(false);
      expect(ledger.failures.some(failure => failure.reason === 'independent_occurrence_mismatch'), kind).toBe(true);
    }
  });

  it('maps delayed terminal and inner metadata only through an established observer attempt', () => {
    const input = validLedgerInput();
    const terminal = input.events.find(event => event.frameKind === 'terminal')!;
    terminal.observedAtMicros = 10000;
    expect(reconcileIntegratedSemanticLedger(input.edges, input.events).valid).toBe(true);
    terminal.observerId = 'unestablished';
    expect(reconcileIntegratedSemanticLedger(input.edges, input.events).failures.some(failure => failure.reason === 'missing_connection')).toBe(true);
  });

  it('fails closed for every missing, duplicate, incomplete, negative, and coverage failure class', () => {
    const cases: Array<[string, (input: ReturnType<typeof validLedgerInput>) => void]> = [
      ['unmatched_or_duplicate_frame', input => {
        input.events = input.events.filter(event =>
          event.frameKind !== 'raw' || event.observerRole !== 'relay-inbound');
      }],
      ['missing_connection', input => { input.events[0].socket = { ...frontTuple, localPort: 9999 }; }],
      ['duplicate_event', input => { input.events.push({ ...input.events[0] }); }],
      ['duplicate_connection', input => { input.edges[0].connections.push(physicalConnection()); }],
      ['incomplete_connection', input => {
        input.edges[0].connections[0].complete = false;
        input.edges[0].connections[0].closedAtMicros = null;
      }],
      ['negative_residual', input => { input.edges[0].connections[0].authoritativeBytes = 50; }],
      ['coverage_mismatch', input => { input.edges[0].coverageMismatches.push({ reason: 'endpoint' }); }],
      ['invalid_semantic_cost', input => { input.events[0].costs.hpkeFramingBytes = -1; }],
      ['unknown_semantic_label', input => { input.events[0].operationKind = 'unknown'; }],
      ['observer_sequence_gap', input => { input.events[0].sequence = 2; }],
      ['lifecycle_byte_mismatch', input => { input.edges[0].connections[0].lifecycle.closedBytes = 199; }],
      ['frame_pair_mismatch', input => { input.events[1].frameDigest = 'different-frame'; }],
      ['missing_terminal_lifecycle', input => { input.events = input.events.filter(event => event.frameKind !== 'lifecycle'); }],
      ['missing_terminal_outcome', input => { input.events = input.events.filter(event => event.frameKind !== 'terminal'); }],
      ['invalid_terminal_lifecycle', input => { delete input.events.find(event => event.frameKind === 'lifecycle')!.transportLifecycle!.byteBoundary; }],
      ['missing_or_incomplete_wire_oracle', input => { delete input.events.find(event => event.frameKind === 'lifecycle')!.transportLifecycle!.wire; }],
      ['transport_occurrence_mismatch', input => {
        for (const event of input.events) {
          if (event.frameKind === 'lifecycle' && event.transportLifecycle) event.transportLifecycle.frames = 2;
        }
      }],
      ['missing_semantic_events', input => { input.events = []; }],
    ];
    for (const [reason, mutate] of cases) {
      const input = validLedgerInput();
      mutate(input);
      const ledger = reconcileIntegratedSemanticLedger(input.edges, input.events);
      expect(ledger.valid, reason).toBe(false);
      expect(ledger.semanticBytes, reason).toBeNull();
      expect(ledger.transportResidualBytes, reason).toBeNull();
      expect(ledger.failures.some(failure => failure.reason === reason), reason).toBe(true);
    }
  });

  it('recognizes private forwards, private/client-held responses, and policy replies by exact type', () => {
    const cases = [
      [{ stage: 'entry', relayId: 'entry' }, 'private-operation', 'private-entry-request'],
      [{ type: 'relay_private_forward', destination: { relayId: 'destination' } }, 'private-operation', 'destination-forward'],
      [{ type: 'private_response', destinationRelayId: 'destination' }, 'private-operation', 'application-response'],
      [{ type: 'client-held-response', payload: { kind: 'search' } }, 'search', 'application-response'],
      [{ type: 'client-held-response', payload: { kind: 'content' } }, 'content', 'application-response'],
      [{ type: 'admission_policy_query_reply', certificate: { votes: [] } }, 'admission', 'policy-observation'],
    ] as const;
    for (const [frame, operation, phase] of cases) {
      const raw = JSON.stringify(frame);
      expect(diagnosticOperationKind(raw)).toBe(operation);
      expect(diagnosticPhase(raw)).toBe(phase);
    }
    expect(diagnosticOperationKind('{}')).toBe('unknown');
    expect(diagnosticPhase('{}')).toBe('unknown');
  });

  it('measures direct semantic cost fields without retaining plaintext or raw tokens', () => {
    const application = Buffer.from('signed-application').toString('base64');
    const raw = JSON.stringify({
      type: 'leased-index-search',
      operationBytes: application,
      admission: { capability: 'one-use' },
      policyObservation: { head: 'policy-head' },
      policyProof: { step: 'proof-step' },
      tokens: ['raw-token'],
      ackBytes: application,
    });
    const costs = semanticCosts({
      raw,
      direction: 'client_to_relay',
      plaintextBytes: 10,
      encryption: [{ plaintextBytes: 10, paddedPlaintextBytes: 16, ciphertextBytes: 20, encapsulatedBytes: 30 }],
    });
    expect(costs.signedApplicationRequestBytes).toBe(10);
    expect(costs.admissionCapabilityBytes).toBeGreaterThan(0);
    expect(costs.issuanceBytes).toBeGreaterThan(0);
    expect(costs.ackBytes).toBeGreaterThan(0);
    expect(costs.jsonSyntaxBytes).toBeGreaterThan(0);
    expect(costs.base64ExpansionBytes).toBeGreaterThan(0);
    expect(costs.hpkeFramingBytes).toBe(34);
    expect(costs.paddingExpansionBytes).toBe(6);
    const query = semanticCosts({
      raw: JSON.stringify({ type: 'admission_policy_query', request: { head: 'policy-head' } }),
      direction: 'client_to_relay',
    });
    expect(query.policyRequestBytes).toBeGreaterThan(0);
    const certificate = semanticCosts({
      raw: JSON.stringify({ type: 'admission_policy_query_reply', certificate: { votes: ['vote'] } }),
      direction: 'relay_to_client',
    });
    expect(certificate.policyCertificateBytes).toBeGreaterThan(0);
    const proof = semanticCosts({
      raw: JSON.stringify({ type: 'admission_policy_evidence_reply', data: application }),
      direction: 'relay_to_client',
    });
    expect(proof.policyProofBytes).toBeGreaterThan(0);
    expect(JSON.stringify(costs)).not.toContain('raw-token');
    expect(JSON.stringify(costs)).not.toContain(application);
  });

  it('retains rejected-route diagnostics and partial phases when recording failures', () => {
    const rejectedRoutes = [{ relayId: 'relay-1', error: 'timeout' }];
    expect(integratedSearchDetails({ status: 200, body: { rejectedRoutes } }, 4, 'generation-1')).toEqual({
      apiStatus: 200,
      relaySearchCount: 4,
      expectedGenerationId: 'generation-1',
      rejectedRoutes,
    });
    expect(integratedSearchDetails({ status: 200, body: {} }, 4, 'generation-1').rejectedRoutes).toBeNull();

    const phases = { requestMs: 12, ownerReceiveMs: 10_000 };
    const details = integratedOperationErrorDetails({ request: { status: 200 }, phases }, new Error('timeout'));
    expect(details).toMatchObject({ request: { status: 200 }, phases });
    expect(details.error).toContain('timeout');
  });

  it('waits for the durable client-held match before channel setup and preserves failures', async () => {
    const calls: string[] = [];
    let matchReads = 0;
    const owner = {
      async api(path: string, _body?: unknown) {
        calls.push(path);
        if (path === '/api/channels') return { status: 200, body: { channelId: 'channel-1' } };
        matchReads++;
        return {
          status: 200,
          body: matchReads === 1 ? [] : matchReads === 2
            ? [{ id: 'match-1', clientHeld: false }]
            : [{ id: 'match-1', clientHeld: true }],
        };
      },
    };
    const channel = await createIntegratedClientHeldChannel(owner, 'match-1', Date.now() + 1000);
    expect(channel.body.channelId).toBe('channel-1');
    expect(calls).toEqual(['/api/matches', '/api/matches', '/api/matches', '/api/channels']);

    const refused = {
      async api(path: string) {
        return path === '/api/matches'
          ? { status: 200, body: [{ id: 'match-1', clientHeld: true }] }
          : { status: 503, body: { error: 'Protocol v2 mailbox match not found' } };
      },
    };
    await expect(createIntegratedClientHeldChannel(refused, 'match-1', Date.now() + 1000))
      .rejects.toThrow('Channel setup failed');

    const absentCalls: string[] = [];
    const absent = {
      async api(path: string) {
        absentCalls.push(path);
        return { status: 200, body: [{ id: 'match-1', clientHeld: false }] };
      },
    };
    await expect(createIntegratedClientHeldChannel(absent, 'match-1', Date.now() - 1))
      .rejects.toThrow('Desktop API condition timed out');
    expect(absentCalls).toEqual(['/api/matches']);
  });

  it('fails closed when any summary run lacks valid network evidence or a denominator', () => {
    const valid = {
      evaluation: { networkCoveragePass: true },
      network: { coverageMismatches: [], totalPhysicalBytes: 1024 },
      operations: { good: 1 },
    };
    expect(summarizeIntegratedNetwork([valid, valid], 1024)).toEqual({
      valid: true,
      physicalNetworkBytes: 2048,
      bytesPerGoodOperation: 1024,
      networkPass: true,
    });
    const invalidRuns = [
      {
        evaluation: { networkCoveragePass: false },
        network: { coverageMismatches: [{ reason: 'connection_lifecycle_incomplete' }], totalPhysicalBytes: null },
        operations: { good: 1 },
      },
      { ...valid, evaluation: { networkCoveragePass: false } },
      { ...valid, network: { ...valid.network, totalPhysicalBytes: -1 } },
      { ...valid, network: { ...valid.network, totalPhysicalBytes: Number.NaN } },
      { ...valid, operations: { good: 0 } },
    ];
    for (const run of invalidRuns) {
      expect(summarizeIntegratedNetwork([valid, run], 1024)).toEqual({
        valid: false,
        physicalNetworkBytes: null,
        bytesPerGoodOperation: null,
        networkPass: false,
      });
    }
  });

  it('uses deterministic normalized vectors and unique fixed fingerprints', () => {
    const first = fixedEmbedding(fixtureText(0));
    expect(first).toHaveLength(768);
    expect(Array.from(first)).toEqual(Array.from(fixedEmbedding(fixtureText(0))));
    expect(Math.sqrt(first.reduce((sum, value) => sum + value * value, 0))).toBeCloseTo(1, 5);
    expect(Array.from(fixedFingerprint(fixtureText(0)))).toEqual(Array.from(fixedFingerprint(fixtureText(0))));
    const fingerprints = Array.from({ length: 12 }, (_, index) => Buffer.from(fixedFingerprint(fixtureText(index))).toString('base64'));
    expect(new Set(fingerprints).size).toBe(12);
  });

  it('preserves the frozen shape and bounded per-pair wallet sizing', () => {
    expect(isIntegratedQualificationShape(INTEGRATED_PUBLICATIONS, INTEGRATED_OPERATIONS)).toBe(true);
    expect(isIntegratedQualificationShape(12, 6)).toBe(false);
    expect(isSessionPreflightModeAllowed('smoke')).toBe(true);
    expect(['idle', 'run', 'summarize', 'seed'].every(mode => !isSessionPreflightModeAllowed(mode))).toBe(true);
    expect(Array.from({ length: 1002 }, (_, index) => operationKind(index)).reduce((counts, kind) => {
      counts[kind]++;
      return counts;
    }, { publish: 0, search: 0, mailbox: 0 })).toEqual({ publish: 334, search: 334, mailbox: 334 });
    expect(expectedPairTokenCount(48)).toBeLessThanOrEqual(4096);
    expect(expectedPairTokenCount(48) % 256).toBe(0);
    expect(expectedPairTokenCount(3)).toBe(256);
  });

  it('keeps partial outcomes in the success denominator and exact replay separate', () => {
    const record = (sequence: number, outcome: IntegratedOperationRecord['outcome']): IntegratedOperationRecord => ({
      sequence,
      kind: operationKind(sequence),
      worker: 0,
      pair: 0,
      outcome,
      latencyMs: 10 + sequence,
      offeredWaitMs: 0,
    });
    const summary = summarizeIntegratedOperations([
      record(0, 'good'), record(1, 'uncertain'), record(2, 'refused'),
      record(3, 'good'), record(4, 'inconclusive'), record(5, 'retry'),
    ]);
    expect(summary.submitted).toBe(5);
    expect(summary.good).toBe(2);
    expect(summary.retries).toBe(1);
    expect(summary.successFraction).toBe(0.4);
    expect(summary.partialFailureEvidence.map(value => value.sequence)).toEqual([1, 2, 4]);
  });

  it('never overwrites an existing integrated artifact', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dec025-artifact-writer-'));
    directories.push(directory);
    const name = 'client-held-integrated-development-smoke-nominal-run-1.json';
    const path = writeIntegratedArtifact(directory, name, { first: true });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ first: true });
    expect(() => writeIntegratedArtifact(directory, name, { second: true })).toThrow(/exists|EEXIST/);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ first: true });
    expect(() => writeIntegratedArtifact(directory, '../client-held-local-resources.json', {})).toThrow('Invalid integrated artifact name');
    const preflight = writeIntegratedArtifact(directory, 'client-held-session-preflight-development-smoke-nominal-run-1.json', { preflight: true });
    expect(JSON.parse(readFileSync(preflight, 'utf8'))).toEqual({ preflight: true });
  });

  it('counts duplicate/shared connections once at their authoritative endpoint with a startup-zero baseline', async () => {
    const echo = await echoEndpoint();
    const first = await IntegratedEdgeProxy.start(0, echo.port, '127.0.0.1');
    const second = await IntegratedEdgeProxy.start(1, echo.port, '127.0.0.1');
    const clients: Socket[] = [];
    try {
      expect(first.snapshot()).toMatchObject({ baselineBytes: 0, totalBytes: 0, complete: true });
      for (const proxy of [first, second]) {
        const client = connect(Number(new URL(proxy.endpoint).port), '127.0.0.1');
        clients.push(client);
        await once(client, 'connect');
        client.write('abc');
        const [reply] = await once(client, 'data');
        expect(reply.toString()).toBe('abc');
        client.end();
        await once(client, 'close');
      }
      for (const proxy of [first, second]) {
        const snapshot = await waitForIntegratedApi(async () => proxy.snapshot(), value => value.complete, Date.now() + 1000, 1);
        expect(snapshot.totalBytes).toBe(6);
        expect(proxy.snapshot().totalBytes).toBe(6);
        expect(snapshot.connections[0]).toMatchObject({ backendConnected: true, complete: true });
        const terminal = snapshot.connections[0].closedAtMicros;
        expect(terminal).not.toBeNull();
        await proxy.stop();
        expect(proxy.snapshot().connections[0].closedAtMicros).toBe(terminal);
      }
    } finally {
      for (const client of clients) client.destroy();
      await Promise.all([first.stop(), second.stop()]);
      await closeServer(echo.server);
    }
  });

  it('polls a queued mailbox until durable sender acknowledgement', async () => {
    const states = ['queued', 'queued', 'acknowledged'];
    let calls = 0;
    const result = await waitForIntegratedApi(
      async () => ({ state: states[Math.min(calls++, states.length - 1)] }),
      response => response.state === 'acknowledged',
      Date.now() + 1000,
      1,
    );
    expect(result.state).toBe('acknowledged');
    expect(calls).toBe(3);
  });

  it('delivers backend bytes written after the client half-closes', async () => {
    const server = createServer({ allowHalfOpen: true }, socket => {
      socket.resume();
      socket.once('end', () => socket.end('reply after FIN'));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Loopback listener unavailable');
    const proxy = await IntegratedEdgeProxy.start(0, address.port, '127.0.0.1');
    const client = connect(Number(new URL(proxy.endpoint).port), '127.0.0.1');
    try {
      const received: Buffer[] = [];
      client.on('data', chunk => received.push(Buffer.from(chunk)));
      const closed = once(client, 'close');
      client.end('request');
      await closed;
      expect(Buffer.concat(received).toString()).toBe('reply after FIN');
      const snapshot = await waitForIntegratedApi(async () => proxy.snapshot(), value => value.complete, Date.now() + 1000, 1);
      expect(snapshot.connections[0]).toMatchObject({ clientBytesRead: 7, clientBytesWritten: 15 });
    } finally {
      client.destroy();
      await proxy.stop();
      await closeServer(server);
    }
  });

  it('retains failed sockets with immutable identity and complete lifecycle evidence', async () => {
    const unavailable = await echoEndpoint();
    await closeServer(unavailable.server);
    const proxy = await IntegratedEdgeProxy.start(0, unavailable.port, '127.0.0.1');
    const client = connect(Number(new URL(proxy.endpoint).port), '127.0.0.1');
    client.on('error', () => {});
    try {
      const closed = once(client, 'close');
      await once(client, 'connect');
      await closed;
      const snapshot = await waitForIntegratedApi(async () => proxy.snapshot(), value => value.complete, Date.now() + 1000, 1);
      expect(snapshot.coverageMismatches).toEqual([]);
      expect(snapshot.connections[0]).toMatchObject({
        connectionId: 1,
        backendConnected: false,
        complete: true,
      });
      expect(snapshot.connections[0].closedAtMicros).not.toBeNull();
    } finally {
      client.destroy();
      await proxy.stop();
    }
  });

  it('does not drive another requester run after a content POST already sent', () => {
    expect(contentRequestNeedsDrive({ status: 200, body: { requestId: 'creq_test' } })).toBe(false);
    expect(contentRequestNeedsDrive({ status: 503, body: { error: 'counterparty_offline' } })).toBe(true);
    expect(contentRequestNeedsDrive({ status: 200, body: {} })).toBe(true);
  });
});

it('overlaps both content sends with recipient polls and requires the owner ACK', async () => {
  const outbound = { direction: 'outbound', channelId: 'c', requestId: 'new' };
  const inbound = { ...outbound, direction: 'inbound' };
  for (const outcome of ['acknowledged', 'pending', 'late', 'recovered']) {
    const deadline = Date.now() + 1000;
    let posted = false;
    let ownerListening = false;
    let requesterListening = false;
    let receiveRequest!: () => void;
    let receiveResponse!: () => void;
    const owner = {
      async api(path: string) {
        if (path.endsWith('/grant')) {
          expect(requesterListening).toBe(true);
          receiveResponse();
        } else {
          ownerListening = true;
          await new Promise<void>(resolve => { receiveRequest = resolve; });
        }
        return { status: 200, body: [inbound] };
      },
      async request() {
        if (outcome === 'late') vi.spyOn(Date, 'now').mockReturnValueOnce(deadline + 1);
        return { grants: [{ requestId: 'new', state: outcome === 'pending' ? 'pending' : 'used' }] };
      },
    };
    const requester = {
      async api(_path: string, body?: unknown) {
        if (body) {
          expect(ownerListening).toBe(true);
          posted = true;
          receiveRequest();
          return outcome === 'recovered' ? { status: 503, body: {} } : { status: 200, body: { requestId: 'new' } };
        }
        requesterListening = true;
        await new Promise<void>(resolve => { receiveResponse = resolve; });
        return { status: 200, body: [{ ...outbound, responseReceived: true, receivedText: 'original' }] };
      },
      async request() { return { requests: posted ? [outbound] : [] }; },
    };
    const exchange = exchangeIntegratedContent(requester, owner, 'c', 'original', deadline, () => {});
    if (outcome === 'acknowledged' || outcome === 'recovered') await expect(exchange).resolves.toMatchObject({ requestId: 'new' });
    else if (outcome === 'pending') await expect(exchange).rejects.toThrow('durable acknowledgement');
    else {
      try { await expect(exchange).rejects.toThrow('private_operation_deadline'); }
      finally { vi.restoreAllMocks(); }
    }
  }
});

it('drains a pending recipient read before reporting sender failure', async () => {
  let release!: () => void;
  let entered!: () => void;
  const listening = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const requester = { request: async () => ({ requests: [] }), api: async () => { throw new Error('sender failed'); } };
  const owner = { request: requester.request, api: async () => {
    entered();
    await held;
    throw new Error('recipient stopped');
  } };
  const exchange = exchangeIntegratedContent(requester, owner, 'c', 'payload', Date.now() + 1000, () => {});
  let settled = false;
  const observed = exchange.catch(error => { settled = true; return error.message; });
  await listening;
  await new Promise(resolve => setImmediate(resolve));
  expect(settled).toBe(false);
  release();
  expect(await observed).toBe('sender failed');
});

it('refuses to start a send if the baseline read exhausted the active deadline', async () => {
  const api = vi.fn();
  const peer = { api, request: async () => {
    await new Promise(resolve => setTimeout(resolve, 10));
    return { requests: [] };
  } };
  await expect(exchangeIntegratedContent(peer, peer, 'c', 'payload', Date.now() + 1, () => {}))
    .rejects.toThrow('private_operation_deadline');
  expect(api).not.toHaveBeenCalled();
});

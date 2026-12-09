import { createServer } from 'node:https';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, afterEach, expect, it } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import { observeServerProtocol, prepareDiagnosticWire, setClientHeldDiagnosticObserver, type ClientHeldSemanticEvent } from '@resonance/core';
import { createRelayClient } from '@resonance/node';
import { ClientSocketDiagnostics, waitForDiagnosticSocketCloses } from '../../../node/src/client-held-diagnostic-socket.js';
import { observeRelaySocket } from '../../../relay/src/client-held-diagnostic-socket.js';
import { IntegratedEdgeProxy, reconcileIntegratedSemanticLedger } from '../client-held-integrated-network.js';

const receipts: unknown[] = [];
afterAll(() => {
  const output = process.env.DEC026_PREUPGRADE_LEDGER_OUTPUT;
  if (!output) return;
  const paths = ['packages/core/src/client-held-protocol-diagnostics.ts', 'packages/core/src/client-held-diagnostics.ts',
    'packages/node/src/client-held-diagnostic-socket.ts', 'packages/relay/src/client-held-diagnostic-socket.ts',
    'packages/relay/src/server.ts', 'packages/eval/src/client-held-integrated-network.ts',
    'packages/eval/src/__tests__/preupgrade-ledger.integration.test.ts'];
  writeFileSync(output, JSON.stringify({ status: 'bounded-public-ledger-control', node: process.version,
    source: paths.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })),
    physicalPacketQualification: false, historicalEvidenceReclassified: false, receipts }, null, 2) + '\n', { flag: 'wx' });
});
const digestKey = new Uint8Array(32).fill(67);
const cert = readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.crt');
const key = readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.key');
afterEach(() => setClientHeldDiagnosticObserver(undefined));

it.each(['http-refusal', 'tls-established-close', 'gated-no-http'] as const)('reconciles public proxy %s without counting DATA', async mode => {
  expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).not.toBe('0');
  const events: ClientHeldSemanticEvent[] = [], errors: unknown[] = [];
  setClientHeldDiagnosticObserver(event => events.push(event), { digestKey, onError: error => errors.push(error) });
  const server = createServer({ cert, key }, (_request, response) => { response.writeHead(403); response.end(); });
  observeServerProtocol(server, true, event => events.push(event), error => errors.push(error), digestKey);
  if (mode !== 'http-refusal') server.on('secureConnection', socket => socket.destroy());
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw Error('address');
  const proxy = await IntegratedEdgeProxy.start(0, address.port, '127.0.0.1');
  const client = mode !== 'gated-no-http' ? createRelayClient({ relayUrl: 'wss://[::1]:1', privateEntryUrls: [proxy.endpoint], fallbackUrls: [], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } }) : undefined;
  // ws's documented request hook gates HTTP only in this control; the real TLS handshake proceeds.
  const gated = mode === 'gated-no-http' ? new WebSocket(proxy.endpoint, { finishRequest: () => {} }) : undefined;
  if (gated) { new ClientSocketDiagnostics(gated, 'contact-discovery', 'discovery'); gated.on('error', () => {}); }
  try {
    if (client) await expect(client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64), itemType: 'need', k: 5, threshold: .9 })).rejects.toThrow();
    else await new Promise<void>(resolve => gated!.once('close', () => resolve()));
    client?.disconnect(); await waitForDiagnosticSocketCloses();
    await expect.poll(() => proxy.snapshot().complete).toBe(true);
    await expect.poll(() => events.filter(event => event.frameKind === 'lifecycle').length).toBe(2);
    const edges = [{ relayIndex: 0, ...proxy.snapshot() }];
    expect(edges[0].connections).toHaveLength(1); // No hypothetical destination attempt is a connection.
    const ledger = reconcileIntegratedSemanticLedger(edges, events, digestKey);
    expect(errors).toEqual([]);
    expect(ledger.failures).toEqual([]);
    expect(ledger.valid).toBe(true); expect(ledger.semanticBytes).toBe(0);
    expect(ledger.physicalBytes).toBeGreaterThan(0);
    expect(ledger.transportResidualBytes).toBe(ledger.physicalBytes);
    const states = events.filter(event => event.frameKind === 'lifecycle').map(event => event.transportLifecycle!.protocol!);
    if (mode === 'gated-no-http') {
      expect(states.every(state => state.tlsEstablished && !state.httpObserved)).toBe(true);
      expect(ledger.connections[0].preUpgradeTransport).toBe('tls-established-before-http');
    } else expect(ledger.connections[0].preUpgradeTransport).toBe(states.some(state => state.httpObserved) ? 'http-before-websocket' : 'tls-established-before-http');
    const originalClose = edges[0].connections[0].closedAtMicros;
    await proxy.stop(); expect(proxy.snapshot().connections[0].closedAtMicros).toBe(originalClose);
    const rejectedControls: Array<{ label: string; reasons: unknown[] }> = [];
    const cases: Array<[string, typeof edges, ClientHeldSemanticEvent[]]> = [];
    const clone = () => ({ edges: structuredClone(edges), events: structuredClone(events) });
    let changed = clone(); changed.events = changed.events.filter(event => event.observerRole !== 'relay-inbound'); cases.push(['missing independent endpoint', changed.edges, changed.events]);
    changed = clone(); changed.events.find(event => event.frameKind === 'lifecycle' && event.observerRole === 'desktop-client')!.transportLifecycle!.protocol!.webSocketEstablished = true; cases.push(['accepted websocket', changed.edges, changed.events]);
    changed = clone(); changed.events.find(event => event.frameKind === 'lifecycle' && event.observerRole === 'desktop-client')!.transportLifecycle!.wire!.received.messages = 1; cases.push(['lost DATA occurrence', changed.edges, changed.events]);
    changed = clone(); changed.edges[0].connections[0].protocolLifetimes!.back.closedMicros = null; cases.push(['missing actual backend close', changed.edges, changed.events]);
    changed = clone(); changed.edges[0].connections[0].protocolLifetimes!.front.connectedMicros = changed.edges[0].connections[0].protocolLifetimes!.front.closedMicros! + 1; cases.push(['regressed monotonic bound', changed.edges, changed.events]);
    changed = clone(); changed.edges[0].connections[0].relayTuple = changed.edges[0].connections[0].clientTuple; cases.push(['aliased front/back tuple', changed.edges, changed.events]);
    changed = clone(); changed.edges[0].connections.push({ ...structuredClone(changed.edges[0].connections[0]), connectionId: 99 }); cases.push(['ambiguous reused tuple lifetime', changed.edges, changed.events]);
    changed = clone(); const bad = changed.events.find(event => event.observerRole === 'relay-inbound')!; bad.socket.remotePort++; cases.push(['altered endpoint tuple', changed.edges, changed.events]);
    changed = clone(); const raw = structuredClone(changed.events.find(event => event.observerRole === 'relay-inbound')!); raw.sequence++; raw.frameKind = 'raw'; raw.frameBytes = 1; raw.transportLifecycle = undefined; changed.events.push(raw); cases.push(['contradictory raw DATA', changed.edges, changed.events]);
    changed = clone(); changed.events.find(event => event.frameKind === 'lifecycle' && event.observerRole === 'desktop-client')!.transportLifecycle!.protocol!.httpObserved = true;
    changed.events.find(event => event.observerRole === 'relay-inbound')!.transportLifecycle!.protocol!.httpObserved = false;
    cases.push(['impossible client HTTP without endpoint HTTP', changed.edges, changed.events]);
    changed = clone(); changed.edges[0].coverageMismatches.push({ reason: 'control_unobserved_bytes' } as never); cases.push(['physical coverage failure retained', changed.edges, changed.events]);
    for (const [label, selectedEdges, selectedEvents] of cases) {
      const rejected = reconcileIntegratedSemanticLedger(selectedEdges, selectedEvents, digestKey);
      expect(rejected.valid, label).toBe(false); expect(rejected.semanticBytes, label).toBeNull();
      rejectedControls.push({ label, reasons: [...new Set(rejected.failures.map(failure => failure.reason))] });
    }
    receipts.push({ mode, connections: edges[0].connections.length, ledgerValid: ledger.valid, physicalSocketBytes: ledger.physicalBytes, semanticDataBytes: ledger.semanticBytes, unallocatedTransportBytes: ledger.transportResidualBytes, protocolClass: ledger.connections[0].preUpgradeTransport, independentHttpObserved: states.map(state => state.httpObserved), actualPrivateClient: !!client, observerErrors: errors.length, missingSemanticEvents: ledger.failures.filter(failure => failure.reason === 'missing_semantic_events').length, rejectedControls });
  } finally { client?.disconnect(); gated?.terminate(); await proxy.stop(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

it.each(['data', 'no-data'] as const)('actual accepted WSS closed at handshake boundary (%s) cannot become pre-upgrade evidence', async mode => {
  const events: ClientHeldSemanticEvent[] = [];
  setClientHeldDiagnosticObserver(event => events.push(event), { digestKey });
  const server = createServer({ cert, key });
  const endpoint = observeServerProtocol(server, true, event => events.push(event), undefined, digestKey);
  const wss = new WebSocketServer({ server,
    WebSocket: class extends WebSocket { constructor(a: any, p?: any, o?: any) { super(a, p, o); prepareDiagnosticWire(this); } } as typeof WebSocket });
  wss.on('connection', (ws, request) => {
    endpoint.upgraded(request.socket);
    observeRelaySocket(ws, request.socket, event => { if (event.frameKind !== 'raw') events.push(event); });
    if (mode === 'data') ws.send('omitted DATA');
    ws.close();
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw Error('address');
  const proxy = await IntegratedEdgeProxy.start(0, address.port, '127.0.0.1');
  const client = new WebSocket(proxy.endpoint);
  new ClientSocketDiagnostics(client, 'contact-discovery', 'discovery');
  try {
    await once(client, 'close'); await waitForDiagnosticSocketCloses();
    await expect.poll(() => proxy.snapshot().complete).toBe(true);
    const ledger = reconcileIntegratedSemanticLedger([{ relayIndex: 0, ...proxy.snapshot() }], events, digestKey);
    expect(ledger.valid).toBe(false);
    expect(ledger.failures.some(failure => failure.reason === 'missing_semantic_events')).toBe(true);
    expect(events.find(event => event.frameKind === 'lifecycle' && event.observerRole === 'desktop-client')!.transportLifecycle!.wire!.received.messages).toBe(mode === 'data' ? 1 : 0);
    expect(ledger.connections.every(connection => connection.preUpgradeTransport === null)).toBe(true);
    receipts.push({ mode: `accepted-wss-${mode}`, ledgerValid: ledger.valid, preUpgradeClassification: null, reasons: [...new Set(ledger.failures.map(failure => failure.reason))] });
  } finally { client.terminate(); await proxy.stop(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

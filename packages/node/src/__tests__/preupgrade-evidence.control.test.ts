import { createServer as httpsServer } from 'node:https';
import { get as httpGet } from 'node:http';
import { createServer as httpServer } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelayServer } from '@resonance/relay';
import { once } from 'node:events';
import type { ConnectionOptions } from 'node:tls';
import WebSocket, { WebSocketServer } from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import { classifyPreUpgrade, selectUniqueProtocolEvidence, observeServerProtocol, prepareDiagnosticWire, setClientHeldDiagnosticObserver,
  type ClientHeldSemanticEvent } from '@resonance/core';
import { ClientSocketDiagnostics } from '../client-held-diagnostic-socket.js';

// Suppress the relay's ordinary identity/address startup log in this sanitized control.
vi.mock('../../../relay/src/logger.js', () => ({ log: () => {}, diagnosticLogStatus: () => null }));

const cert = readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.crt');
const key = readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.key');
const delay = () => new Promise(resolve => setTimeout(resolve, 30));
afterEach(() => setClientHeldDiagnosticObserver(undefined));

it.each(['http-refusal', 'rejected-upgrade', 'abort-tls', 'upgraded-missing-data'] as const)('independent endpoint evidence: %s', async mode => {
  const events: ClientHeldSemanticEvent[] = [], errors: unknown[] = [];
  setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(39), onError: e => errors.push(e) });
  const server = httpsServer({ cert, key }, (_request, response) => { response.writeHead(403); response.end(); });
  // Abort an actual configured TLS endpoint before its handshake can complete.
  if (mode === 'abort-tls') server.on('connection', socket => setImmediate(() => socket.destroy()));
  if (mode === 'rejected-upgrade') server.on('upgrade', (_request, socket) => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'));
  const endpoint = observeServerProtocol(server as any, true, event => events.push(event), e => errors.push(e));
  const wss = mode === 'upgraded-missing-data' ? new WebSocketServer({ server: server as any,
    WebSocket: class extends WebSocket { constructor(a: any, p?: any, o?: any) { super(a, p, o); prepareDiagnosticWire(this); } } as typeof WebSocket }) : undefined;
  wss?.on('connection', (ws, request) => { endpoint.upgraded(request.socket); ws.send('actual DATA deliberately absent from semantic observer'); ws.close(); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw Error('address');
  const options: WebSocket.ClientOptions & ConnectionOptions = { ca: readFileSync('packages/relay/src/__tests__/fixtures/tls/test-ca.crt'), servername: 'localhost' };
  const client = new WebSocket(`wss://127.0.0.1:${address.port}`, options);
  new ClientSocketDiagnostics(client, 'contact-discovery', 'discovery');
  client.on('error', () => {});
  const closed = new Promise<void>(resolve => client.once('close', () => resolve()));
  await closed; await delay();
  await new Promise<void>(resolve => server.close(() => resolve()));
  expect(errors).toEqual([]);
  const desktop = events.find(event => event.observerRole === 'desktop-client' && event.frameKind === 'lifecycle')!;
  expect(desktop.socket.localPort).toBeGreaterThan(0);
  expect(desktop.transportLifecycle!.protocol!.closedAtMicros).not.toBeNull();
  const relay = events.find(event => event.observerId.startsWith('relay-protocol-'));
  if (mode === 'upgraded-missing-data') {
    expect(relay).toBeUndefined();
    expect(desktop.transportLifecycle!.protocol!.webSocketEstablished).toBe(true);
    expect(desktop.transportLifecycle!.wire!.received.messages).toBe(1);
    expect(events.filter(event => event.frameKind === 'raw')).toHaveLength(0);
    const forgedRelay = { ...desktop.transportLifecycle!.protocol!, source: 'relay-http-server' as const };
    expect(classifyPreUpgrade(desktop.transportLifecycle!.protocol!, forgedRelay)).toBeUndefined();
  } else {
    expect(relay).toBeDefined();
    const proof = desktop.transportLifecycle!.protocol!;
    const reused = { ...desktop, observerId: 'distinct-incarnation', transportLifecycle: {
      ...desktop.transportLifecycle!, protocol: { ...proof, startedAtMicros: proof.closedAtMicros! + 1,
        closedAtMicros: proof.closedAtMicros! + 100 } } };
    expect(selectUniqueProtocolEvidence([desktop, reused], desktop.socket,
      { earliest: proof.startedAtMicros, latest: proof.closedAtMicros! })).toBe(desktop);
    expect(selectUniqueProtocolEvidence([desktop, reused], desktop.socket,
      { earliest: proof.startedAtMicros, latest: proof.closedAtMicros! + 100 })).toBeUndefined();
    expect(selectUniqueProtocolEvidence([], desktop.socket,
      { earliest: proof.startedAtMicros, latest: proof.closedAtMicros! })).toBeUndefined();
    if (mode !== 'abort-tls') expect(proof.tlsAuthorized).toBe(true);
    expect(desktop.socket.localPort).toBe(relay!.socket.remotePort);
    expect(desktop.socket.remotePort).toBe(relay!.socket.localPort);
    expect(classifyPreUpgrade(desktop.transportLifecycle!.protocol!, relay!.transportLifecycle!.protocol!))
      .toBe(mode === 'abort-tls' ? 'tls-before-http' : 'http-before-websocket');
    expect(desktop.transportLifecycle!.wire!.valid).toBe(false); // no relaxation of the DATA oracle
  }
});

it('plain direct HTTP is not evidence of failed WSS', async () => {
  const events: ClientHeldSemanticEvent[] = [];
  const server = httpServer((_request, response) => response.end('ok'));
  observeServerProtocol(server, false, event => events.push(event), undefined, new Uint8Array(32).fill(39));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address(); if (!address || typeof address === 'string') throw Error('address');
  await new Promise<void>((resolve, reject) => httpGet(`http://127.0.0.1:${address.port}`, { agent: false }, response => {
    response.resume(); response.on('end', resolve);
  }).on('error', reject));
  await delay(); await new Promise<void>(resolve => server.close(() => resolve()));
  expect(events).toHaveLength(1);
  const proof = events[0].transportLifecycle!.protocol!;
  expect(proof.httpObserved).toBe(true); expect(proof.transport).toBe('plain');
  expect(classifyPreUpgrade({ ...proof, source: 'client-http-request' }, proof)).toBeUndefined();
});

it('actual relay records a client-aborted TLS connection before WebSocket upgrade', async () => {
  const events: ClientHeldSemanticEvent[] = [], errors: unknown[] = [];
  setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(39), onError: e => errors.push(e) });
  const directory = mkdtempSync(join(tmpdir(), 'dec026-preupgrade-'));
  const relay = createRelayServer({ host: '127.0.0.1', port: 0, persistDir: directory,
    identityPassphrase: 'local diagnostic fixture', tls: { cert, key },
    diagnosticObserver: event => events.push(event), diagnosticObserverError: e => errors.push(e) });
  let client: WebSocket | undefined;
  try {
    await relay.start();
    const options: WebSocket.ClientOptions & ConnectionOptions = {
      ca: readFileSync('packages/relay/src/__tests__/fixtures/tls/test-ca.crt'), servername: 'localhost' };
    client = new WebSocket(`wss://127.0.0.1:${relay.getListeningPort()}`, options);
    new ClientSocketDiagnostics(client, 'contact-discovery', 'discovery');
    client.on('error', () => {});
    const closed = new Promise<void>(resolve => client!.once('close', () => resolve()));
    (client as any)._req.once('socket', (socket: any) => socket.once('connect', () => client!.terminate()));
    await closed;
    await expect.poll(() => events.filter(event => event.frameKind === 'lifecycle').length).toBe(2);
    expect(errors).toEqual([]);
    const desktop = events.find(event => event.observerRole === 'desktop-client' && event.frameKind === 'lifecycle')!;
    const endpoint = events.find(event => event.observerRole === 'relay-inbound')!;
    expect(desktop.socket.localPort).toBe(endpoint.socket.remotePort);
    expect(classifyPreUpgrade(desktop.transportLifecycle!.protocol!, endpoint.transportLifecycle!.protocol!)).toBe('tls-before-http');
  } finally {
    client?.terminate(); await relay.stop({ graceful: false }); rmSync(directory, { recursive: true, force: true });
  }
});

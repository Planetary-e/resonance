import type { ClientRequest, Server as HttpServer } from 'node:http';
import type { Socket } from 'node:net';
import type { TLSSocket } from 'node:tls';
import {
  diagnosticDigest, semanticCosts, type ClientHeldDiagnosticObserver, type ClientHeldSemanticEvent,
  type DiagnosticProtocolState, type DiagnosticSocketTuple,
} from './client-held-diagnostics.js';

const monotonicMicros = () => Number(process.hrtime.bigint() / 1000n);
const micros = () => Math.floor((performance.timeOrigin + performance.now()) * 1000);
const tuple = (s: Socket): DiagnosticSocketTuple => ({ localAddress: s.localAddress ?? '', localPort: s.localPort ?? 0,
  remoteAddress: s.remoteAddress ?? '', remotePort: s.remotePort ?? 0 });
let sequence = 0;
function state(source: DiagnosticProtocolState['source'], tls: boolean): DiagnosticProtocolState {
  return { source, monotonicClock: 'node-hrtime-same-host', monotonicStartedMicros: monotonicMicros(),
    monotonicConnectedMicros: null, monotonicClosedMicros: null, transport: tls ? 'tls' : 'plain', startedAtMicros: micros(), closedAtMicros: null,
    tcpConnected: false, tlsEstablished: false, tlsAuthorized: null, httpObserved: false, upgradeObserved: false,
    webSocketEstablished: false, valid: true };
}

/** Observes the actual ws-created HTTP request, without initiating or modifying traffic. */
export function observeClientProtocol(ws: any, assigned: (socket: Socket, socketTuple: DiagnosticSocketTuple) => void): () => DiagnosticProtocolState {
  const request = ws._req as ClientRequest | undefined;
  const result = state('client-http-request', false);
  if (!request) result.valid = false;
  let captured: Socket | undefined;
  const capture = (socket: Socket) => {
    if (captured && captured !== socket) { result.valid = false; return; }
    if (captured) return;
    captured = socket;
    result.transport = (socket as TLSSocket).encrypted ? 'tls' : 'plain';
    const connected = () => { result.tcpConnected = true; result.monotonicConnectedMicros = monotonicMicros(); assigned(socket, tuple(socket)); };
    if (!socket.connecting && socket.remotePort) connected();
    else socket.once('connect', connected);
    socket.once('secureConnect', () => { result.tlsEstablished = true; result.tlsAuthorized = (socket as TLSSocket).authorized === true; });
    socket.prependOnceListener('close', () => { result.closedAtMicros = micros(); result.monotonicClosedMicros = monotonicMicros(); });
  };
  request?.once('socket', capture);
  if (request?.socket) capture(request.socket);
  request?.once('response', () => { result.httpObserved = true; });
  request?.once('upgrade', () => { result.httpObserved = true; result.upgradeObserved = true; });
  ws.once('open', () => { result.webSocketEstablished = true; });
  return () => ({ ...result });
}

/** Process-local link to the original accepted socket, never a peer identifier. */
export interface LinkedServerProtocolEvidence {
  snapshot(): DiagnosticProtocolState;
  afterClosed(callback: () => void): void;
}

/** Independent endpoint evidence. Raw accepted connection identity, not tuple equality, binds TLS/HTTP events. */
export function observeServerProtocol(server: HttpServer, tls: boolean, observer: ClientHeldDiagnosticObserver | undefined,
  onError?: (error: unknown) => void, digestKey?: Uint8Array): { upgraded(socket: Socket): void; linked(socket: Socket): LinkedServerProtocolEvidence | undefined } {
  type Record = { state: DiagnosticProtocolState; socket: Socket; tuple: DiagnosticSocketTuple; id: string; closedCallbacks: Set<() => void> };
  const records = new WeakMap<Socket, Record>();
  let identityValid = true;
  const find = (socket: Socket): Record | undefined => records.get(socket)
    ?? records.get((socket as Socket & { _parent?: Socket })._parent!);
  if (!observer) return { upgraded() {}, linked() { return undefined; } };
  server.on('connection', (socket: Socket) => {
    const record = { state: state('relay-http-server', tls), socket, tuple: tuple(socket), id: `relay-protocol-${process.pid}-${++sequence}`, closedCallbacks: new Set<() => void>() };
    record.state.tcpConnected = true; record.state.monotonicConnectedMicros = monotonicMicros();
    records.set(socket, record);
    socket.once('close', () => {
      record.state.closedAtMicros = micros(); record.state.monotonicClosedMicros = monotonicMicros();
      record.state.valid &&= identityValid;
      for (const callback of record.closedCallbacks) {
        try { callback(); } catch (error) { try { onError?.(error); } catch {} }
      }
      record.closedCallbacks.clear();
      // Accepted WebSockets retain their ordinary DATA/lifecycle oracle. Never replace missing DATA with this record.
      if (record.state.webSocketEstablished) return;
      try {
        observer({ schemaVersion: 1, frameKind: 'lifecycle', observerId: record.id, observerRole: 'relay-inbound', sequence: 1,
          observedAtMicros: record.state.closedAtMicros, operationKind: 'control',
          exchangeDigest: diagnosticDigest(record.id, digestKey), frameDigest: diagnosticDigest(`${record.id}:protocol`, digestKey),
          phase: 'shutdown', destinationDigest: null, outcome: 'received', trafficClass: 'cold', direction: 'local_only',
          socket: record.tuple, frameBytes: 0, costs: semanticCosts({ raw: new Uint8Array(), direction: 'local_only' }),
          transportLifecycle: { protocol: { ...record.state }, byteBoundary: 'socket-stream', upgradeBytes: null,
            openBytes: null, closeBytes: socket.bytesRead + socket.bytesWritten, frames: 0 } });
      } catch (error) { try { onError?.(error); } catch {} }
    });
  });
  server.on('secureConnection', (socket: TLSSocket) => {
    const record = find(socket);
    if (!record) { identityValid = false; try { onError?.(new Error('Diagnostic TLS connection identity unavailable')); } catch {} return; }
    records.set(socket, record); record.state.tlsEstablished = true;
  });
  server.on('request', request => { const record = find(request.socket); if (record) record.state.httpObserved = true; });
  // A new 'upgrade' listener would itself change Node's no-listener HTTP behavior.
  // Observe emission while preserving the original listener set and return value.
  const emit = server.emit;
  server.emit = function (this: HttpServer, event: string | symbol, ...args: any[]): boolean {
    if (event === 'upgrade') {
      const record = find(args[1] as Socket);
      if (record) { record.state.httpObserved = true; record.state.upgradeObserved = true; }
    }
    return Reflect.apply(emit, this, [event, ...args]);
  } as typeof server.emit;
  return { linked(socket) {
    const record = find(socket);
    if (!record) return undefined;
    return {
      snapshot: () => ({ ...record.state, valid: record.state.valid && identityValid }),
      afterClosed(callback) {
        if (record.state.monotonicClosedMicros !== null) callback();
        else {
          // One lifecycle collector per accepted WebSocket. A duplicate consumer
          // cannot silently create an unbounded per-socket callback collection.
          if (record.closedCallbacks.size) throw new Error('Diagnostic duplicate linked close consumer');
          record.closedCallbacks.add(callback);
        }
      },
    };
  }, upgraded(socket) {
    const record = find(socket);
    if (record) record.state.webSocketEstablished = true;
    else { identityValid = false; try { onError?.(new Error('Diagnostic accepted WebSocket identity unavailable')); } catch {} }
  } };
}

/** Only protocol classification; callers must separately prove unique tuple/time joins at both endpoints. */
export function classifyPreUpgrade(client: DiagnosticProtocolState, relay: DiagnosticProtocolState): 'tls-before-http' | 'tls-established-before-http' | 'http-before-websocket' | undefined {
  if (!client.valid || !relay.valid || client.source !== 'client-http-request' || relay.source !== 'relay-http-server'
    || client.transport !== 'tls' || relay.transport !== 'tls' || !client.tcpConnected || !relay.tcpConnected
    || client.closedAtMicros === null || relay.closedAtMicros === null
    || client.webSocketEstablished || relay.webSocketEstablished || client.upgradeObserved
    || client.httpObserved && !relay.httpObserved) return;
  return !client.tlsEstablished && !relay.tlsEstablished && !client.httpObserved && !relay.httpObserved
    ? 'tls-before-http' : client.tlsEstablished && client.tlsAuthorized === true && relay.tlsEstablished
      ? client.httpObserved || relay.httpObserved ? 'http-before-websocket' : 'tls-established-before-http' : undefined;
}

/** Endpoint-local selector. The caller supplies an independently measured same-clock close bracket.
 * Tuple equality alone, a reused tuple with two candidates, or absence of events proves nothing.
 * This does not establish a cross-proxy endpoint pairing or complete physical coverage.
 */
export function selectUniqueProtocolEvidence(events: readonly ClientHeldSemanticEvent[], socket: DiagnosticSocketTuple,
  closeBracket: { earliest: number; latest: number }): ClientHeldSemanticEvent | undefined {
  if (!Number.isSafeInteger(closeBracket.earliest) || !Number.isSafeInteger(closeBracket.latest)
    || closeBracket.earliest > closeBracket.latest) return;
  const candidates = events.filter(event => {
    const protocol = event.transportLifecycle?.protocol;
    return event.frameKind === 'lifecycle' && protocol?.valid && protocol.closedAtMicros !== null
      && protocol.closedAtMicros >= protocol.startedAtMicros
      && protocol.closedAtMicros >= closeBracket.earliest && protocol.closedAtMicros <= closeBracket.latest
      && event.socket.localAddress === socket.localAddress && event.socket.localPort === socket.localPort
      && event.socket.remoteAddress === socket.remoteAddress && event.socket.remotePort === socket.remotePort;
  });
  return candidates.length === 1 ? candidates[0] : undefined;
}

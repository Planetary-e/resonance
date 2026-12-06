import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import type { Socket } from 'node:net';
import { expect, it } from 'vitest';
import { DiagnosticWireParser, observeServerProtocol, type ClientHeldSemanticEvent } from '@resonance/core';
import { observeRelaySocket } from '../../../relay/src/client-held-diagnostic-socket.js';

// Pure event/counter controls. No listener, socket, TLS request or workload is created.
const key = new Uint8Array(32).fill(91);
function fixture(observer: ((event: ClientHeldSemanticEvent) => void) | undefined, errors: unknown[] = []) {
  const server = new EventEmitter() as Server;
  const raw = Object.assign(new EventEmitter(), { localAddress: '127.0.0.1', localPort: 10000,
    remoteAddress: '127.0.0.1', remotePort: 10001, bytesRead: 283, bytesWritten: 0 });
  const tls = Object.assign(new EventEmitter(), { _parent: raw, encrypted: true,
    localAddress: '127.0.0.1', localPort: 10000, remoteAddress: '127.0.0.1', remotePort: 10001,
    bytesRead: 283, bytesWritten: 0, destroyed: true });
  const endpoint = observeServerProtocol(server, true, observer, error => errors.push(error), key);
  return { server, raw, tls, endpoint };
}

it('links the original accepted socket through its TLS wrapper and waits its actual close', async () => {
  const events: ClientHeldSemanticEvent[] = [], errors: unknown[] = [];
  const { server, raw, tls, endpoint } = fixture(event => events.push(event), errors);
  server.emit('connection', raw);
  server.emit('secureConnection', tls);
  server.emit('upgrade', {}, tls);
  endpoint.upgraded(tls as unknown as Socket);
  const linked = endpoint.linked(tls as unknown as Socket)!;
  expect(linked.snapshot()).toMatchObject({ source: 'relay-http-server', valid: true,
    tcpConnected: true, tlsEstablished: true, httpObserved: true, upgradeObserved: true,
    webSocketEstablished: true, closedAtMicros: null, monotonicClosedMicros: null });
  const ws = Object.assign(new EventEmitter(), { send: () => undefined, _isServer: true });
  observeRelaySocket(ws as any, tls as unknown as Socket, event => events.push(event), false,
    error => errors.push(error), key, linked);
  ws.emit('close', 1006);
  await Promise.resolve();
  expect(events).toHaveLength(0);
  // Closing the wrapper cannot fabricate closure of the linked original socket.
  tls.emit('close');
  expect(events).toHaveLength(0);
  raw.emit('close');
  expect(events).toHaveLength(1);
  const protocol = events[0].transportLifecycle!.protocol!;
  expect(protocol).toMatchObject({ tcpConnected: true, tlsEstablished: true,
    upgradeObserved: true, webSocketEstablished: true, valid: true });
  expect(protocol.monotonicClosedMicros!).toBeGreaterThanOrEqual(protocol.monotonicConnectedMicros!);
  expect(protocol.closedAtMicros!).toBeGreaterThanOrEqual(protocol.startedAtMicros);
  expect(events[0].transportLifecycle!.wire!.valid).toBe(false); // Mock is not a WS wire oracle.
  let after = 0;
  linked.afterClosed(() => { after++; });
  expect(after).toBe(1);
  expect(errors).toEqual([]);
});

it('does no protocol instrumentation without an observer', () => {
  const { server, endpoint, raw } = fixture(undefined);
  expect(server.eventNames()).toEqual([]);
  expect(endpoint.linked(raw as unknown as Socket)).toBeUndefined();
  endpoint.upgraded(raw as unknown as Socket);
  expect(server.eventNames()).toEqual([]);
});

it('does not link a socket by tuple equality and invalidates a missing TLS identity', () => {
  const errors: unknown[] = [];
  const { server, raw, endpoint } = fixture(() => {}, errors);
  server.emit('connection', raw);
  const impostor = Object.assign(new EventEmitter(), { localAddress: '127.0.0.1', localPort: 10000,
    remoteAddress: '127.0.0.1', remotePort: 10001 });
  expect(endpoint.linked(impostor as unknown as Socket)).toBeUndefined();
  server.emit('secureConnection', impostor);
  expect(endpoint.linked(raw as unknown as Socket)!.snapshot().valid).toBe(false);
  expect(errors).toHaveLength(1);
});

it('bounds close consumers and isolates a failing callback from the real close event', () => {
  const errors: unknown[] = [];
  const { server, raw, endpoint } = fixture(() => {}, errors);
  server.emit('connection', raw);
  const linked = endpoint.linked(raw as unknown as Socket)!;
  linked.afterClosed(() => { throw new Error('test callback'); });
  expect(() => linked.afterClosed(() => {})).toThrow('duplicate linked close consumer');
  let ordinaryClose = 0;
  raw.once('close', () => { ordinaryClose++; });
  expect(() => raw.emit('close')).not.toThrow();
  expect(ordinaryClose).toBe(1);
  expect(errors).toHaveLength(1);
});

it.each([
  ['partial-header', [0x81]],
  ['partial-payload', [0x81, 2, 1]],
  ['unfinished-fragment', [0x01, 1, 1]],
] as const)('rejects zero-complete-message %s as positive empty wire evidence', (_name, bytes) => {
  const parser = new DiagnosticWireParser(false, key);
  parser.feed(new Uint8Array(bytes));
  expect(parser.summary.messages).toBe(0);
  expect(parser.finish()).toBe(false);
});

it('distinguishes a complete empty DATA message from no DATA', () => {
  const parser = new DiagnosticWireParser(false, key);
  parser.feed(new Uint8Array([0x81, 0]));
  expect(parser.finish()).toBe(true);
  expect(parser.summary.messages).toBe(1);
  expect(parser.summary.payloadBytes).toBe(0);
  expect(parser.summary.digest).not.toBe('');
});

import WebSocket, { WebSocketServer } from 'ws';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareDiagnosticWire, setClientHeldDiagnosticObserver, type ClientHeldSemanticEvent } from '@resonance/core';
import { ClientSocketDiagnostics, waitForDiagnosticSocketCloses } from '../client-held-diagnostic-socket.js';
import { observeRelaySocket } from '../../../relay/src/client-held-diagnostic-socket.js';
afterEach(() => setClientHeldDiagnosticObserver(undefined));
describe('real DATA and control occurrence evidence', () => {
  it.each(['client', 'peer'] as const)('counts actual graceful/repeated close and auto-pong frames (%s initiated)', async initiator => {
    const events: ClientHeldSemanticEvent[] = [];
    const errors: unknown[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(44), onError: error => errors.push(error) });
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1', perMessageDeflate: false,
      WebSocket: class extends WebSocket { constructor(address: any, protocols?: any, options?: any) { super(address, protocols, options); prepareDiagnosticWire(this); } } as typeof WebSocket });
    await once(server, 'listening');
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('Expected TCP address');
    let peer: WebSocket | undefined;
    server.on('connection', socket => {
      peer = socket;
      observeRelaySocket(socket, (socket as any)._socket, event => events.push(event));
      socket.on('message', () => {
        socket.send('world');
        if (initiator === 'peer') { socket.close(1000, 'done'); socket.close(1000, 'repeated'); }
      });
    });
    const client = new WebSocket(`ws://127.0.0.1:${address.port}`, { perMessageDeflate: false });
    const diagnostic = new ClientSocketDiagnostics(client, 'application-request', 'publish', 'close-case');
    const closed = once(client, 'close');
    client.on('message', data => {
      diagnostic.received(data.toString());
      if (initiator === 'client') { client.close(1000, 'done'); client.close(1000, 'repeated'); }
    });
    await once(client, 'open');
    const pong = once(client, 'pong'); client.ping('probe'); await pong;
    diagnostic.sent('hello'); client.send('hello');
    await closed;
    if (peer?.readyState !== WebSocket.CLOSED) await once(peer!, 'close');
    await new Promise<void>(resolve => server.close(() => resolve()));
    expect(errors).toEqual([]);
    const lifecycles = events.filter(event => event.frameKind === 'lifecycle');
    expect(lifecycles).toHaveLength(2);
    for (const event of lifecycles) {
      expect(event.transportLifecycle!.wire!.valid).toBe(true);
      expect(event.transportLifecycle!.wire!.sent.messages).toBe(1);
      expect(event.transportLifecycle!.wire!.received.messages).toBe(1);
      expect(event.transportLifecycle!.wire!.sent.controls).toBe(2);
      expect(event.transportLifecycle!.wire!.received.controls).toBe(2);
      expect(event.transportLifecycle!.frames).toBe(2);
    }
  });

});

it('waits for the observed close and reports a still-open socket at the deadline', async () => {
  setClientHeldDiagnosticObserver(() => {}, { digestKey: new Uint8Array(32).fill(25) });
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address');
  const client = new WebSocket(`ws://127.0.0.1:${address.port}`);
  new ClientSocketDiagnostics(client, 'private-entry-request');
  await once(client, 'open');
  try {
    expect(await waitForDiagnosticSocketCloses(5)).toEqual({ started: 1, remaining: 1 });
    const closing = waitForDiagnosticSocketCloses();
    client.terminate();
    expect(await closing).toEqual({ started: 1, remaining: 0 });
  } finally { client.terminate(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

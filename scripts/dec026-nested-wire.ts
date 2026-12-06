/** Packet contents stay local. Transport a single prevalidated canonical envelope per fresh TLS pair. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';
import { createRelayTestEndpoints } from '../packages/relay/src/__tests__/fixtures/relay-test-endpoint.js';

const tlsFixture = 'packages/relay/src/__tests__/fixtures/tls/';
const creds = {
  key: readFileSync(tlsFixture + 'localhost.key'),
  cert: readFileSync(tlsFixture + 'localhost.crt'),
};
const ca = readFileSync(tlsFixture + 'test-ca.crt');

export async function transmitEnvelope(entry: Buffer, forward: Buffer, reply: Buffer, binary: boolean) {
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
  const timeout = AbortSignal.timeout(10_000);
  const endpoints = await createRelayTestEndpoints(2);
  const servers = endpoints.map(() => createServer(creds));
  const listeners = servers.map(server => new WebSocketServer({ server, perMessageDeflate: false, maxPayload: 512 * 1024 }));
  const sockets = new Set<WebSocket>();
  const frames: number[] = [];
  try {
    const hops = [];
    for (const [i, server] of servers.entries()) {
      const listening = once(server, 'listening', { signal: timeout });
      server.listen(0, '127.0.0.1');
      await listening;
      endpoints[i].forwardTo((server.address() as AddressInfo).port);
      const accepted = once(listeners[i], 'connection', { signal: timeout });
      const client = new WebSocket('wss://127.0.0.1:' + endpoints[i].port, {
        ca, agent: false, rejectUnauthorized: true, perMessageDeflate: false, maxPayload: 512 * 1024,
      });
      sockets.add(client);
      const [[peer]] = await Promise.all([accepted, once(client, 'open', { signal: timeout })]);
      sockets.add(peer);
      hops.push({ client, peer: peer as WebSocket });
    }
    const transfer = async (send: WebSocket, receive: WebSocket, bytes: Buffer) => {
      const observed = once(receive, 'message', { signal: timeout });
      send.send(bytes, { binary });
      const [data, isBinary] = await observed;
      assert.equal(isBinary, binary);
      const received = Buffer.from(data);
      assert.ok(received.equals(bytes), 'exact received wire frame');
      frames.push(received.length);
      return received;
    };
    await transfer(hops[0].client, hops[0].peer, entry);
    await transfer(hops[1].client, hops[1].peer, forward);
    const returned = await transfer(hops[1].peer, hops[1].client, reply);
    await transfer(hops[0].peer, hops[0].client, returned);
    const closed = Promise.all([...sockets].map(ws => once(ws, 'close', { signal: timeout })));
    for (const hop of hops) hop.client.close();
    await closed;
  } finally {
    for (const ws of sockets) if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
    await Promise.all(endpoints.map(endpoint => endpoint.close()));
    await Promise.all(listeners.map(listener => new Promise<void>(resolve => listener.close(() => resolve()))));
    await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))));
  }
  const hops = endpoints.map(endpoint => endpoint.traffic());
  assert.ok(hops.every(hop => hop.connections === 1));
  assert.equal(frames.length, 4);
  const data = frames.reduce((sum, length) => sum + length, 0);
  const stream = hops.reduce((sum, hop) => sum + hop.clientToServerBytes + hop.serverToClientBytes, 0);
  assert.ok(stream > data);
  return { frames, data, stream, residual: stream - data, hops };
}

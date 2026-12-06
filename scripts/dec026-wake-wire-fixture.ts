// Single-host transport control. Scoped admission and durable delivery run in the calling fixture.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';

type Result = { resolve: (ok: boolean) => void; reject: (error: Error) => void };

export async function openFixtureWakeWire() {
  const path = 'packages/relay/src/__tests__/fixtures/tls/';
  const server = createServer({ cert: readFileSync(path + 'localhost.crt'), key: readFileSync(path + 'localhost.key') });
  const wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: 8192 });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  const port = (server.address() as AddressInfo).port;
  const links = new Map<number, { client: WebSocket; peer: WebSocket; waiting?: Result }>();
  const retired: Promise<unknown>[] = [];
  const counts = { clientInitiatedConnections: 0, serverPushFrames: 0, clientReceivedFrames: 0,
    clientApplicationFrames: 0, serverPushPayloadBytes: 0, peakOpenScopes: 0 };

  function disconnect(front: number) {
    const link = links.get(front);
    if (!link) return;
    links.delete(front);
    link.waiting?.reject(new Error('Fixture wake link disconnected'));
    for (const socket of [link.client, link.peer]) {
      if (socket.readyState === WebSocket.CLOSED) continue;
      retired.push(once(socket, 'close'));
      socket.terminate();
    }
  }

  return {
    counts,
    disconnect,
    reset() { for (const front of [...links.keys()]) disconnect(front); },
    async bind(front: number, receive: (raw: string) => Promise<boolean>) {
      disconnect(front);
      // The fixture driver serializes scope registration. Each scope has a
      // separate outbound connection; demultiplexing by account is untested.
      const timeout = { signal: AbortSignal.timeout(10_000) };
      const peerReady = once(wss, 'connection', timeout);
      const client = new WebSocket('wss://127.0.0.1:' + port, {
        ca: readFileSync(path + 'test-ca.crt'),
        rejectUnauthorized: true, perMessageDeflate: false, handshakeTimeout: 5_000, maxPayload: 8192,
      });
      const [[peer]] = await Promise.all([peerReady, once(client, 'open', timeout)]).catch(error => {
        client.terminate();
        throw error;
      });
      const link = { client, peer: peer as WebSocket, waiting: undefined as Result | undefined };
      links.set(front, link);
      counts.clientInitiatedConnections++;
      counts.peakOpenScopes = Math.max(counts.peakOpenScopes, links.size);
      link.peer.on('message', () => { counts.clientApplicationFrames++; });
      for (const socket of [link.client, link.peer]) {
        socket.on('error', error => link.waiting?.reject(error));
        socket.on('close', () => link.waiting?.reject(new Error('Wake channel closed')));
      }
      client.on('message', async (data, binary) => {
        counts.clientReceivedFrames++;
        const waiting = link.waiting;
        if (!waiting) return;
        try {
          assert.equal(binary, false);
          waiting.resolve(await receive(data.toString()));
        } catch (error) {
          waiting.reject(error instanceof Error ? error : new Error('Wake delivery failed'));
        }
      });
    },
    async push(front: number, raw: string) {
      const link = links.get(front);
      assert(link && !link.waiting && link.peer.readyState === WebSocket.OPEN);
      try {
        return await new Promise<boolean>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Fixture wake delivery deadline')), 10_000);
          link.waiting = { resolve(ok) { clearTimeout(timer); resolve(ok); },
            reject(error) { clearTimeout(timer); reject(error); } };
          counts.serverPushFrames++;
          counts.serverPushPayloadBytes += Buffer.byteLength(raw);
          link.peer.send(raw, error => { if (error) link.waiting?.reject(error); });
        });
      } finally {
        link.waiting = undefined;
      }
    },
    async close() {
      for (const front of [...links.keys()]) disconnect(front);
      await Promise.all(retired);
      await new Promise<void>((resolve, reject) => wss.close(error => error ? reject(error) : resolve()));
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}

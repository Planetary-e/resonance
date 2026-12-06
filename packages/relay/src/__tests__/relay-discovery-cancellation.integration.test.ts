import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import WebSocket, { WebSocketServer } from 'ws';
import { expect, it } from 'vitest';
import { createPrivateDiscoveryRequestV1, serializePrivateDiscoveryRequestV1,
  createRelayContactHintV1, createRelayDescriptorV1, generateIdentity } from '@resonance/core';
import { createRelayServer } from '../server.js';
import { discoverRelayContactV1 } from '../relay-discovery-client.js';

const certs = join(import.meta.dirname, 'fixtures/tls');
async function bounded<T>(promise: Promise<T>, ms = 1_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Cancellation did not close the actual socket')), ms);
  })]); } finally { clearTimeout(timer!); }
}
async function stalled() {
  const server = createServer({ cert: readFileSync(join(certs, 'localhost.crt')), key: readFileSync(join(certs, 'localhost.key')) });
  const sockets = new WebSocketServer({ server });
  server.listen(0, '::1'); await once(server, 'listening');
  const endpoint = `wss://[::1]:${(server.address() as { port: number }).port}/`;
  return { endpoint, sockets, async close() {
    for (const socket of sockets.clients) socket.terminate();
    await new Promise<void>(resolve => sockets.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
  } };
}

it('pre-aborted discovery never opens a downstream socket', async () => {
  const peer = await stalled(), controller = new AbortController(), reason = new Error('Original operation cancelled');
  let accepted = 0; peer.sockets.on('connection', () => accepted++);
  controller.abort(reason);
  try {
    await expect(discoverRelayContactV1(createRelayContactHintV1('configured', peer.endpoint), { signal: controller.signal })).rejects.toBe(reason);
    expect(accepted).toBe(0);
  } finally { await peer.close(); }
});

it('cancels the actual active relay discovery socket instead of waiting for its fresh five-second timeout', async () => {
  setDefaultCACertificates([...rootCertificates, readFileSync(join(certs, 'test-ca.crt'))]);
  const peer = await stalled(), controller = new AbortController(), reason = new Error('Original operation cancelled');
  const connection = once(peer.sockets, 'connection');
  const pending = discoverRelayContactV1(createRelayContactHintV1('configured', peer.endpoint), { signal: controller.signal });
  const rejected = expect(pending).rejects.toBe(reason);
  try {
    const [socket] = await connection as [WebSocket]; await once(socket, 'message');
    const closed = once(socket, 'close'); controller.abort(reason);
    await bounded(Promise.all([rejected, closed]));
  } finally { controller.abort(reason); await peer.close(); setDefaultCACertificates(rootCertificates); }
});

it.each(['upstream-close', 'relay-stop'] as const)('owns and cancels indirect discovery on %s', async mode => {
  setDefaultCACertificates([...rootCertificates, readFileSync(join(certs, 'test-ca.crt'))]);
  const directory = mkdtempSync(join(tmpdir(), 'dec026-indirect-cancel-'));
  const peer = await stalled();
  const relay = createRelayServer({ port: 0, host: '127.0.0.1', persistDir: directory, identityPassphrase: 'synthetic indirect cancellation control',
    tls: { cert: readFileSync(join(certs, 'localhost.crt')), key: readFileSync(join(certs, 'localhost.key')) },
    privateEntryMix: false, privateReplyMix: false,
    relayDiscovery: { endpoints: ['wss://127.0.0.1:0/'], reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
  });
  let upstream: WebSocket | undefined;
  try {
    await relay.start();
    const now = Date.now();
    expect(relay.observeRelayDescriptor(createRelayDescriptorV1({ sequence: 1, endpoints: [peer.endpoint],
      reachability: 'direct', capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: true, replicaExchange: true },
      supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: now, expiresAt: now + 60_000,
    }, generateIdentity()))).toBe('accepted');
    upstream = new WebSocket(relay.getRelayDescriptor()!.endpoints[0]); await once(upstream, 'open');
    const connection = once(peer.sockets, 'connection');
    upstream.send(serializePrivateDiscoveryRequestV1(createPrivateDiscoveryRequestV1(peer.endpoint)));
    const [downstream] = await connection as [WebSocket]; await once(downstream, 'message');
    const closed = once(downstream, 'close');
    if (mode === 'upstream-close') { upstream.close(); await bounded(closed); }
    else await bounded(Promise.all([relay.stop({ graceful: false }), closed]));
  } finally { upstream?.terminate(); await relay.stop({ graceful: false }); await peer.close();
    rmSync(directory, { recursive: true, force: true }); setDefaultCACertificates(rootCertificates); }
}, 5_000);

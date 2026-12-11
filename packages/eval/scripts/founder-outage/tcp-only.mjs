// Standalone, loopback-only experiment with one volunteer and one client.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket, { WebSocketServer, createWebSocketStream } from 'ws';
import { createRelayServer } from '@resonance/relay';
import { makePost } from '../../../mobile/src/exchange.ts';
import { createPublicationOperationFrame } from '../../../core/src/protocol-v2.ts';
import { createMailboxRequest, createMailboxRequestFrame, decryptMatchNotice } from '../../../core/src/mailbox-v2.ts';
import { parseMessage, verifyMessage } from '../../../core/src/protocol.ts';

const dir = await mkdtemp(join(tmpdir(), 'resonance-tcp-only-'));
async function credentials(name) {
  const path = join(process.env.RESONANCE_EVAL_CERT_DIR || dir, name);
  if (!process.env.RESONANCE_EVAL_CERT_DIR) execFileSync('sh', [new URL('../../../mobile/e2e/overnight-tls.sh', import.meta.url).pathname, path]);
  const [key, cert, ca] = await Promise.all(['localhost.key', 'localhost.crt', 'test-ca.crt'].map(f => readFile(join(path, f))));
  return { key, cert, ca };
}
const gateway = await credentials('gateway');
const storage = await credentials('storage');
const relay = createRelayServer({ host: '127.0.0.1', port: 0, tls: storage, identityPassphrase: 'disposable-fixture-only', persistDir: join(dir, 'records') });
const http = https.createServer({ key: gateway.key, cert: gateway.cert });
const pairs = new WebSocketServer({ server: http, maxPayload: 65536, perMessageDeflate: false });
let available;
let paired = 0;
pairs.on('connection', (ws, req) => {
  if (req.url === '/volunteer' && !available) {
    available = ws;
    ws.once('close', () => { if (available === ws) available = undefined; });
    ws.send('ready');
    return;
  }
  if (req.url !== '/join' || !available) return ws.close(1008);
  const volunteer = available;
  available = undefined;
  paired++;
  for (const [source, destination] of [[ws, volunteer], [volunteer, ws]]) {
    source.on('message', data => { if (destination.readyState === WebSocket.OPEN) destination.send(data); });
    source.on('error', () => destination.terminate());
    source.on('close', () => destination.close());
  }
});
try {
  await relay.start();
  http.listen(Number(process.env.RESONANCE_EVAL_TCP_PORT || 0), '127.0.0.1');
  await once(http, 'listening');
  const endpoint = 'wss://127.0.0.1:' + http.address().port;
  async function exchange(frame) {
    // The operator of the transit service has its own TLS identity. Only the
    // storage volunteer terminates the inner TLS session carrying user frames.
    const volunteer = new WebSocket(endpoint + '/volunteer', { ca: gateway.ca });
    let backend;
    let client;
    let outer;
    try {
      const [ready] = await once(volunteer, 'message');
      assert.equal(ready.toString(), 'ready');
      backend = net.connect(relay.getListeningPort(), '127.0.0.1');
      await once(backend, 'connect');
      const outbound = createWebSocketStream(volunteer);
      outbound.on('error', () => backend.destroy());
      backend.on('error', () => outbound.destroy());
      outbound.pipe(backend).pipe(outbound);
      outer = new WebSocket(endpoint + '/join', { ca: gateway.ca });
      await once(outer, 'open');
      const tunnel = createWebSocketStream(outer);
      client = new WebSocket('wss://localhost', {
        createConnection: () => tls.connect({ socket: tunnel, servername: 'localhost', ca: storage.ca }),
      });
      await once(client, 'open');
      const response = once(client, 'message');
      client.send(JSON.stringify(frame));
      const [raw] = await response;
      const reply = parseMessage(raw.toString());
      assert.ok(verifyMessage(reply));
      assert.equal(reply.from, relay.getStats().relay_id);
      return reply;
    } finally {
      client?.terminate();
      outer?.close();
      volunteer.close();
      backend?.destroy();
    }
  }
  const fingerprint = new Uint8Array(64).fill(42);
  const need = makePost('Bike pump needed', 'need', fingerprint, '');
  const offer = makePost('Bike pump available', 'offer', fingerprint, '');
  for (const post of [need, offer]) {
    const reply = await exchange(createPublicationOperationFrame(post.record));
    assert.equal(reply.type, 'ack');
    assert.equal(reply.payload.status, 'ok');
    assert.equal(reply.payload.ref, post.record.publicationId);
  }
  const fetch = createMailboxRequest('fetch', need.record, need.keys);
  const reply = await exchange(createMailboxRequestFrame(fetch));
  assert.equal(reply.type, 'mailbox_response');
  assert.equal(reply.payload.requestId, fetch.requestId);
  const notice = reply.payload.envelopes.find(e => e.payloadType === 'match-notice');
  assert.equal(decryptMatchNotice(notice, need.keys).payload.partnerPublicationId, offer.record.publicationId);
  assert.equal(paired, 3);
  console.log('PASS: two signed posts and a verified match across three outbound WSS pairs on TCP port', http.address().port);
} finally {
  for (const ws of pairs.clients) ws.terminate();
  pairs.close();
  http.close();
  await relay.stop();
  await rm(dir, { recursive: true, force: true });
}

// Closed-loop transport experiment. Every DHT node and backend binds to loopback.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import DHT from 'hyperdht';
import BlindRelay from 'blind-relay';
import createTestnet from 'hyperdht/testnet.js';
import WebSocket from 'ws';
import { createRelayServer } from '@resonance/relay';
import { makePost } from '../../../mobile/src/exchange.ts';
import { createPublicationOperationFrame } from '../../../core/src/protocol-v2.ts';
import { createMailboxRequest, createMailboxRequestFrame, decryptMatchNotice } from '../../../core/src/mailbox-v2.ts';
import { createRelayPeerRequestV1, createRelayPeerRequestFrameV1, parseRelayPeerResponseFrameV1, isRelayPeerResponseActiveV1 } from '../../../core/src/relay-discovery.ts';
import { parseMessage, verifyMessage } from '../../../core/src/protocol.ts';

const topic = createHash('sha256').update('resonance:eval:available-relays:v1').digest();
const forwardingTopic = createHash('sha256').update('resonance:eval:forwarders:v1').digest();
const splitLoopback = process.env.RESONANCE_EVAL_SPLIT_LOOPBACK === '1';
const backendHost = splitLoopback ? '127.0.0.2' : '127.0.0.1';
const clientHost = splitLoopback ? '127.0.0.3' : '127.0.0.1';
const frameLimit = 64 * 1024;
const deadline = 8000;

// One bounded, newline-delimited protocol frame per direction per encrypted stream.
function readFrame(stream) {
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks = [];
    const timeout = setTimeout(() => finish(new Error('Peer deadline expired')), deadline);
    function finish(error, frame) {
      clearTimeout(timeout);
      stream.off('data', data);
      stream.off('close', closed);
      stream.off('error', failed);
      if (error) reject(error);
      else resolve(frame);
    }
    function closed() { finish(new Error('Peer closed before reply')); }
    function failed(error) { finish(error); }
    function data(chunk) {
      length += chunk.length;
      const end = chunk.indexOf(10);
      if (length > frameLimit || (end >= 0 && end !== chunk.length - 1)) {
        finish(new Error('Invalid frame length or boundary'));
        return;
      }
      chunks.push(chunk);
      if (end >= 0) finish(null, Buffer.concat(chunks).toString('utf8').trimEnd());
    }
    stream.on('data', data);
    stream.once('close', closed);
    stream.once('error', failed);
  });
}

function relayReply(port, frame) {
  const type = JSON.parse(frame).type;
  assert.ok(type === 'publication_operation' || type === 'mailbox_request' || type === 'relay_peer_request');
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port, { maxPayload: frameLimit });
    const timer = setTimeout(() => ws.terminate(), deadline);
    ws.once('open', () => ws.send(frame));
    ws.once('message', raw => { resolve(raw.toString()); ws.close(); });
    ws.once('error', reject);
    ws.once('close', () => { clearTimeout(timer); reject(new Error('Backend closed')); });
  });
}

async function announceBackend(node, port, options) {
  const keys = DHT.keyPair();
  const server = node.createServer(options, async stream => {
    stream.on('error', () => {});
    try {
      const frame = await readFrame(stream);
      stream.end(await relayReply(port, frame) + '\n');
    } catch { stream.destroy(); }
  });
  await server.listen(keys);
  await node.announce(topic, keys, server.relayAddresses).finished();
  return server;
}

async function discover(node, serviceTopic = topic) {
  const peers = new Map();
  for await (const result of node.lookup(serviceTopic)) {
    for (const peer of result.peers) peers.set(peer.publicKey.toString('hex'), peer);
  }
  return [...peers.values()];
}

async function request(node, peer, frame) {
  const stream = node.connect(peer.publicKey, { nodes: peer.nodes, localConnection: false });
  stream.on('error', () => {});
  try {
    const incoming = readFrame(stream);
    stream.write(JSON.stringify(frame) + '\n');
    const raw = await incoming;
    if (frame.type === 'relay_peer_request') return parseRelayPeerResponseFrameV1(raw).response;
    const reply = parseMessage(raw);
    assert.ok(verifyMessage(reply));
    return reply;
  } finally { stream.destroy(); }
}

const dir = await mkdtemp(join(tmpdir(), 'resonance-founder-'));
const net = await createTestnet(4);
const backends = [];
const services = [];
let client;
try {
  // The first DHT routing node introduces the others before it disappears.
  const [founder, survivingRouter, firstTransit, secondTransit] = net.nodes;
  const forwarders = [];
  for (const router of [firstTransit, secondTransit]) {
    const key = DHT.keyPair();
    const blind = new BlindRelay.Server({ createStream: opts => router.createRawStream(opts) });
    const server = router.createServer(stream => {
      stream.on('error', () => {});
      blind.accept(stream, { id: stream.remotePublicKey }).on('error', () => {});
    });
    await server.listen(key);
    await router.announce(forwardingTopic, key, server.relayAddresses).finished();
    forwarders.push({ router, key, server, blind });
  }
  const survivor = net.createNode({ firewalled: true, host: backendHost });
  // Loopback can self-classify as publicly reachable. Suppress this shortcut
  // in the forced-forwarding fixture so both endpoints advertise no public IP.
  survivor.remoteAddress = () => null;
  const routes = await discover(survivor, forwardingTopic);
  assert.equal(routes.length, 2, 'Storage volunteer must discover two separate forwarding keys');
  let nextRoute = 0;
  function selectForwarder() {
    const route = routes[nextRoute];
    nextRoute = (nextRoute + 1) % routes.length;
    return route.publicKey;
  }
  for (const node of [founder, survivor]) {
    const relay = createRelayServer({
      host: '127.0.0.1', port: 0, persistDir: join(dir, String(backends.length)),
      relayDiscovery: {
        endpoints: [], reachability: 'outbound-only', supportedGroups: ['public'],
        storage: { capacityBytes: 1048576, availableBytes: 1048576 },
      },
    });
    backends.push(relay);
    await relay.start();
    services.push(await announceBackend(node, relay.getListeningPort(),
      node === founder ? {} : { relayThrough: selectForwarder, holepunch: false, shareLocalAddress: false }));
  }
  await services[0].close();
  await backends[0].stop();
  await founder.destroy();
  net.nodes.shift();

  // A new installation has a surviving DHT introduction, no content-relay key,
  // publication, prior session, or cached route.
  client = new DHT({
    host: clientHost, ephemeral: true, firewalled: true,
    bootstrap: [{ host: '127.0.0.1', port: survivingRouter.address().port }],
  });
  client.remoteAddress = () => null;
  await client.fullyBootstrapped();
  const candidates = await discover(client);
  console.log('Discovered candidates:', candidates.length);
  const fingerprint = new Uint8Array(64).fill(42);
  const need = makePost('Bike pump needed', 'need', fingerprint, '');
  const offer = makePost('Bike pump available', 'offer', fingerprint, '');
  // Challenge each candidate with a fresh discovery identity before publishing.
  let live;
  for (const candidate of candidates) {
    const probe = createRelayPeerRequestV1({supportedGroups:['public'], maxPeers:1});
    try {
      const reply = await request(client, candidate, createRelayPeerRequestFrameV1(probe));
      if (isRelayPeerResponseActiveV1(reply, probe, Date.now())) {
        live = { ...candidate, relayId: reply.responderId };
        break;
      }
    } catch (error) { console.log('Candidate unavailable:', error.message); }
  }
  assert.ok(live, 'New installation could not find a live relay');
  for (const post of [need, offer]) {
    const reply = await request(client, live, createPublicationOperationFrame(post.record));
    assert.equal(reply.from, live.relayId);
    assert.equal(reply.type, 'ack');
    assert.equal(reply.payload.status, 'ok');
    assert.equal(reply.payload.ref, post.record.publicationId);
  }
  // Leave the failed route in the candidate list. Selection deliberately
  // hits it first, just as a client with stale discovery data would.
  const retiring = forwarders.find(f => f.key.publicKey.equals(routes[nextRoute].publicKey));
  const replacement = forwarders.find(f => f !== retiring);
  const previousPairings = replacement.blind.stats.pairings.matched;
  await retiring.server.close();
  let reply;
  let fetch;
  let attempts = 0;
  while (!reply && attempts < routes.length) {
    attempts++;
    fetch = createMailboxRequest('fetch', need.record, need.keys);
    try { reply = await request(client, live, createMailboxRequestFrame(fetch)); }
    catch (error) { console.log('Read route unavailable:', error.message); }
  }
  assert.ok(reply, 'Read did not recover after the transit service stopped');
  assert.equal(attempts, 2, 'The fixture must exercise a failed route and a retry');
  assert.equal(reply.from, live.relayId);
  assert.equal(reply.type, 'mailbox_response');
  assert.equal(reply.payload.requestId, fetch.requestId);
  const notice = reply.payload.envelopes.find(e => e.payloadType === 'match-notice');
  assert.ok(notice);
  assert.equal(decryptMatchNotice(notice, need.keys).payload.partnerPublicationId, offer.record.publicationId);
  assert.ok(replacement.blind.stats.pairings.matched > previousPairings);
  console.log('Forwarded stream pairings:', retiring.blind.stats.pairings.matched, replacement.blind.stats.pairings.matched);
  console.log('PASS: new discovery, two signed posts and a verified match after founder shutdown');
} finally {
  if (client) await client.destroy();
  for (const service of services.slice(1)) await service.close();
  for (const relay of backends) await relay.stop();
  await net.destroy();
  await rm(dir, { recursive: true, force: true });
}

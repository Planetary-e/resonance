/** Isolated public-feed transport/queue control. No product push/session implementation. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:https';
import { connect, createServer as tcpServer, type AddressInfo, type Socket } from 'node:net';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import WebSocket, { WebSocketServer } from 'ws';
import {
  generateSigningKeyPair, generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1,
  createOriginalCommitmentV1, createLeasedIndexV1, serializeLeasedIndexOperationV1,
  createOfflineDiscoveryRequestV1, encryptOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryDepositV1, parseOfflineDiscoveryDepositV1, parseOfflineDiscoveryAckV1,
  createOfflineFetchRequestV1, secretboxEncrypt, secretboxDecrypt, sign, verify,
  relayTlsClientOptions,
} from '../packages/core/src/index.js';
import { createRelayServer, RateLimiter } from '../packages/relay/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createRelayClient } from '../packages/node/src/relay-client.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { assertClosedStream, type ClosedStream } from './dec026-closed-stream-proxy.js';

assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const tlsRoot = 'packages/relay/src/__tests__/fixtures/tls/';
const ca = readFileSync(tlsRoot + 'test-ca.crt');
setDefaultCACertificates([...rootCertificates, ca]);
const tls = { cert: readFileSync(tlsRoot + 'localhost.crt'), key: readFileSync(tlsRoot + 'localhost.key') };
const root = mkdtempSync(join(tmpdir(), 'dec026-feed-wire-'));
const count = 8, periodMs = 1000, totalTicks = 6, cellBytes = 64;
let assertions = 0;
function check(value: unknown, label: string) { assert(value, label); assertions++; }
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const originalStdout = process.stdout.write.bind(process.stdout);
// Relay logs may contain ephemeral endpoint/identity data. The sole published output is below.
process.stdout.write = ((_chunk: unknown, encodingOrCallback?: any, callback?: any) => {
  (typeof encodingOrCallback === 'function' ? encodingOrCallback : callback)?.(); return true;
}) as typeof process.stdout.write;

/** A per-listener multi-connection transparent proxy. Both pipe directions drain independently. */
async function proxy(host: '127.0.0.1' | '::1') {
  let target = 0, phase = 'setup', forced = false;
  const sockets = new Set<Socket>();
  const records: { phase: string; state: ClosedStream }[] = [];
  const listener = tcpServer({ allowHalfOpen: true }, front => {
    assert(target > 0);
    const back = connect({ host, port: target, allowHalfOpen: true });
    const side = () => ({ dataBytes: 0, endObserved: false, closed: false, closeHadError: false,
      apiRead: 0, apiWritten: 0, readableResidue: -1, writableResidue: -1 });
    const state: ClosedStream = { connections: 1, forcedCleanup: false, errors: 0, frontend: side(), backend: side() };
    records.push({ phase, state });
    for (const [socket, other, stats] of [[front, back, state.frontend], [back, front, state.backend]] as const) {
      sockets.add(socket); socket.setNoDelay(true);
      socket.on('data', bytes => { stats.dataBytes += bytes.length; });
      socket.on('end', () => { stats.endObserved = true; });
      socket.on('error', () => { state.errors++; other.destroy(); });
      socket.once('close', hadError => {
        Object.assign(stats, { closed: true, closeHadError: hadError, apiRead: socket.bytesRead,
          apiWritten: socket.bytesWritten, readableResidue: socket.readableLength, writableResidue: socket.writableLength });
        sockets.delete(socket);
      });
    }
    front.pipe(back); back.pipe(front);
  });
  await new Promise<void>(resolve => listener.listen(0, host, resolve));
  return {
    endpoint: `wss://${host === '::1' ? '[::1]' : host}:${(listener.address() as AddressInfo).port}/`,
    forward(port: number) { target = port; }, phase(value: string) { phase = value; },
    async audit(requireNatural: boolean) {
      const deadline = performance.now() + 3000;
      while (sockets.size && performance.now() < deadline) await sleep(5);
      assert.equal(sockets.size, 0, 'all proxy endpoints joined before sampling');
      check(!forced, 'no forced proxy cleanup before measurement');
      return records.map(row => {
        let naturalClosePass = true;
        try { assertClosedStream(row.state); } catch { naturalClosePass = false; }
        if (requireNatural) assert(naturalClosePass, 'held feed must pass strict natural-close accounting');
        return { phase: row.phase, naturalClosePass, state: structuredClone(row.state), up: row.state.frontend.dataBytes, down: row.state.backend.dataBytes,
          independentlyClosed: row.state.frontend.closed && row.state.backend.closed, errorCount: row.state.errors };
      });
    },
    async close() {
      for (const socket of sockets) { forced = true; socket.destroy(); }
      await new Promise<void>(resolve => listener.close(() => resolve()));
    },
  };
}

type Timeline = { ordinal: number; senderOfferMs?: number; frontCommitMs?: number; receiptObservedMs?: number;
  batchTick?: number; batchSentMs?: number; clientWakeMs?: number; fetchStartedMs?: number; fetchReturnedMs?: number;
  localDurableMs?: number; relayAckDurableMs?: number; ownerAckConfirmedMs?: number; reopenedDurable?: boolean };

async function run(slots: 2 | 4) {
  const directory = join(root, `slots-${slots}`), preparedAt = Date.now();
  const owners = Array.from({ length: count }, (_, ordinal) => {
    const keys = generateLeasedIndexKeyMaterialV1(), encryptionKey = randomBytes(32);
    const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
      derivationId: 'feed-wire-fixture', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(7),
      originalCommitment: createOriginalCommitmentV1(Buffer.from('independent legitimate fixture original'), generateOriginalCommitmentKeyV1()),
      createdAt: preparedAt - 1000, expiresAt: preparedAt + 120000 }, keys);
    const path = join(directory, `owner-${ordinal}.json`), local = OfflineRequestStore.open({ path, encryptionKey });
    local.retainGeneration(index, keys);
    const sender = generateSigningKeyPair(), request = createOfflineDiscoveryRequestV1({ requestNonce: randomBytes(16),
      createdAt: preparedAt, expiresAt: preparedAt + 90000, payload: `bounded legitimate request ${ordinal}`, replyCapability: 'fixture' }, index, sender);
    const depositBytes = serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(request), request, sender));
    return { ordinal, keys, index, path, encryptionKey, local, wakeKey: randomBytes(32), depositBytes,
      requestId: request.requestId, receivedCells: [] as Buffer[], lastWake: 0 };
  });
  const leased = new LeasedIndexStore();
  for (const owner of owners) assert.equal(leased.apply(serializeLeasedIndexOperationV1(owner.index), Date.now()).status, 'accepted');
  // Only initial publication setup is local. Actual relay handlers load this exact signed state.
  leased.save(join(directory, 'destination', 'client-held'));
  const entryProxy = await proxy('127.0.0.1'), destinationProxy = await proxy('::1');
  const feedEntryProxy = await proxy('127.0.0.1'), feedDestinationProxy = await proxy('::1');
  const proxies = [entryProxy, destinationProxy, feedEntryProxy, feedDestinationProxy];
  const relays: ReturnType<typeof createRelayServer>[] = [], clients: ReturnType<typeof createRelayClient>[] = [];
  const feedServers: ReturnType<typeof createServer>[] = [], feedListeners: WebSocketServer[] = [];
  const feedSockets = new Set<WebSocket>(), feedClosed: Promise<void>[] = [], closeCodes: number[] = [];
  const failed = deferred<never>();
  const wait = <T>(promise: Promise<T>) => Promise.race([promise, failed.promise]);
  const jobs: Promise<void>[] = [], queue: number[] = [], timelines: Timeline[] = owners.map(o => ({ ordinal: o.ordinal }));
  const batches: { tick: number; atMs: number; latenessMs: number; queueBefore: number; emittedOrdinals: number[]; queueAfter: number }[] = [];
  const rateRows: { role: string; phase: string; action: string; units: number; accepted: boolean; atMs: number }[] = [];
  const limiterRoles = new WeakMap<RateLimiter, string>();
  const nativeRate = RateLimiter.prototype.checkMany;
  let phase = 'setup', start = 0, active = true, fatal: Error | undefined, deadline = Infinity;
  let inFlight = 0, peakInFlight = 0, activeFetch = 0, peakFetch = 0, activeAck = 0, peakAck = 0;
  let idleFetches = 0, commitCalls = 0, ackCalls = 0;
  let credentials: Awaited<ReturnType<typeof createHandoffAdmission>> | undefined;
  let outerTimer: ReturnType<typeof setTimeout> | undefined;
  const originalDeposit = MailboxGenerationStore.prototype.depositPreauthorized;
  const originalAck = MailboxGenerationStore.prototype.acknowledge;
  const originalFetch = MailboxGenerationStore.prototype.fetch;
  const relative = () => performance.now() - start;
  const assertActive = () => { assert(active && !fatal && performance.now() < deadline, 'original shared ten-second delivery window'); };
  const fail = (error: unknown) => {
    fatal ??= error instanceof Error ? error : new Error(String(error)); failed.reject(fatal); active = false;
    for (const client of clients) client.disconnect();
  };
  (RateLimiter.prototype.checkMany as any) = function(this: RateLimiter, key: string, action: Parameters<RateLimiter['checkMany']>[1], units: number) {
    const accepted = nativeRate.call(this, key, action, units);
    const role = key === 'transport:127.0.0.1' ? 'entry' : key === 'transport:::1' ? 'destination' : 'unknown';
    assert.notEqual(role, 'unknown', 'retain and reject unexpected fixture source rather than invent role attribution');
    if (!limiterRoles.has(this)) limiterRoles.set(this, role);
    assert.equal(limiterRoles.get(this), role, 'fixed actual relay source per limiter');
    rateRows.push({ role: limiterRoles.get(this)!, phase, action, units, accepted, atMs: start ? relative() : 0 });
    return accepted;
  };
  MailboxGenerationStore.prototype.depositPreauthorized = function(...args) {
    const result = originalDeposit.apply(this, args);
    const ordinal = owners.findIndex(o => o.requestId === parseOfflineDiscoveryDepositV1(args[0]).requestId);
    if (ordinal >= 0 && result.status === 'stored') {
      assertActive(); assert.equal(timelines[ordinal].frontCommitMs, undefined); commitCalls++;
      timelines[ordinal].frontCommitMs = relative(); queue.push(ordinal);
    }
    return result;
  };
  MailboxGenerationStore.prototype.acknowledge = function(...args) {
    const result = originalAck.apply(this, args), ack = parseOfflineDiscoveryAckV1(args[0]);
    const ordinal = owners.findIndex(o => o.requestId === ack.requestId);
    if (ordinal >= 0 && result.status === 'acknowledged') {
      assertActive(); ackCalls++; timelines[ordinal].relayAckDurableMs = relative();
    }
    return result;
  };
  MailboxGenerationStore.prototype.fetch = function(...args) {
    if (!batches.length || batches.length === 1) idleFetches++;
    return originalFetch.apply(this, args);
  };
  function track(socket: WebSocket) {
    feedSockets.add(socket); socket.on('error', fail);
    const closed = new Promise<void>(resolve => socket.once('close', code => { closeCodes.push(code); feedSockets.delete(socket); resolve(); }));
    feedClosed.push(closed); return closed;
  }
  async function feedLink(endpoint: string) {
    const client = new WebSocket(endpoint, { ...relayTlsClientOptions, ca, rejectUnauthorized: true, agent: false,
      perMessageDeflate: false, followRedirects: false, handshakeTimeout: 5000, maxPayload: 4096 });
    const closed = track(client); await once(client, 'open');
    check((client as any)._socket.authorized && !(client as any)._socket.isSessionReused(), 'fresh verified feed TLS');
    return { client, async close() { client.close(1000); await closed; } };
  }
  try {
    for (const [role, host, p] of [['entry', '127.0.0.1', entryProxy], ['destination', '::1', destinationProxy]] as const) {
      const relay = createRelayServer({ port: 0, host, persistDir: join(directory, role), identityPassphrase: 'bounded feed fixture', tls,
        privateEntryMix: false, privateReplyMix: false,
        admissionVerifier: { verifyAndSpend: (cap, context) => { assert(credentials); return credentials.destinationVerifier.verifyAndSpend(cap, context); } },
        relayDiscovery: { endpoints: [p.endpoint], reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1000000, availableBytes: 900000 } } });
      relays.push(relay); await relay.start(); p.forward(relay.getListeningPort()!);
    }
    const destinationDescriptor = relays[1].getRelayDescriptor()!;
    check(relays[0].observeRelayDescriptor(destinationDescriptor) === 'accepted', 'entry independently accepts signed destination descriptor');
    credentials = await createHandoffAdmission(join(directory, 'funding'), destinationProxy.endpoint, count);
    const provider = credentials.receiverProvider, senderProvider = credentials.senderProvider;
    const make = (direct: boolean) => {
      const client = createRelayClient({ relayUrl: destinationProxy.endpoint,
        ...(direct ? {} : { privateEntryUrls: [entryProxy.endpoint], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } }),
        fallbackUrls: [], admissionCapabilityProvider: direct ? senderProvider : provider });
      clients.push(client); return client;
    };
    const feedKey = generateSigningKeyPair(), expectedPublic = feedKey.publicKey;
    let destinationFeedPeer: WebSocket | undefined;
    const entryPeers = new Set<WebSocket>();
    for (const [host, p] of [['::1', feedDestinationProxy], ['127.0.0.1', feedEntryProxy]] as const) {
      const server = createServer(tls), wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: 4096 });
      feedServers.push(server); feedListeners.push(wss);
      wss.on('connection', peer => {
        track(peer); peer.on('message', () => fail(new Error('feed clients must send no application frames')));
        if (p === feedDestinationProxy) { assert(!destinationFeedPeer); destinationFeedPeer = peer; }
        else { entryPeers.add(peer); peer.once('close', () => entryPeers.delete(peer)); }
      });
      await new Promise<void>(resolve => server.listen(0, host, resolve)); p.forward((server.address() as AddressInfo).port);
    }
    function decodeBatch(raw: Buffer) {
      assert.equal(raw.length, 16 + slots * cellBytes + 64);
      assert(verify(raw.subarray(0, -64), raw.subarray(-64), expectedPublic));
      assert.equal(raw.readUInt32BE(12), slots); assert.equal(Number(raw.readBigUInt64BE(0)), epoch);
      return Array.from({ length: slots }, (_, i) => raw.subarray(16 + i * cellBytes, 16 + (i + 1) * cellBytes));
    }
    const epoch = Date.now();
    const testHeader = Buffer.alloc(16); testHeader.writeBigUInt64BE(BigInt(epoch)); testHeader.writeUInt32BE(slots, 12);
    const testBody = Buffer.concat([testHeader, randomBytes(slots * cellBytes)]);
    const testBatch = Buffer.concat([testBody, sign(testBody, feedKey.secretKey)]);
    check(decodeBatch(testBatch).length === slots, 'valid bounded signed fixture batch decodes');
    const damaged = Buffer.from(testBatch); damaged[20] ^= 1;
    assert.throws(() => decodeBatch(damaged)); assertions++;
    assert.throws(() => decodeBatch(testBatch.subarray(1))); assertions++;
    const backFeed = await feedLink(feedDestinationProxy.endpoint);
    backFeed.client.on('message', (raw, binary) => {
      try { assert(binary); const packet = Buffer.from(raw as Buffer); decodeBatch(packet); for (const peer of entryPeers) peer.send(packet, { binary: true }); }
      catch (error) { fail(error); }
    });
    const receivedCounts = Array(count + 1).fill(0), lastTick = Array(count + 1).fill(0);
    const nonRecipientPackets: Buffer[] = [];
    const batchesReceived = deferred<void>();
    const links: Awaited<ReturnType<typeof feedLink>>[] = [];
    async function receive(ordinal: number) {
      assertActive(); const owner = owners[ordinal], row = timelines[ordinal];
      assert.equal(row.fetchStartedMs, undefined); row.fetchStartedMs = relative();
      inFlight++; activeFetch++; peakInFlight = Math.max(peakInFlight, inFlight); peakFetch = Math.max(peakFetch, activeFetch);
      const client = make(false);
      try {
        const createdAt = Date.now(), expiresAt = Math.min(createdAt + 10000, Date.now() + deadline - performance.now());
        const request = createOfflineFetchRequestV1({ index: owner.index, createdAt, expiresAt: Math.floor(expiresAt) }, owner.keys);
        const deposits = await client.fetchOfflineDiscovery(request); activeFetch--; row.fetchReturnedMs = relative(); assertActive();
        assert.equal(deposits.length, 1); assert.equal(deposits[0], owner.depositBytes);
        const result = owner.local.receive(deposits[0], Date.now(), { relayId: destinationDescriptor.relayId, relayUrl: destinationProxy.endpoint });
        assert.equal(result.status, 'committed'); row.localDurableMs = relative();
        owner.local.close(); owner.local = OfflineRequestStore.open({ path: owner.path, encryptionKey: owner.encryptionKey });
        check(owner.local.listInbox().length === 1 && owner.local.pendingAcks().length === 1, 'reopened durable local receive precedes original ACK');
        row.reopenedDurable = true; assertActive(); activeAck++; peakAck = Math.max(peakAck, activeAck);
        const ack = await client.acknowledgeOfflineDiscovery(result.ackBytes); activeAck--; assert.equal(ack.status, 'ok'); assertActive();
        owner.local.markAcknowledged(result.ackBytes); row.ownerAckConfirmedMs = relative();
      } finally { inFlight--; client.disconnect(); }
    }
    for (let ordinal = 0; ordinal < count + 1; ordinal++) {
      const link = await feedLink(feedEntryProxy.endpoint); links.push(link);
      link.client.on('message', (raw, binary) => {
        try {
          assert(binary); const packet = Buffer.from(raw as Buffer), tick = packet.readUInt32BE(8);
          assert.equal(tick, lastTick[ordinal] + 1); lastTick[ordinal] = tick; receivedCounts[ordinal]++;
          if (receivedCounts.every(value => value === totalTicks)) batchesReceived.resolve();
          const cells = decodeBatch(packet);
          if (ordinal === count) { nonRecipientPackets.push(packet); return; } // no matching scope
          const owner = owners[ordinal]; owner.receivedCells.push(packet);
          for (const cell of cells) {
            const clear = secretboxDecrypt(cell.subarray(24), cell.subarray(0, 24), owner.wakeKey);
            if (!clear) continue;
            const plain = Buffer.from(clear), sequence = plain.readUInt32BE(0), expiry = Number(plain.readBigUInt64BE(4));
            if (sequence !== 1 || owner.lastWake || Date.now() >= expiry) continue;
            owner.lastWake = sequence; timelines[ordinal].clientWakeMs = relative();
            const job = receive(ordinal); jobs.push(job); void job.catch(fail);
          }
        } catch (error) { fail(error); }
      });
    }
    phase = 'feed-and-delivery'; for (const p of proxies) p.phase(phase);
    start = performance.now(); const first = deferred<void>();
    let tick = 0;
    const feedFinished = deferred<void>();
    const timer = setInterval(() => {
      try {
        assert(!fatal); tick++; const now = relative(), before = queue.length, emitted = queue.splice(0, slots);
        const cells = Array.from({ length: slots }, (_, i) => {
          if (i >= emitted.length) return randomBytes(cellBytes);
          const ordinal = emitted[i], plain = randomBytes(24); plain.writeUInt32BE(1); plain.writeBigUInt64BE(BigInt(Date.now() + 10000), 4);
          const sealed = secretboxEncrypt(plain, owners[ordinal].wakeKey); timelines[ordinal].batchTick = tick; timelines[ordinal].batchSentMs = now;
          return Buffer.concat([sealed.nonce, sealed.ciphertext]);
        });
        const header = Buffer.alloc(16); header.writeBigUInt64BE(BigInt(epoch)); header.writeUInt32BE(tick, 8); header.writeUInt32BE(slots, 12);
        const body = Buffer.concat([header, ...cells]), packet = Buffer.concat([body, sign(body, feedKey.secretKey)]);
        assert.equal(packet.length, 16 + slots * cellBytes + 64);
        destinationFeedPeer!.send(packet, { binary: true });
        batches.push({ tick, atMs: now, latenessMs: now - tick * periodMs, queueBefore: before, emittedOrdinals: emitted, queueAfter: queue.length });
        if (tick === 1) first.resolve();
        if (tick === totalTicks) { clearInterval(timer); feedFinished.resolve(); }
      } catch (error) { clearInterval(timer); fail(error); feedFinished.reject(fatal!); first.reject(fatal!); }
    }, periodMs);
    try {
      await wait(first.promise);
      check(jobs.length === 0 && idleFetches === 0, 'initial idle batch triggers zero mailbox reads');
      phase = 'deposits'; destinationProxy.phase('direct-sender-deposit');
      deadline = performance.now() + 10000;
      outerTimer = setTimeout(() => fail(new Error('shared delivery deadline expired')), 10000);
      // All eight calls are dispatched before awaiting any result.
      const depositPromises = owners.map(async owner => {
        const client = make(true); timelines[owner.ordinal].senderOfferMs = relative();
        try {
          const result = await client.depositOfflineDiscovery(owner.depositBytes);
          assert.equal(result.status, 'stored'); assert(result.receipt); timelines[owner.ordinal].receiptObservedMs = relative();
        } finally { client.disconnect(); }
      });
      await wait(Promise.all(depositPromises));
      phase = 'delivery'; destinationProxy.phase('private-receiver-operations');
      await wait(feedFinished.promise); await wait(batchesReceived.promise); await wait(Promise.all(jobs));
      if (fatal) throw fatal;
      check(queue.length === 0 && commitCalls === count && ackCalls === count, 'eight unique commits drain and exact original ACKs durably accepted');
      check(jobs.length === count && receivedCounts.every(v => v === totalTicks), 'all clients see every batch and exactly eight recipient jobs run');
      check(owners.every(o => o.receivedCells.every((packet, i) => packet.equals(owners[0].receivedCells[i]))) && nonRecipientPackets.every((packet, i) => packet.equals(owners[0].receivedCells[i])), 'all recipients and unrelated client receive byte-identical aggregate batches');
      for (const owner of owners) {
        owner.local.close(); owner.local = OfflineRequestStore.open({ path: owner.path, encryptionKey: owner.encryptionKey });
        check(owner.local.listInbox().length === 1 && owner.local.pendingAcks().length === 0, 'reopened exactly-once durable receive and original ACK confirmation');
      }
      check(timelines.every(row => row.frontCommitMs! < row.batchSentMs! && row.batchSentMs! <= row.clientWakeMs! && row.clientWakeMs! <= row.localDurableMs! && row.localDurableMs! <= row.relayAckDurableMs! && row.relayAckDurableMs! <= row.ownerAckConfirmedMs!), 'all independent monotonic commit/feed/local/relay-ACK boundaries ordered');
      check(timelines.every(row => row.ownerAckConfirmedMs! - row.frontCommitMs! < 10000), 'every observed commit-to-ACK confirmation inside ten seconds');
      check(peakInFlight >= slots && peakFetch >= slots, 'real recipient work overlaps within each multi-slot batch');
      check(batches[0].emittedOrdinals.length === 0 && batches.at(-1)!.emittedOrdinals.length === 0, 'idle cover batches retained on both sides of burst');
      check(batches[1].queueBefore === count, 'all eight distinct legitimate deposits committed before second fixed tick');
      check(JSON.stringify(timelines.map(row => row.batchTick).sort()) === JSON.stringify(Array.from({ length: count }, (_, i) => 2 + Math.floor(i / slots))), 'fixed slot width determines the actual queue drain waves');
      check(JSON.stringify(batches.flatMap(batch => batch.emittedOrdinals)) === JSON.stringify([...timelines].sort((a,b) => a.frontCommitMs! - b.frontCommitMs!).map(row => row.ordinal)), 'front commit order is preserved by FIFO batching');
      if (outerTimer) { clearTimeout(outerTimer); outerTimer = undefined; }
      for (const link of links) await link.close(); await backFeed.close(); await Promise.all(feedClosed);
      check(closeCodes.every(code => code === 1000), 'all held feed WSS endpoints close normally');
      for (const client of clients) client.disconnect();
      const streamRows = await Promise.all(proxies.map((p, index) => p.audit(index >= 2)));
      const categories = ['receiver-entry', 'destination-all-rpcs', 'feed-entry', 'feed-destination'];
      const stream = streamRows.map((records, index) => ({ category: categories[index], connections: records.length, naturalClosePass: records.every(record => record.naturalClosePass),
        up: records.reduce((n, r) => n + r.up, 0), down: records.reduce((n, r) => n + r.down, 0), records }));
      check(!rateRows.some(row => !row.accepted), 'unchanged actual rate limiters admit every observed charge');
      const admission = credentials.stats();
      check(admission['mailbox-deposit:accepted'] === count && admission['mailbox-fetch:accepted'] === count && Object.values(admission).reduce((a,b) => a+b,0) === 2*count, 'sixteen distinct real configured paid admissions with no replay/refusal');
      const sourceUnits = Object.fromEntries(['entry','destination'].map(role => [role, rateRows.filter(r => r.role === role && r.accepted && r.action === 'discovery').reduce((n,r) => n+r.units,0)]));
      check(sourceUnits.entry === 48 && sourceUnits.destination === 32, 'actual unchanged discovery charges equal E48 D32; direct deposit handler has no discovery gate');
      return { slotsPerDestination: slots, intervalMs: periodMs, observedTicks: totalTicks, recipients: count, nonRecipients: 1,
        fixedBatchDataBytes: 16 + slots*cellBytes + 64, batches, timelines: timelines.map(row => ({ ...row,
          commitToLocalDurableMs: row.localDurableMs! - row.frontCommitMs!, commitToRelayAckDurableMs: row.relayAckDurableMs! - row.frontCommitMs!,
          commitToOwnerAckConfirmationMs: row.ownerAckConfirmedMs! - row.frontCommitMs! })),
        concurrency: { peakWholeReceiveAckJobs: peakInFlight, peakFetchRpcs: peakFetch, peakAckRpcs: peakAck },
        idleMailboxReads: idleFetches, receiverJobs: jobs.length, stream, rate: { sourceUnits, rows: rateRows }, admission,
        inventory: credentials.inventory(), watcherDecryptAttempts: count*totalTicks*slots,
        deliveredDataBytesAcrossHeldFeedEdges: totalTicks*(16+slots*cellBytes+64)*(count+2),
        configuration: { privateEntryMix: false, privateReplyMix: false, receiverTrafficBatchMs: 10, jitterMs: 0, privateEntries: 1, destinations: 1, preissuedTokensPerRole: count },
        feedNaturalClose: true, originalRpcNaturalClose: stream.slice(0, 2).every(row => row.naturalClosePass),
        originalRpcByteBoundary: 'Observed TCP payload before joined proxy close; original transient terminate/reset errors retained. Not a complete physical upper bound or natural-close qualification.', sharedDeadlineMs: 10000, originalPrivateRpcDeadlineMs: 10000 };
    } finally { clearInterval(timer); }
  } finally {
    active = false; if (outerTimer) clearTimeout(outerTimer);
    for (const client of clients) client.disconnect();
    for (const socket of feedSockets) socket.terminate();
    await Promise.allSettled(jobs);
    for (const listener of feedListeners) await new Promise<void>(resolve => listener.close(() => resolve()));
    for (const server of feedServers) await new Promise<void>(resolve => server.close(() => resolve()));
    for (const relay of relays.reverse()) await relay.stop({ graceful: false });
    for (const p of proxies) await p.close();
    if (credentials) await credentials.close();
    for (const owner of owners) owner.local.close();
    MailboxGenerationStore.prototype.depositPreauthorized = originalDeposit;
    MailboxGenerationStore.prototype.acknowledge = originalAck;
    MailboxGenerationStore.prototype.fetch = originalFetch;
    RateLimiter.prototype.checkMany = nativeRate;
  }
}
try {
  const rows = [];
  for (const slots of [2,4] as const) rows.push(await run(slots));
  const paths = ['scripts/dec026-feed-wire-control.ts','scripts/dec026-closed-stream-proxy.ts','packages/node/src/private-relay-client.ts',
    'packages/node/src/relay-client.ts','packages/node/src/offline-request-store.ts','packages/relay/src/server.ts',
    'packages/relay/src/mailbox-generation-store.ts','packages/relay/src/rate-limiter.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
  originalStdout(JSON.stringify({ kind: 'isolated-fixed-batch-shared-feed-wire', qualified: false, productChanges: 0, assertions, rows,
    boundary: 'Actual verified ordinary held WSS feed across two legs; unchanged real private routed receiver fetch/ACK and actual relay handlers/rate gates/configured admission. Signed initial publications seeded locally. Eight sender deposits use direct protected WSS, separately charged. Nine logical clients in one process, one entry and destination; fixture feed authorization/key provisioning and durability are not product facilities. No route diversity, packet/native audit, cover reaction traffic, full workload, global privacy or K6 qualification.',
    source: paths.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })) }, null, 2) + '\n');
} finally { process.stdout.write = originalStdout; rmSync(root, { recursive: true, force: true }); }

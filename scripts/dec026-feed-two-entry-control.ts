/** Isolated fixed two-entry ticket candidate. Routes are frozen by pair parity, never rerolled. */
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
  parseOfflineDiscoveryDepositV1, parseOfflineDiscoveryAckV1,
  createOfflineFetchRequestV1, createOfflineAckFetchRequestV1, sign, verify,
  relayTlsClientOptions, createRelayContactHintV1,
} from '../packages/core/src/index.js';
import { createRelayServer, RateLimiter } from '../packages/relay/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { discoverRelayContactV1 } from '../packages/node/src/relay-discovery-client.js';
import { createRelayClient } from '../packages/node/src/relay-client.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { deriveTicketKey, FixtureTicketIndex, FixtureTicketJournal, wakeTicket } from './dec026-feed-tickets.js';
import { assertClosedStream, type ClosedStream } from './dec026-closed-stream-proxy.js';

assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const tlsRoot = 'packages/relay/src/__tests__/fixtures/tls/';
const ca = readFileSync(tlsRoot + 'test-ca.crt');
setDefaultCACertificates([...rootCertificates, ca]);
const tls = { cert: readFileSync(tlsRoot + 'localhost.crt'), key: readFileSync(tlsRoot + 'localhost.key') };
const root = mkdtempSync(join(tmpdir(), 'dec026-feed-two-entry-'));
const count = 8, clientCount = count * 2 + 1, periodMs = 1000, totalTicks = 6, cellBytes = 64;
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
  localDurableMs?: number; relayAckDurableMs?: number; ownerAckConfirmedMs?: number; reopenedDurable?: boolean; senderWakeMs?: number; senderFetchStartedMs?: number; senderFetchReturnedMs?: number; senderAckDurableMs?: number; senderReopenedDurable?: boolean; senderRefused?: boolean; senderRefusedAtMs?: number };

async function run(slots: 2) {
  const directory = join(root, `slots-${slots}`), preparedAt = Date.now();
  const owners = Array.from({ length: count }, (_, ordinal) => {
    const keys = generateLeasedIndexKeyMaterialV1(), encryptionKey = randomBytes(32);
    const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
      derivationId: 'feed-wire-fixture', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(7),
      originalCommitment: createOriginalCommitmentV1(Buffer.from('independent legitimate fixture original'), generateOriginalCommitmentKeyV1()),
      createdAt: preparedAt - 1000, expiresAt: preparedAt + 120000 }, keys);
    const path = join(directory, `owner-${ordinal}.json`), local = OfflineRequestStore.open({ path, encryptionKey });
    local.retainGeneration(index, keys);
    const senderPath = join(directory, `sender-${ordinal}.json`), senderEncryptionKey = randomBytes(32);
    const senderLocal = OfflineRequestStore.open({ path: senderPath, encryptionKey: senderEncryptionKey });
    return { ordinal, keys, index, path, encryptionKey, local, senderLocal, senderPath, senderEncryptionKey,
      depositBytes: '', requestId: '', generationId: '', requestExpiresAt: 0, ackBytes: '', inboxKey: Buffer.alloc(32), senderKey: Buffer.alloc(32) };

  });
  const leased = new LeasedIndexStore();
  for (const owner of owners) assert.equal(leased.apply(serializeLeasedIndexOperationV1(owner.index), Date.now()).status, 'accepted');
  // Only initial publication setup is local. Actual relay handlers load this exact signed state.
  leased.save(join(directory, 'destination', 'client-held'));
  const entryProxies = [await proxy('127.0.0.1'), await proxy('127.0.0.1')], destinationProxy = await proxy('::1');
  const feedEntryProxies = [await proxy('127.0.0.1'), await proxy('127.0.0.1')], feedDestinationProxy = await proxy('::1');
  const proxies = [...entryProxies, destinationProxy, ...feedEntryProxies, feedDestinationProxy];
  const fixedEntryAssignments = Object.freeze(Array.from({ length: count }, (_, ordinal) => ordinal % 2));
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
  let idleFetches = 0, commitCalls = 0, ackCalls = 0, senderReads = 0;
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
    const binding = /^bind-entry-(0|1)$/.exec(phase);
    const role = key === 'transport:::1' ? 'destination' : key === 'transport:127.0.0.1' ? (limiterRoles.get(this) ?? (binding ? `entry-${binding[1]}` : 'unknown')) : 'unknown';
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
      assertActive(); ackCalls++; timelines[ordinal].relayAckDurableMs = relative(); owners[ordinal].ackBytes = args[0]; queue.push(count + ordinal);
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
    for (const [role, host, p] of [['entry-0', '127.0.0.1', entryProxies[0]], ['entry-1', '127.0.0.1', entryProxies[1]], ['destination', '::1', destinationProxy]] as const) {
      const relay = createRelayServer({ port: 0, host, persistDir: join(directory, role), identityPassphrase: 'bounded feed fixture', tls,
        privateEntryMix: false, privateReplyMix: false,
        admissionVerifier: { verifyAndSpend: (cap, context) => { assert(credentials); return credentials.destinationVerifier.verifyAndSpend(cap, context); } },
        relayDiscovery: { endpoints: [p.endpoint], reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1000000, availableBytes: 900000 } } });
      relays.push(relay); await relay.start(); p.forward(relay.getListeningPort()!);
    }
    const destinationDescriptor = relays[2].getRelayDescriptor()!;
    for (let entry = 0; entry < 2; entry++) {
      check(relays[entry].observeRelayDescriptor(destinationDescriptor) === 'accepted', 'each entry independently accepts signed destination descriptor');
      phase = `bind-entry-${entry}`; entryProxies[entry].phase(phase);
      const contact = await discoverRelayContactV1(createRelayContactHintV1('configured', entryProxies[entry].endpoint));
      check(contact.responder.relayId === relays[entry].getRelayDescriptor()!.relayId && !!contact.transportKey, 'charged fresh peer proof binds observer to the actual authorized entry identity');
    }
    check(new Set(relays.map(relay => relay.getRelayDescriptor()!.relayId)).size === 3, 'all three actual relay identities differ');
    phase = 'setup';
    credentials = await createHandoffAdmission(join(directory, 'funding'), destinationProxy.endpoint, 16);
    const provider = credentials.receiverProvider, senderProvider = credentials.senderProvider;
    for (const owner of owners) {
      const made = owner.senderLocal.createDeposit({ index: owner.index, requestNonce: randomBytes(16), payload: `bounded legitimate request ${owner.ordinal}`, replyCapability: 'fixture', createdAt: Date.now(), expiresAt: Date.now() + 90000, destinations: [{ relayId: destinationDescriptor.relayId, relayUrl: destinationProxy.endpoint }], reserveAdmission: reservation => senderProvider({ relayUrl: reservation.relayUrl, action: 'mailbox-deposit', requestBinding: reservation.requestBinding }) });
      owner.depositBytes = made.depositBytes; owner.requestId = made.requestId; owner.generationId = made.generationId;
      owner.requestExpiresAt = JSON.parse(owner.senderLocal.listOutbox()[0].originalRequestBytes).expiresAt;
      owner.inboxKey = deriveTicketKey(randomBytes(32), destinationDescriptor.relayId, made.generationId, 'inbox', entryProxies[fixedEntryAssignments[owner.ordinal]].endpoint, owner.index.expiresAt);
      owner.senderKey = deriveTicketKey(randomBytes(32), destinationDescriptor.relayId, made.generationId, 'sender-ack', entryProxies[fixedEntryAssignments[owner.ordinal]].endpoint, owner.requestExpiresAt);
    }
    const make = (direct: boolean, sender = false, ordinal = 0) => {
      const client = createRelayClient({ relayUrl: destinationProxy.endpoint,
        ...(direct ? {} : { privateEntryUrls: [entryProxies[fixedEntryAssignments[ordinal]].endpoint], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } }),
        fallbackUrls: [], admissionCapabilityProvider: direct || sender ? senderProvider : provider });
      clients.push(client); return client;
    };
    const feedKey = generateSigningKeyPair(), expectedPublic = feedKey.publicKey;
    const destinationFeedPeers = new Set<WebSocket>();
    const entryPeers = [new Set<WebSocket>(), new Set<WebSocket>()];
    for (const [host, p] of [['::1', feedDestinationProxy], ['127.0.0.1', feedEntryProxies[0]], ['127.0.0.1', feedEntryProxies[1]]] as const) {
      const server = createServer(tls), wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: 4096 });
      feedServers.push(server); feedListeners.push(wss);
      wss.on('connection', peer => {
        track(peer); peer.on('message', () => fail(new Error('feed clients must send no application frames')));
        if (p === feedDestinationProxy) { destinationFeedPeers.add(peer); peer.once('close', () => destinationFeedPeers.delete(peer)); }
        else { const entry = feedEntryProxies.indexOf(p); assert(entry >= 0); entryPeers[entry].add(peer); peer.once('close', () => entryPeers[entry].delete(peer)); }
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
    const backFeeds = [];
    for (let entry = 0; entry < 2; entry++) {
      const feed = await feedLink(feedDestinationProxy.endpoint); backFeeds.push(feed);
      feed.client.on('message', (raw, binary) => {
        try { assert(binary); const packet = Buffer.from(raw as Buffer); decodeBatch(packet); for (const peer of entryPeers[entry]) peer.send(packet, { binary: true }); }
        catch (error) { fail(error); }
      });
    }

    const receivedCounts = Array(clientCount).fill(0), lastTick = Array(clientCount).fill(0);
    const receivedPackets: Buffer[][] = Array.from({ length: clientCount }, () => []);
    const ticketIndexes = Array.from({ length: clientCount }, () => new FixtureTicketIndex<number>());
    const ticketJournals = Array.from({ length: clientCount }, (_, id) => new FixtureTicketJournal(join(directory, `ticket-${id}.json`)));
    for (let id = 0; id < count*2; id++) {
      const owner = owners[id % count], key = id < count ? owner.inboxKey : owner.senderKey;
      ticketIndexes[id].register(0, key, id, () => active && Date.now() < owner.index.expiresAt && (id < count || (Date.now() < owner.requestExpiresAt && !owner.senderLocal.listOutbox()[0].generations[0].ackBytes)));
    }
    const batchesReceived = deferred<void>();
    const links: Awaited<ReturnType<typeof feedLink>>[] = [];
    async function receive(ordinal: number) {
      assertActive(); const owner = owners[ordinal], row = timelines[ordinal];
      assert.equal(row.fetchStartedMs, undefined); row.fetchStartedMs = relative();
      inFlight++; activeFetch++; peakInFlight = Math.max(peakInFlight, inFlight); peakFetch = Math.max(peakFetch, activeFetch);
      const client = make(false, false, ordinal);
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
    async function receiveSender(ordinal: number) {
      assertActive(); const owner = owners[ordinal], row = timelines[ordinal];
      assert.equal(row.senderFetchStartedMs, undefined); row.senderFetchStartedMs = relative(); senderReads++;
      const retained = owner.senderLocal.listOutbox().find(item => item.requestId === owner.requestId)!;
      assert(retained && retained.generations[0].ackBytes === null && Date.now() < owner.requestExpiresAt);
      const secretKey = Buffer.from(retained.senderSecretKey, 'base64url'), createdAt = Date.now();
      const q = createOfflineAckFetchRequestV1({ offlineRequestId: owner.requestId, clientLeaseId: retained.clientLeaseId,
        generationId: owner.generationId, createdAt, expiresAt: Math.floor(Math.min(createdAt+10000, Date.now()+deadline-performance.now())) }, { secretKey, publicKey: secretKey.subarray(32) });
      const client = make(false, true, ordinal);
      try {
        const result = await client.fetchOfflineDiscoveryAck(q); row.senderFetchReturnedMs = relative(); assertActive();
        assert.equal(result.status, 'acknowledged'); assert(result.status === 'acknowledged'); assert.equal(result.ackBytes, owner.ackBytes);
        owner.senderLocal.recordGenerationAck(owner.requestId, result.ackBytes); row.senderAckDurableMs = relative();
        owner.senderLocal.close(); owner.senderLocal = OfflineRequestStore.open({ path: owner.senderPath, encryptionKey: owner.senderEncryptionKey });
        const reopened = owner.senderLocal.listOutbox().find(item => item.requestId === owner.requestId)!;
        assert(reopened.state === 'acknowledged' && reopened.generations[0].ackBytes === owner.ackBytes); row.senderReopenedDurable = true;
      } catch (error) {
        // This arm is a deliberate unchanged-source-capacity counterexample. No retry/funding/fallback is invented.
        if (!(error instanceof Error) || !/closed|rejected|rate_limited/i.test(error.message)) throw error;
        row.senderRefused = true; row.senderRefusedAtMs = relative();
      } finally { client.disconnect(); }
    }
    for (let ordinal = 0; ordinal < clientCount; ordinal++) {
      const link = await feedLink(feedEntryProxies[ordinal < count*2 ? fixedEntryAssignments[ordinal % count] : 0].endpoint); links.push(link);
      link.client.on('message', (raw, binary) => {
        try {
          assert(binary); const packet = Buffer.from(raw as Buffer), tick = packet.readUInt32BE(8);
          assert.equal(tick, lastTick[ordinal] + 1); lastTick[ordinal] = tick; receivedCounts[ordinal]++;
          if (receivedCounts.every(value => value === totalTicks)) batchesReceived.resolve();
          const cells = decodeBatch(packet);
          receivedPackets[ordinal].push(packet);
          for (const cell of cells) for (let offset = 0; offset < cell.length; offset += 32) {
            const hit = ticketIndexes[ordinal].eligible(0, cell.subarray(offset, offset+32));
            if (!hit) continue;
            assert.equal(hit.scope, ordinal);
            if (!ticketJournals[ordinal].claim('scope', hit.ordinal)) continue;
            hit.consume();
            const sender = ordinal >= count, id = ordinal % count;
            if (sender) timelines[id].senderWakeMs = relative(); else timelines[id].clientWakeMs = relative();
            const job = (sender ? receiveSender(id) : receive(id)).then(() => {
              if (!sender || timelines[id].senderAckDurableMs !== undefined) ticketJournals[ordinal].completed('scope', hit.ordinal);
            });
            jobs.push(job); void job.catch(fail);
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
        assert(!fatal); tick++; const now = relative(), before = queue.length, emitted = queue.splice(0, slots*2);
        const tokens = Array.from({ length: slots*2 }, (_, i) => {
          if (i >= emitted.length) return randomBytes(32);
          const id = emitted[i], ordinal = id % count, sender = id >= count;
          if (!sender) { timelines[ordinal].batchTick = tick; timelines[ordinal].batchSentMs = now; }
          return wakeTicket(sender ? owners[ordinal].senderKey : owners[ordinal].inboxKey, 1);
        });
        const cells = Array.from({ length: slots }, (_, i) => Buffer.concat(tokens.slice(2*i, 2*i+2)));

        const header = Buffer.alloc(16); header.writeBigUInt64BE(BigInt(epoch)); header.writeUInt32BE(tick, 8); header.writeUInt32BE(slots, 12);
        const body = Buffer.concat([header, ...cells]), packet = Buffer.concat([body, sign(body, feedKey.secretKey)]);
        assert.equal(packet.length, 16 + slots * cellBytes + 64);
        assert.equal(destinationFeedPeers.size, 2); for (const peer of destinationFeedPeers) peer.send(packet, { binary: true });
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
          const send = owner.senderLocal.beginSend(owner.requestId, owner.generationId);
          const result = await client.depositOfflineDiscoveryReserved(send.depositBytes, send.reservations[0]);
          assert.equal(result.status, 'stored'); assert(result.receipt); owner.senderLocal.recordReceipt(owner.requestId, result.receipt); timelines[owner.ordinal].receiptObservedMs = relative();
        } finally { client.disconnect(); }
      });
      await wait(Promise.all(depositPromises));
      phase = 'delivery'; destinationProxy.phase('private-receiver-operations');
      await wait(feedFinished.promise); await wait(batchesReceived.promise); await wait(Promise.all(jobs));
      if (fatal) throw fatal;
      check(queue.length === 0 && commitCalls === count && ackCalls === count, 'eight unique commits drain and exact original ACKs durably accepted');
      check(jobs.length === count*2 && receivedCounts.every(v => v === totalTicks), 'all clients see every batch and exactly eight recipient plus eight sender jobs run');
      check(receivedPackets.every(packets => packets.every((packet, i) => packet.equals(receivedPackets[0][i]))), 'all owners, senders and unrelated client receive identical public batches');
      for (const owner of owners) {
        owner.local.close(); owner.local = OfflineRequestStore.open({ path: owner.path, encryptionKey: owner.encryptionKey });
        check(owner.local.listInbox().length === 1 && owner.local.pendingAcks().length === 0, 'reopened exactly-once durable receive and original ACK confirmation');
      }
      check(timelines.every(row => row.frontCommitMs! < row.batchSentMs! && row.batchSentMs! <= row.clientWakeMs! && row.clientWakeMs! <= row.localDurableMs! && row.localDurableMs! <= row.relayAckDurableMs! && row.relayAckDurableMs! <= row.ownerAckConfirmedMs!), 'all independent monotonic commit/feed/local/relay-ACK boundaries ordered');
      check(timelines.every(row => row.ownerAckConfirmedMs! - row.frontCommitMs! < 10000), 'every observed commit-to-ACK confirmation inside ten seconds');
      check(peakInFlight >= slots*2 && peakFetch >= slots*2, 'real recipient work overlaps within each multi-slot batch');
      check(batches[0].emittedOrdinals.length === 0 && batches.at(-1)!.emittedOrdinals.length === 0, 'idle cover batches retained on both sides of burst');
      check(batches[1].queueBefore === count, 'all eight distinct legitimate deposits committed before second fixed tick');
      check(JSON.stringify(timelines.map(row => row.batchTick).sort()) === JSON.stringify(Array.from({ length: count }, (_, i) => 2 + Math.floor(i / (slots*2)))), 'fixed slot width determines the actual queue drain waves');
      check(JSON.stringify(batches.flatMap(batch => batch.emittedOrdinals).filter(id => id < count)) === JSON.stringify([...timelines].sort((a,b) => a.frontCommitMs! - b.frontCommitMs!).map(row => row.ordinal)), 'front commit order is preserved by FIFO batching');
      if (outerTimer) { clearTimeout(outerTimer); outerTimer = undefined; }
      for (const link of links) await link.close(); for (const feed of backFeeds) await feed.close(); await Promise.all(feedClosed);
      check(closeCodes.every(code => code === 1000), 'all held feed WSS endpoints close normally');
      for (const client of clients) client.disconnect();
      const streamRows = await Promise.all(proxies.map((p, index) => p.audit(index >= 3)));
      const categories = ['receiver-entry-0', 'receiver-entry-1', 'destination-all-rpcs', 'feed-entry-0', 'feed-entry-1', 'feed-destination'];
      const stream = streamRows.map((records, index) => ({ category: categories[index], connections: records.length, naturalClosePass: records.every(record => record.naturalClosePass),
        up: records.reduce((n, r) => n + r.up, 0), down: records.reduce((n, r) => n + r.down, 0), records }));
      check(rateRows.every(row => row.accepted), 'every observed charge is accepted without changing any source gate');
      const admission = credentials.stats();
      check(admission['mailbox-deposit:accepted'] === count && admission['mailbox-fetch:accepted'] === 16 && Object.values(admission).reduce((a,b) => a+b,0) === 24, 'twenty-four distinct paid admissions fund all original reads without replay or refusal');
      const sourceUnits = Object.fromEntries(['entry-0','entry-1','destination'].map(role => [role, rateRows.filter(r => r.role === role && r.accepted && r.action === 'discovery').reduce((n,r) => n+r.units,0)]));
      check(sourceUnits['entry-0'] === 37 && sourceUnits['entry-1'] === 37 && sourceUnits.destination === 48, 'two fixed entries each use36 data units plus1 retained setup proof; destination uses48');
      check(senderReads === count && timelines.filter(row => row.senderAckDurableMs !== undefined).length === 8 && timelines.filter(row => row.senderRefused).length === 0, 'all eight original sender outboxes durably complete without source refusals');
      check(owners.every((owner, i) => (owner.senderLocal.listOutbox()[0].generations[0].ackBytes !== null) === (timelines[i].senderAckDurableMs !== undefined)), 'actual sender outbox proof exactly matches successful signed ACK fetches');
      check(ticketJournals.filter((journal, id) => id >= count && id < count*2 && journal.state('scope').pending).length === 0, 'all sixteen handled ticket obligations are complete');
      check(timelines.filter(row => row.senderAckDurableMs !== undefined).every(row => row.relayAckDurableMs! < row.senderWakeMs! && row.senderWakeMs! <= row.senderFetchReturnedMs! && row.senderFetchReturnedMs! <= row.senderAckDurableMs! && row.senderReopenedDurable), 'positive sender proof follows actual relay ACK, later feed, exact original fetch and durable reopened sender commit');
      return { slotsPerDestination: slots, intervalMs: periodMs, observedTicks: totalTicks, recipients: count, senders: count, nonRecipients: 1, ticketsPerCell: 2, ticketBytes: 32, plannedColdPrivateRpcs: 24, plannedEntryDiscoveryUnits: 72, fixedEntryAssignments, chargedSetupPeerProofUnits: 2,
        fixedBatchDataBytes: 16 + slots*cellBytes + 64, batches, timelines: timelines.map(row => ({ ...row,
          commitToLocalDurableMs: row.localDurableMs! - row.frontCommitMs!, commitToRelayAckDurableMs: row.relayAckDurableMs! - row.frontCommitMs!,
          commitToOwnerAckConfirmationMs: row.ownerAckConfirmedMs! - row.frontCommitMs! })),
        concurrency: { peakWholeReceiveAckJobs: peakInFlight, peakFetchRpcs: peakFetch, peakAckRpcs: peakAck },
        idleMailboxReads: idleFetches, receiverJobs: count, senderJobs: senderReads, triggeredDataJobs: jobs.length, stream, rate: { sourceUnits, rows: rateRows }, admission,
        inventory: credentials.inventory(), ticketLookupAttempts: clientCount*totalTicks*slots*2,
        deliveredDataBytesAcrossHeldFeedEdges: totalTicks*(16+slots*cellBytes+64)*(clientCount+2),
        configuration: { privateEntryMix: false, privateReplyMix: false, receiverTrafficBatchMs: 10, jitterMs: 0, privateEntries: 2, destinations: 1, preissuedTokensPerRole: 16 },
        feedNaturalClose: true, originalRpcNaturalClose: stream.slice(0, 3).every(row => row.naturalClosePass),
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
    for (const owner of owners) { owner.local.close(); owner.senderLocal.close(); }
    MailboxGenerationStore.prototype.depositPreauthorized = originalDeposit;
    MailboxGenerationStore.prototype.acknowledge = originalAck;
    MailboxGenerationStore.prototype.fetch = originalFetch;
    RateLimiter.prototype.checkMany = nativeRate;
  }
}
try {
  const rows = [];
  for (const slots of [2] as const) rows.push(await run(slots));
  const paths = ['scripts/dec026-feed-two-entry-control.ts','scripts/dec026-feed-tickets.ts','scripts/dec026-closed-stream-proxy.ts','packages/node/src/private-relay-client.ts',
    'packages/node/src/relay-client.ts','packages/node/src/offline-request-store.ts','packages/relay/src/server.ts',
    'packages/relay/src/mailbox-generation-store.ts','packages/relay/src/rate-limiter.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
  originalStdout(JSON.stringify({ kind: 'isolated-fixed-two-entry-two-phase-feed-wire', qualified: false, productChanges: 0, assertions, rows,
    boundary: 'Actual verified ordinary held WSS feed across two legs; unchanged real private routed receiver fetch/ACK and actual relay handlers/rate gates/configured admission. Signed initial publications seeded locally. Eight sender deposits use direct protected WSS, separately charged. Seventeen logical owner/sender/unrelated clients in one process, two separately authenticated entries on one host and one destination; fixture feed authorization/key provisioning and durability are not product facilities. Ticket grants/keys are fixture-provisioned, not a product entitlement. Fixed balanced pair-parity routes prepared before offers; all eight sender outboxes complete. Two setup peer proofs are charged; no reroll/reset. This is not independent operator or IP diversity qualification. No route diversity, packet/native audit, cover reaction traffic, full workload, global privacy or K6 qualification.',
    source: paths.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })) }, null, 2) + '\n');
} finally { process.stdout.write = originalStdout; rmSync(root, { recursive: true, force: true }); }

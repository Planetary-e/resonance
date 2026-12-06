/** Bounded two-leg traffic observation only. No product push/routing/admission implementation. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:https';
import { createServer as tcpServer, connect as tcpConnect, type AddressInfo, type Socket } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';
import { assertClosedStream, type ClosedStream } from './dec026-closed-stream-proxy.js';
import { generateIdentity, generateSigningKeyPair, generateEphemeralKeyPair, boxEncrypt, boxDecrypt, secretboxEncrypt, secretboxDecrypt, generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1, createOriginalCommitmentV1, createLeasedIndexV1, serializeLeasedIndexOperationV1, createOfflineDiscoveryRequestV1, encryptOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1, serializeOfflineDiscoveryDepositV1, createOfflineFetchRequestV1, parseClientHeldFrameV1, OFFLINE_FETCH_FRAME_TYPE, OFFLINE_ACK_FRAME_TYPE, createMessage, serializeMessage, parseMessage, verifyMessage } from '../packages/core/src/index.js';
import { relayTlsClientOptions } from '../packages/core/src/relay-transport.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
const tlsRoot = 'packages/relay/src/__tests__/fixtures/tls/';
const creds = { cert: readFileSync(tlsRoot + 'localhost.crt'), key: readFileSync(tlsRoot + 'localhost.key') };
const ca = readFileSync(tlsRoot + 'test-ca.crt'), PAD = 32768;
const root = mkdtempSync(join(tmpdir(), 'dec026-fanout-reaction-'));
let assertions = 0;
function check(value: unknown, label: string) { assert(value, label); assertions++; }
const json = (value: unknown) => JSON.stringify(value);
const dummyAdmission = { version: 2, kind: 'admission-capability', scheme: 'fixed-test-v1', issuer: 'fixture', token: 'A'.repeat(43), requestProof: 'B'.repeat(43) } as const;
function padded(value: string) { const bytes = Buffer.from(value); assert(bytes.length + 4 <= PAD); const out = randomBytes(PAD); out.writeUInt32BE(bytes.length); bytes.copy(out, 4); return out; }
function seal(raw: string, recipient: Uint8Array, sender: ReturnType<typeof generateEphemeralKeyPair>) { const v = boxEncrypt(padded(raw), recipient, sender.secretKey); return Buffer.concat([sender.publicKey, v.nonce, v.ciphertext]); }
function open(raw: Buffer, recipient: Uint8Array) { const clear = boxDecrypt(raw.subarray(56), raw.subarray(32, 56), raw.subarray(0, 32), recipient); assert(clear); const bytes = Buffer.from(clear), length = bytes.readUInt32BE(); assert(length + 4 <= bytes.length); return bytes.subarray(4, 4 + length).toString(); }
function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; }
async function proxy(host: '127.0.0.1' | '::1', target: number) {
    const state: ClosedStream = { connections: 0, errors: 0, forcedCleanup: false, frontend: side(), backend: side() };
    function side() { return { dataBytes: 0, endObserved: false, closed: false, closeHadError: false, apiRead: 0, apiWritten: 0, readableResidue: -1, writableResidue: -1 }; }
    const sockets = new Set<Socket>(), done = deferred();
    const server = tcpServer({ allowHalfOpen: true }, front => {
        state.connections++;
        assert.equal(state.connections, 1);
        const back = tcpConnect({ host: '127.0.0.1', port: target, allowHalfOpen: true });
        for (const [socket, stats] of [[front, state.frontend], [back, state.backend]] as const) {
            sockets.add(socket);
            socket.setNoDelay(true);
            socket.on('data', data => { stats.dataBytes += data.length; });
            socket.on('end', () => { stats.endObserved = true; });
            socket.on('error', () => { state.errors++; front.destroy(); back.destroy(); });
            socket.once('close', hadError => { Object.assign(stats, { closed: true, closeHadError: hadError, apiRead: socket.bytesRead, apiWritten: socket.bytesWritten, readableResidue: socket.readableLength, writableResidue: socket.writableLength }); if (state.frontend.closed && state.backend.closed)
                done.resolve(); });
        }
        front.pipe(back);
        back.pipe(front);
    });
    await new Promise<void>(resolve => server.listen(0, host, resolve));
    return { url: `wss://${host === '::1' ? '[::1]' : host}:${(server.address() as AddressInfo).port}`,
        async finish() { await done.promise; assertClosedStream(state); return structuredClone(state); },
        async close() { for (const socket of sockets)
            if (!socket.closed) {
                state.forcedCleanup = true;
                socket.destroy();
            } await new Promise<void>(resolve => server.close(() => resolve())); } };
}
async function arm(clientsCount: number, target: number, mode: 'pull' | 'fanout', ordinal: number) {
    const dir = join(root, 'arm-' + ordinal), now = Date.now(), Didentity = generateIdentity(), Dbox = generateEphemeralKeyPair(), leased = new LeasedIndexStore();
    const owners = Array.from({ length: clientsCount }, (_, i) => {
        const keys = generateLeasedIndexKeyMaterialV1();
        const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer', derivationId: 'fixture', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(7), originalCommitment: createOriginalCommitmentV1(Buffer.from('original'), generateOriginalCommitmentKeyV1()), createdAt: now - 1000, expiresAt: now + 60000 }, keys);
        assert.equal(leased.apply(serializeLeasedIndexOperationV1(index), now).status, 'accepted');
        const local = OfflineRequestStore.open({ path: join(dir, 'owner-' + i), encryptionKey: randomBytes(32), now: () => now });
        local.retainGeneration(index, keys);
        return { keys, index, local, wakeKey: randomBytes(32), lastSeq: 0, feedCells: [] as Buffer[], feedDone: deferred() };
    });
    const store = new MailboxGenerationStore({ directory: join(dir, 'relay'), relayIdentity: Didentity, currentIndex: (_lease, pub) => pub ? leased.currentByPublication(pub) : undefined,
        authorizedIndex: lease => leased.authorizedByLease(lease), indexForGeneration: g => leased.byGeneration(g), verifyAdmission: () => true });
    const sender = generateSigningKeyPair(), request = createOfflineDiscoveryRequestV1({ requestNonce: randomBytes(16), createdAt: now, expiresAt: now + 30000, payload: 'controlled valid incoming request', replyCapability: 'fixture' }, owners[target].index, sender);
    const deposit = createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(request), request, sender);
    assert.equal(store.deposit(serializeOfflineDiscoveryDepositV1(deposit), dummyAdmission, now).status, 'stored');
    const servers = [createServer(creds), createServer(creds)], listeners = servers.map(server => new WebSocketServer({ server, perMessageDeflate: false, maxPayload: 65536 }));
    const allSockets = new Set<WebSocket>(), closed: Promise<void>[] = [], feedPeers = new Set<WebSocket>(), jobs: Promise<unknown>[] = [];
    const tunnels: {
        hop: 'CE' | 'ED';
        plane: 'feed' | 'reaction';
        origin?: number;
        handle: Awaited<ReturnType<typeof proxy>>;
    }[] = [];
    const reactionDispatches: {
        origin: number;
        atRelativeMs: number;
    }[] = [];
    const tracesD: {
        type: string;
        scope: number;
        atRelativeMs: number;
    }[] = [], reactions = Array(clientsCount).fill(0), replies = Array(clientsCount).fill(0);
    let serverFeed: WebSocket | undefined, forced = false;
    const closeCodes: number[] = [];
    const start = performance.now(), feedEmissions: number[] = [];
    let opportunityAtRelativeMs = 0;
    const track = (socket: WebSocket) => {
        allSockets.add(socket);
        socket.on('error', () => { });
        const done = new Promise<void>(resolve => socket.once('close', code => { closeCodes.push(code); allSockets.delete(socket); resolve(); }));
        closed.push(done);
        return done;
    };
    const watchdog = setTimeout(() => { forced = true; for (const socket of allSockets)
        socket.terminate(); }, 15000);
    const openLink = async (serverIndex: number, hop: 'CE' | 'ED', plane: 'feed' | 'reaction', origin?: number) => {
        const host = hop === 'CE' && origin === 1 ? '::1' : '127.0.0.1';
        const handle = await proxy(host, (servers[serverIndex].address() as AddressInfo).port);
        tunnels.push({ hop, plane, origin, handle });
        const client = new WebSocket(handle.url + '/' + plane, { ...relayTlsClientOptions, ca, agent: false, rejectUnauthorized: true, followRedirects: false, perMessageDeflate: false, maxPayload: 65536, handshakeTimeout: 5000 });
        const done = track(client);
        await once(client, 'open');
        check((client as any)._socket.authorized && !((client as any)._socket.isSessionReused()), 'verified fresh TLS');
        return { client, async close() { client.close(1000); await done; } };
    };
    listeners[1].on('connection', (peer, req) => {
        track(peer);
        if (req.url === '/feed') {
            assert(!serverFeed);
            serverFeed = peer;
            return;
        }
        peer.once('message', (data, binary) => {
            assert(binary);
            const raw = Buffer.from(data as Buffer), body = parseClientHeldFrameV1(open(raw, Dbox.secretKey)) as any;
            let owner, reply;
            if (body.type === OFFLINE_FETCH_FRAME_TYPE) {
                owner = owners.find(o => o.index.publicationId === body.request.publicationId)!;
                assert(owner);
                tracesD.push({ type: 'fetch', scope: owners.indexOf(owner), atRelativeMs: performance.now() - start });
                reply = serializeMessage(createMessage('fixture-fetch-result', { deposits: store.fetch(body.request.mailboxId, now) }, Didentity));
            }
            else {
                assert.equal(body.type, OFFLINE_ACK_FRAME_TYPE);
                const ack = JSON.parse(body.ackBytes);
                owner = owners.find(o => o.index.clientLeaseId === ack.clientLeaseId)!;
                assert(owner);
                tracesD.push({ type: 'targeted-original-ACK', scope: owners.indexOf(owner), atRelativeMs: performance.now() - start });
                assert.equal(store.acknowledge(body.ackBytes, now).status, 'acknowledged');
                reply = serializeMessage(createMessage('ack', { ref: ack.ackId, status: 'ok' }, Didentity));
            }
            peer.send(seal(reply, raw.subarray(0, 32), Dbox), { binary: true });
        });
    });
    listeners[0].on('connection', (peer, req) => {
        track(peer);
        if (req.url === '/feed') {
            feedPeers.add(peer);
            peer.once('close', () => feedPeers.delete(peer));
            return;
        }
        peer.once('message', (data, binary) => {
            assert(binary);
            const job = (async () => {
                const downstream = await openLink(1, 'ED', 'reaction');
                const received = once(downstream.client, 'message');
                downstream.client.send(data, { binary: true });
                const [response, b] = await received;
                assert(b);
                await new Promise<void>((resolve, reject) => peer.send(response, { binary: true }, error => error ? reject(error) : resolve()));
                await downstream.close();
            })();
            jobs.push(job);
            void job.catch(() => { });
        });
    });
    const exchange = async (origin: number, body: string, preopened?: Awaited<ReturnType<typeof openLink>>) => {
        const link = preopened ?? await openLink(0, 'CE', 'reaction', origin), key = generateEphemeralKeyPair();
        reactions[origin]++;
        reactionDispatches.push({ origin, atRelativeMs: performance.now() - start });
        const got = once(link.client, 'message');
        link.client.send(seal(body, Dbox.publicKey, key), { binary: true });
        const [raw, b] = await got;
        assert(b);
        const packet = Buffer.from(raw as Buffer);
        assert(packet.subarray(0, 32).equals(Buffer.from(Dbox.publicKey)));
        const message = parseMessage(open(packet, key.secretKey));
        assert(verifyMessage(message) && message.from === Didentity.did);
        replies[origin]++;
        await link.close();
        return message;
    };
    const pull = async (origin: number, preopened?: Awaited<ReturnType<typeof openLink>>) => {
        const owner = owners[origin], q = createOfflineFetchRequestV1({ index: owner.index, createdAt: now, expiresAt: now + 10000 }, owner.keys);
        const response = await exchange(origin, json({ type: OFFLINE_FETCH_FRAME_TYPE, request: q, admission: dummyAdmission }), preopened);
        for (const bytes of (response.payload as any).deposits) {
            const received = owner.local.receive(bytes, now, { relayId: Didentity.did, relayUrl: 'wss://fixture.invalid/' });
            const response = await exchange(origin, json({ type: OFFLINE_ACK_FRAME_TYPE, ackBytes: received.ackBytes }));
            assert.equal((response.payload as any).status, 'ok');
            owner.local.markAcknowledged(received.ackBytes);
        }
    };
    try {
        for (const server of servers) {
            await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        }
        if (mode === 'fanout') {
            const feed = await openLink(1, 'ED', 'feed');
            feed.client.on('message', (data, binary) => { assert(binary); for (const peer of feedPeers)
                peer.send(data, { binary: true }); });
            const clientFeeds = [];
            for (let origin = 0; origin < clientsCount; origin++) {
                const link = await openLink(0, 'CE', 'feed', origin);
                clientFeeds.push(link);
                link.client.on('message', (data, binary) => {
                    assert(binary);
                    const cell = Buffer.from(data as Buffer), owner = owners[origin];
                    assert.equal(cell.length, 64);
                    owner.feedCells.push(cell);
                    const clear = secretboxDecrypt(cell.subarray(24), cell.subarray(0, 24), owner.wakeKey);
                    if (clear) {
                        const b = Buffer.from(clear), seq = b.readUInt32BE(), expiry = Number(b.readBigUInt64BE(4));
                        if (seq === 1 && owner.lastSeq === 0 && Date.now() < expiry) {
                            owner.lastSeq = seq;
                            const job = pull(origin);
                            jobs.push(job);
                            void job.catch(() => { });
                        }
                    }
                    if (owner.feedCells.length === 3)
                        owner.feedDone.resolve();
                });
            }
            const content = randomBytes(24);
            content.writeUInt32BE(1);
            content.writeBigUInt64BE(BigInt(Date.now() + 10000), 4);
            const box = secretboxEncrypt(content, owners[target].wakeKey), valid = Buffer.concat([box.nonce, box.ciphertext]);
            assert.equal(valid.length, 64);
            const cells = [randomBytes(64), valid, valid];
            const began = performance.now();
            for (let tick = 0; tick < cells.length; tick++)
                await new Promise<void>((resolve, reject) => setTimeout(() => {
                    feedEmissions.push(performance.now() - start);
                    if (tick === 1) opportunityAtRelativeMs = feedEmissions.at(-1)!;
                    serverFeed!.send(cells[tick], { binary: true }, error => error ? reject(error) : resolve());
                }, Math.max(0, began + (tick + 1) * 30 - performance.now())));
            await Promise.all(owners.map(o => o.feedDone.promise));
            await Promise.all(jobs);
            for (const owner of owners)
                check(owner.feedCells.length === 3 && owner.feedCells.every((v, i) => v.equals(cells[i])), 'identical received broadcast cells');
            for (const link of clientFeeds)
                await link.close();
            await feed.close();
        }
        else {
            const ready: Awaited<ReturnType<typeof openLink>>[] = [];
            for (let origin = 0; origin < clientsCount; origin++)
                ready.push(await openLink(0, 'CE', 'reaction', origin));
            // Match the valid wake's nominal second-tick event after connections are ready.
            await new Promise<void>(resolve => setTimeout(resolve, 60));
            opportunityAtRelativeMs = performance.now() - start;
            await Promise.all(owners.map((_, origin) => pull(origin, ready[origin])));
            await Promise.all(jobs);
        }
        await Promise.all(closed);
        await Promise.all(jobs);
        check(closeCodes.every(code => code === 1000), 'all endpoints normal close code1000');
        check(!forced && allSockets.size === 0, 'all TLS/WSS endpoints naturally closed');
        const wire: {
            hop: 'CE' | 'ED';
            plane: 'feed' | 'reaction';
            origin?: number;
            clientToServerEncryptedBytes: number;
            serverToClientEncryptedBytes: number;
            closedNaturally: boolean;
        }[] = [];
        for (const tunnel of tunnels) {
            const measured = await tunnel.handle.finish();
            wire.push({ hop: tunnel.hop, plane: tunnel.plane, ...(tunnel.hop === 'CE' ? { origin: tunnel.origin } : {}),
                clientToServerEncryptedBytes: measured.frontend.dataBytes, serverToClientEncryptedBytes: measured.backend.dataBytes, closedNaturally: true });
        }
        const expected = owners.map((_, i) => mode === 'pull' ? (i === target ? 2 : 1) : (i === target ? 2 : 0));
        check(json(reactions) === json(expected), 'exact fetch and targeted ACK reaction counts');
        check(json(replies) === json(expected), 'every dispatched reaction received a verified signed reply');
        check(reactionDispatches.every(row => row.atRelativeMs >= opportunityAtRelativeMs), 'every application dispatch follows its controlled event');
        check(owners.every((o, i) => o.local.listInbox().length === (i === target ? 1 : 0) && o.local.pendingAcks().length === 0), 'original durable receive and ACK only at addressed owner');
        const originTraffic = owners.map((_, origin) => wire.filter(w => w.hop === 'CE' && w.plane === 'reaction' && w.origin === origin).reduce((n, w) => n + w.clientToServerEncryptedBytes + w.serverToClientEncryptedBytes, 0));
        const selected = originTraffic.indexOf(Math.max(...originTraffic));
        check(selected === target, 'ciphertext byte volume identifies reacting origin in controlled window');
        check(tracesD.filter(e => e.type === 'targeted-original-ACK').length === 1, 'baseline retains exact targeted ACK observation');
        return { mode, clients: clientsCount, chosenScopeOrdinal: target, feedCellBytes: 64, feedEmissionsRelativeMs: feedEmissions,
            actualBroadcastCellsPerClient: owners.map(o => o.feedCells.length), identicalBroadcastCells: mode === 'fanout', reactionConnectionsByOrigin: reactions, reactionDispatches, opportunityAtRelativeMs,
            ciphertextReactionStreamBytesByOrigin: originTraffic, trafficOnlySelectedOrigin: selected,
            clientFacingEntryEdgeObserver: 'Distinct loopback address-family origins and fresh reaction socket/byte counts; no inner scope/type plaintext. The transparent proxies preserve this observer view; the entry server itself sees proxy loopback peers.',
            destinationObserver: { sharedEntryOrigin: true, events: tracesD, clientOriginFieldAbsent: true },
            globalWithChosenWakeKnowledgeCanAssociateScopeToOrigin: true, singleClientTrivial: clientsCount === 1,
            wire, originalInboxCounts: owners.map(o => o.local.listInbox().length) };
    }
    finally {
        clearTimeout(watchdog);
        for (const socket of allSockets)
            socket.terminate();
        for (const listener of listeners)
            await new Promise<void>(resolve => listener.close(() => resolve()));
        for (const server of servers)
            await new Promise<void>(resolve => server.close(() => resolve()));
        for (const tunnel of tunnels)
            await tunnel.handle.close();
        for (const owner of owners)
            owner.local.close();
    }
}
try {
    const rows = [];
    for (const clients of [2, 1])
        for (const target of clients === 2 ? [0, 1] : [0])
            for (const mode of ['pull', 'fanout'] as const)
                rows.push(await arm(clients, target, mode, rows.length));
    check(rows.length === 6, 'six bounded matched pull/fanout arms');
    console.log(JSON.stringify({ kind: 'isolated-two-leg-fanout-downstream-observer', qualified: false, productChanges: 0, assertions, rows,
        boundary: 'Actual verified ordinary WSS on both legs with byte-only transparent TCP proxies. Two logical clients are independently keyed but share one host; loopback address families make origins distinguishable. Original signed fetch/ACK bodies and real inbox/mailbox stores; synthetic admission and fixture public-box framing. No production private protocol, ingress/admission qualification, separate hosts, packet audit, global anonymity or K6 proof.',
        conclusion: 'Identical incoming broadcast cells do not make the entire trace identical: only recipient reacts. Matched pull already has a recipient-specific targeted ACK, so this controlled identification ability is not demonstrated to be novel. Destination plaintext scope view alone lacks transport-origin identity; combining selected-wake knowledge with origin traffic associates them in this fixture.',
        source: ['scripts/dec026-fanout-reaction-control.ts', 'scripts/dec026-closed-stream-proxy.ts', 'packages/core/src/relay-transport.ts', 'packages/core/src/crypto.ts', 'packages/core/src/client-held-rpc-v1.ts', 'packages/node/src/offline-request-store.ts', 'packages/relay/src/mailbox-generation-store.ts']
            .map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })) }, null, 2));
}
finally {
    rmSync(root, { recursive: true, force: true });
}

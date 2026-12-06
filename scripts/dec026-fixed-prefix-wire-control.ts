/** Isolated codec-only WSS experiment. No relay handler, native observer or evaluator. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import WebSocket, { WebSocketServer } from 'ws';
import { createRelayTestEndpoints } from '../packages/relay/src/__tests__/fixtures/relay-test-endpoint.js';
import { generateIdentity, generateSigningKeyPair } from '../packages/core/src/crypto.js';
import { createRelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { createRelayPrivateForwardV1, parseRelayPrivateForwardV1, serializeRelayPrivateForwardV1 } from '../packages/core/src/private-forward.js';
import { generateRelayTransportKeyV1, createPrivateRequestV1, createPrivateResponseV1, openPrivateEntryRequestV1, openPrivateDestinationRequestV1, openPrivateResponseV1, PrivateRequestReplayCacheV1, parsePrivateRequestLayerV1, parsePrivateResponseV1, serializePrivateRequestLayerV1, serializePrivateResponseV1 } from '../packages/core/src/private-envelope.js';
import { createLeasedIndexLookupRequestV1, LEASED_INDEX_LOOKUP_FRAME_TYPE, parseClientHeldFrameV1, CLIENT_HELD_RESPONSE_MESSAGE_TYPE } from '../packages/core/src/client-held-rpc-v1.js';
import { createMessage, serializeMessage, parseMessage, verifyMessage } from '../packages/core/src/protocol.js';
import { packFixedPrefix, unpackFixedPrefix, FIXED_PREFIX_SAVING, MAX_FIXED_PREFIX_LEGACY_BYTES } from './dec026-fixed-prefix-codec.js';
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0', 'TLS verification must remain enabled');
const tlsRoot = 'packages/relay/src/__tests__/fixtures/tls/';
const credentials = {
    cert: readFileSync(tlsRoot + 'localhost.crt'),
    key: readFileSync(tlsRoot + 'localhost.key')
};
setDefaultCACertificates([...rootCertificates, readFileSync(tlsRoot + 'test-ca.crt')]);
const now = Date.now(), entryIdentity = generateIdentity(), destinationIdentity = generateIdentity();
const entry = await generateRelayTransportKeyV1(entryIdentity, now), destination = await generateRelayTransportKeyV1(destinationIdentity, now);
let assertions = 0;
const receipts: any[] = [];
const forwardWitnesses: string[] = [];
const check = (condition: unknown, message: string) => { assert.ok(condition, message); assertions++; };
function negative(raw: string) {
    const wire = packFixedPrefix(raw);
    check(unpackFixedPrefix(wire).equals(Buffer.from(raw)), 'exact restore');
    for (const mutate of [
        (b: Buffer) => b.subarray(0, 8), (b: Buffer) => { b[0] ^= 1; return b; }, (b: Buffer) => { b.writeUInt32BE(0xffffffff, 4); return b; }, (b: Buffer) => { b.writeUInt32BE(0, 4); return b; }, (b: Buffer) => b.subarray(0, b.length - 1), (b: Buffer) => { b[b.length - 1] ^= 1; return b; }
    ]) {
        assert.throws(() => unpackFixedPrefix(mutate(Buffer.from(wire))));
        assertions++;
    }
    assert.throws(() => unpackFixedPrefix(Buffer.alloc(MAX_FIXED_PREFIX_LEGACY_BYTES + 1)));
    assertions++;
    assert.throws(() => packFixedPrefix(raw.replace('"ciphertext":"', '"ciphertext": "')));
    assertions++;
}
async function sample(request: Buffer, response: Buffer, label: string, signed = false) {
    const endpoints = await createRelayTestEndpoints(2, '127.0.0.1');
    try {
        const urls = endpoints.map(p => `wss://127.0.0.1:${p.port}/`);
        const descriptor = createRelayDescriptorV1({
            sequence: 1,
            endpoints: [urls[0]],
            reachability: 'direct',
            capabilities: {
                storesPublications: true,
                storesMailboxes: true,
                answersQueries: true,
                forwardsQueries: false,
                replicaExchange: false
            },
            supportedGroups: ['public'],
            storage: {
                capacityBytes: 1000000,
                availableBytes: 900000
            },
            issuedAt: now,
            expiresAt: now + 300000
        }, entryIdentity);
        const exchange = await createPrivateRequestV1(request, entry.attestation, destination.attestation, now + 1);
        const inner = await openPrivateEntryRequestV1(exchange.request, entry, new PrivateRequestReplayCacheV1(), now + 2);
        const opened = await openPrivateDestinationRequestV1(inner, destination, new PrivateRequestReplayCacheV1(), now + 2);
        check(Buffer.from(opened.data).equals(request), 'original destination plaintext');
        const reply = await createPrivateResponseV1(response, opened.responseKey, exchange.request.requestId, destination.attestation.relayId);
        const legacy = [serializePrivateRequestLayerV1(exchange.request), serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner, descriptor, entryIdentity, now + 2)), serializePrivateResponseV1(reply)];
        forwardWitnesses.push(legacy[1]);
        for (const raw of legacy)
            negative(raw);
        const encoded = legacy.map(packFixedPrefix);
        const tamperedEntry = Buffer.from(encoded[0]);
        tamperedEntry[8 + tamperedEntry.readUInt32BE(4) + 100] ^= 1;
        await assert.rejects(() => openPrivateEntryRequestV1(parsePrivateRequestLayerV1(unpackFixedPrefix(tamperedEntry).toString()), entry, new PrivateRequestReplayCacheV1(), now + 2));
        assertions++;
        const tamperedResponse = Buffer.from(encoded[2]);
        tamperedResponse[8 + tamperedResponse.readUInt32BE(4) + 100] ^= 1;
        await assert.rejects(() => openPrivateResponseV1(parsePrivateResponseV1(unpackFixedPrefix(tamperedResponse).toString()), exchange.responsePrivateKey, exchange.request.requestId, destination.attestation.relayId));
        assertions++;
        for (let i = 0; i < 3; i++)
            check(Buffer.byteLength(legacy[i]) - encoded[i].length === FIXED_PREFIX_SAVING, 'fixed saving');
        const oldLengths = [
            Buffer.byteLength(legacy[0]), Buffer.byteLength(legacy[1]), Buffer.byteLength(legacy[2]), Buffer.byteLength(legacy[2])
        ];
        for (const compact of [false, true]) {
            const servers = [createServer(credentials), createServer(credentials)];
            const peers = servers.map(s => new WebSocketServer({
                server: s,
                maxPayload: 512 * 1024,
                perMessageDeflate: false
            }));
            const counts = {
                clientSent: 0,
                entryReceived: 0,
                entryForwarded: 0,
                destinationReceived: 0,
                destinationSent: 0,
                entryBackReceived: 0,
                entryReturned: 0,
                clientReceived: 0
            };
            const sockets = new Set<WebSocket>();
            let downstream: WebSocket | undefined;
            let rejectRun!: (error: Error) => void;
            const failed = new Promise<never>((_, reject) => { rejectRun = reject; });
            void failed.catch(() => { });
            const guard = (work: () => Promise<void>) => { void work().catch(error => rejectRun(error instanceof Error ? error : Error(String(error)))); };
            const decode = (data: WebSocket.RawData, binary: boolean) => { check(binary === compact, 'strict negotiated fixture mode'); return compact ? unpackFixedPrefix(Buffer.from(data as Buffer)) : Buffer.from(data as Buffer); };
            const encode = (index: number) => compact ? encoded[index] : legacy[index];
            try {
                for (let i = 0; i < 2; i++) {
                    servers[i].listen(0, '127.0.0.1');
                    await once(servers[i], 'listening');
                    endpoints[i].forwardTo((servers[i].address() as any).port);
                }
                // Destination: decode the wire carrier, then use the original authenticated envelope.
                peers[1].on('connection', ws => {
                    sockets.add(ws);
                    ws.on('error', rejectRun);
                    ws.on('message', (data, binary) => guard(async () => {
                        counts.destinationReceived += (data as Buffer).byteLength;
                        const raw = decode(data, binary);
                        check(raw.equals(Buffer.from(legacy[1])), 'exact signed forward at destination');
                        const frame = parseRelayPrivateForwardV1(raw.toString());
                        const result = await openPrivateDestinationRequestV1(frame.destination, destination, new PrivateRequestReplayCacheV1(), now + 2);
                        check(Buffer.from(result.data).equals(request), 'WSS original request roundtrip');
                        if (signed)
                            parseClientHeldFrameV1(Buffer.from(result.data).toString());
                        const out = encode(2);
                        counts.destinationSent += Buffer.byteLength(out);
                        ws.send(out, {
                            binary: compact
                        });
                    }));
                });
                // Entry: forward the same signed inner envelope and return the received carrier unchanged.
                peers[0].on('connection', ws => {
                    sockets.add(ws);
                    ws.on('error', rejectRun);
                    ws.on('message', (data, binary) => guard(async () => {
                        counts.entryReceived += (data as Buffer).byteLength;
                        const raw = decode(data, binary);
                        check(raw.equals(Buffer.from(legacy[0])), 'exact entry at entry');
                        const layer = await openPrivateEntryRequestV1(parsePrivateRequestLayerV1(raw.toString()), entry, new PrivateRequestReplayCacheV1(), now + 2);
                        check(JSON.stringify(layer) === JSON.stringify(inner), 'same original inner envelope');
                        downstream = new WebSocket(urls[1], {
                            perMessageDeflate: false,
                            rejectUnauthorized: true
                        });
                        sockets.add(downstream);
                        downstream.on('error', rejectRun);
                        downstream.on('open', () => {
                            const out = encode(1);
                            counts.entryForwarded += Buffer.byteLength(out);
                            downstream!.send(out, {
                                binary: compact
                            });
                        });
                        downstream.on('message', (replyData, replyBinary) => guard(async () => {
                            counts.entryBackReceived += (replyData as Buffer).byteLength;
                            const restored = decode(replyData, replyBinary);
                            check(restored.equals(Buffer.from(legacy[2])), 'exact encrypted response at entry');
                            parsePrivateResponseV1(restored.toString());
                            counts.entryReturned += (replyData as Buffer).byteLength;
                            ws.send(compact ? Buffer.from(replyData as Buffer) : restored.toString(), {
                                binary: compact
                            });
                        }));
                    }));
                });
                // Client and independent encrypted-stream counters.
                const before = endpoints.map(e => e.traffic());
                const client = new WebSocket(urls[0], {
                    perMessageDeflate: false,
                    rejectUnauthorized: true
                });
                sockets.add(client);
                client.on('error', rejectRun);
                const done = new Promise<void>((resolve, reject) => {
                    client.on('open', () => {
                        const out = encode(0);
                        counts.clientSent += Buffer.byteLength(out);
                        client.send(out, {
                            binary: compact
                        });
                    });
                    client.on('message', (data, binary) => guard(async () => {
                        counts.clientReceived += (data as Buffer).byteLength;
                        const raw = decode(data, binary);
                        check(raw.equals(Buffer.from(legacy[2])), 'exact response at client');
                        const plain = await openPrivateResponseV1(parsePrivateResponseV1(raw.toString()), exchange.responsePrivateKey, exchange.request.requestId, destination.attestation.relayId);
                        check(Buffer.from(plain).equals(response), 'original response plaintext');
                        if (signed)
                            check(verifyMessage(parseMessage(Buffer.from(plain).toString())), 'original response signature');
                        client.close();
                        resolve();
                    }));
                    client.on('error', reject);
                });
                let timer: ReturnType<typeof setTimeout> | undefined;
                try {
                    await Promise.race([done, failed, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('codec fixture timeout')), 10000); })]);
                }
                finally {
                    if (timer)
                        clearTimeout(timer);
                }
                const closed = sockets.size ? Promise.all([...sockets].filter(s => s.readyState !== WebSocket.CLOSED).map(s => new Promise<void>(resolve => {
                    s.once('close', () => resolve());
                    if (s.readyState === WebSocket.OPEN)
                        s.close();
                    else
                        s.terminate();
                }))) : Promise.resolve();
                await closed;
                await new Promise<void>(resolve => setImmediate(resolve));
                await new Promise<void>(resolve => setImmediate(resolve));
                check(counts.clientSent === counts.entryReceived && counts.entryForwarded === counts.destinationReceived && counts.destinationSent === counts.entryBackReceived && counts.entryReturned === counts.clientReceived, 'all paired actual wire endpoints');
                const measured = [
                    counts.clientSent, counts.entryForwarded, counts.destinationSent, counts.entryReturned
                ];
                const dataBytes = measured.reduce((a, b) => a + b, 0);
                const streams = endpoints.map((endpoint, index) => {
                    const after = endpoint.traffic();
                    return after.clientToServerBytes + after.serverToClientBytes
                        - before[index].clientToServerBytes - before[index].serverToClientBytes;
                });
                const streamBytes = streams.reduce((a, b) => a + b, 0);
                check(measured.every((n, i) => n === oldLengths[i] - (compact ? FIXED_PREFIX_SAVING : 0)), 'actual wire length vs exact original bytes');
                check(streamBytes >= dataBytes, 'encrypted stream contains DATA');
                receipts.push({
                    label,
                    compact,
                    signedApplication: signed,
                    plaintextRequestBytes: request.length,
                    plaintextResponseBytes: response.length,
                    wireFrameBytes: measured,
                    dataBytes,
                    encryptedStreamBytes: streamBytes,
                    remainingStreamBytes: streamBytes - dataBytes,
                    pairedEndpointBytesAgree: true,
                    exactOriginalRoundtrip: true
                });
            }
            finally {
                for (const socket of sockets)
                    socket.terminate();
                await Promise.all(peers.map(p => new Promise<void>(resolve => p.close(() => resolve()))));
                await Promise.all(servers.map(s => new Promise<void>(resolve => s.close(() => resolve()))));
            }
        }
    }
    finally {
        await Promise.all(endpoints.map(e => e.close()));
    }
}
try {
    const lookup = createLeasedIndexLookupRequestV1({
        publicationId: `pub_${'P'.repeat(43)}`,
        createdAt: now,
        expiresAt: now + 10000
    }, generateSigningKeyPair());
    const signedRequest = Buffer.from(JSON.stringify({
        type: LEASED_INDEX_LOOKUP_FRAME_TYPE,
        request: lookup
    }));
    parseClientHeldFrameV1(signedRequest.toString());
    const signedResponse = Buffer.from(serializeMessage(createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE, {
        requestId: lookup.requestId,
        response: {
            kind: 'lookup',
            operationBytes: null
        }
    }, destinationIdentity)));
    await sample(signedRequest, signedResponse, 'genuine-signed-lookup', true);
    const frozen = JSON.parse(readFileSync('docs/handover/2026-12-05/dec026-offline-envelope-representation/frozen-mailbox-inputs.json', 'utf8'));
    const representatives = new Map<string, any>();
    for (const m of frozen.methods) {
        const key = m.request + '/' + m.response;
        if (!representatives.has(key))
            representatives.set(key, m);
    }
    // Every frozen request/response pair is opaque bytes here, not a replay of retained ciphertext or an admission experiment.
    check(representatives.size <= 32, 'bounded frozen fixture inputs');
    for (const [key, m] of representatives)
        await sample(Buffer.alloc(m.request, 17), Buffer.alloc(m.response, 31), 'frozen-size-' + key);
    // Two legal old forwards can have equal lengths despite different ciphertext buckets.
    const small = forwardWitnesses.reduce((a, b) => a.length < b.length ? a : b), large = forwardWitnesses.reduce((a, b) => a.length > b.length ? a : b);
    const whitespaceVariant = small.slice(0, -1) + ' '.repeat(Buffer.byteLength(large) - Buffer.byteLength(small)) + '}';
    parseRelayPrivateForwardV1(whitespaceVariant);
    check(Buffer.byteLength(whitespaceVariant) === Buffer.byteLength(large), 'legal equal old forward lengths');
    check(packFixedPrefix(whitespaceVariant).length === packFixedPrefix(large).length, 'fixed prefix preserves equal old lengths across buckets');
    check(unpackFixedPrefix(packFixedPrefix(whitespaceVariant)).equals(Buffer.from(whitespaceVariant)), 'legal whitespace restored exactly');
    const paired = receipts.filter(row => !row.compact).map(old => ({
        old,
        new: receipts.find(row => row.label === old.label && row.compact)
    }));
    let lengthComparisons = 0;
    for (const a of paired)
        for (const b of paired)
            for (let i = 0; i < 4; i++) {
                check(Math.sign(a.old.wireFrameBytes[i] - b.old.wireFrameBytes[i]) === Math.sign(a.new.wireFrameBytes[i] - b.new.wireFrameBytes[i]), 'eligible length equality/order preserved');
                lengthComparisons++;
            }
    const source = [
        'scripts/dec026-fixed-prefix-codec.ts', 'scripts/dec026-fixed-prefix-wire-control.ts', 'packages/core/src/private-envelope.ts', 'packages/core/src/private-forward.ts', 'package-lock.json'
    ].map(path => ({
        path,
        sha256: createHash('sha256').update(readFileSync(path)).digest('hex')
    }));
    console.log(JSON.stringify({
        kind: 'isolated-two-hop-WSS-codec-only',
        qualified: false,
        nativeRun: false,
        originalCapturedPayloadsAvailable: false,
        assertions,
        applicationAdmissionNotExercised: true,
        streamSamplingBoundary: 'after WebSocket close plus two event-loop turns; proxy TCP drain not attested',
        tcpDrainAttested: false,
        streamResidualClosedUpperBound: false,
        eligibleLengthComparisons: lengthComparisons,
        observableScope: 'eligible frame length vectors only; no cross-cohort or timing privacy proof',
        rows: receipts,
        source
    }, null, 2));
}
finally {
    setDefaultCACertificates(rootCertificates);
}

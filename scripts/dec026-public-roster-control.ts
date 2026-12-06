/** Isolated public-candidate mirror WSS control; no live relay or application handler. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import WebSocket, { WebSocketServer } from 'ws';
const { Sender } = createRequire(import.meta.url)('ws');
import { closedStreamProxy, assertClosedStream } from './dec026-closed-stream-proxy.js';
import { generateIdentity } from '../packages/core/src/crypto.js';
import { createRelayDescriptorV1, createRelayPeerRequestV1, createRelayPeerResponseV1,
  isRelayPeerResponseActiveV1, verifyRelayPeerRequestV1, type RelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { generateRelayTransportKeyV1 } from '../packages/core/src/private-envelope.js';
import { candidates, assertCandidateAge, ROSTER_REQUEST, MAX_ROSTER_BYTES, MAX_ROSTER_AGE_MS, type Row } from './dec026-public-roster.js';

assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const tlsRoot = 'packages/relay/src/__tests__/fixtures/tls/';
const server = createServer({ cert: readFileSync(tlsRoot+'localhost.crt'), key: readFileSync(tlsRoot+'localhost.key') });
setDefaultCACertificates([...rootCertificates, readFileSync(tlsRoot+'test-ca.crt')]);
const wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: MAX_ROSTER_BYTES });
const now = Date.now();
const identities = Array.from({ length: 8 }, () => generateIdentity());
const materials = await Promise.all(identities.map(id => generateRelayTransportKeyV1(id, now-1000)));
function descriptor(index: number, sequence = 1, availableBytes = 900000): RelayDescriptorV1 {
  return createRelayDescriptorV1({ sequence, endpoints: [`wss://relay${index}.example.test/`], reachability: 'direct',
    capabilities: { storesPublications: index < 5, storesMailboxes: index < 5, answersQueries: true, forwardsQueries: true, replicaExchange: false },
    supportedGroups: ['public'], storage: { capacityBytes: 1000000, availableBytes }, issuedAt: now-1000, expiresAt: now+3600000 }, identities[index]);
}
const rows: Row[] = identities.map((id, i) => ({ endpoint: `wss://relay${i}.example.test/`, relayId: id.did,
  role: i < 5 ? 'destination' : 'entry', descriptor: descriptor(i), key: materials[i].attestation }));
const pins = rows.map(({endpoint,relayId,role}) => ({endpoint,relayId,role}));
let mirrorRows = rows, responderDescriptor = rows[0].descriptor, responderKey = rows[0].key;
let hold = false, connections = 0;
const serverClosures: Promise<void>[] = [];
const attempts: unknown[] = [], serverTerminals: unknown[] = [];
const wire: { label: string; requestData: number; responseData: number; clientWritten: number; clientRead: number; serverRead: number; serverWritten: number }[] = [];
const serverCounters: { requestData: number; responseData: number; read: number; written: number }[] = [];
const checks: string[] = [];
function check(value: unknown, label: string) { assert(value, label); checks.push(label); }
function reject(work: () => unknown, label: string) { assert.throws(work); checks.push(label); }
const body = () => Buffer.from(JSON.stringify({ type: 'dec026-public-roster-candidates', version: 1, rows: mirrorRows }));
function frameLength(raw: string | Buffer, mask: boolean): number {
  return (Sender as any).frame(Buffer.from(raw), { fin: true, opcode: 1, mask, readOnly: true, rsv1: false })
    .reduce((n: number, b: Buffer) => n + b.length, 0);
}
wss.on('connection', socket => {
  connections++;
  serverClosures.push(new Promise<void>(resolve => socket.once('close', () => resolve())));
  const tcp = (socket as any)._socket;
  let receivedData = 0, emittedData = 0;
  socket.once('close', () => serverTerminals.push({ receivedData, emittedData, socketApiRead: tcp.bytesRead, socketApiWritten: tcp.bytesWritten }));
  const baseline = { read: tcp.bytesRead, written: tcp.bytesWritten };
  socket.on('error', () => {});
  socket.on('message', (raw, binary) => {
    assert(!binary);
    receivedData += Buffer.byteLength(raw as Buffer);
    if (hold) return;
    const request = raw.toString();
    let response: string;
    if (request === ROSTER_REQUEST) response = body().toString();
    else {
      const peer = JSON.parse(request);
      assert(verifyRelayPeerRequestV1(peer));
      response = JSON.stringify(createRelayPeerResponseV1(peer, [responderDescriptor], identities[0], Date.now(), responderKey));
    }
    emittedData += Buffer.byteLength(response);
    socket.send(response, error => {
      assert.ifError(error);
      serverCounters.push({ requestData: Buffer.byteLength(request), responseData: Buffer.byteLength(response),
        read: tcp.bytesRead-baseline.read, written: tcp.bytesWritten-baseline.written });
    });
  });
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `wss://127.0.0.1:${(server.address() as any).port}/`;
async function exchange(raw: string, label: string, signal?: AbortSignal, timeoutMs = 1000, endpoint = url): Promise<Buffer> {
  signal?.throwIfAborted();
  const countBefore = serverCounters.length;
  const socket = new WebSocket(endpoint, { agent: false, perMessageDeflate: false, followRedirects: false, rejectUnauthorized: true, maxPayload: MAX_ROSTER_BYTES, handshakeTimeout: timeoutMs });
  let outcome = 'failed-or-cancelled';
  const closed = new Promise<void>(resolve => socket.once('close', () => {
    const tcp = (socket as any)._socket;
    attempts.push({ label, outcome, socketApiRead: tcp?.bytesRead ?? null, socketApiWritten: tcp?.bytesWritten ?? null });
    resolve();
  }));
  const response = await new Promise<Buffer>((resolve, fail) => {
    let settled = false;
    const deadline = performance.now() + timeoutMs;
    const timer = setTimeout(() => finish(new Error('Fixture deadline')), timeoutMs);
    const onAbort = () => finish(new Error('Fixture cancelled'));
    let tcp: any, baseline: { read: number; written: number };
    const finish = (error?: Error, data?: Buffer) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      if (error) { socket.terminate(); fail(error); } else resolve(data!);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    socket.on('error', error => finish(error));
    socket.on('close', () => { if (!settled) finish(new Error('Fixture closed')); });
    socket.on('open', () => {
      if (settled || signal?.aborted || performance.now() >= deadline) { finish(new Error('Fixture deadline/cancel')); return; }
      tcp = (socket as any)._socket;
      check(tcp.isSessionReused() === false, label+': fresh TLS handshake, no session reuse');
      baseline = { read: tcp.bytesRead, written: tcp.bytesWritten };
      socket.send(raw);
    });
    socket.on('message', (data, binary) => {
      if (settled) return;
      if (binary || performance.now() >= deadline) { finish(new Error('Fixture response invalid/late')); return; }
      const buffer = Buffer.from(data as Buffer);
      wire.push({ label, requestData: Buffer.byteLength(raw), responseData: buffer.length,
        clientWritten: tcp.bytesWritten-baseline.written, clientRead: tcp.bytesRead-baseline.read,
        serverRead: 0, serverWritten: 0 });
      outcome = 'response-received';
      finish(undefined, buffer);
    });
  }).finally(async () => {
    if (socket.readyState === WebSocket.OPEN) socket.close();
    await closed;
  });
  const counter = serverCounters[countBefore], row = wire[wire.length-1];
  assert(counter);
  row.serverRead = counter.read; row.serverWritten = counter.written;
  check(row.requestData === counter.requestData && row.responseData === counter.responseData, label+': independent DATA counts equal');
  check(row.clientWritten === counter.read && row.clientRead === counter.written, label+': independent endpoint wire counts equal');
  check(row.clientWritten === frameLength(raw, true) && row.clientRead === frameLength(response, false), label+': actual socket increments equal text WS frames (no TLS cost claim)');
  return response;
}
try {
  const raw = await exchange(ROSTER_REQUEST, 'initial-public-roster');
  const first = candidates(raw, pins, Date.now());
  check(first.rows.length === 8, 'all configured rows validate atomically');
  assertCandidateAge(first, Date.now());
  reject(() => assertCandidateAge(first, first.fetchedAt+MAX_ROSTER_AGE_MS), 'local age boundary requires refresh');
  reject(() => assertCandidateAge(first, first.fetchedAt-1), 'clock rollback refuses candidate');
  const freshRequest = () => createRelayPeerRequestV1({ supportedGroups: [], maxPeers: 1 });
  const q1 = freshRequest();
  const proof1 = JSON.parse((await exchange(JSON.stringify(q1), 'original-fresh-proof')).toString());
  check(proof1.responderId === pins[0].relayId, 'fresh fixture responder matches configured identity');
  check(isRelayPeerResponseActiveV1(proof1, q1, Date.now()), 'original nonce-bound response verifies');
  check(!isRelayPeerResponseActiveV1(proof1, freshRequest(), Date.now()), 'old proof cannot answer another fresh request');

  // A correctly signed roster can remain time-valid while actual responder state changes.
  responderDescriptor = descriptor(0, 2, 0);
  const rotated = await generateRelayTransportKeyV1(identities[0], now);
  responderKey = rotated.attestation;
  const replay = candidates(await exchange(ROSTER_REQUEST, 'unobserved-change-mirror-replay'), pins, Date.now(), first);
  check(replay.rows[0].descriptor.storage.availableBytes > 0 && replay.rows[0].key.keyId !== responderKey.keyId,
    'fresh mirror fetch accepts signed old candidate despite unseen storage/key changes');
  const q2 = freshRequest();
  const proof2 = JSON.parse((await exchange(JSON.stringify(q2), 'original-proof-after-rotation')).toString());
  check(isRelayPeerResponseActiveV1(proof2, q2, Date.now()) && proof2.descriptors[0].storage.availableBytes === 0
    && proof2.transportKey?.keyId === responderKey.keyId, 'fresh original proof observes responder update; roster does not replace it');
  mirrorRows = structuredClone(rows);
  mirrorRows[0] = { ...mirrorRows[0], descriptor: responderDescriptor, key: responderKey };
  const updated = candidates(await exchange(ROSTER_REQUEST, 'published-refresh'), pins, Date.now(), first);
  check(updated.rows[0].descriptor.sequence === 2, 'published refresh accepts authentic newer signed metadata');
  reject(() => candidates(raw, pins, Date.now(), updated), 'observed sequence/key rollback refuses replay');
  reject(() => candidates(raw, pins, Math.max(...rows.map(r => r.key.expiresAt))), 'expired original transport metadata rejected');

  for (const [label, change] of [
    ['missing row', (r: Row[]) => r.pop()], ['extra row', (r: Row[]) => r.push(r[0])],
    ['duplicate row', (r: Row[]) => { r[1] = r[0]; }], ['role change', (r: Row[]) => { r[0].role = 'entry'; }],
    ['endpoint replacement', (r: Row[]) => { r[0].endpoint = 'wss://changed.example.test/'; }],
    ['wrong signing identity', (r: Row[]) => { r[0].relayId = r[1].relayId; }],
    ['descriptor tampering', (r: Row[]) => { r[0].descriptor.storage.availableBytes--; }],
    ['key replacement', (r: Row[]) => { r[0].key = r[1].key; }],
  ] as const) {
    const altered = structuredClone(rows); change(altered);
    reject(() => candidates(Buffer.from(JSON.stringify({type:'dec026-public-roster-candidates',version:1,rows:altered})), pins, Date.now()), label+' fails closed');
  }
  reject(() => candidates(Buffer.alloc(MAX_ROSTER_BYTES+1), pins, Date.now()), 'oversized snapshot refused before parse');
  const aborted = new AbortController(); aborted.abort();
  const before = connections;
  await assert.rejects(exchange(ROSTER_REQUEST, 'cancelled-before-open', aborted.signal));
  check(connections === before, 'pre-cancel dispatches no connection');
  hold = true;
  const heldAbort = new AbortController();
  const held = exchange(ROSTER_REQUEST, 'cancelled-inflight', heldAbort.signal);
  setTimeout(() => heldAbort.abort(), 20);
  await assert.rejects(held);
  checks.push('inflight cancellation installs no snapshot');
  await assert.rejects(exchange(ROSTER_REQUEST, 'timeout', undefined, 40));
  checks.push('withheld mirror response times out without candidate insertion');
  check(updated.rows[0].descriptor.sequence === 2, 'failed refresh cannot mutate prior accepted snapshot');
  // A distinct fresh connection prices the same whole-roster body, including natural TCP teardown.
  hold = false;
  mirrorRows = rows;
  const proxy = await closedStreamProxy((server.address() as any).port);
  let tlsStream;
  try {
    const downloaded = await exchange(ROSTER_REQUEST, 'whole-roster-closed-TLS-stream', undefined, 1000,
      `wss://127.0.0.1:${proxy.port}/`);
    check(downloaded.equals(raw), 'TLS proxy transfer preserves exact original controlled roster payload');
    candidates(downloaded, pins, Date.now());
    const observed = await proxy.finished();
    assertClosedStream(observed);
    const dataBytes = ROSTER_REQUEST.length + downloaded.length;
    const streamBytes = observed.frontend.dataBytes + observed.backend.dataBytes;
    check(streamBytes > dataBytes, 'Closed stream separately charges TLS HTTP WS and teardown');
    const wsBytes = wire.at(-1)!.clientRead + wire.at(-1)!.clientWritten;
    tlsStream = { ...observed, tlsSessionReused: false, dataBytes, wsBytes, streamBytes, nonDataBytes: streamBytes-dataBytes,
      nonWsBytes: streamBytes-wsBytes,
      boundary: 'Both-direction encrypted TCP payload at one proxy boundary, both FIN/end and close events before sampling, zero errors/forced cleanup/residue; no packet headers/retransmission/native audit.' };
    for (const [label, change] of [
      ['missing FIN', (v: typeof observed) => { v.backend.endObserved = false; }],
      ['missing close', (v: typeof observed) => { v.frontend.closed = false; }],
      ['read counter mismatch', (v: typeof observed) => { v.frontend.apiRead++; }],
      ['relay write mismatch', (v: typeof observed) => { v.backend.apiWritten++; }],
      ['forced cleanup', (v: typeof observed) => { v.forcedCleanup = true; }],
      ['socket error/reset', (v: typeof observed) => { v.errors++; }],
      ['buffered residue', (v: typeof observed) => { v.backend.writableResidue++; }],
    ] as const) {
      const changed = structuredClone(observed); change(changed);
      reject(() => assertClosedStream(changed), 'closed stream gate rejects '+label);
    }
  } finally { await proxy.close(); }
  await Promise.all(serverClosures);
  check(wss.clients.size === 0, 'every successful, cancelled and timed-out fixture socket joined closed');
  const sourcePaths = ['scripts/dec026-public-roster.ts','scripts/dec026-public-roster-control.ts','scripts/dec026-closed-stream-proxy.ts','packages/core/src/relay-discovery.ts','packages/core/src/private-discovery.ts','packages/core/src/private-route.ts','packages/node/src/private-relay-client.ts','packages/relay/src/server.ts'];
  console.log(JSON.stringify({ kind: 'isolated-public-roster-candidate-WSS', qualified: false, productionChanges: 0,
    stableApplicationClientIdentifier: false, requestOperationFields: 0, configuredRows: 8, maximumLocalCandidateAgeMs: MAX_ROSTER_AGE_MS,
    authoritativeFreshRouteContactsRemoved: 0, perCallRandomSelectionChanged: false, authorizationOrAdmissionExercised: false,
    originalNonceBoundProofHandler: 'fixture using unchanged core APIs; not relay admission/application integration',
    checks, wire, connections, attempts, serverTerminals, tlsStream,
    hypotheticalFetchCadenceScenario: { windowSeconds: 1800, fetchesAtStartAndEvery30Seconds: 61,
      maximumSampledRosterWsBytesPerFetch: Math.max(...wire.filter(r => r.label.includes('roster') || r.label.includes('mirror') || r.label.includes('refresh')).map(r => r.clientRead+r.clientWritten)),
      transportResidualOrFailureOverheadIncluded: false, authorizedFreshContactsRemoved: 0 },
    costBoundary: 'Endpoint WS counters exclude TLS. tlsStream adds one closed whole-roster encrypted TCP payload measurement with natural teardown. Packet headers/retransmissions and native audit remain outside; no compact/native savings credited.',
    result: 'Roster authenticates signed public candidates only. Fixed cadence cannot prove unobserved latest descriptor/key, actual entry/destination path or fresh per-operation authorization. Original proof retained; roster is added cost.',
    source: sourcePaths.map(path => ({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')})) },null,2));
} finally {
  for (const socket of wss.clients) socket.terminate();
  await new Promise<void>(resolve => wss.close(() => resolve()));
  await new Promise<void>(resolve => server.close(() => resolve()));
  setDefaultCACertificates(rootCertificates);
}

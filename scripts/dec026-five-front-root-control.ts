// OFFLINE ONLY. No runtime imports this module. Do not execute before native-release.
// This simple equality construction intentionally retains the public-root privacy RED.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nacl from 'tweetnacl';
import {
  generateSigningKeyPair, generateIdentity, generateLeasedIndexKeyMaterialV1,
  createOriginalCommitmentV1, generateOriginalCommitmentKeyV1, createLeasedIndexV1,
  createOfflineDiscoveryRequestV1, encryptOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryDepositV1, parseOfflineDiscoveryDepositV1, offlineDiscoveryAdmissionBindingV1,
  createOfflineFetchRequestV1, verifyOfflineFetchRequestV1, createAdmissionRequestBindingV2, createLeasedIndexGenerationIdV1, OFFLINE_FETCH_PAGE_LIMIT,
  parseOfflineDiscoveryAckV1, verifyOfflineDiscoveryAckForDepositV1,
  generateRelayTransportKeyV1, createPrivateRequestV1, openPrivateEntryRequestV1, openPrivateDestinationRequestV1,
  PrivateRequestReplayCacheV1, createPrivateResponseV1, serializePrivateResponseV1, openPrivateResponseV1,
  createRelayDescriptorV1, createRelayPrivateForwardV1, serializeRelayPrivateForwardV1, serializePrivateRequestLayerV1,
} from '../packages/core/src/index.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { measureCiphertextCarrier } from './dec026-ciphertext-carrier-control.js';

const periodMs = 5_000, at = Math.floor(Date.now() / periodMs) * periodMs, epoch = at / periodMs;
const maxScopes = 64, maxRows = OFFLINE_FETCH_PAGE_LIMIT, bodyBytes = 160, signatureBytes = 64;
const proofBytes = 256 * 32, certificateBytes = bodyBytes + 5 * signatureBytes;
const domain = Buffer.from('dec026/offline-five-front-root/v1\0');
const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest();
const fronts = Array.from({ length: 5 }, () => nacl.sign.keyPair());
const roster = hash(Buffer.concat(fronts.map(front => Buffer.from(front.publicKey))));
const encoding = hash('canonical-exact-signed-deposit-rows/sparse-sha256/complete-local-resident-cut/v1');
type View = ReadonlyMap<string, readonly string[]>;
type Row = { key: Buffer; rows: readonly string[] };
const bit = (key: Buffer, depth: number) => (key[depth >>> 3] >>> (7 - (depth & 7))) & 1;
const empty: Buffer[] = new Array(257);
empty[256] = hash(Buffer.concat([domain, Buffer.from('empty')]));
const branch = (left: Buffer, right: Buffer) => hash(Buffer.concat([domain, Buffer.from('node'), left, right]));
for (let depth = 255; depth >= 0; depth--) empty[depth] = branch(empty[depth + 1], empty[depth + 1]);
function rows(view: View): Row[] {
  assert(view.size <= maxScopes, 'scope capacity overflow');
  return [...view].filter(([, values]) => values.length > 0).map(([scope, values]) => {
    assert(values.length <= maxRows, 'page overflow');
    const canonical = [...values].sort();
    assert.equal(new Set(canonical).size, canonical.length, 'duplicate original row');
    for (const raw of canonical) {
      const parsed = parseOfflineDiscoveryDepositV1(raw);
      assert.equal(parsed.mailboxId, scope, 'directory scope mismatch');
      assert.equal(serializeOfflineDiscoveryDepositV1(parsed), raw);
    }
    return { key: hash(scope), rows: canonical };
  });
}
function leaf(row: Row) {
  return hash(Buffer.concat([domain, Buffer.from('leaf'), row.key, Buffer.from(JSON.stringify(row.rows))]));
}
function tree(values: Row[], depth = 0): Buffer {
  if (!values.length) return empty[depth];
  if (depth === 256) { assert.equal(values.length, 1, 'key collision'); return leaf(values[0]); }
  return branch(tree(values.filter(row => bit(row.key, depth) === 0), depth + 1),
    tree(values.filter(row => bit(row.key, depth) === 1), depth + 1));
}
function scopedProof(view: View, scope: string) {
  const key = hash(scope), siblings: Buffer[] = [];
  let values = rows(view);
  for (let depth = 0; depth < 256; depth++) {
    const side = bit(key, depth);
    siblings.push(tree(values.filter(row => bit(row.key, depth) !== side), depth + 1));
    values = values.filter(row => bit(row.key, depth) === side);
  }
  const originals = [...(view.get(scope) ?? [])].sort();
  return { originals, proof: Buffer.concat(siblings) };
}
function checkScope(root: Buffer, scope: string, originals: readonly string[], proof: Buffer) {
  assert.equal(proof.length, proofBytes, 'incomplete fixed proof');
  const key = hash(scope), canonical = [...originals].sort();
  assert.deepEqual(originals, canonical, 'noncanonical read');
  let current = canonical.length ? leaf({ key, rows: canonical }) : empty[256];
  for (let depth = 255; depth >= 0; depth--) {
    const sibling = proof.subarray(depth * 32, (depth + 1) * 32);
    current = bit(key, depth) === 0 ? branch(current, sibling) : branch(sibling, current);
  }
  assert(current.equals(root), 'scoped subset does not reconstruct complete root');
}
function common(view: View, cut = at, complete = true, page = 0, pages = 1) {
  const body = Buffer.alloc(bodyBytes); body[0] = 1; body[1] = Number(complete); body[2] = 1;
  roster.copy(body, 4); body.writeBigUInt64BE(BigInt(cut / periodMs), 36);
  body.writeBigUInt64BE(BigInt(cut - periodMs), 44); body.writeBigUInt64BE(BigInt(cut), 52);
  body.writeBigUInt64BE(BigInt(cut + periodMs), 60); encoding.copy(body, 68);
  tree(rows(view)).copy(body, 100); body.writeUInt32BE(maxScopes, 132); body.writeUInt32BE(maxRows, 136);
  body.writeUInt32BE(page, 140); body.writeUInt32BE(pages, 144);
  return body;
}
function statement(front: number, view: View, cut = at, complete = true, page = 0, pages = 1) {
  // Producer owns and exhaustively commits its complete bounded local snapshot.
  // It never signs a collector-supplied intersection or another front's root.
  const body = common(view, cut, complete, page, pages);
  return Buffer.concat([Buffer.from(fronts[front].publicKey), body,
    Buffer.from(nacl.sign.detached(Buffer.concat([domain, body]), fronts[front].secretKey))]);
}
function verifyStatement(raw: Buffer) {
  assert.equal(raw.length, 32 + bodyBytes + signatureBytes);
  const signer = raw.subarray(0, 32), body = raw.subarray(32, 32 + bodyBytes), signature = raw.subarray(32 + bodyBytes);
  const front = fronts.findIndex(value => Buffer.from(value.publicKey).equals(signer));
  assert(front >= 0, 'unselected front');
  assert(nacl.sign.detached.verify(Buffer.concat([domain, body]), signature, signer), 'signature');
  assert(body.subarray(4, 36).equals(roster), 'roster mismatch');
  assert(body.subarray(68, 100).equals(encoding), 'encoding mismatch');
  assert(body.subarray(148).every(value => value === 0), 'noncanonical reserved fields');
  return { front, body, signature };
}
function certificate(statements: Buffer[], refreshStarted: number, now: number) {
  assert.equal(statements.length, 5, 'missing endorsement');
  const signed = statements.map(verifyStatement);
  assert.equal(new Set(signed.map(row => row.front)).size, 5, 'duplicate signer');
  const first = signed[0].body;
  assert(signed.every(row => row.body.equals(first)), 'global disagreement remains disagreement');
  assert(first[0] === 1 && first[1] === 1 && first[2] === 1 && first[3] === 0, 'incomplete/unsupported cut');
  const cut = Number(first.readBigUInt64BE(52)), until = Number(first.readBigUInt64BE(60));
  assert(cut % periodMs === 0 && Number(first.readBigUInt64BE(36)) === cut / periodMs, 'epoch mismatch');
  assert(Number(first.readBigUInt64BE(44)) === cut - periodMs && until === cut + periodMs, 'cut gap');
  assert(cut >= refreshStarted && now >= cut && now < until, 'stale cut');
  assert.equal(first.readUInt32BE(140), 0); assert.equal(first.readUInt32BE(144), 1, 'pagination incomplete');
  assert.equal(first.readUInt32BE(132), maxScopes); assert.equal(first.readUInt32BE(136), maxRows);
  return Buffer.concat([first, ...signed.sort((a, b) => a.front - b.front).map(row => row.signature)]);
}
function collectorAccept(previous: Map<number, Buffer>, raw: Buffer) {
  const signed = verifyStatement(raw), prior = previous.get(signed.front);
  assert(!prior || prior.equals(raw), 'equivocation quarantines this cut');
  previous.set(signed.front, raw);
}

// Synthetic signed originals; original recipient parsing, identity and exact ACK remain in the control.
const keys = generateLeasedIndexKeyMaterialV1(), sender = generateSigningKeyPair();
const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
  derivationId: 'root-control', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64).fill(1),
  originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
  createdAt: at - periodMs, expiresAt: at + 86_400_000 }, keys);
function original(sequence: number) {
  const request = createOfflineDiscoveryRequestV1({ requestNonce: randomBytes(16), createdAt: at - 100,
    expiresAt: at + 60_000, payload: 'exact original ' + sequence, replyCapability: 'reply' }, index, sender);
  return serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(request), request, sender));
}
const raw = original(0), different = original(1), scope = parseOfflineDiscoveryDepositV1(raw).mailboxId;
const view = new Map([[scope, [raw]]]), blank: View = new Map();
const statements = fronts.map((_, i) => statement(i, view));
const cert = certificate(statements, at, at + 1); assert.equal(cert.length, certificateBytes);
const scoped = scopedProof(view, scope); checkScope(cert.subarray(100, 132), scope, scoped.originals, scoped.proof);
assert.throws(() => checkScope(cert.subarray(100, 132), scope, [], scoped.proof));
assert.throws(() => checkScope(cert.subarray(100, 132), scope, scoped.originals, scoped.proof.subarray(1)));
for (const differing of [blank, new Map([[scope, [raw, different]]]), new Map([[scope, [different]]])]) {
  assert.throws(() => certificate([...statements.slice(0, 4), statement(4, differing)], at, at + 1), /disagreement/);
}
assert.throws(() => certificate([...statements.slice(0, 3), statement(3, blank), statement(4, blank)], at, at + 1), /disagreement/);
assert.throws(() => certificate([statements[0], statements[0], ...statements.slice(2)], at, at + 1), /duplicate/);
assert.throws(() => certificate(statements.slice(1), at, at + 1), /missing/);
assert.throws(() => certificate(statements, at + 1, at + 2), /stale/);
assert.throws(() => certificate(statements, at, at + periodMs), /stale/);
assert.throws(() => certificate(fronts.map((_, i) => statement(i, view, at, false)), at, at + 1), /incomplete/);
assert.throws(() => certificate(fronts.map((_, i) => statement(i, view, at, true, 0, 2)), at, at + 1), /pagination/);
assert.throws(() => rows(new Map([[scope, Array.from({ length: maxRows + 1 }, () => raw)]])), /overflow/);
const observed = new Map<number, Buffer>(); collectorAccept(observed, statements[0]); collectorAccept(observed, statements[0]);
assert.equal(observed.size, 1); assert.throws(() => collectorAccept(observed, statement(0, blank)), /equivocation/);
const zero = fronts.map((_, i) => statement(i, blank)); const zeroCert = certificate(zero, at, at + 1);
// Counterexample, intentionally RED: public roots permit a known-empty dictionary guess.
assert(zeroCert.subarray(100, 132).equals(tree(rows(blank))));
assert(!cert.subarray(100, 132).equals(tree(rows(blank))));

const directory = mkdtempSync(join(tmpdir(), 'dec026-offline-root-'));
let credentials: Awaited<ReturnType<typeof createHandoffAdmission>> | undefined;
try {
  const actualNow = at + 1, url = 'wss://127.0.0.1:443/'; // No connection is opened.
  credentials = await createHandoffAdmission(join(directory, 'paid'), url, 1);
  // Controlled as-of-cut clock only: no empirical registration/deadline claim.
  const fetch = createOfflineFetchRequestV1({ index, createdAt: at, expiresAt: at + 8_000 }, keys);
  assert(verifyOfflineFetchRequestV1(fetch));
  let consent = true, activeGeneration = true;
  const gate = () => {
    assert(consent && activeGeneration, 'lock/revocation fences actual read');
    certificate(statements, fetch.createdAt, actualNow);
    assert(verifyOfflineFetchRequestV1(fetch), 'original caller signature');
    assert.equal(fetch.mailboxId, scope, 'scope mismatch');
    assert.equal(fetch.publicationId, index.publicationId, 'publication mismatch');
    assert.equal(fetch.clientLeaseId, index.clientLeaseId, 'lease mismatch');
    assert.equal(fetch.generationId, createLeasedIndexGenerationIdV1(index), 'generation mismatch');
    assert(index.createdAt <= actualNow && actualNow < index.expiresAt, 'inactive local index');
    assert(fetch.createdAt <= actualNow && actualNow < fetch.expiresAt, 'expired actual read');
  };
  assert(!verifyOfflineFetchRequestV1({ ...fetch, mailboxId: 'mbx_' + 'X'.repeat(43) }));
  assert.throws(() => createOfflineFetchRequestV1({ index, createdAt: actualNow, expiresAt: actualNow + 1000 }, generateLeasedIndexKeyMaterialV1()));
  gate(); const binding = createAdmissionRequestBindingV2('mailbox-fetch', fetch);
  const capability = credentials.receiverProvider({ relayUrl: url, action: 'mailbox-fetch', requestBinding: binding });
  const decision = await credentials.destinationVerifier.verifyAndSpend(capability, { action: 'mailbox-fetch', requestBinding: binding });
  assert.equal(decision.status, 'accepted'); gate();
  assert.equal(credentials.inventory()[0].reserved, 1);
  const store = OfflineRequestStore.open({ path: join(directory, 'recipient'), encryptionKey: randomBytes(32), now: () => at + 1 });
  try {
    store.retainGeneration(index, keys);
    for (const bytes of scoped.originals) {
      assert.equal(offlineDiscoveryAdmissionBindingV1(parseOfflineDiscoveryDepositV1(bytes)),
        offlineDiscoveryAdmissionBindingV1(parseOfflineDiscoveryDepositV1(raw)));
      const received = store.receive(bytes, at + 1);
      assert(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(received.ackBytes), parseOfflineDiscoveryDepositV1(bytes), index));
    }
  } finally { store.close(); }
  consent = false; assert.throws(gate, /fences/); consent = true; activeGeneration = false; assert.throws(gate, /fences/);
  assert.equal(credentials.inventory()[0].reserved, 1, 'rejection cannot allocate another owner token');
} finally { await credentials?.close(); rmSync(directory, { recursive: true, force: true }); }

const statementFrame = (value: Buffer) => JSON.stringify({ version: 1, kind: 'public-root-statement', statement: value.toString('base64') });
function acknowledgement(value: Buffer) {
  const body = Buffer.alloc(64); body[0] = 1; body.writeBigUInt64BE(BigInt(epoch), 8); hash(value).copy(body, 16);
  const signer = fronts[epoch % 5];
  const signed = Buffer.concat([Buffer.from(signer.publicKey), body,
    Buffer.from(nacl.sign.detached(Buffer.concat([domain, body]), signer.secretKey))]);
  return JSON.stringify({ version: 1, kind: 'public-root-receipt', receipt: signed.toString('base64') });
}
const pushData = Buffer.byteLength(statementFrame(statements[0])) + Buffer.byteLength(acknowledgement(statements[0]));
const readProofOverheadBinary = certificateBytes + proofBytes;
const readProofOverheadJson = Buffer.byteLength(JSON.stringify({ certificate: cert.toString('base64'), proof: scoped.proof.toString('base64') }));
const entrySigner = generateIdentity(), entry = await generateRelayTransportKeyV1(entrySigner, at);
const destination = await generateRelayTransportKeyV1(generateIdentity(), at);
const descriptor = createRelayDescriptorV1({ sequence: 1, endpoints: ['wss://127.0.0.1:443/'], reachability: 'direct',
  capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: false, replicaExchange: false },
  supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: at, expiresAt: at + 30_000 }, entrySigner);
async function envelope(requestBytes: number, responseBytes: number) {
  const request = new Uint8Array(requestBytes), response = new Uint8Array(responseBytes);
  const exchange = await createPrivateRequestV1(request, entry.attestation, destination.attestation, at + 1);
  const inner = await openPrivateEntryRequestV1(exchange.request, entry, new PrivateRequestReplayCacheV1(), at + 2);
  const opened = await openPrivateDestinationRequestV1(inner, destination, new PrivateRequestReplayCacheV1(), at + 2);
  assert.deepEqual(opened.data, request);
  const wrapped = await createPrivateResponseV1(response, opened.responseKey, exchange.request.requestId, destination.attestation.relayId);
  assert.deepEqual(await openPrivateResponseV1(wrapped, exchange.responsePrivateKey, exchange.request.requestId, destination.attestation.relayId), response);
  const outer = serializePrivateRequestLayerV1(exchange.request), forward = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner, descriptor, entrySigner, at + 2));
  const reply = serializePrivateResponseV1(wrapped);
  const directions = [measureCiphertextCarrier(outer, exchange.request.ciphertext), measureCiphertextCarrier(forward, inner.ciphertext),
    measureCiphertextCarrier(reply, wrapped.ciphertext), measureCiphertextCarrier(reply, wrapped.ciphertext)];
  return { directions, bothHopData: directions.reduce((sum, value) => sum + value, 0) };
}
const oldOwner = await envelope(1355, 13052);
const newOwnerBinary = await envelope(1355, 13052 + readProofOverheadBinary);
const newOwnerJson = await envelope(1355, 13052 + readProofOverheadJson);
const fiveIndependentRootsOwnerBinary = await envelope(1355, 13052 + 5 * proofBytes + 608);
const fiveIndependentRootsOwnerJson = await envelope(1355, 13052 + Math.ceil((5 * proofBytes + 608) / 3) * 4 + 128);
const directoryProfiles = [1, 64, 378].flatMap(scopes => [1, 16].map(recordsPerScope => {
  // Fixed-cap complete directory, not actual occupancy: no free variable delta/gossip.
  const binaryBytes = 256 + scopes * (36 + 32 * recordsPerScope);
  const frameBytes = Buffer.byteLength(JSON.stringify({ version: 1, kind: 'public-complete-directory', directory: Buffer.alloc(binaryBytes).toString('base64') }));
  return { scopes, recordsPerScope, binaryBytes, frameBytes, fourPushDataPerEpochWithAck: 4 * (frameBytes + 271),
    directDataAtFiveSecondEpochFor1800Seconds: 4 * (frameBytes + 271) * 360,
    directDataAtFiveSecondEpochFor16200Seconds: 4 * (frameBytes + 271) * 3240 };
}));
const privatelyRoutedOperatorPush = await envelope(Buffer.byteLength(statementFrame(statements[0])), Buffer.byteLength(acknowledgement(statements[0])));
const scenarios = [1800, 16200].flatMap(durationSeconds => [5, 10, 30, 60].map(periodSeconds => {
  const epochs = Math.ceil(durationSeconds / periodSeconds), pushes = epochs * 4;
  return { durationSeconds, periodSeconds, epochs, pushes, directPublicData: pushes * pushData,
    privatelyRoutedData: pushes * privatelyRoutedOperatorPush.bothHopData,
    nextPublicCutMaximumWaitMs: periodSeconds * 1000, requestDeadlineMs: 10000,
    guaranteedFreshReadWithinDeadline: false,
    metadataPushesPerMinute: 240 / periodSeconds,
    directMetadataPushesPerFrontPerMinuteAverage: 48 / periodSeconds,
    coldPrivateEntryDiscoveryUnitsPerMinuteWorstSharedEntry: 720 / periodSeconds,
    directMetadataResidualPerPush: 'Unmeasured setup, framing, transport, physical bytes and retries remain additional',
    ownerSavingFor334Binary: 334 * (5 * oldOwner.bothHopData - newOwnerBinary.bothHopData),
    netBinaryDataSavingWithDirectMetadata: 334 * (5 * oldOwner.bothHopData - newOwnerBinary.bothHopData) - pushes * pushData,
    netBinaryDataSavingWithPrivateMetadata: 334 * (5 * oldOwner.bothHopData - newOwnerBinary.bothHopData) - pushes * privatelyRoutedOperatorPush.bothHopData };
}));
console.log(JSON.stringify({ kind: 'offline-five-front-complete-root-equality', networkConnections: 0, runtimeChanges: false,
  qualified: false, privacyStatus: 'RED: public known-empty/small-set dictionary oracle; no privacy approval',
  originalOwnerAllowance: 64, warmupOwnerTokens: 15, ownerSuccessfulReadTokens: 1, operatorPushesPerPublicEpoch: 4,
  statementBinaryBytes: statements[0].length, certificateBytes, proofBytes, readProofOverheadBinary, readProofOverheadJson,
  operatorPushFrameBytes: Buffer.byteLength(statementFrame(statements[0])), operatorAckFrameBytes: Buffer.byteLength(acknowledgement(statements[0])),
  operatorDirectDataPerEpoch: pushData * 4, operatorFunding: 'Separate explicit operator-funded RPCs, not an owner capability and not free gossip',
  oldOwner, newOwnerBinary, newOwnerJson, privatelyRoutedOperatorPush, scenarios,
  directoryVariantLowerBounds: { fiveIndependentRootsOwnerBinary, fiveIndependentRootsOwnerJson, directoryProfiles,
    completeProtocolImplemented: false, pricingOnly: true, 
    requirement: 'Every authenticated full directory is prefetched independently of owner reads; every required original already local; missing data or history remains incomplete' },
  fallback: {
    noEligibleCertificateBeforeOwnerRead: { ownerTokens: 5, bothHopData: 5 * oldOwner.bothHopData },
    failedNewReadThenFiveOrdinaryReads: { ownerTokens: 6, bothHopData: newOwnerBinary.bothHopData + 5 * oldOwner.bothHopData },
    validLocalReadReusedThenFourOrdinaryReads: { ownerTokens: 5, bothHopData: newOwnerBinary.bothHopData + 4 * oldOwner.bothHopData },
    atSixteenMailboxesAfterWarmup: { healthyOwnerTokens: 31, margin: 33,
      fourExtraTokenFallbacksAllowed: 8, fiveExtraTokenFallbacksAllowed: 6 },
  },
  controls: ['complete equality only', 'partial replicas', 'ACK-cleared divergence', 'old duplicate/different unsolicited deposit',
    'missing/duplicate signer', 'equivocation', 'stale cut', 'incomplete page/overflow', 'tampered subset/truncated proof',
    'one offline configured blind-token verification; controlled clock signed fetch/recipient parse/ACK', 'lock/revoke after admission', 'public-empty dictionary counterexample'],
  limitations: ['All five false completeness attestations cannot prove truthful remote storage.',
    'A root is only an as-of-cut attestation; post-cut arrivals remain outside that proof.',
    'All scope authorization and generation validity must be rechecked at actual read and before durable receipt.',
    'Metadata hang/mismatch uses incomplete or original full scan under the same deadline; no free retry or deadline reset.',
    'JSON proof class, static byte savings and operator-funded status do not prove physical cost or K6.',
    'Only old N1 owner front reads are substituted; requester C11 pages and other costs remain untouched.',
    'Fixed epochs do not close in-flight boundaries: the same accepted deposit can straddle two independent local cuts.',
    'The 16200-second case is a rate-floor sensitivity, not a measured duration; operator epochs continue without owners.'],
  sourceSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex') }, null, 2));

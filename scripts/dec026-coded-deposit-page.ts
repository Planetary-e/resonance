// Offline read-plane control. Full original deposits stay in the independent stores.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nacl from 'tweetnacl';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import {
  createLeasedIndexV1, generateLeasedIndexKeyMaterialV1, createOriginalCommitmentV1, generateOriginalCommitmentKeyV1,
  createOfflineDiscoveryRequestV1, encryptOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryDepositV1, parseOfflineDiscoveryDepositV1, offlineDiscoveryAdmissionBindingV1,
  generateSigningKeyPair, generateIdentity, parseOfflineDiscoveryAckV1, verifyOfflineDiscoveryAckForDepositV1,
  generateRelayTransportKeyV1, createPrivateRequestV1, openPrivateEntryRequestV1, openPrivateDestinationRequestV1,
  PrivateRequestReplayCacheV1, createPrivateResponseV1, serializePrivateResponseV1, parsePrivateResponseV1, openPrivateResponseV1,
} from '../packages/core/src/index.js';
import { pack, unpack } from './dec026-offline-envelope-codec.js';

const prime = (1n << 255n) - 19n;
const threshold = 4;
const fieldBytes = 32, limbBytes = 31, payloadBytes = 10240;
const stripes = Math.ceil(payloadBytes / (threshold * limbBytes));
const shareBytes = stripes * fieldBytes;
const slotBytes = 32 + shareBytes + 32 + 24 + 16; // Private digest, share, ephemeral public key, nonce, tag.
const domain = Buffer.from('dec026/offline-coded-page/v1\0');
const now = 1_800_000_000_000;
const mod = (x: bigint) => (x % prime + prime) % prime;
const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest();
const number = (bytes: Uint8Array) => BigInt('0x' + Buffer.from(bytes).toString('hex'));
const encode = (n: bigint, width: number) => Buffer.from(n.toString(16).padStart(width * 2, '0'), 'hex');
function coordinate(front: Uint8Array) {
  return 1n + number(hash(Buffer.concat([domain, front]))) % (prime - 1n);
}

function paddedDeposit(raw: string) {
  const deposit = parseOfflineDiscoveryDepositV1(raw);
  assert.equal(serializeOfflineDiscoveryDepositV1(deposit), raw);
  const packed = pack(raw, deposit.envelope.ciphertext);
  assert(packed.length <= payloadBytes - 2);
  const full = Buffer.alloc(stripes * threshold * limbBytes);
  full.writeUInt16BE(packed.length); packed.copy(full, 2);
  return full;
}

function share(full: Buffer, x: bigint) {
  const chunks = [];
  for (let offset = 0; offset < full.length; offset += limbBytes * threshold) {
    let y = 0n;
    for (let i = threshold - 1; i >= 0; i--) {
      const start = offset + i * limbBytes;
      y = mod(y * x + number(full.subarray(start, start + limbBytes)));
    }
    chunks.push(encode(y, fieldBytes));
  }
  return Buffer.concat(chunks);
}

function reciprocal(value: bigint) {
  assert(value !== 0n, 'Duplicate coordinate');
  let power = prime - 2n, result = 1n, base = value;
  while (power) {
    if (power & 1n) result = mod(result * base);
    base = mod(base * base); power >>= 1n;
  }
  return result;
}

interface Piece { fingerprint: Buffer; x: bigint; bytes: Buffer; front: number }
function reconstruct(pieces: Piece[]) {
  assert.equal(pieces.length, threshold);
  const basis = pieces.map(({ x }, i) => {
    let coefficients = [1n], denominator = 1n;
    for (const [j, other] of pieces.entries()) {
      if (j === i) continue;
      const next = new Array<bigint>(coefficients.length + 1).fill(0n);
      coefficients.forEach((value, degree) => {
        next[degree] = mod(next[degree] - other.x * value);
        next[degree + 1] = mod(next[degree + 1] + value);
      });
      coefficients = next;
      denominator = mod(denominator * (x - other.x));
    }
    const inverse = reciprocal(denominator);
    return coefficients.map(c => mod(c * inverse));
  });
  const result = [];
  for (let i = 0; i < shareBytes; i += fieldBytes) {
    const values = pieces.map(p => number(p.bytes.subarray(i, i + fieldBytes)));
    assert(values.every(y => y < prime));
    for (let degree = 0; degree < threshold; degree++) {
      const value = mod(values.reduce((acc, y, j) => acc + y * basis[j][degree], 0n));
      assert(value < (1n << BigInt(8 * limbBytes)));
      result.push(encode(value, limbBytes));
    }
  }
  const full = Buffer.concat(result);
  assert(hash(full).equals(pieces[0].fingerprint), 'Deposit digest mismatch');
  const length = full.readUInt16BE(0);
  assert(length > 0 && length <= payloadBytes - 2 && full.subarray(2 + length).every(v => v === 0));
  const raw = unpack(full.subarray(2, 2 + length)).toString();
  assert(paddedDeposit(raw).equals(full));
  return { raw, full };
}

const fronts = Array.from({ length: 5 }, (_, i) => {
  const identity = generateIdentity();
  return { identity, destination: { relayId: identity.did, relayUrl: 'wss://127.0.0.1:' + (9101 + i) + '/' } };
});
type Query = { nonce: Buffer; previous: number; through: number; expires: number; capacity: number };
const queries = fronts.map((_, i): Query => ({
  nonce: randomBytes(32), previous: 100 + i, through: 103 + i, expires: now + 8000, capacity: 10,
}));
function header(q: Query, overflow: boolean) {
  const raw = Buffer.alloc(64);
  raw[0] = 1; raw[1] = q.capacity; raw[2] = Number(overflow);
  raw.writeBigUInt64BE(BigInt(q.previous), 8); raw.writeBigUInt64BE(BigInt(q.through), 16);
  raw.writeBigUInt64BE(BigInt(q.expires), 24); q.nonce.copy(raw, 32);
  return raw;
}
function makePage(front: number, rows: string[], q: Query) {
  const { identity } = fronts[front], x = coordinate(identity.publicKey);
  const slots = Array.from({ length: q.capacity }, (_, i) => {
    const raw = rows[i], ephemeral = nacl.box.keyPair(), nonce = randomBytes(24);
    let publicKey: Uint8Array, plain: Buffer;
    if (raw === undefined) {
      publicKey = nacl.box.keyPair().publicKey;
      plain = randomBytes(shareBytes + 32);
    } else {
      const full = paddedDeposit(raw);
      publicKey = Buffer.from(parseOfflineDiscoveryDepositV1(raw).envelope.mailboxEncryptionKey, 'base64');
      plain = Buffer.concat([hash(full), share(full, x)]);
    }
    return Buffer.concat([ephemeral.publicKey, nonce, nacl.box(plain, nonce, publicKey, ephemeral.secretKey)]);
  });
  const body = Buffer.concat([header(q, rows.length > q.capacity), ...slots]);
  return Buffer.concat([body, nacl.sign.detached(Buffer.concat([domain, body]), identity.secretKey)]);
}
function openPage(front: number, page: Buffer, q: Query, at: number, recipients: Uint8Array[]): Piece[] {
  assert(at < q.expires && q.through >= q.previous && q.capacity > 0);
  assert.equal(page.length, 128 + slotBytes * q.capacity);
  const body = page.subarray(0, -64);
  const expected = fronts[front].identity.publicKey;
  assert(nacl.sign.detached.verify(Buffer.concat([domain, body]), page.subarray(-64), expected));
  assert(body.subarray(0, 64).equals(header(q, false)), 'Overflow, replay or different query');
  const result: Piece[] = [];
  for (let i = 0; i < q.capacity; i++) {
    const slot = body.subarray(64 + i * slotBytes, 64 + (i + 1) * slotBytes);
    for (const key of recipients) {
      const plain = nacl.box.open(slot.subarray(56), slot.subarray(32, 56), slot.subarray(0, 32), key);
      if (plain) result.push({ front, x: coordinate(expected), fingerprint: Buffer.from(plain.subarray(0, 32)), bytes: Buffer.from(plain.subarray(32)) });
    }
  }
  return result;
}

// Five independent sources allow at most five four-source combinations per digest.
function recover(observations: Piece[]) {
  const sources = new Map<number, Piece>();
  for (const piece of observations) {
    if (!fronts[piece.front] || piece.x !== coordinate(fronts[piece.front].identity.publicKey)) return;
    const previous = sources.get(piece.front);
    if (previous && (!previous.fingerprint.equals(piece.fingerprint) || !previous.bytes.equals(piece.bytes))) return;
    sources.set(piece.front, piece);
  }
  const group = [...sources.values()];
  if (new Set(group.map(row => row.x)).size !== group.length || group.length < threshold || group.length > 5) return;
  if (!group.every(piece => piece.fingerprint.equals(group[0].fingerprint))) return;
  const sets = group.length === threshold ? [group] : group.map((_, index) => group.filter((__, i) => i !== index));
  for (const candidate of sets) {
    try {
      const { raw, full } = reconstruct(candidate);
      return { raw, sources: group.filter(p => share(full, p.x).equals(p.bytes)).map(p => fronts[p.front].destination) };
    } catch { /* Try the other four verified front observations. */ }
  }
}

const keys = generateLeasedIndexKeyMaterialV1(), sender = generateSigningKeyPair();
const commitment = createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1());
const index = (leaseSequence: number) => createLeasedIndexV1({ leaseSequence, semanticRevision: 0, groupId: 'public', itemType: 'need',
  derivationId: 'fixed', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64).fill(1), originalCommitment: commitment,
  createdAt: now, expiresAt: now + 86400000 }, keys);
const original = index(0), successor = index(1);
const inputs = { requestNonce: randomBytes(16), createdAt: now, expiresAt: now + 60000, payload: 'application message', replyCapability: 'reply' };
const request = createOfflineDiscoveryRequestV1(inputs, original, sender);
const envelope = encryptOfflineDiscoveryRequestV1(request);
const deposit = createOfflineDiscoveryDepositV1(envelope, request, sender);
const next = createOfflineDiscoveryRequestV1({ ...inputs, previousGenerationId: request.generationId, previousEnvelopeId: envelope.envelopeId }, successor, sender);
const linked = createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(next), next, sender);
const raw = serializeOfflineDiscoveryDepositV1(deposit), replacement = serializeOfflineDiscoveryDepositV1(linked);
const pages = fronts.map((_, i) => makePage(i, i % 2 ? [replacement, raw] : [raw, replacement], queries[i]));
const recipients = [keys.mailboxKeyPair.secretKey];
const pieces = pages.flatMap((page, front) => openPage(front, page, queries[front], now, recipients));
const forRaw = (value: string) => pieces.filter(p => p.fingerprint.equals(hash(paddedDeposit(value))));
const first = forRaw(raw), second = forRaw(replacement);
assert.equal(first.length, 5); assert.equal(second.length, 5);
for (let drop = 0; drop < 5; drop++) {
  for (const [value, group] of [[raw, first], [replacement, second]] as const) {
    const restored = recover(group.filter((_, i) => i !== drop))!;
    assert.equal(restored.raw, value); assert.equal(restored.sources.length, 4);
  }
}
assert.equal(recover(first.slice(0, 3)), undefined);
assert.equal(recover([first[0], ...first.slice(0, 3)]), undefined);
assert.equal(recover([first[0], ...second.slice(1, 4)]), undefined);
const damaged = structuredClone(first[0].bytes); damaged[2] ^= 1;
const corrupt = [{ ...first[0], bytes: Buffer.from(damaged) }, ...first.slice(1)];
assert.equal(recover([...first, first[0]])?.sources.length, 5);
assert.equal(recover([...first, corrupt[0]]), undefined);
assert.equal(recover([{ ...first[0], x: first[1].x }, ...first.slice(1)]), undefined);
const twiceOpened = openPage(0, pages[0], queries[0], now, [recipients[0], recipients[0]]);
assert.equal(twiceOpened.length, 4);
assert.equal(recover([...first.slice(1), ...twiceOpened.filter(p => p.fingerprint.equals(first[0].fingerprint))])?.raw, raw);
assert.deepEqual(recover(corrupt)?.sources, fronts.slice(1).map(front => front.destination));
assert.equal(recover(corrupt.slice(0, 4)), undefined);
assert.throws(() => openPage(1, pages[0], queries[0], now, recipients));
assert.throws(() => openPage(0, pages[0], { ...queries[0], nonce: randomBytes(32) }, now, recipients));
assert.throws(() => openPage(0, pages[0], { ...queries[0], previous: 98 }, now, recipients));
assert.throws(() => openPage(0, pages[0], queries[0], queries[0].expires, recipients));
const overflow = { ...queries[0], capacity: 1 };
assert.throws(() => openPage(0, makePage(0, [raw, replacement], overflow), overflow, now, recipients));
const cover = makePage(0, [], queries[0]);
assert.equal(cover.length, pages[0].length);
assert.deepEqual(openPage(0, cover, queries[0], now, recipients), []);
assert.deepEqual(openPage(0, pages[0], queries[0], now, [nacl.box.keyPair().secretKey]), []);
assert(!pages[0].subarray(64, 64 + slotBytes).equals(makePage(0, [raw], queries[0]).subarray(64, 64 + slotBytes)));

const directory = mkdtempSync(join(tmpdir(), 'dec026-coded-read-'));
const options = { path: join(directory, 'inbox'), encryptionKey: randomBytes(32), now: () => now + 1 };
let store = OfflineRequestStore.open(options);
try {
  assert.throws(() => store.receive(raw, now + 1), /keys are unavailable/);
  store.retainGeneration(original, keys); store.retainGeneration(successor, keys);
  const restored = recover(first.slice(0, 4))!, successorRow = recover(second.slice(1))!;
  const committed = store.receive(restored.raw, now + 1, restored.sources);
  assert.equal(committed.status, 'committed');
  const duplicate = store.receive(successorRow.raw, now + 1, successorRow.sources);
  assert.equal(duplicate.status, 'duplicate');
  assert.equal(offlineDiscoveryAdmissionBindingV1(parseOfflineDiscoveryDepositV1(restored.raw)), offlineDiscoveryAdmissionBindingV1(deposit));
  assert(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(committed.ackBytes), deposit, original));
  assert(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(duplicate.ackBytes), linked, successor));
  store.close(); store = OfflineRequestStore.open(options);
  assert.equal(store.listInbox().length, 1);
  assert.equal(store.listInbox()[0].sourceRelays?.length, 5);
  assert.equal(store.receive(restored.raw, now + 2, restored.sources).ackBytes, committed.ackBytes);
  assert.equal(store.receive(successorRow.raw, now + 2, successorRow.sources).ackBytes, duplicate.ackBytes);
  assert.throws(() => store.receive(restored.raw, request.expiresAt), /Expired/);
  store.withdraw(request.clientLeaseId); assert.throws(() => store.receive(restored.raw, now + 2), /Withdrawn/);
} finally { store.close(); rmSync(directory, { recursive: true, force: true }); }

const entry = await generateRelayTransportKeyV1(generateIdentity(), now), dest = await generateRelayTransportKeyV1(generateIdentity(), now);
const exchange = await createPrivateRequestV1(new Uint8Array(1024), entry.attestation, dest.attestation, now + 1);
const fwd = await openPrivateEntryRequestV1(exchange.request, entry, new PrivateRequestReplayCacheV1(), now + 2);
const opened = await openPrivateDestinationRequestV1(fwd, dest, new PrivateRequestReplayCacheV1(), now + 2);
const codec = JSON.parse(readFileSync('docs/handover/2026-12-05/dec026-offline-envelope-representation/result.json', 'utf8'));
const probe = codec.rows.find((row: { plaintextRequestBytes: number }) => row.plaintextRequestBytes === 64);
const sizes = [];
for (const capacity of [3, 6, 8, 10, 11, 12]) {
  const q = { ...queries[0], capacity };
  const page = makePage(0, [raw], q);
  const encrypted = await createPrivateResponseV1(page, opened.responseKey, exchange.request.requestId, dest.attestation.relayId);
  const serialized = serializePrivateResponseV1(encrypted), compact = pack(serialized, encrypted.ciphertext);
  const decoded = parsePrivateResponseV1(unpack(compact).toString());
  assert.deepEqual(Buffer.from(await openPrivateResponseV1(decoded, exchange.responsePrivateKey, exchange.request.requestId, dest.attestation.relayId)), page);
  sizes.push({ capacity, pageBytes: page.length, originalFiveRelayBothHopData: 5 * (probe.original.entryRequest + probe.original.destinationRequest + 2 * Buffer.byteLength(serialized)),
    compactFiveRelayBothHopData: 5 * (probe.compact.entryRequest + probe.compact.destinationRequest + 2 * compact.length) });
}
const times = [];
const allKeys = [...Array.from({ length: 16 }, () => nacl.box.keyPair().secretKey), ...recipients];
for (let run = 0; run < 3; run++) {
  const start = performance.now();
  const valid = pages.flatMap((page, i) => openPage(i, page, queries[i], now, allKeys));
  assert.equal(recover(valid.filter(p => p.fingerprint.equals(first[0].fingerprint)))?.raw, raw);
  assert.equal(recover(valid.filter(p => p.fingerprint.equals(second[0].fingerprint)))?.raw, replacement);
  times.push(performance.now() - start);
}
console.log(JSON.stringify({ kind: 'offline-read-only-coded-deposit', threshold, payloadBytes, shareBytes, slotBytes, sizes,
  countedTrialOpens: 5 * 10 * 17, readerMs: times, node: process.version, platform: process.platform, arch: process.arch,
  sourceSha256: hash(readFileSync('scripts/dec026-coded-deposit-page.ts')).toString('hex'),
  controls: ['all five four-front combinations, two signed generations', 'unchanged admission binding and verified exact ACKs',
    'durable source union and reopen', 'expiry and withdrawal', 'three shares unknown', 'duplicate source never counts twice', 'conflicting source duplicate rejected', 'duplicate resident key', 'mixed deposits',
    'one corrupt share recovered and excluded', 'unrecoverable corruption', 'independent cover',
    'front signer, nonce, epoch interval, expiry and overflow rejection', 'full original stored independently'],
  unresolved: ['per-front mutation journal and complete cut', 'one-to-three-front committed residue and read fallback',
    'partial observer coverage', 'key retirement and ciphertext archival', 'new publication seeding', 'adversarial and background demand',
    'selector and ACK timing privacy', 'physical transport, authorization, RSS and deadlines'] }, null, 2));

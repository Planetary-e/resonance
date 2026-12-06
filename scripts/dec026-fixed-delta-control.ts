// OFFLINE proposed metadata/entitlement model. No production verifier is changed,
// no existing capability is used, and no protected relay read or socket is opened.
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import nacl from 'tweetnacl';
import {
  generateSigningKeyPair, generateIdentity, generateLeasedIndexKeyMaterialV1, createLeasedIndexV1,
  createOriginalCommitmentV1, generateOriginalCommitmentKeyV1, createLeasedIndexGenerationIdV1,
  createOfflineFetchRequestV1, verifyOfflineFetchRequestV1, createAdmissionRequestBindingV2,
  MAX_PRIVATE_REQUEST_BYTES, generateRelayTransportKeyV1, createPrivateRequestV1, openPrivateEntryRequestV1, openPrivateDestinationRequestV1,
  PrivateRequestReplayCacheV1, createPrivateResponseV1, serializePrivateResponseV1, openPrivateResponseV1,
  createRelayDescriptorV1, createRelayPrivateForwardV1, serializeRelayPrivateForwardV1, serializePrivateRequestLayerV1,
} from '../packages/core/src/index.js';
import { measureCiphertextCarrier } from './dec026-ciphertext-carrier-control.js';
const at = 1_800_000_000_000, periodMs = 5_000, baseEpoch = at / periodMs;
const slots = 8, maxChanges = 2, plainBytes = 66 + 33 * maxChanges, slotBytes = 32 + 24 + plainBytes + 16;
const headerBytes = 128, pageBytes = headerBytes + slots * slotBytes + 64, openerBytes = 192;
const domain = Buffer.from('dec026/fixed-closed-delta/v1\0');
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest();
const hmac = (key: Uint8Array, value: string) => createHmac('sha256', key).update(value).digest();
const setHash = (values: ReadonlySet<string>) => hash(JSON.stringify([...values].sort()));
const keys = generateLeasedIndexKeyMaterialV1();
const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
  derivationId: 'fixed-delta-control', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64).fill(1),
  originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
  createdAt: at - 100, expiresAt: at + 86_400_000 }, keys);
const scope = index.mailbox.id, firstRow = hash('first synthetic body').toString('hex'), secondRow = hash('second synthetic body').toString('hex');
type View = Map<string, Set<string>>;
type Closed = { page: Buffer; complete: Map<string, boolean> };
class Front {
  identity = generateIdentity(); private master = randomBytes(32);
  view: View = new Map(); last = Buffer.alloc(32); closed = new Map<number, Closed>();
  active = true; quarantined = false; allowProtectedMembership = true;
  key(epoch: number, requested: string) { return hmac(this.master, 'closed/' + epoch + '/' + requested); }
  publish(epoch: number, next: View) {
    assert(Number.isSafeInteger(epoch) && epoch > baseEpoch && this.closed.size < 512);
    assert(next.size <= 128, 'bounded source scope table');
    const changes = [...new Set([...this.view.keys(), ...next.keys()])].sort().map(requested => {
      const before = this.view.get(requested) ?? new Set<string>(), after = next.get(requested) ?? new Set<string>();
      const operations = [...[...before].filter(id => !after.has(id)).map(id => ({ id, add: false })),
        ...[...after].filter(id => !before.has(id)).map(id => ({ id, add: true }))].sort((a,b) => a.id.localeCompare(b.id));
      assert(before.size <= 64 && after.size <= 64, 'original per-scope row bound');
      return { requested, before, after, operations };
    }).filter(row => row.operations.length);
    const complete = new Map<string, boolean>(), real: Buffer[] = [];
    for (const changed of changes) {
      if (real.length === slots || changed.operations.length > maxChanges) { complete.set(changed.requested, false); continue; }
      const key = this.key(epoch, changed.requested), label = hmac(key, 'label');
      const plain = randomBytes(plainBytes); setHash(changed.before).copy(plain, 0); setHash(changed.after).copy(plain, 32);
      plain.writeUInt16BE(changed.operations.length, 64);
      changed.operations.forEach((op, i) => { plain[66 + i * 33] = Number(op.add); Buffer.from(op.id, 'hex').copy(plain, 67 + i * 33); });
      const nonce = randomBytes(24); real.push(Buffer.concat([label, nonce, Buffer.from(nacl.secretbox(plain, nonce, key))]));
      complete.set(changed.requested, true);
    }
    const all = [...real, ...Array.from({ length: slots - real.length }, () => randomBytes(slotBytes))].sort(Buffer.compare);
    assert.equal(new Set(all.map(value => value.subarray(0, 32).toString('hex'))).size, slots, 'label collision remains incomplete');
    const header = Buffer.alloc(headerBytes); header[0] = 1; header[1] = slots; header[2] = maxChanges;
    Buffer.from(this.identity.publicKey).copy(header, 4); header.writeBigUInt64BE(BigInt(epoch), 36); this.last.copy(header, 44);
    header.writeBigUInt64BE(BigInt((epoch - 1) * periodMs), 76); header.writeBigUInt64BE(BigInt(epoch * periodMs), 84);
    // No public occupancy/overflow flag; only the current authenticated scope opener reports completeness.
    const body = Buffer.concat([header, ...all]);
    const page = Buffer.concat([body, Buffer.from(nacl.sign.detached(Buffer.concat([domain, body]), this.identity.secretKey))]);
    assert.equal(page.length, pageBytes); this.closed.set(epoch, { page, complete }); this.last = hash(page); this.view = new Map([...next].map(([key, value]) => [key, new Set(value)]));
    return page;
  }
  issueClosed(epoch: number, request: ReturnType<typeof createOfflineFetchRequestV1>, paidCurrentAdmission: boolean, now: number) {
    assert(this.allowProtectedMembership && paidCurrentAdmission, 'no current protected membership admission');
    assert(this.active && !this.quarantined, 'revoked or quarantined');
    assert(verifyOfflineFetchRequestV1(request), 'original owner signature');
    assert.equal(request.publicationId, index.publicationId); assert.equal(request.clientLeaseId, index.clientLeaseId);
    assert.equal(request.mailboxId, scope); assert.equal(request.generationId, createLeasedIndexGenerationIdV1(index));
    assert(now >= request.createdAt && now < request.expiresAt, 'original deadline');
    const closed = this.closed.get(epoch); assert(closed && epoch * periodMs <= now, 'no future or missing cut opener');
    const body = Buffer.alloc(128); this.key(epoch, scope).copy(body, 0); body.writeBigUInt64BE(BigInt(epoch), 32);
    hash(createAdmissionRequestBindingV2('mailbox-fetch', request)).copy(body, 40); hash(closed.page).copy(body, 72);
    body.writeBigUInt64BE(BigInt(now), 104); body.writeBigUInt64BE(BigInt(request.expiresAt), 112);
    body[120] = Number(closed.complete.get(scope) ?? true);
    return Buffer.concat([body, Buffer.from(nacl.sign.detached(Buffer.concat([domain, body]), this.identity.secretKey))]);
  }
}
type Cursor = { durable: boolean; epoch: number; pageHash: Buffer; set: Set<string> };
function apply(front: Front, epoch: number, page: Buffer, opener: Buffer, prior: Cursor,
  request: ReturnType<typeof createOfflineFetchRequestV1>, now: number, knownBodies: ReadonlySet<string>, unlocked = true): Cursor {
  assert(unlocked, 'local lock/withdrawal');
  assert(prior.durable, 'no durable complete baseline'); assert.equal(epoch, prior.epoch + 1, 'missing cut');
  assert.equal(page.length, pageBytes); assert.equal(opener.length, openerBytes);
  const body = page.subarray(0, -64), permission = opener.subarray(0, 128);
  assert(nacl.sign.detached.verify(Buffer.concat([domain, body]), page.subarray(-64), front.identity.publicKey), 'page signature');
  assert(nacl.sign.detached.verify(Buffer.concat([domain, permission]), opener.subarray(128), front.identity.publicKey), 'opener signature');
  assert.equal(body[0], 1); assert.equal(body[1], slots); assert.equal(body[2], maxChanges);
  assert(body.subarray(4, 36).equals(Buffer.from(front.identity.publicKey)), 'front identity');
  assert.equal(body.readBigUInt64BE(36), BigInt(epoch)); assert.equal(permission.readBigUInt64BE(32), BigInt(epoch), 'old opener');
  assert(body.subarray(44, 76).equals(prior.pageHash), 'chain mismatch');
  assert.equal(body.readBigUInt64BE(76), BigInt((epoch - 1) * periodMs)); assert.equal(body.readBigUInt64BE(84), BigInt(epoch * periodMs));
  assert(body.subarray(92, 128).every(value => value === 0));
  assert(permission.subarray(40, 72).equals(hash(createAdmissionRequestBindingV2('mailbox-fetch', request))), 'different caller request');
  assert(permission.subarray(72, 104).equals(hash(page)), 'different epoch page');
  assert(Number(permission.readBigUInt64BE(104)) <= now && now < Number(permission.readBigUInt64BE(112)), 'expired opener');
  assert.equal(permission[120], 1, 'scope incomplete/overflow'); assert(permission.subarray(121).every(value => value === 0));
  const key = permission.subarray(0, 32), label = hmac(key, 'label'); let matches = 0;
  const next = new Set(prior.set);
  for (let i = 0; i < slots; i++) {
    const raw = body.subarray(headerBytes + i * slotBytes, headerBytes + (i + 1) * slotBytes);
    if (!raw.subarray(0, 32).equals(label)) continue;
    assert(++matches === 1, 'repeated scoped slot');
    const opened = nacl.secretbox.open(raw.subarray(56), raw.subarray(32, 56), key); assert(opened, 'authenticated scoped delta');
    const plain = Buffer.from(opened); assert(plain.subarray(0, 32).equals(setHash(prior.set)), 'old set mismatch');
    const count = plain.readUInt16BE(64); assert(count > 0 && count <= maxChanges);
    const seen = new Set<string>();
    for (let j = 0; j < count; j++) {
      const add = plain[66 + j * 33], id = plain.subarray(67 + j * 33, 99 + j * 33).toString('hex');
      assert(add === 0 || add === 1); assert(!seen.has(id), 'duplicate row operation'); seen.add(id);
      if (add) { assert(!next.has(id)); assert(knownBodies.has(id), 'missing protected body: needs independently authorized fetch'); next.add(id); }
      else { assert(next.delete(id), 'unknown removal'); }
    }
    assert(plain.subarray(32, 64).equals(setHash(next)), 'new set mismatch');
  }
  assert(unlocked, 'local lock/withdrawal');
  return { durable: true, epoch, pageHash: hash(page), set: next };
}
const fronts = Array.from({ length: 5 }, () => new Front());
const makeRequest = (epoch: number) => createOfflineFetchRequestV1({ index, createdAt: epoch * periodMs - 1, expiresAt: epoch * periodMs + 9999 }, keys);
const initial = (): Cursor => ({ durable: true, epoch: baseEpoch, pageHash: Buffer.alloc(32), set: new Set() });
const checks: string[] = [], epoch1 = baseEpoch + 1, epoch2 = baseEpoch + 2;
const first = fronts.map(front => front.publish(epoch1, new Map([[scope, new Set([firstRow])]])));
const req1 = makeRequest(epoch1), req2 = makeRequest(epoch2), known = new Set([firstRow, secondRow]);
const openers1 = fronts.map(front => front.issueClosed(epoch1, req1, true, epoch1 * periodMs + 1));
const cursors = fronts.map((front, i) => apply(front, epoch1, first[i], openers1[i], initial(), req1, epoch1 * periodMs + 2, known));
assert(cursors.every(cursor => cursor.set.has(firstRow))); checks.push('five independent committed sets from complete durable baseline');
const second = fronts.map((front, i) => front.publish(epoch2, new Map([[scope, new Set(i === 0 ? [] : [firstRow])]])));
const openers2 = fronts.map(front => front.issueClosed(epoch2, req2, true, epoch2 * periodMs + 1));
const next = fronts.map((front, i) => apply(front, epoch2, second[i], openers2[i], cursors[i], req2, epoch2 * periodMs + 2, known));
assert.equal(next[0].set.size, 0); assert(next.slice(1).every(cursor => cursor.set.has(firstRow)));
checks.push('one-source ACK removes known row without requiring equal global roots');
assert(first.every(page => page.length === second[0].length)); checks.push('empty and changed epochs fixed public length with encrypted occupancy');
assert(!first[0].equals(first[1])); checks.push('independent front blinding, no shared scope tag');
assert.throws(() => apply(fronts[0], epoch2, second[0], openers1[0], cursors[0], req2, epoch2 * periodMs + 2, known), /old opener/);
fronts[0].active = false; assert.throws(() => fronts[0].issueClosed(epoch2, req2, true, epoch2 * periodMs + 1), /revoked/);
fronts[0].active = true; checks.push('former closed-epoch reader gets no future opener after revocation');
assert.throws(() => fronts[1].issueClosed(epoch2 + 1, req2, true, epoch2 * periodMs + 1), /future/);
assert.throws(() => fronts[1].issueClosed(epoch2, req2, false, epoch2 * periodMs + 1), /admission/);
checks.push('no future grants or free membership entitlement');
assert.throws(() => apply(fronts[0], epoch2, second[0], openers2[0], initial(), req2, epoch2 * periodMs + 2, known), /missing cut/);
assert.throws(() => apply(fronts[0], epoch1, first[0], openers1[0], { ...initial(), durable: false }, req1, epoch1 * periodMs + 2, known), /baseline/);
checks.push('missing epoch/cold imported key cannot skip to current page');
assert.throws(() => apply(fronts[1], epoch2, second[1], openers2[1], { ...cursors[1], pageHash: randomBytes(32) }, req2, epoch2 * periodMs + 2, known), /chain/);
assert.throws(() => apply(fronts[1], epoch1, first[1], openers1[1], initial(), req1, epoch1 * periodMs + 2, new Set()), /body/);
assert.throws(() => apply(fronts[1], epoch2, second[1], openers2[1], cursors[1], req2, epoch2 * periodMs + 2, known, false), /lock/);
checks.push('fork, missing body and local lock remain incomplete');
const overflowFront = new Front(), overflowEpoch = epoch1;
const crowded: View = new Map(Array.from({ length: slots + 1 }, (_, i) => [i === slots ? scope : 'aaa-unrelated-' + i, new Set([firstRow])]));
const overflow = overflowFront.publish(overflowEpoch, crowded), overflowGrant = overflowFront.issueClosed(overflowEpoch, req1, true, overflowEpoch * periodMs + 1);
assert.throws(() => apply(overflowFront, overflowEpoch, overflow, overflowGrant, initial(), req1, overflowEpoch * periodMs + 2, known), /overflow/);
const many = new Front(), tooMany = many.publish(epoch1, new Map([[scope, new Set([firstRow, secondRow, hash('third').toString('hex')])]]));
const manyGrant = many.issueClosed(epoch1, req1, true, epoch1 * periodMs + 1);
assert.throws(() => apply(many, epoch1, tooMany, manyGrant, initial(), req1, epoch1 * periodMs + 2, known), /overflow/);
checks.push('global slot and per-scope churn overflow never return empty success');
// Public pages expose no deterministic set root, tag or occupied-slot bit.
// This is a fixed-format defensive check, not an empirical anonymity proof.
assert(!first[0].includes(setHash(new Set())) && !second[0].includes(setHash(new Set())));
checks.push('no public deterministic empty-set commitment; secrecy relies on PRF and secretbox');

// Cost verification is deliberately below the model. Do not execute while host is reserved.
const entrySigner = generateIdentity(), entry = await generateRelayTransportKeyV1(entrySigner, at);
const destination = await generateRelayTransportKeyV1(generateIdentity(), at);
const descriptor = createRelayDescriptorV1({ sequence: 1, endpoints: ['wss://127.0.0.1:443/'], reachability: 'direct',
  capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: false, replicaExchange: false },
  supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: at, expiresAt: at + 30_000 }, entrySigner);
async function size(requestBytes: number, responseBytes: number) {
  const request = new Uint8Array(requestBytes), response = new Uint8Array(responseBytes);
  const exchange = await createPrivateRequestV1(request, entry.attestation, destination.attestation, at + 1);
  const inner = await openPrivateEntryRequestV1(exchange.request, entry, new PrivateRequestReplayCacheV1(), at + 2);
  const opened = await openPrivateDestinationRequestV1(inner, destination, new PrivateRequestReplayCacheV1(), at + 2); assert.deepEqual(opened.data, request);
  const reply = await createPrivateResponseV1(response, opened.responseKey, exchange.request.requestId, destination.attestation.relayId);
  assert.deepEqual(await openPrivateResponseV1(reply, exchange.responsePrivateKey, exchange.request.requestId, destination.attestation.relayId), response);
  const outer = serializePrivateRequestLayerV1(exchange.request), forwarded = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner, descriptor, entrySigner, at + 2));
  const rawReply = serializePrivateResponseV1(reply);
  const directions = [measureCiphertextCarrier(outer, exchange.request.ciphertext), measureCiphertextCarrier(forwarded, inner.ciphertext),
    measureCiphertextCarrier(rawReply, reply.ciphertext), measureCiphertextCarrier(rawReply, reply.ciphertext)];
  return { directions, bothHopData: directions.reduce((sum, value) => sum + value, 0) };
}
const oldOwner = await size(1355, 13052);
const gaps = [];
for (const epochs of [1, 2, 3, 12, 60]) {
  const entitlementReply = 341 + epochs * openerBytes + 16;
  const oneBodyReply = 13052 + epochs * (5 * pageBytes + openerBytes) + 16;
  if (oneBodyReply > MAX_PRIVATE_REQUEST_BYTES || entitlementReply > MAX_PRIVATE_REQUEST_BYTES) {
    gaps.push({ epochs, historyMs: epochs * periodMs, publicPageBytesDeliveredToReader: epochs * 5 * pageBytes,
      oneBodyReply, entitlementReply, protocolOverflow: true, fallback: 'Original complete scan; no giant response or skipped history' });
    continue;
  }
  const body = await size(1355, oneBodyReply), entitlement = await size(1355, entitlementReply);
  const total = body.bothHopData + 4 * entitlement.bothHopData;
  gaps.push({ epochs, historyMs: epochs * periodMs, publicPageBytesDeliveredToReader: epochs * 5 * pageBytes,
    openerBytesDeliveredToReader: epochs * 5 * openerBytes, oneBodyReply, entitlementReply, body, entitlement,
    bothHopData: total, savingOverFiveOldReads: 5 * oldOwner.bothHopData - total });
}
const publicationFrameBytes = Buffer.byteLength(JSON.stringify({ version: 1, kind: 'fixed-public-delta-page', page: first[0].toString('base64') }));
const operatorReceiptBytes = 271; // Conservative separately signed fixed receipt, measured in root control.
const metadata = [1800, 16200].map(seconds => ({ seconds, epochs: Math.ceil(seconds / (periodMs / 1000)),
  operatorPushes: 4 * Math.ceil(seconds / (periodMs / 1000)),
  directData: 4 * Math.ceil(seconds / (periodMs / 1000)) * (publicationFrameBytes + operatorReceiptBytes) }));
console.log(JSON.stringify({ kind: 'offline-fixed-blinded-scope-deltas', networkConnections: 0, productionChanges: false,
  qualified: false, privacyApproved: false, existingCapabilitiesUsed: false, slotsPerFrontEpoch: slots, changesPerScopedSlot: maxChanges,
  slotBytes, pageBytes, openerBytes, periodMs, publicationFrameBytes, operatorReceiptBytes, oldOwner, gaps, metadata,
  ownerFunding: { freshBodyChecks: 1, freshRemoteMembershipChecks: 4, paidUnitsPerSweepUnderCurrentPolicy: 5,
    ownerWarmupPlusSixteenSweeps: 95, originalAllowance: 64, fixesOriginalOwnerFunding: false },
  baseline: 'Requires prior durable complete cutoff; cold/new/imported/restored scope needs charged full scan unless independently proven birth fence exists',
  sourceChurnLowerBounds: { mailboxOperations: 334, replicaAddsAtFiveStores: 1670, healthyOneSourceAckRemovals: 334,
    additionalExpiryRemovalsIfOtherFourCopiesExpire: 1336, sourceNominalConcurrentOwners: 2, sourceBurstConcurrentOwners: 8,
    expiryAckWithdrawAndGenerationOverlapBoundProven: false },
  checks, limitations: ['Current entitlement is modeled as the existing signed-scope/paid-current-policy gate, not implemented as a new cheap endpoint.',
    'Closed-epoch opener confidentiality/current delivery must use independently authenticated private channels.',
    'Old legally granted closed-epoch information cannot be erased; no future keys are provided.',
    'Public metadata is complete fixed download per reader, never a recipient-tag query; every intervening cut is charged.',
    'A collector sees only opaque other-front slots; each author knows its own scope map. Range/age and joint timing views still need review.',
    'All five final cursors must reach the requested fresh cut under the original deadline and be committed against the same resident roster; this per-front fixture is not a full app transaction.',
    'Authentic omission/equivocation by a malicious front remains baseline trust/failure, not a cryptographic proof of remote honesty.',
    'Missing protected originals, missing epochs, overflow, lock or current entitlement denial remain incomplete/full authorized fallback.',
    'Multiple old/publication generations, expiry bursts, operator cache cold recovery and observer partition are not qualified by this fixture.',
    'The 16200-second case is only a duration sensitivity; no actual full campaign or ten-second completion bound is inferred.'],
  sourceSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex') }, null, 2));

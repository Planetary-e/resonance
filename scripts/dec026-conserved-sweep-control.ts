// Defensive OFFLINE proposal model only. No existing admission capability is copied,
// redeemed, transformed or bypassed. No runtime imports this module; zero sockets.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, openSync, fsyncSync, closeSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nacl from 'tweetnacl';
import {
  generateSigningKeyPair, generateIdentity, generateLeasedIndexKeyMaterialV1, createLeasedIndexV1,
  createOriginalCommitmentV1, generateOriginalCommitmentKeyV1, createLeasedIndexGenerationIdV1,
  createOfflineFetchRequestV1, verifyOfflineFetchRequestV1, createAdmissionRequestBindingV2,
  createOfflineDiscoveryRequestV1, encryptOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryDepositV1, createOfflineDiscoveryReceiptV1, verifyOfflineDiscoveryReceiptForDepositV1,
  generateRelayTransportKeyV1, createPrivateRequestV1, openPrivateEntryRequestV1, openPrivateDestinationRequestV1,
  PrivateRequestReplayCacheV1, createPrivateResponseV1, serializePrivateResponseV1, openPrivateResponseV1,
  createRelayDescriptorV1, createRelayPrivateForwardV1, serializeRelayPrivateForwardV1, serializePrivateRequestLayerV1,
} from '../packages/core/src/index.js';
import { measureCiphertextCarrier } from './dec026-ciphertext-carrier-control.js';
const at = 1_800_000_000_000, deadline = at + 10_000;
const domain = Buffer.from('dec026/proposed-read-only-operator-unit/v1\0');
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest();
const operator = nacl.sign.keyPair(), fronts = Array.from({ length: 5 }, generateIdentity);
const keys = generateLeasedIndexKeyMaterialV1();
const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'offer',
  derivationId: 'conserved-read', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64).fill(1),
  originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
  createdAt: at - 100, expiresAt: at + 86_400_000 }, keys);
const fetch = createOfflineFetchRequestV1({ index, createdAt: at, expiresAt: deadline }, keys);
assert(verifyOfflineFetchRequestV1(fetch));
const binding = createAdmissionRequestBindingV2('mailbox-fetch', fetch);
const bodyLength = 224, unitLength = bodyLength + 64;
type Grant = { binding: string; units: string[] };
type State = { version: 1; remaining: number; grants: Grant[] };
const directory = mkdtempSync(join(tmpdir(), 'dec026-defensive-sweep-'));
const ledgerFile = join(directory, 'synthetic-operator-budget.json');
function persist(value: State) {
  // Synthetic proposal state only; no wallet/token/production input is stored.
  const temporary = ledgerFile + '.next'; writeFileSync(temporary, JSON.stringify(value));
  const file = openSync(temporary, 'r+'); try { fsyncSync(file); } finally { closeSync(file); }
  renameSync(temporary, ledgerFile);
  const parent = openSync(directory, 'r'); try { fsyncSync(parent); } finally { closeSync(parent); }
}
function signedUnit(audience: number, scope = binding, nonce = randomBytes(32), policyEpoch = 1) {
  const body = Buffer.alloc(bodyLength); body[0] = 1; body[1] = 1; body.writeUInt16BE(1, 2);
  Buffer.from(fronts[audience].publicKey).copy(body, 4);
  Buffer.from(fetch.publicationKey, 'base64').copy(body, 36);
  digest(fetch.generationId).copy(body, 68); digest(scope).copy(body, 100); nonce.copy(body, 132);
  body.writeBigUInt64BE(BigInt(at), 164); body.writeBigUInt64BE(BigInt(deadline), 172);
  body.writeBigUInt64BE(BigInt(policyEpoch), 180); body[188] = 1; body.writeUInt32BE(0, 189); // One protected enumeration, read-only.
  return Buffer.concat([body, Buffer.from(nacl.sign.detached(Buffer.concat([domain, body]), operator.secretKey))]);
}
function issue(scope: string, ownerFreshReceiptVerified: boolean, now: number) {
  assert(ownerFreshReceiptVerified, 'no verified fresh owner payment');
  assert(now >= at && now < deadline, 'original deadline');
  const state = JSON.parse(readFileSync(ledgerFile, 'utf8')) as State;
  const old = state.grants.find(grant => grant.binding === scope);
  if (old) return old.units.map(value => Buffer.from(value, 'base64')); // Exact same bytes; no reissuance.
  assert(state.grants.length < 1 && state.remaining >= 4, 'operator budget exhausted');
  const result = [1, 2, 3, 4].map(front => signedUnit(front, scope));
  // Irrevocably debit all four units before release. Timeout/cancellation does not refund them.
  persist({ version: 1, remaining: state.remaining - 4,
    grants: [...state.grants, { binding: scope, units: result.map(value => value.toString('base64')) }] });
  return result;
}
type Eligibility = { delegatedPolicy: boolean; consent: boolean; active: boolean; quarantined: boolean; online: boolean; overflow: boolean };
const permitted = (): Eligibility => ({ delegatedPolicy: true, consent: true, active: true, quarantined: false, online: true, overflow: false });
const states: Array<Map<string, { bytes: string; phase: 'pending' | 'complete'; snapshot?: string[] }>> = fronts.map(() => new Map());
let protectedEnumerations = 0;
function proposedRead(front: number, raw: Buffer, request: typeof fetch, eligibility: Eligibility, now: number,
  records: string[], crashAfterPending = false, policy = { epoch: 1, quota: front === 0 ? 0 : 1, spends: states[front] }) {
  // A future independently configured policy must explicitly authorize this new domain.
  // This is NOT a fallback accepted by the existing blind-token verifier.
  assert(eligibility.delegatedPolicy, 'unsupported delegation');
  assert(eligibility.online && eligibility.consent && eligibility.active && !eligibility.quarantined, 'destination eligibility');
  assert(!eligibility.overflow, 'incomplete page');
  assert(verifyOfflineFetchRequestV1(request), 'original owner signature');
  assert.equal(request.publicationId, index.publicationId); assert.equal(request.clientLeaseId, index.clientLeaseId);
  assert.equal(request.mailboxId, index.mailbox.id); assert.equal(request.generationId, createLeasedIndexGenerationIdV1(index));
  assert(now >= request.createdAt && now < request.expiresAt, 'original deadline');
  assert.equal(raw.length, unitLength, 'unit size');
  const body = raw.subarray(0, bodyLength);
  assert(nacl.sign.detached.verify(Buffer.concat([domain, body]), raw.subarray(bodyLength), operator.publicKey), 'unit signature');
  assert(body[0] === 1 && body[1] === 1 && body.readUInt16BE(2) === 1 && body[188] === 1, 'read-only policy');
  assert(body.subarray(193).every(value => value === 0), 'reserved fields');
  assert(body.subarray(4, 36).equals(Buffer.from(fronts[front].publicKey)), 'audience');
  assert(body.subarray(36, 68).equals(Buffer.from(request.publicationKey, 'base64')), 'caller');
  assert(body.subarray(68, 100).equals(digest(request.generationId)), 'generation');
  assert(body.subarray(100, 132).equals(digest(createAdmissionRequestBindingV2('mailbox-fetch', request))), 'binding');
  assert(Number(body.readBigUInt64BE(164)) <= now && now < Number(body.readBigUInt64BE(172)), 'unit deadline');
  assert.equal(body.readBigUInt64BE(180), BigInt(policy.epoch), 'policy epoch');
  const slot = body.readUInt32BE(189); assert(slot < policy.quota, 'unallocated budget slot');
  // Operator signing authority alone cannot create a second independently funded slot.
  // A finite per-destination allotment is independently pinned by policy, not by this grant.
  const id = policy.epoch + ':' + slot, encoded = raw.toString('base64');
  const old = policy.spends.get(id);
  if (old) {
    assert.equal(old.bytes, encoded, 'conflicting replay');
    assert(old.phase === 'complete', 'unknown pending disposition');
    return { freshEnumeration: false, snapshot: old.snapshot! }; // Original snapshot, never a new fresh read.
  }
  assert(policy.spends.size < policy.quota, 'bounded spend ledger');
  policy.spends.set(id, { bytes: encoded, phase: 'pending' });
  if (crashAfterPending) throw new Error('injected interruption: disposition unknown');
  protectedEnumerations++;
  const snapshot = [...records]; policy.spends.set(id, { bytes: encoded, phase: 'complete', snapshot });
  return { freshEnumeration: true, snapshot };
}
const checks: string[] = [];
try {
  persist({ version: 1, remaining: 4, grants: [] });
  assert.throws(() => issue(binding, false, at + 1), /payment/); checks.push('no unpaid sponsorship');
  const units = issue(binding, true, at + 1);
  assert.equal(JSON.parse(readFileSync(ledgerFile, 'utf8')).remaining, 0);
  assert.deepEqual(issue(binding, true, at + 2), units); checks.push('atomic four-unit debit and exact durable reissue');
  assert.throws(() => issue(binding + '-different', true, at + 2), /budget/); checks.push('no budget reset or fifth sponsor unit');
  assert.throws(() => issue(binding, true, deadline), /deadline/); checks.push('lost receipt never extends original deadline');
  // Synthetic proposed grants only. No existing capability is copied or redeemed.
  assert.throws(() => proposedRead(2, units[0], fetch, permitted(), at + 1, []), /audience/); checks.push('synthetic wrong audience rejected before enumeration');
  const mutated = Buffer.from(units[0]); mutated[100] ^= 1;
  assert.throws(() => proposedRead(1, mutated, fetch, permitted(), at + 1, []), /signature/); checks.push('tampering rejected');
  for (const [field, value] of [['delegatedPolicy', false], ['consent', false], ['active', false], ['quarantined', true], ['online', false], ['overflow', true]] as const) {
    assert.throws(() => proposedRead(1, units[0], fetch, { ...permitted(), [field]: value }, at + 1, []));
  }
  assert.equal(protectedEnumerations, 0); checks.push('independent eligibility/old peer/offline/page refusal');
  const fresh = createOfflineFetchRequestV1({ index, createdAt: at + 1, expiresAt: deadline }, keys);
  assert.throws(() => proposedRead(1, units[0], fresh, permitted(), at + 2, []), /binding/); checks.push('new valid owner request needs new funded authorization');
  assert.throws(() => proposedRead(1, units[0], fetch, permitted(), deadline, []), /deadline/); checks.push('late callback rejected');
  const partial = permitted(); partial.consent = false;
  assert.throws(() => proposedRead(1, units[0], fetch, partial, at + 1, [])); checks.push('withdrawal after sponsorship remains refusal');
  const accepted = units.map((unit, i) => proposedRead(i + 1, unit, fetch, permitted(), at + 2, ['synthetic complete local snapshot']));
  assert(accepted.every(value => value.freshEnumeration)); assert.equal(protectedEnumerations, 4);
  const retried = proposedRead(1, units[0], fetch, permitted(), at + 3, ['later unsolicited record']);
  assert.equal(retried.freshEnumeration, false); assert.deepEqual(retried.snapshot, accepted[0].snapshot);
  assert.equal(protectedEnumerations, 4); checks.push('exact retry returns retained snapshot without new protected work');
  assert.throws(() => proposedRead(1, signedUnit(1), fetch, permitted(), at + 3, []), /conflicting/);
  assert.throws(() => proposedRead(0, signedUnit(0), fetch, permitted(), at + 3, []), /unallocated/);
  assert.equal(protectedEnumerations, 4); checks.push('even operator-signed duplicate slots cannot exceed independent destination allotments');
  // Separate defensive fixture: a separately authorized one-slot policy, not a
  // fifth grant under the four-unit main allocation and not a production reset.
  const crashPolicy = { epoch: 2, quota: 1, spends: new Map<string, { bytes: string; phase: 'pending' | 'complete'; snapshot?: string[] }>() };
  const crashUnit = signedUnit(1, binding, randomBytes(32), 2);
  assert.throws(() => proposedRead(1, crashUnit, fetch, permitted(), at + 3, [], true, crashPolicy), /unknown/);
  assert.throws(() => proposedRead(1, crashUnit, fetch, permitted(), at + 4, [], false, crashPolicy), /unknown/);
  assert.equal(protectedEnumerations, 4); checks.push('separate pending interruption stays unknown, no repeat enumeration');

  // Real write receipts demonstrate only positive storage, never the owner's knowledge of silence.
  const sender = generateSigningKeyPair();
  const request = createOfflineDiscoveryRequestV1({ requestNonce: randomBytes(16), createdAt: at, expiresAt: at + 60_000,
    payload: 'unsolicited original', replyCapability: 'reply' }, index, sender);
  const deposit = createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(request), request, sender);
  const original = serializeOfflineDiscoveryDepositV1(deposit);
  const receipt = createOfflineDiscoveryReceiptV1(deposit, 'stored', fronts[4], at + 1);
  assert(verifyOfflineDiscoveryReceiptForDepositV1(receipt, deposit));
  const noArrival = fronts.map(() => [] as string[]), unseenArrival = fronts.map(() => [] as string[]);
  unseenArrival[4] = [original];
  const ownerVisible = (world: string[][]) => ({ readAtFirstFront: world[0], previousOwnerAcks: [] });
  assert.deepEqual(ownerVisible(noArrival), ownerVisible(unseenArrival));
  assert.notDeepEqual(noArrival, unseenArrival); checks.push('unsolicited missing-front indistinguishability');
  assert.equal(ownerVisible(unseenArrival).previousOwnerAcks.length, 0); checks.push('no ACK is not a negative hint');

  const firstGrantBytes = Buffer.byteLength(JSON.stringify({ proposedUnits: Buffer.concat(units).toString('base64') }));
  const unitJsonBytes = Buffer.byteLength(JSON.stringify({ proposedReadUnit: units[0].toString('base64') }));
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
  const baseline = await size(1355, 13052);
  const first = await size(1355, 13052 + firstGrantBytes);
  // Conservative additive unit field; do not subtract a guessed old capability length.
  const followup = await size(1355 + unitJsonBytes, 13052);
  const blindPiggybackSizeSensitivity = await size(1355 + 4 * Math.ceil(259 / 3) * 4 + 128, 13052 + 4 * Math.ceil(256 / 3) * 4 + 128);
  console.log(JSON.stringify({ kind: 'offline-proposed-conserved-read-sponsorship', networkConnections: 0, productionChanges: false,
    existingCapabilitiesUsed: false, protocolImplemented: false, qualified: false,
    originalOwnerAllowance: 64, ownerWarmupPaidUnits: 15, ownerPaidUnitsPerSweep: 1, operatorPaidUnitsPerSweep: 4,
    conservedProtectedReadUnitsPerSweep: 5, operatorUnitsFor334Sweeps: 1336,
    operatorUnitsForSixteenMailboxOwner: 64, ownerUnitsForSixteenMailboxOwner: 31,
    originalFiveFrontOwnerUnitsForSixteenMailboxOwner: 95,
    unchangedGlobalFundingSatisfied: false, additionalOperatorBudgetRequired: true,
    proposedUnitBytes: unitLength, fourUnitResponseJsonBytes: firstGrantBytes, perFollowupUnitJsonBytes: unitJsonBytes,
    baseline, first, followup, blindPiggybackSizeSensitivity,
    baselineSweepBothHopData: 5 * baseline.bothHopData, proposedSweepBothHopData: first.bothHopData + 4 * followup.bothHopData,
    blindPiggybackIsImplemented: false, protectedEnumerationControlCount: protectedEnumerations,
    checks, originalWriteReceiptBytes: Buffer.byteLength(JSON.stringify(receipt)),
    limitations: ['New sponsored grant domain needs explicit independently configured per-destination policy, not current blind admission fallback.',
      'Finite per-destination allotments are independently pinned synthetic policy; destinations cannot accept operator-signed excess slots.',
      'Global operator grant ledger is a durable synthetic allocation model; destination replay tables are model state, not crash-safe production code.',
      'The crash fixture has a separate explicitly authorized one-slot policy; it is not a fifth release under the main four-unit budget.',
      'Plain signed grants do not prove required unlinkability; blind audience-bound issuance remains a new unimplemented cryptographic/policy design.',
      'Serial first-read purchase followed by four parallel fresh reads shares the original ten-second deadline; no latency guarantee is inferred.',
      'No implicit refunds, new deadlines, protected operator proxy queries or free gossip are assumed.',
      'Piggyback size sensitivity uses source wire widths only; current PrivacyPass challenge/binding does not implement these proposed vouchers.',
      'Notices returned only to an existing writer/ACK participant cannot certify absence of an unrelated unsolicited arrival elsewhere.',
      'Canonical sizes alone do not prove size-class equivalence across all legal input buckets or K6.'],
    sourceSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex') }, null, 2));
} finally { rmSync(directory, { recursive: true, force: true }); }

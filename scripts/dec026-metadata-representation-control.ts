/** Offline-only control and sanitized receipt generator. Run only outside native measurement. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { Sender } = createRequire(import.meta.url)('ws');
import { Aes128Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from '@hpke/core';
import { createRelayDescriptorV1, generateIdentity, generateRelayTransportKeyV1, isRelayTransportKeyActiveV1, sign, verify } from '@resonance/core';
import { makeAnchor, encodeDescriptor, decodeDescriptor, encodeKey, decodeKey, type Scope } from './dec026-metadata-representation.js';
const checks: string[] = [];
function ok(value: unknown, label: string) { assert(value, label); checks.push(label); }
function rejects(work: () => unknown, label: string) { assert.throws(work); checks.push(label); }
const now = 1_800_000_000_000, identity = generateIdentity(), endpoint = 'wss://127.0.0.1:19001/';
const scope: Scope = { relayId: identity.did, endpoint, role: 'destination', now, monotonicNow: 1000, monotonicDeadline: 11000, active: true, minimumSequence: 1 };
const input = { sequence: 1, endpoints: [endpoint], reachability: 'direct' as const,
  capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: true, replicaExchange: true },
  supportedGroups: ['public'], storage: { capacityBytes: 16_777_216, availableBytes: 8_388_608 }, issuedAt: now - 1000, expiresAt: now + 3_600_000 };
const descriptor = createRelayDescriptorV1(input, identity), anchor = makeAnchor(descriptor, scope);
const wire = encodeDescriptor(descriptor, anchor, scope);
assert.deepEqual(decodeDescriptor(wire, anchor, scope), descriptor); checks.push('all original descriptor fields and signature reconstructed exactly');
for (const offset of [0, 1, 33, 41, 49, 57, 65, 73, 74, 75, 138]) {
  const corrupt = Buffer.from(wire); corrupt[offset] ^= 1;
  rejects(() => decodeDescriptor(corrupt, anchor, scope), `descriptor tamper offset ${offset} rejected`);
}
rejects(() => decodeDescriptor(Buffer.concat([wire, Buffer.from([0])]), anchor, scope), 'trailing descriptor byte rejected');
rejects(() => decodeDescriptor(wire.subarray(1), anchor, scope), 'truncated descriptor rejected');
rejects(() => decodeDescriptor(wire, anchor, { ...scope, active: false }), 'cancelled owner scope rejected');
rejects(() => decodeDescriptor(wire, anchor, { ...scope, monotonicNow: scope.monotonicDeadline }), 'original deadline exact boundary rejected');
rejects(() => decodeDescriptor(wire, anchor, { ...scope, now: descriptor.expiresAt }), 'signed descriptor expiry rejected independently');
rejects(() => decodeDescriptor(wire, anchor, { ...scope, minimumSequence: 2 }), 'known sequence rollback rejected');
rejects(() => decodeDescriptor(wire, anchor, { ...scope, endpoint: endpoint + 'other' }), 'different scoped endpoint rejected');
rejects(() => decodeDescriptor(wire, anchor, { ...scope, relayId: generateIdentity().did }), 'different scoped relay rejected');
for (const change of [ { endpoints: ['wss://127.0.0.1:19002/'] }, { supportedGroups: ['different'] } ]) {
  const changed = createRelayDescriptorV1({ ...input, ...change, sequence: 2 }, identity);
  rejects(() => encodeDescriptor(changed, anchor, { ...scope, endpoint: changed.endpoints[0] }), 'changed static fields require separately authenticated anchor');
}
const full = createRelayDescriptorV1({ ...input, sequence: 2, storage: { ...input.storage, availableBytes: 0 } }, identity);
const fullWire = encodeDescriptor(full, anchor, scope);
assert.deepEqual(decodeDescriptor(fullWire, anchor, scope), full); checks.push('current full-storage transition preserved, not inherited from cached anchor');
ok(wire.length === fullWire.length, 'storage transition has identical representation length');
const withdrawn = createRelayDescriptorV1({ ...input, sequence: 2, capabilities: { ...input.capabilities, storesMailboxes: false } }, identity);
rejects(() => encodeDescriptor(withdrawn, anchor, scope), 'withdrawn required role fails before acceptance');
const withdrawnWire = encodeDescriptor(withdrawn, anchor, { ...scope, role: 'entry' });
rejects(() => decodeDescriptor(withdrawnWire, anchor, scope), 'validly signed current role withdrawal rejected by receiver');
rejects(() => decodeDescriptor(wire, anchor, { ...scope, now: now - 2000 }), 'wall clock before signed issuance rejected independently');
const key = await generateRelayTransportKeyV1(identity, now - 1000), rotated = await generateRelayTransportKeyV1(identity, now);
const keyWire = encodeKey(key.attestation, scope);
assert.deepEqual(decodeKey(keyWire, scope), key.attestation); checks.push('all original signed transport key fields reconstructed exactly');
for (const offset of [0, 1, 66, 82, 90, 98, 161]) {
  const corrupt = Buffer.from(keyWire); corrupt[offset] ^= 1;
  rejects(() => decodeKey(corrupt, scope), `key tamper offset ${offset} rejected`);
}
rejects(() => decodeKey(keyWire, { ...scope, now: key.attestation.expiresAt }), 'signed key exact expiry rejected');
rejects(() => decodeKey(keyWire, { ...scope, relayId: generateIdentity().did }), 'key identity substitution rejected');
rejects(() => decodeKey(Buffer.concat([keyWire, Buffer.from([0])]), scope), 'trailing key byte rejected');
ok(isRelayTransportKeyActiveV1(key.attestation, now), 'counterexample: prior signed key remains time-active after new key generated');
const suite = new CipherSuite({ kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm() });
const decoded = decodeKey(encodeKey(rotated.attestation, scope), scope);
const publicKey = await suite.kem.deserializePublicKey(Buffer.from(decoded.publicKey, 'base64'));
const sender = await suite.createSenderContext({ recipientPublicKey: publicKey, info: Buffer.from('DEC026-OFFLINE-METADATA-POSSESSION') });
const secret = randomBytes(32), aad = randomBytes(32), ciphertext = await sender.seal(secret, aad);
const recipient = await suite.createRecipientContext({ recipientKey: rotated.privateKey, enc: sender.enc, info: Buffer.from('DEC026-OFFLINE-METADATA-POSSESSION') });
ok(Buffer.from(await recipient.open(ciphertext, aad)).equals(secret), 'fresh HPKE challenge proves possession of reconstructed current key');
await assert.rejects(async () => {
  const stale = await suite.createRecipientContext({ recipientKey: key.privateKey, enc: sender.enc, info: Buffer.from('DEC026-OFFLINE-METADATA-POSSESSION') }); await stale.open(ciphertext, aad);
}); checks.push('still-active prior private key cannot answer rotated-key challenge');
rejects(() => decodeKey(encodeKey(rotated.attestation, scope), { ...scope, monotonicNow: scope.monotonicDeadline }), 'rotation cannot reset original deadline');
// Metadata authentication does not establish current key possession or application admission.
const canonical = (value: any): string => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const metadataDigest = (d: unknown, k: unknown) => createHash('sha256').update(canonical([d, k, scope.endpoint])).digest('base64url');
// Abstract socket/nonces only: compose the reconstructed fields with the earlier offline fresh-proof commitment.
const freshNonce = randomBytes(32), socketNonce = randomBytes(16), grantNonce = randomBytes(16);
const secretHash = createHash('sha256').update(secret).digest('base64url');
const commitment = metadataDigest(decodeDescriptor(wire, anchor, scope), decoded);
const proofBody = [freshNonce.toString('base64url'), socketNonce.toString('base64url'), grantNonce.toString('base64url'), scope.monotonicDeadline, commitment, secretHash];
const proofSignature = sign(Buffer.from(JSON.stringify(proofBody)), identity.secretKey);
const acceptProof = (nonce: Buffer, socket: Buffer, d: unknown, k: unknown, activeScope: Scope) => {
  assert(activeScope.active && activeScope.monotonicNow < activeScope.monotonicDeadline);
  assert(activeScope.relayId === scope.relayId && activeScope.endpoint === scope.endpoint && activeScope.role === scope.role, 'Original scope rebound');
  encodeDescriptor(d as typeof descriptor, anchor, activeScope); encodeKey(k as typeof decoded, activeScope);
  assert(proofBody[0] === nonce.toString('base64url') && proofBody[1] === socket.toString('base64url'));
  assert(proofBody[3] === activeScope.monotonicDeadline && proofBody[4] === metadataDigest(d, k) && proofBody[5] === secretHash);
  assert(verify(Buffer.from(JSON.stringify(proofBody)), proofSignature, identity.publicKey));
};
acceptProof(freshNonce, socketNonce, decodeDescriptor(wire, anchor, scope), decoded, scope);
acceptProof(freshNonce, socketNonce, descriptor, rotated.attestation, scope);
checks.push('reconstructed exact metadata bound to fresh nonce/abstract socket/original deadline and live-key secret');
rejects(() => acceptProof(randomBytes(32), socketNonce, descriptor, decoded, scope), 'old signed metadata proof cannot satisfy fresh challenge');
rejects(() => acceptProof(freshNonce, randomBytes(16), descriptor, decoded, scope), 'other abstract socket cannot consume metadata proof');
rejects(() => acceptProof(freshNonce, socketNonce, full, decoded, scope), 'valid newer storage descriptor cannot be spliced into old proof');
rejects(() => acceptProof(freshNonce, socketNonce, descriptor, key.attestation, scope), 'valid old key cannot be spliced into current possession proof');
rejects(() => acceptProof(freshNonce, socketNonce, descriptor, decoded, { ...scope, active: false }), 'permission withdrawn after proof rejects acceptance');
rejects(() => acceptProof(freshNonce, socketNonce, descriptor, decoded, { ...scope, monotonicDeadline: scope.monotonicDeadline + 1 }), 'proof cannot extend original monotonic budget');
for (const changed of [{ relayId: generateIdentity().did }, { endpoint: endpoint + 'rebound' }, { role: 'entry' as const }, { minimumSequence: 2 }, { now: key.attestation.expiresAt + 1000 }]) {
  rejects(() => acceptProof(freshNonce, socketNonce, descriptor, decoded, { ...scope, ...changed }), 'post-proof scope or signed-state freshness change rejected');
}
const wsBytes = (body: unknown, mask = false) => (Sender as any).frame(Buffer.from(JSON.stringify(body)), { fin: true, opcode: 1, mask, readOnly: true, rsv1: false }).reduce((n: number, x: Uint8Array) => n + x.length, 0);
const carrier = (b: Buffer) => [0, b.toString('base64url')];
const proof = [0, 0, 'x'.repeat(43), 'x'.repeat(22), 'x'.repeat(22), now + 10_000, 'x'.repeat(43), 0, 'x'.repeat(43), 'x'.repeat(86)];
const inline = (b: Buffer) => wsBytes([...proof, carrier(b)]) - wsBytes(proof);
const anchorBody = JSON.stringify(anchor), descriptorIncrement = inline(wire), keyIncrement = inline(keyWire);
const longPrefix = 'wss://127.0.0.1/';
const stressDescriptor = createRelayDescriptorV1({ ...input,
  endpoints: Array.from({ length: 8 }, (_, i) => longPrefix + String(i) + 'x'.repeat(2048 - longPrefix.length - 1)),
  supportedGroups: Array.from({ length: 64 }, (_, i) => '\"'.repeat(125) + String(i).padStart(3, '0')) }, identity);
const stressScope = { ...scope, endpoint: stressDescriptor.endpoints[0] };
const stressAnchor = makeAnchor(stressDescriptor, stressScope);
assert.deepEqual(decodeDescriptor(encodeDescriptor(stressDescriptor, stressAnchor, stressScope), stressAnchor, stressScope), stressDescriptor);
checks.push('source-limit eight2048B endpoints and64 escaped128B groups roundtrip');
const inputPath = 'docs/handover/2026-12-05/dec026-route-confirmation-baseline-review/packet-cost.json';
const original = JSON.parse(readFileSync(inputPath, 'utf8'));
const scenarios = original.codedCapacity11Scenarios.map((row: any) => {
  const owners = row.desktopPairLifetimes * 2, relayAnchors = owners * 8;
  const available = row.remainingBytes + row.initialPaidContactPairs * 21948;
  const descriptors = row.privateRpcs * 3 * descriptorIncrement;
  // 3 entry objects once, 5 destination objects crossing both hops per owner.
  const copiesPerEpoch = owners * (3 + 2 * 5);
  const anchorCost = copiesPerEpoch * wsBytes(anchor);
  return { workers: row.workers, rpcs: row.privateRpcs, ownerLifetimes: row.desktopPairLifetimes, metadataScopes: owners, maximumResidentRelayAnchorsPerScope: 8,
    distinctAnchorsAcrossLifetimes: relayAnchors, oldMargin: row.remainingBytes, availableReplacingOriginalCold: available,
    descriptorIncrementPerCopy: descriptorIncrement, allRpcDescriptorCopies: row.privateRpcs * 3, descriptorBytes: descriptors,
    illustrativeFixedFixtureAnchorCopies: copiesPerEpoch, illustrativeAnchorBytes: anchorCost,
    sourceLimitStressAnchorBytes: copiesPerEpoch * wsBytes(stressAnchor),
    marginWithStressAnchorsBeforeAnyKeysOrNewTransport: available - descriptors - copiesPerEpoch * wsBytes(stressAnchor),
    uniformKeyEpochFrontierBeforeAnyNewTransport: Math.max(0, Math.floor((available - descriptors - anchorCost) / (copiesPerEpoch * keyIncrement))),
    currentShapeWallet: { fixedTokens: row.desktopPairLifetimes * 64, minimalWarmupAnd334Scans: row.desktopPairLifetimes * 15 + 334 * 5, maxHealthyScansBeforeOtherWork: row.desktopPairLifetimes * 9 },
    // These are replacement representations, NOT a transport bound: all new metadata requests/extra proof/records still cost bytes and gate units.
    uniformKeyEpochSensitivity: [1, 2, 4, 8, 19].map(epochs => ({ epochsPerScope: epochs, keyCopies: copiesPerEpoch * epochs,
      illustrativeNewMetadataEntryCharges: owners * 8 * epochs, illustrativeNewMetadataDestinationCharges: owners * 5 * epochs,
      atLeastOneEntryFixedWindowsIfOneExtraQueryPerRelayEpoch: Math.ceil((3 * row.privateRpcs + owners * 8 * epochs) / 180),
      favorableInterveningWindowSecondsWithThoseExtraQueries: Math.max(0, Math.ceil((3 * row.privateRpcs + owners * 8 * epochs) / 180) - 2) * 60,
      keyRepresentationBytes: copiesPerEpoch * epochs * keyIncrement, remainingBeforeAllNewMetadataRequestsTransportFailure: available - descriptors - anchorCost - copiesPerEpoch * epochs * keyIncrement })),
    standaloneDescriptorFrameSensitivity: { bytesPerRpc: 3 * wsBytes(carrier(wire)) + 3 * 22 + 2 * (2 * 52 + 72),
      note: 'three response frames/records, IPv4 twice and IPv6 once, one plain ACK per segment; excludes new request and extra segmentation' },
    allKeysEveryRpcBytes: row.privateRpcs * 3 * keyIncrement,
    additionalOldColdBundlesBreakpoint: Math.floor(row.remainingBytes / 21948) };
});
const result = { kind: 'offline-only-exact-signed-metadata-representation', sockets: 0, qualified: false, checks,
  sizes: { descriptorBinary: wire.length, descriptorJsonCarrier: Buffer.byteLength(JSON.stringify(carrier(wire))), descriptorInlineWsIncrement: descriptorIncrement,
    keyBinary: keyWire.length, keyJsonCarrier: Buffer.byteLength(JSON.stringify(carrier(keyWire))), keyInlineWsIncrement: keyIncrement, illustrativeStaticAnchorJson: Buffer.byteLength(anchorBody), sourceLimitStressStaticAnchorJson: Buffer.byteLength(JSON.stringify(stressAnchor)) },
  sourceGeometry: { keyLifetimeMs: 900000, proactiveKeyRefreshBelowRemainingMs: 35000, descriptorDefaultLifetimeMs: 3600000, descriptorRefreshWindowMs: 60000, storageBucketBytes: 65536, ordinaryStorageRefreshMs: 60000, becameFullImmediate: true }, scenarios,
  limits: ['No protocol handlers, no sockets, no admission grants, no connection possession binding implemented. HPKE control proves cryptographic possession only.',
    'Original signed descriptor/key objects reconstruct exactly. Fixed-width numeric representation and original signature retain source verification. Static-anchor changes require paid authenticated replacement; no delta authorization substitutes for full verification.',
    'Anchor sizes use one configured short endpoint and public group. Source-supported long/multiple endpoints/groups need separate budget; no maximum-size claim.',
    'Uniform key-epoch rows price an explicit scenario with one extra query per exact relay per owner epoch: entry3+5routed queries, destination5. It is not a measured request schedule. Longer gate-limited elapsed time can cause further epochs; actual per-relay duty/lifetime trace is required to close that feedback.',
    'Inline increments assume existing proof frames/records absorb growth. Extra TLS/IP segmentation, metadata requests, nonce/grant binding, routing wrappers, cold round trips, failures and descriptor-anchor changes are not measured or free.',
    'Every RPC still needs fresh actual-connection proof, active scope/consent, original monotonic deadline, independent entry draw/address checks and ordinary admission. A new key requires a new possession challenge, at most one recovery before app dispatch, and extra rate charges.',
    'Repeated descriptor fields are public relay state, not client cache identifiers. Missing-key/anchor request timing can disclose cache history; malicious state churn/selective failure require observer review. No K6 equality inferred.',
    'Finite cache proposal: at most8 exact authorized relay anchors and at most2 still-active keys per relay per owner scope; erase at owner stop/rebind/age bound. Cache is not a session or authorization. Additional owner age epochs are charged independently.',
    'Source keeps prior transport keys until expiry and accepts keyId-addressed material, so latest-key-only acceptance is not a baseline requirement. Concurrent async refresh calls are not visibly singleflight; two retained keys is a candidate cache cap, not a proven server invariant.',
    'Clock-driven expiry predicts validity cutoff, not current role/storage/key possession. Restart, early rotation, full-storage and anchor changes can occur between observations. Arbitrary adversarial churn admits no finite traffic/success guarantee.',
    'Fixed64 owner funding already fails full334-mailbox geometry; metadata representation does not fix that separate constraint.'],
  hashes: Object.fromEntries([inputPath, 'scripts/dec026-metadata-representation.ts', 'scripts/dec026-metadata-representation-control.ts', 'packages/core/src/relay-discovery.ts', 'packages/core/src/private-envelope.ts', 'packages/relay/src/server.ts', 'package-lock.json'].map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex')])) };
if (process.env.DEC026_METADATA_REPRESENTATION_OUTPUT) writeFileSync(process.env.DEC026_METADATA_REPRESENTATION_OUTPUT, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
else console.log(JSON.stringify(result, null, 2));

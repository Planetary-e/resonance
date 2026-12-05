/** Offline authority/cost falsification. No cache is wired into any product client. */
import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  generateIdentity, createRelayDescriptorV1, isRelayDescriptorActiveV1,
  generateRelayTransportKeyV1, isRelayTransportKeyActiveV1,
} from '@resonance/core';
import { RelayDirectory } from '../packages/relay/src/relay-directory.js';

const now = 1_800_000_000_000;
const identity = generateIdentity();
const base = { sequence: 1, endpoints: ['wss://relay.example.test/'], reachability: 'direct' as const,
  capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: true, replicaExchange: true },
  supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: now, expiresAt: now + 60_000 };
const retained = createRelayDescriptorV1(base, identity);
const variants = [
  { name: 'full-capacity', value: { ...base, storage: { capacityBytes: 1_000_000, availableBytes: 0 } } },
  { name: 'role-withdrawn', value: { ...base, capabilities: { ...base.capabilities, storesMailboxes: false } } },
  { name: 'endpoint-removed', value: { ...base, endpoints: ['wss://replacement.example.test/'] } },
];
const assertions: string[] = [];
function check(value: unknown, label: string) { assert(value, label); assertions.push(label); }
const changes = variants.map(({ name, value }) => {
  const successor = createRelayDescriptorV1({ ...value, sequence: 2, issuedAt: now + 1 }, identity);
  const directory = new RelayDirectory();
  check(directory.observe(retained, now + 2) === 'accepted', `${name}: old accepted before successor known`);
  check(directory.observe(successor, now + 2) === 'updated', `${name}: successor supersedes locally`);
  check(directory.observe(retained, now + 2) === 'stale', `${name}: known rollback rejected`);
  check(isRelayDescriptorActiveV1(retained, now + 2), `${name}: isolated old signature/expiry still passes`);
  return { name, oldStillCryptographicallyActive: true, oldRejectedOnlyAfterNewerObservation: true,
    unobservedSuccessorDetectableFromOldMetadata: false };
});
const oldKey = await generateRelayTransportKeyV1(identity, now);
const newKey = await generateRelayTransportKeyV1(identity, now + 1);
check(oldKey.attestation.keyId !== newKey.attestation.keyId, 'rotation creates another public key identity');
check(isRelayTransportKeyActiveV1(oldKey.attestation, now + 2), 'old signed transport key remains time-active after rotation');
const restartedKeys = new Map([[newKey.attestation.keyId, newKey]]);
check(!restartedKeys.has(oldKey.attestation.keyId), 'restart/current key set need not possess still-active old private key');
check(!isRelayDescriptorActiveV1(retained, retained.expiresAt), 'descriptor exact expiry fails');
check(!isRelayTransportKeyActiveV1(oldKey.attestation, oldKey.attestation.expiresAt), 'transport key exact expiry fails');
const tls = new X509Certificate(readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.crt'));
check(identity.did !== generateIdentity().did && tls.fingerprint256 === new X509Certificate(tls.raw).fingerprint256,
  'same trusted leaf/SPKI can front two different relay signing identities');

// A finite scope contract model. Passing these local checks does not prove a
// remote descriptor is still current; the negative worlds above share its view.
class Scope {
  private rows = new Map<string, { at: number; value: string }>();
  private epoch: number;
  constructor(private state: { epoch: number; active: boolean; allowed: Set<string> },
    private clock: () => number, private age: number, private capacity: number,
    private destinations: Set<string>, private entries: Set<string>) { this.epoch = state.epoch; }
  private key(destination: string, entry: string) {
    assert(this.state.active && this.state.epoch === this.epoch, 'owner inactive/rebound');
    assert(this.destinations.has(destination) && this.entries.has(entry), 'exact roster mismatch');
    return JSON.stringify([destination, entry]);
  }
  put(destination: string, entry: string, value: string, authenticatedSuccess: boolean) {
    const key = this.key(destination, entry); assert(authenticatedSuccess, 'failed/provisional contacts not retained');
    assert(this.rows.has(key) || this.rows.size < this.capacity, 'scope capacity');
    this.rows.set(key, { at: this.clock(), value });
  }
  get(publication: string, destination: string, entry: string) {
    const key = this.key(destination, entry); assert(this.state.allowed.has(publication), 'consent withdrawn');
    const row = this.rows.get(key); if (!row) return undefined;
    if (this.clock() < row.at || this.clock() - row.at >= this.age) { this.rows.delete(key); return undefined; }
    return row.value;
  }
  fail(destination: string) { for (const key of this.rows.keys()) if (JSON.parse(key)[0] === destination) this.rows.delete(key); }
}
let time = 0;
const state = { epoch: 1, active: true, allowed: new Set(['A', 'B']) };
const scope = new Scope(state, () => time, 10_000, 2, new Set(['D']), new Set(['E1', 'E2', 'E3']));
scope.put('D', 'E1', 'public-metadata', true);
check(scope.get('B', 'D', 'E1') === 'public-metadata', 'finite already-authorized publication set can share public metadata in model');
check(scope.get('B', 'D', 'E2') === undefined, 'newly drawn entry never redirected to warm pair');
assert.throws(() => scope.put('D', 'E2', 'failed', false)); assertions.push('failed contacts cannot seed model');
scope.put('D', 'E2', 'public-metadata', true);
assert.throws(() => scope.put('D', 'E3', 'overflow', true)); assertions.push('capacity overflow fails closed');
assert.throws(() => scope.get('B', 'other-D', 'E1')); assertions.push('exact configured destination mismatch fails');
state.allowed.delete('B'); assert.throws(() => scope.get('B', 'D', 'E1')); assertions.push('permission restored every model operation');
state.allowed.add('B'); scope.fail('D'); check(scope.get('B', 'D', 'E1') === undefined, 'failed destination contacts removed');
scope.put('D', 'E1', 'metadata', true); time = 10_000; check(scope.get('B', 'D', 'E1') === undefined, 'maximum age exact boundary expires');
time = 0; scope.put('D', 'E1', 'metadata', true); state.epoch++; assert.throws(() => scope.get('A', 'D', 'E1')); assertions.push('rebind cancels original owner epoch');
state.epoch--; state.active = false; assert.throws(() => scope.get('A', 'D', 'E1')); assertions.push('lock/cancellation denies access');

const input = 'docs/handover/2026-12-05/dec026-offline-hint-checkpoint/result.json';
const setupInput = 'docs/evals/dec026-wss-setup-control-2026-12-05.json';
const frozen = JSON.parse(readFileSync(input, 'utf8'));
const setup = JSON.parse(readFileSync(setupInput, 'utf8'));
function allRows(value: any): any[] { return value && typeof value === 'object' ? [value, ...Object.values(value).flatMap(allRows)] : []; }
const row = allRows(frozen).find(value => value.privateRPCs === 16244 && value.dataBytes === 704734572);
assert(row, 'Frozen nominal C3 source scenario required');
const otherReserve = 100 * 2 ** 20;
const available = frozen.budgetBytes - row.dataBytes - row.privateTwoWssResidualScenario - otherReserve;
const bundle = frozen.measuredControlSplice.threeDiscoveryConnectionBytes;
const maxBundles = Math.floor(available / bundle);
check(maxBundles === 3156, 'reproduces frozen nominal C3 total discovery allowance');
const scopes = [16, 44, 100, 200, 211].map(owners => ({ owners, maximumColdPairsWith5Destinations3Entries: owners * 15,
  coldStreamSpliceBytes: owners * 15 * bundle, marginBytes: available - owners * 15 * bundle,
  condition: 'Each is a fresh owner/age epoch; five stable destinations and three stable uniformly selected entries; no failed discovery, rotation, reconnect refresh or additional scopes.' }));
const oldDiscoveryData = setup.rows.filter((value: any) => ['contact-discovery', 'indirect-discovery'].includes(value.phase))
  .reduce((sum: number, value: any) => sum + value.matchedDataPayloadBytes, 0);
check(oldDiscoveryData === 6788, 'reproduces measured six discovery DATA payloads across three sockets');
const proofSensitivity = [1024, 2048, 4096, oldDiscoveryData].map(proofDataBytes => ({
  hypotheticalProofDataBytesPerOperationBothHops: proofDataBytes, extraDataBytes: proofDataBytes * row.privateRPCs,
  marginBeforeProofTLSFramingAndNewContext: available - proofDataBytes * row.privateRPCs,
}));
const hashes = Object.fromEntries([input, setupInput, 'packages/node/src/private-relay-client.ts', 'packages/core/src/relay-discovery.ts',
  'packages/core/src/private-envelope.ts', 'packages/relay/src/server.ts', 'packages/relay/src/relay-directory.ts', 'scripts/dec026-route-metadata-control.ts']
  .map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex')]));
console.log(JSON.stringify({ kind: 'offline-route-metadata-authority-falsification', productionChanges: 0, qualified: false,
  assertions, changes, cacheAuthorityConclusion: 'NO-GO for unobserved-current-state/revocation parity; age/IP/TLS/SPKI do not repair missing current relay proof',
  boundedScopeContractOnly: true, currentWideScopeImplemented: false, budget: { privateRPCs: row.privateRPCs, baseDataBytes: row.dataBytes,
    privateTwoWssSpliceBytes: row.privateTwoWssResidualScenario, otherReserveBytes: otherReserve, availableForDiscoveryOrProof: available,
    originalPublicationOnlyColdBundles: 12464, originalColdSpliceBytes: 12464 * bundle, maxColdBundles: maxBundles, scopes },
  sameTransientConnectionAlternate: { implemented: false, freshnessOrRevocationParityProven: false,
    selectedSerialLogicalProofRoundsBeforeApplication: 2, proofFramesAcrossBothHopsPerOperation: 6, proofFramesNominal: 6 * row.privateRPCs,
    removedExtraDiscoveryTCPConnectionsVersusColdRPC: 3, retainedApplicationTCPConnectionsPerOperation: 2,
    additionalDiscoveryChargesForProofIfUnchangedGateSemantics: { entry: 2 * row.privateRPCs, destination: row.privateRPCs },
    totalDiscoveryChargesIncludingExistingApplication: { entry: 3 * row.privateRPCs, destination: 2 * row.privateRPCs },
    oldMeasuredDiscoveryDataBytesPerOperation: oldDiscoveryData, maximumTotalProofBytesPerOperationWithZeroProofTransportOverhead: available / row.privateRPCs,
    proofSensitivity, condition: 'Sensitivity only. Entry and destination each challenge-bind actual transient connection, identities/current keys/descriptor digest, audience, fresh nonce, expiry and roster; deny/update before application DATA. All policy/admission/permission/deadline/frame gates remain. No wire messages, TLS transcript binding or handler implemented.' },
  hashes }, null, 2));

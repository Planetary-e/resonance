// Offline existing-format control; no connection, session or runtime prototype.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { generateIdentity } from '../packages/core/src/crypto.js';
import { createRelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { createRelayPrivateForwardV1, serializeRelayPrivateForwardV1 } from '../packages/core/src/private-forward.js';
import {
  generateRelayTransportKeyV1, createPrivateRequestV1, createPrivateResponseV1,
  openPrivateEntryRequestV1, openPrivateDestinationRequestV1, openPrivateResponseV1,
  PrivateRequestReplayCacheV1, serializePrivateRequestLayerV1, serializePrivateResponseV1,
} from '../packages/core/src/private-envelope.js';
const now = 1_800_000_000_000;
const entryIdentity = generateIdentity(), destinationIdentity = generateIdentity();
const entry = await generateRelayTransportKeyV1(entryIdentity, now);
const destination = await generateRelayTransportKeyV1(destinationIdentity, now);
const descriptor = createRelayDescriptorV1({ sequence: 1, endpoints: ['wss://127.0.0.1:443/'], reachability: 'direct',
  capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: false, replicaExchange: false },
  supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: now, expiresAt: now + 30_000,
}, entryIdentity);
const entryReplay = new PrivateRequestReplayCacheV1(), destinationReplay = new PrivateRequestReplayCacheV1();
const rows = [];
for (const size of [64, 4096, 7000]) {
  const data = new Uint8Array(size).fill(17);
  const measurements: unknown[] = [];
  const exchange = await createPrivateRequestV1(data, entry.attestation, destination.attestation, now + 1, value => measurements.push(value));
  const inner = await openPrivateEntryRequestV1(exchange.request, entry, entryReplay, now + 2);
  const opened = await openPrivateDestinationRequestV1(inner, destination, destinationReplay, now + 2);
  assert.deepEqual(opened.data, data);
  const forwarded = createRelayPrivateForwardV1(inner, descriptor, entryIdentity, now + 2);
  const response = await createPrivateResponseV1(data, opened.responseKey, exchange.request.requestId, destination.attestation.relayId);
  assert.deepEqual(await openPrivateResponseV1(response, exchange.responsePrivateKey, exchange.request.requestId, destination.attestation.relayId), data);
  const entryRequest = Buffer.byteLength(serializePrivateRequestLayerV1(exchange.request));
  const destinationRequest = Buffer.byteLength(serializeRelayPrivateForwardV1(forwarded));
  const responseEachHop = Buffer.byteLength(serializePrivateResponseV1(response));
  rows.push({ plaintextEachDirection: size, entryRequest, destinationRequest, responseEachHop,
    entryDataBytes: entryRequest + responseEachHop, destinationDataBytes: destinationRequest + responseEachHop,
    bothHopDataBytes: entryRequest + destinationRequest + 2 * responseEachHop, measurements });
}
assert.equal(rows[0].bothHopDataBytes, rows[1].bothHopDataBytes);
assert.ok(rows[2].bothHopDataBytes > rows[1].bothHopDataBytes);
const source = ['packages/core/src/crypto.ts', 'packages/core/src/relay-discovery.ts', 'packages/core/src/private-forward.ts', 'packages/core/src/private-envelope.ts', 'package-lock.json']
  .map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }));
const dependencies = ['@hpke/core', '@hpke/common', 'tweetnacl', 'tsx'].map(name => {
  const raw = readFileSync(`node_modules/${name}/package.json`);
  return { name, version: JSON.parse(raw.toString()).version, packageJsonSha256: createHash('sha256').update(raw).digest('hex') };
});
console.log(JSON.stringify({ kind: 'offline-current-format-control', node: process.version, dependencies, networkConnections: 0, repeatedKeyMaterial: true,
  boundary: 'Serialized DATA payload bytes, not TLS/socket/packet bytes; response counted once on each physical hop.', source, rows }, null, 2));

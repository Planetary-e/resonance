/** Offline-only signed representation. No wire handler or application import. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isRelayDescriptorActiveV1, isRelayTransportKeyActiveV1, type RelayDescriptorV1, type RelayTransportKeyV1 } from '@resonance/core';
export interface Scope { relayId: string; endpoint: string; role: 'entry' | 'destination'; monotonicDeadline: number; monotonicNow: number; now: number; active: boolean; minimumSequence: number }
export type Anchor = Pick<RelayDescriptorV1, 'version' | 'kind' | 'relayId' | 'relayKey' | 'endpoints' | 'supportedGroups'>;
const capabilities = ['answersQueries', 'forwardsQueries', 'replicaExchange', 'storesMailboxes', 'storesPublications'] as const;
function scopeGuard(scope: Scope) { assert(scope.active && scope.monotonicNow < scope.monotonicDeadline, 'Inactive original scope'); }
function integer(value: number) { assert(Number.isSafeInteger(value) && value >= 0, 'Unsafe integer'); return BigInt(value); }
function number(value: bigint) { const result = Number(value); integer(result); assert(BigInt(result) === value); return result; }
function canonical(anchor: Anchor) { return JSON.stringify([anchor.version, anchor.kind, anchor.relayId, anchor.relayKey, anchor.endpoints, anchor.supportedGroups]); }
export function anchorDigest(anchor: Anchor) { return createHash('sha256').update(canonical(anchor)).digest(); }
export function makeAnchor(descriptor: RelayDescriptorV1, scope: Scope): Anchor {
  checkDescriptor(descriptor, scope);
  return Object.freeze({ version: descriptor.version, kind: descriptor.kind, relayId: descriptor.relayId, relayKey: descriptor.relayKey,
    endpoints: Object.freeze([...descriptor.endpoints]) as unknown as string[], supportedGroups: Object.freeze([...descriptor.supportedGroups]) as unknown as string[] });
}
function checkDescriptor(value: unknown, scope: Scope): asserts value is RelayDescriptorV1 {
  scopeGuard(scope); assert(isRelayDescriptorActiveV1(value, scope.now), 'Invalid or expired signed descriptor');
  assert(value.relayId === scope.relayId && value.endpoints.includes(scope.endpoint), 'Wrong scoped identity or endpoint');
  assert(value.sequence >= scope.minimumSequence, 'Known descriptor rollback');
  assert(value.reachability === 'direct' && (scope.role === 'entry' ? value.capabilities.forwardsQueries : value.capabilities.storesMailboxes), 'Unsupported scoped role');
}
export function encodeDescriptor(value: RelayDescriptorV1, anchor: Anchor, scope: Scope): Buffer {
  checkDescriptor(value, scope); assert(anchorDigest(makeAnchor(value, scope)).equals(anchorDigest(anchor)), 'Static anchor changed');
  const out = Buffer.alloc(139); out[0] = 0; anchorDigest(anchor).copy(out, 1);
  [value.sequence, value.issuedAt, value.expiresAt, value.storage.capacityBytes, value.storage.availableBytes].forEach((v, i) => out.writeBigUInt64BE(integer(v), 33 + i * 8));
  out[73] = capabilities.reduce((mask, name, i) => mask | (value.capabilities[name] ? 1 << i : 0), 0);
  out[74] = value.reachability === 'direct' ? 0 : 1;
  Buffer.from(value.signature, 'base64').copy(out, 75); return out;
}
export function decodeDescriptor(wire: Buffer, anchor: Anchor, scope: Scope): RelayDescriptorV1 {
  assert(wire.length === 139 && wire[0] === 0 && wire.subarray(1, 33).equals(anchorDigest(anchor)), 'Invalid descriptor representation');
  assert(wire[73] < 32 && wire[74] < 2, 'Noncanonical flags');
  const values = Array.from({ length: 5 }, (_, i) => number(wire.readBigUInt64BE(33 + i * 8)));
  const descriptor = { ...anchor, sequence: values[0], issuedAt: values[1], expiresAt: values[2], storage: { capacityBytes: values[3], availableBytes: values[4] },
    capabilities: Object.fromEntries(capabilities.map((name, i) => [name, Boolean(wire[73] & (1 << i))])), reachability: wire[74] === 0 ? 'direct' : 'outbound-only', signature: wire.subarray(75).toString('base64') };
  checkDescriptor(descriptor, scope); return descriptor;
}
function checkKey(value: unknown, scope: Scope): asserts value is RelayTransportKeyV1 {
  scopeGuard(scope); assert(isRelayTransportKeyActiveV1(value, scope.now) && value.relayId === scope.relayId, 'Invalid scoped active signed key');
}
export function encodeKey(value: RelayTransportKeyV1, scope: Scope): Buffer {
  checkKey(value, scope); const out = Buffer.alloc(162); out[0] = 0;
  const pub = Buffer.from(value.publicKey, 'base64'), id = Buffer.from(value.keyId, 'base64url');
  assert(pub.length === 65 && id.length === 16); pub.copy(out, 1); id.copy(out, 66);
  out.writeBigUInt64BE(integer(value.issuedAt), 82); out.writeBigUInt64BE(integer(value.expiresAt), 90); Buffer.from(value.signature, 'base64').copy(out, 98); return out;
}
export function decodeKey(wire: Buffer, scope: Scope): RelayTransportKeyV1 {
  assert(wire.length === 162 && wire[0] === 0, 'Invalid key representation');
  const key = { version: 1, kind: 'relay-transport-key', relayId: scope.relayId, publicKey: wire.subarray(1, 66).toString('base64'), keyId: wire.subarray(66, 82).toString('base64url'),
    issuedAt: number(wire.readBigUInt64BE(82)), expiresAt: number(wire.readBigUInt64BE(90)), signature: wire.subarray(98).toString('base64') };
  checkKey(key, scope); return key;
}

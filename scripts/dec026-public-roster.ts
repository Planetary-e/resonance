/** Preflight-only signed public candidate roster. No route/authentication authority. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isRelayDescriptorActiveV1, type RelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { isRelayTransportKeyActiveV1, type RelayTransportKeyV1 } from '../packages/core/src/private-envelope.js';

export const ROSTER_REQUEST = '{"type":"dec026-public-roster-candidates","version":1}';
export const MAX_ROSTER_BYTES = 128 * 1024;
export const MAX_ROSTER_AGE_MS = 30_000;
export interface Pin { endpoint: string; relayId: string; role: 'entry' | 'destination' }
export interface Row extends Pin { descriptor: RelayDescriptorV1; key: RelayTransportKeyV1 }
export interface Snapshot { rows: readonly Row[]; fetchedAt: number; expiresAt: number }
const digest = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

/** Validate every configured row atomically; mirror transport is not a new signer. */
export function candidates(raw: Buffer, pins: readonly Pin[], now: number, previous?: Snapshot): Snapshot {
  assert(raw.length <= MAX_ROSTER_BYTES && Number.isSafeInteger(now));
  const value = JSON.parse(raw.toString('utf8'));
  assert(Object.keys(value).sort().join() === 'rows,type,version');
  assert(value.type === 'dec026-public-roster-candidates' && value.version === 1);
  assert(pins.length === 8 && new Set(pins.map(p => p.endpoint)).size === 8);
  assert(new Set(pins.map(p => p.relayId)).size === 8);
  assert(pins.filter(p => p.role === 'entry').length === 3);
  assert(Array.isArray(value.rows) && value.rows.length === pins.length);
  const seen = new Set<string>();
  for (const row of value.rows as Row[]) {
    assert(Object.keys(row).sort().join() === 'descriptor,endpoint,key,relayId,role');
    const pin = pins.find(p => p.endpoint === row.endpoint);
    assert(pin && row.role === pin.role && row.relayId === pin.relayId && !seen.has(row.endpoint));
    seen.add(row.endpoint);
    assert(isRelayDescriptorActiveV1(row.descriptor, now));
    assert(isRelayTransportKeyActiveV1(row.key, now));
    assert(row.descriptor.relayId === pin.relayId && row.key.relayId === pin.relayId);
    assert(row.descriptor.reachability === 'direct' && row.descriptor.endpoints[0] === pin.endpoint);
    const old = previous?.rows.find(p => p.endpoint === pin.endpoint);
    if (old) {
      assert(row.descriptor.sequence >= old.descriptor.sequence && row.key.issuedAt >= old.key.issuedAt);
      if (row.descriptor.sequence === old.descriptor.sequence) assert(digest(row.descriptor) === digest(old.descriptor));
      if (row.key.issuedAt === old.key.issuedAt) assert(digest(row.key) === digest(old.key));
    }
  }
  const rows = structuredClone(value.rows) as Row[];
  const expiresAt = Math.min(now + MAX_ROSTER_AGE_MS, ...rows.flatMap(r => [r.descriptor.expiresAt, r.key.expiresAt]));
  return { rows, fetchedAt: now, expiresAt };
}

export function assertCandidateAge(snapshot: Snapshot, now: number): void {
  assert(now >= snapshot.fetchedAt && now < snapshot.expiresAt, 'Candidate roster needs refresh');
}

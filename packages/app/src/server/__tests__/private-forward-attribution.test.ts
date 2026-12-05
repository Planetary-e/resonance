import { expect, it } from 'vitest';
import { diagnosticDigest, semanticCosts } from '@resonance/core';
import { PrivateForwardAttribution } from './fixtures/private-forward-attribution.js';

const key = new Uint8Array(32).fill(19);
function frame(observerId: string, role: 'relay-inbound' | 'relay-outbound' | 'desktop-client',
  kind: 'destination-forward' | 'private-entry-request', frameValue = 'forward', exchangeValue = 'exchange') {
  return { observerId, observerRole: role, sequence: 1, frameKind: 'raw' as const, phase: kind,
    direction: 'client_to_relay' as const, trafficClass: 'background' as const, outcome: 'sent' as const,
    frameBytes: 11, frameDigest: diagnosticDigest(frameValue, key), exchangeDigest: diagnosticDigest(exchangeValue, key),
    costs: semanticCosts({ raw: '', direction: 'client_to_relay' }) };
}
function fixture() {
  const trace = new PrivateForwardAttribution(key);
  trace.semantic('destination', frame('destination-local', 'relay-inbound', 'destination-forward'));
  trace.semantic('entry-owner', frame('entry-local', 'relay-outbound', 'destination-forward'));
  trace.semantic('desktop-owner', frame('desktop-local', 'desktop-client', 'private-entry-request', 'entry'),
    { sequence: 1, incarnation: 1, label: 'publication-lookup' });
  trace.message('desktop-owner', { kind: 'runtime', result: { sequence: 1, incarnation: 1,
    label: 'publication-lookup', startedAtMs: 1, finishedAtMs: 2, outcome: 'forward-failed' } });
  trace.failure('entry-owner', { cause: 'downstream-closed', stage: 'request', elapsedMs: 1,
    peerClose: 'forward-refused', localSocketId: 'entry-local' });
  trace.gate({ gate: 'private-forward-discovery', outcome: 'refused', cause: 'discovery-capacity',
    retryAfterMs: 100, localSocketId: 'destination-local' });
  return trace;
}
it('matches full frames and a unique runtime-scoped private exchange without exporting equality material', () => {
  const result = fixture().finish();
  expect(result.attribution).toMatchObject({ uniqueObserved: 1, ambiguous: 0, unknown: 0 });
  expect(result.attribution.rows[0]).toMatchObject({ join: 'unique-observed', role: 'desktop-owner', operation: 'publication-lookup',
    uniqueness: { destinationFrames: 1, entryFrames: 1, entryFailures: 1, desktopFrames: 1, runtimeScopes: 1 } });
  const output = JSON.stringify(result);
  for (const secret of ['hmac-sha512', 'observerId', 'frameDigest', 'exchangeDigest', 'entry-local', 'destination-local']) {
    expect(output).not.toContain(secret);
  }
});
it.each(['destination', 'entry', 'desktop'] as const)('refuses duplicate %s matching instead of using timestamps', kind => {
  const trace = fixture();
  if (kind === 'destination') trace.semantic('destination', frame('destination-local', 'relay-inbound', 'destination-forward'));
  if (kind === 'entry') trace.semantic('entry-owner', frame('second-entry-local', 'relay-outbound', 'destination-forward'));
  // Reuse of the exchange identifier in a distinct envelope is also ambiguous.
  if (kind === 'desktop') trace.semantic('desktop-requester', frame('second-desktop-local', 'desktop-client', 'private-entry-request', 'different-entry'));
  const result = trace.finish();
  expect(result.attribution).toMatchObject({ uniqueObserved: 0, ambiguous: 1 });
  expect(result.attribution.rows[0].operation).toBe('unknown');
});
it('does not match a different forward merely because its exchange or time agrees', () => {
  const trace = new PrivateForwardAttribution(key);
  trace.semantic('destination', frame('d', 'relay-inbound', 'destination-forward', 'different-forward'));
  trace.semantic('entry-owner', frame('e', 'relay-outbound', 'destination-forward'));
  trace.gate({ gate: 'private-forward-discovery', outcome: 'refused', cause: 'discovery-capacity', localSocketId: 'd' });
  expect(trace.finish().attribution).toMatchObject({ uniqueObserved: 0, unknown: 1 });
});
it('marks overflow and missing socket lifecycle as incomplete', () => {
  const trace = new PrivateForwardAttribution(key, 1);
  trace.semantic('destination', frame('d', 'relay-inbound', 'destination-forward'));
  trace.semantic('destination', frame('another', 'relay-inbound', 'destination-forward'));
  expect(trace.finish().completeness).toMatchObject({ complete: false, overflow: true, missingLifecycle: 1 });
});

it.each(['destination-frame', 'entry-exchange'] as const)('rejects repeated %s across different sockets', repeated => {
  const trace = fixture();
  if (repeated === 'destination-frame') trace.semantic('destination', frame('different-destination-socket', 'relay-inbound', 'destination-forward'));
  else trace.semantic('entry-requester', frame('different-entry-socket', 'relay-outbound', 'destination-forward', 'different-forward'));
  expect(trace.finish().attribution).toMatchObject({ uniqueObserved: 0, ambiguous: 1 });
});
it('withholds unique-observed status when the observer reports missing evidence', () => {
  const trace = fixture();
  trace.error();
  expect(trace.finish().attribution).toMatchObject({ uniqueObserved: 0, unknown: 1 });
});

it('marks duplicate gate callbacks on the same socket as ambiguous rather than counting two unique joins', () => {
  const trace = fixture();
  trace.gate({ gate: 'private-forward-discovery', outcome: 'refused', cause: 'discovery-capacity',
    retryAfterMs: 100, localSocketId: 'destination-local' });
  const result = trace.finish();
  expect(result.attribution).toMatchObject({ destinationGateRecords: 2, uniqueObserved: 0, ambiguous: 2 });
  expect(result.attribution.rows.map(row => row.uniqueness.destinationGates)).toEqual([2, 2]);
  expect(result.qualifiedCoverage).toBe(false);
});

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

it('separates DATA without close evidence from actual zero-DATA teardown without weakening coverage', () => {
  const trace=new PrivateForwardAttribution(key);
  trace.semantic('desktop-owner',frame('lost-data','desktop-client','private-entry-request'));
  const empty={messages:0,payloadBytes:0,digest:'',controls:1};
  trace.semantic('destination',{
    ...frame('zero-data','relay-inbound','destination-forward'),frameKind:'lifecycle',phase:'shutdown',
    direction:'local_only',frameBytes:0,
    transportLifecycle:{upgradeBytes:null,openBytes:null,closeBytes:400,frames:0,
      termination:{webSocketCloseCode:1000,closeFrameSent:true,closeFrameReceived:true,transportDestroyed:true},
      wire:{valid:true,sent:empty,received:empty}},
  });
  const result=trace.finish();
  expect(result.completeness).toMatchObject({complete:false,missingLifecycle:1,occurrenceMismatches:0});
  expect(result.socketDisposition.groups).toEqual(expect.arrayContaining([
    expect.objectContaining({role:'desktop-owner',classification:'DATA-without-lifecycle',observedDataMessages:1,observedDataBytes:11,termination:null}),
    expect.objectContaining({role:'destination',classification:'zero-DATA-closed',observedDataMessages:0,termination:expect.objectContaining({webSocketCloseCode:1000})}),
  ]));
  for(const secret of ['lost-data','zero-data','observerId','frameDigest','exchangeDigest'])expect(JSON.stringify(result)).not.toContain(secret);
});

it('does not call an absent raw ledger zero-DATA when actual wire reports DATA', () => {
  const trace=new PrivateForwardAttribution(key);
  const empty={messages:0,payloadBytes:0,digest:'',controls:0};
  trace.semantic('destination',{
    ...frame('missing-raw','relay-inbound','destination-forward'),frameKind:'lifecycle',phase:'shutdown',direction:'local_only',frameBytes:0,
    transportLifecycle:{upgradeBytes:null,openBytes:null,closeBytes:400,frames:1,
      wire:{valid:true,sent:empty,received:{messages:1,payloadBytes:10,digest:'retained-only-in-memory',controls:0}}},
  });
  const result=trace.finish();
  expect(result.completeness).toMatchObject({complete:false,occurrenceMismatches:1});
  expect(result.socketDisposition.groups[0].classification).toBe('closed-with-unobserved-or-unknown-DATA');
  expect(JSON.stringify(result)).not.toContain('retained-only-in-memory');
});

it('retains explicit handoff attempt/outcome counts without external identifiers', () => {
  const trace = new PrivateForwardAttribution(key);
  trace.message('desktop-owner', { kind: 'runtime', result: { sequence: 1, incarnation: 1, label: 'content-handoff',
    startedAtMs: 1, finishedAtMs: 2, outcome: 'ok', handoffStatus: 'refused', handoffAcknowledged: true } });
  trace.message('desktop-requester', { kind: 'runtime', result: { sequence: 1, incarnation: 1, label: 'content-handoff',
    startedAtMs: 1, finishedAtMs: 2, outcome: 'other' } });
  const result = trace.finish();
  expect(result.contentHandoff).toMatchObject({ attempts: 2, independentlyAcknowledged: 1,
    declaredOutcomes: { refused: 1, error: 1 } });
  expect(result.qualifiedCoverage).toBe(false);
});

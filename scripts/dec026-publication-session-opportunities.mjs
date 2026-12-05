/** Offline replay on a single-publication-per-desktop control. No sockets or protocol implementation. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { measureIntegratedFrontendDemand } from '../packages/eval/src/client-held-integrated-network.ts';

const raw = readFileSync(process.argv[2]);
const sha = createHash('sha256').update(raw).digest('hex');
const manifest = JSON.parse(readFileSync('docs/handover/2026-12-05/dec026-setup-only-16fa74e/manifest.json'));
assert.equal(sha, manifest.originalFullPrivateEdgeSha256);
const e = JSON.parse(raw);
const demand = measureIntegratedFrontendDemand(e.locals.map(d => d.semanticEvidence.events),
  e.relays.map(d => ({relayIndex:d.relayIndex,isEntry:d.relayIndex>=5,events:d.semanticEvidence.events})));
assert.deepEqual([demand.observedExchanges,demand.incomplete,demand.inconsistent,demand.unverifiedDestination],[80,0,0,0]);
const groups = new Map();
for (const row of demand.rows.filter(r => ['search','publish'].includes(r.operationKind))) {
  assert.notEqual(row.authenticatedUs, null);
  const scope = row.desktopSlot + '/' + row.destinationSlot;
  if (!groups.has(scope)) groups.set(scope, []);
  groups.get(scope).push(row);
}
assert.equal(groups.size, 20);
const events = [];
const gapUs = [];
let matching = 0;
for (const [scope, rows] of groups) {
  assert.deepEqual(rows.map(row => row.operationKind), ['search','publish','search']);
  for (const [i,row] of rows.entries()) {
    if (i) {
      assert(row.sentUs >= rows[i-1].authenticatedUs);
      if (row.entrySlot === rows[i-1].entrySlot) {
        matching++;
        gapUs.push(row.sentUs - rows[i-1].authenticatedUs);
      }
    }
    events.push({time:row.sentUs, end:false, i, scope, entry:row.entrySlot},
                {time:row.authenticatedUs, end:true, i, scope, entry:row.entrySlot});
  }
}
events.sort((a,b) => a.time-b.time || Number(a.end)-Number(b.end));
function replay(idleLimit, ageLimitUs) {
  // Retain at most the last authenticated pair per publication and destination.
  // Eviction is completion-order LRU. A miss still opens both of its ordinary fresh sockets.
  const idle = new Map();
  let hits = 0;
  let maxIdle = 0;
  for (const event of events) {
    for (const [scope, slot] of idle) if (event.time-slot.time >= ageLimitUs) idle.delete(scope);
    if (!event.end) {
      const slot = idle.get(event.scope);
      if (slot?.entry === event.entry) hits++;
      idle.delete(event.scope);
    } else if (event.i < 2 && idleLimit > 0) {
      idle.set(event.scope, event);
      if (idle.size > idleLimit) idle.delete(idle.keys().next().value);
    }
    maxIdle = Math.max(maxIdle, idle.size);
  }
  assert(hits <= matching && maxIdle <= idleLimit);
  return {idleLimit, ageLimitMs:ageLimitUs/1000, hits, maxIdle};
}
const cases = [];
for (const age of [0,100,500,2000,10000]) for (const cap of [0,1,2,4,5,10]) cases.push(replay(cap,age*1000));
assert(cases.filter(row=>row.ageLimitMs===0 || row.idleLimit===0).every(row=>row.hits===0));
assert.equal(cases.at(-1).hits, matching);
const overhead = JSON.parse(readFileSync('docs/evals/dec026-wss-setup-control-2026-12-05.json'));
const privateRows = overhead.rows.filter(row => ['private-entry-request','destination-forward'].includes(row.phase));
const setupBytes = privateRows.reduce((n,r)=>n+r.setupBytes,0);
assert.equal(privateRows.length, 2);
assert.equal(setupBytes,9847);
console.log(JSON.stringify({scope:'Frozen four successful initial publications; offline idle-pair scheduling only', privateEdgesSha256:sha,
  observedExchanges:demand.observedExchanges, excludedBackgroundMailbox:20, authenticatedPublicationRpcs:60,
  distinctDesktopAndDestinationGroups:groups.size, consecutiveComparisons:40, sameEntry:matching,
  sameEntryAuthenticatedToSendGapsMs:gapUs.sort((a,b)=>a-b).map(n=>n/1000),
  setupBytesInSeparateTwoHopControl:setupBytes, cases,
  limits:['The original workload opened fresh sockets. No saved bytes, latency, preserved consent or successful session measured.',
          'Only consecutive lookup, submission and readback within each named initial publication are eligible; no cross-publication or cross-client reuse.',
          'Idle cap excludes active sockets. Age is idle age. Whole lifetime, rekey, consent, quota, address/role changes and privacy remain independent constraints.',
          'Observed joins are complete for these private RPCs; the run-wide strict semantic ledger still failed.']},null,2));

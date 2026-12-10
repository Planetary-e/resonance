/** Finite density and private client matching control. No admission or network operation occurs here. */
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BODY_BYTES, MAX_TICKETS, buildMembershipBody, possibleTicket } from './dec026-gap-membership.js';

const FRONT_COUNT = 5, INTERVALS = 36, ORDINALS = 16;
const PUBLICATIONS = 144, RECEIPTS = 128, WATCHES = PUBLICATIONS + RECEIPTS;
// Deterministic fixture keys make every classification reproducible. Live secrets must be independently issued.
const fixtureKey = Buffer.from('dec026 fixed finite density control 2026-12-07');
function derive(key: Buffer, domain: string) { return createHmac('sha256', key).update(domain).digest(); }
type Event = {scope: number; ordinal: number};
function events(interval: number, front: number): Event[] {
  if (interval === 0) return front === 4 ? [{scope: 0, ordinal: 1}] : [];
  if (interval === 1) {
    const owned = Array.from({length: 16}, (_, i) => ({
      scope: i < 8 ? Math.floor(i / 2) : PUBLICATIONS + Math.floor((i - 8) / 2), ordinal: 1 + i % 2,
    }));
    const foreign = Array.from({length: 48}, (_, i) => ({scope: WATCHES + i, ordinal: 1}));
    return [...owned, ...foreign];
  }
  if (interval === 2 || interval === 3) {
    return Array.from({length: MAX_TICKETS + Number(interval === 3)}, (_, i) => ({scope: i, ordinal: 1}));
  }
  return [];
}
const coverOnly = derive(fixtureKey, 'cover-only-control');
const paddedEmpty = buildMembershipBody([], () => coverOnly);
assert(possibleTicket(paddedEmpty, coverOnly), 'positive membership alone cannot establish mail or authority');
const rows = Array.from({length: INTERVALS}, (_, interval) => ({
  interval, events: 0, explicitListOverflowFronts: 0, overflowFronts: 0, bits: 0,
  testedOrdinals: 0, trueMatches: 0, falseMatches: 0, matchedScopes: 0, fallbackScopes: 0,
}));
for (let front = 0; front < FRONT_COUNT; front++) {
  const keys = Array.from({length: WATCHES + 48}, (_, i) => derive(fixtureKey, 'watch/' + front + '/' + i));
  for (const row of rows) {
    const ticket = (scope: number, ordinal: number) => derive(keys[scope], 'recovery-body-control/v1/' + row.interval + '/' + ordinal);
    const all = events(row.interval, front);
    const real = all.map(e => ticket(e.scope, e.ordinal));
    const known = new Set(all.map(e => e.scope * ORDINALS + e.ordinal));
    let padding = 0;
    const page = buildMembershipBody(real, () => derive(fixtureKey, ['padding', front, row.interval, padding++].join('/')));
    row.events += real.length;
    row.explicitListOverflowFronts += Number(real.length > 26);
    assert.equal(page.body.length, BODY_BYTES);
    if (page.overflow) {
      assert(real.length > MAX_TICKETS);
      assert.throws(() => possibleTicket(page, ticket(0, 1)), /overflow/);
      row.overflowFronts++;
      row.fallbackScopes += WATCHES;
      continue;
    }
    for (const key of real) assert(possibleTicket(page, key), 'committed ticket missing from a covered page');
    for (const byte of page.body) for (let bit = 0; bit < 8; bit++) row.bits += (byte >>> bit) & 1;
    for (let scope = 0; scope < WATCHES; scope++) {
      let matched = false;
      for (let ordinal = 1; ordinal <= ORDINALS; ordinal++) {
        const present = possibleTicket(page, ticket(scope, ordinal));
        const required = known.has(scope * ORDINALS + ordinal);
        assert(!required || present);
        row.testedOrdinals++;
        if (present) {
          matched = true;
          if (required) row.trueMatches++;
          else row.falseMatches++;
        }
      }
      row.matchedScopes += Number(matched);
    }
  }
}
assert.equal(rows[0].trueMatches, 1);
assert.equal(rows[1].trueMatches, 80);
assert.equal(rows[2].trueMatches, 640);
assert.equal(rows[3].fallbackScopes, 1360);
assert(rows.slice(4).every(row => row.trueMatches === 0 && row.overflowFronts === 0));
const sum = (field: 'trueMatches' | 'falseMatches' | 'testedOrdinals') => rows.reduce((n, r) => n + r[field], 0);
console.log(JSON.stringify({
  qualified: false, knownCoverTicketCanMatch: true, bodyBytes: BODY_BYTES, maxTickets: MAX_TICKETS, perFrontPublicationWatches: PUBLICATIONS,
  perFrontReceiptWatches: RECEIPTS, grantOrdinals: ORDINALS, rows,
  wholeTraceMembershipChecks: sum('testedOrdinals'), trueMatches: sum('trueMatches'), falseMatches: sum('falseMatches'),
  sources: ['scripts/dec026-gap-membership.ts', 'scripts/dec026-gap-membership-control.ts'].map(path => ({
    path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
  })),
  limits: ['Known synthetic ticket population. Does not verify ledger continuity, grants or actual read funding.',
    'Each row is one interval. Adding counts across intervals can count the same recovered scope repeatedly.',
    'Query counts are local CPU work. Positive matches require an actual paid reconcile. A full page of mailbox records requires further work.',
    'This membership body needs an independently authenticated wire version. Signed list-page transport evidence does not establish filter integration.'],
}, null, 2));

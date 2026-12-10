/** Offline DRS2 format and bounded matching control using the same signed envelope as DRS1. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { generateIdentity } from '../packages/core/src/index.js';
import {
  decodeSummaryPage, openSignedSummaryBody, recoveryTicket, signSummaryBody, summaryDigest,
  SUMMARY_INTERVAL_MS, SUMMARY_RETENTION_MS, SUMMARY_FRESHNESS_GRACE_MS, type SummaryMeta,
} from './dec026-recovery-summary.js';
import { buildMembershipBody, possibleTicket } from './dec026-gap-membership.js';

const identity = generateIdentity(), other = generateIdentity();
const epoch = randomBytes(16), start = Date.now() - 3 * SUMMARY_INTERVAL_MS;
const grants = Array.from({length: 129}, () => randomBytes(32));
const token = (index: number, interval: number) => recoveryTicket(grants[index], {
  front: identity.did, direction: 'inbox', interval, ordinal: 1,
});
function accept(raw: Buffer, expected: SummaryMeta, now: number) {
  const page = openSignedSummaryBody(raw, identity.did, 2);
  assert(page.epoch.equals(expected.epoch) && page.previousDigest.equals(expected.previousDigest));
  assert(page.sequence === expected.sequence && page.from === expected.from && page.to === expected.to);
  assert(now >= page.issuedAt && now < page.expiresAt, 'valid retained interval');
  return page;
}
let previousDigest: Buffer = Buffer.alloc(32);
const rows = [];
for (const [sequence, count] of [[1, 27], [2, 128], [3, 129]]) {
  const from = start + (sequence - 1) * SUMMARY_INTERVAL_MS;
  const to = from + SUMMARY_INTERVAL_MS;
  const meta = {epoch, sequence, from, to, previousDigest, issuedAt: to,
    expiresAt: to + SUMMARY_RETENTION_MS + SUMMARY_FRESHNESS_GRACE_MS};
  const real = grants.slice(0, count).map((_, i) => token(i, sequence));
  const body = buildMembershipBody(real);
  const bytes = signSummaryBody({...meta, complete: !body.overflow}, body.body, identity, 2);
  const page = accept(bytes, {...meta, complete: !body.overflow}, Date.now());
  const opened = {body: Buffer.from(page.body), overflow: !page.complete};
  assert.equal(bytes.length, 1024);
  if (count <= 128) {
    for (const ticket of real) assert(possibleTicket(opened, ticket));
    assert(!opened.overflow);
  } else {
    assert(opened.overflow);
    assert.throws(() => possibleTicket(opened, real[0]));
  }
  assert.throws(() => decodeSummaryPage(bytes, identity.did));
  assert.throws(() => openSignedSummaryBody(bytes, other.did, 2));
  assert.throws(() => accept(bytes, {...meta, previousDigest: randomBytes(32), complete: true}, Date.now()));
  assert.throws(() => accept(bytes, {...meta, complete: true}, meta.expiresAt));
  for (const offset of [5, 120, 200, 1023]) {
    const changed = Buffer.from(bytes);
    changed[offset] ^= 1;
    assert.throws(() => openSignedSummaryBody(changed, identity.did, 2));
  }
  previousDigest = summaryDigest(bytes);
  rows.push({sequence, sourceTickets: count, signedBytes: bytes.length, requiresFallback: opened.overflow,
    trueMembersRecognized: opened.overflow ? null : real.length});
}
console.log(JSON.stringify({qualified: false, format: 'DRS2', rows,
  wrongSignerRejected: true, wrongVersionRejected: true, chainMismatchRejected: true,
  expiredRejected: true, statusHeaderBodySignatureTamperingRejected: true,
  limits: 'Independent signed representation with synthetic events. Store publication, remote negotiation and paid reactions were exercised separately only where explicitly recorded.',
}, null, 2));

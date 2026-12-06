/** Interrupt only the first authorized pending read and use at most one authenticated alternate. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FixtureReceiptFallback } from './dec026-receipt-fallback.js';

const mode = process.argv[2];
assert(['alternate', 'no-alternate', 'offline-front'].includes(mode));
const hints = new FixtureReceiptFallback();
const senderWakes = new Set<number>();
let interruptedFront: number | undefined;
let selectedFront: number | undefined;
let fallbackRequests = 0;
const key = Symbol.for('resonance.dec026.early-ack-evaluation');
assert(!Reflect.has(globalThis, key));
const hook = {
  async installed(event: { pair: number; front: number; closeConnection(): void; closeFront(): Promise<void> }) {
    assert.equal(event.pair, 0);
    if (interruptedFront === undefined) {
      interruptedFront = event.front;
      // The original destination has already authenticated and charged this read.
      if (mode === 'offline-front') await event.closeFront();
      else event.closeConnection();
    }
  },
  onVerifiedSenderWake(event: { pair: number; front: number }) {
    assert.equal(event.pair, 0);
    senderWakes.add(event.front);
    if (mode !== 'no-alternate' || event.front === interruptedFront) hints.noteVerifiedWake(event.front);
  },
  async afterPrimaryReadFailure(event: { pair: number; front: number; originalMonotonicDeadlineMs: number }) {
    assert.equal(event.pair, 0);
    assert.equal(event.front, interruptedFront, 'only the deliberately interrupted read may fail over');
    assert.equal(++fallbackRequests, 1);
    selectedFront = await hints.takeAfterLoss(event.front, event.originalMonotonicDeadlineMs, new AbortController().signal);
    assert(senderWakes.has(selectedFront) && selectedFront !== interruptedFront);
    return selectedFront;
  },
};

const write = process.stdout.write;
const argv = process.argv;
const driverURL = new URL('./dec026-paced-feed-path.ts', import.meta.url);
let captured = '';
try {
  Reflect.set(globalThis, key, hook);
  process.stdout.write = ((chunk: string | Buffer, encodingOrCallback?: unknown, callback?: unknown) => {
    captured += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
    assert(captured.length < 8 * 1024 * 1024, 'bounded numeric driver receipt');
    if (typeof encodingOrCallback === 'function') encodingOrCallback();
    else if (typeof callback === 'function') callback();
    return true;
  }) as typeof process.stdout.write;
  process.argv = [argv[0], fileURLToPath(driverURL), '1', '--ordinary-timing', '--receipt-wait', 'early'];
  await import(driverURL.href);
} finally {
  Reflect.deleteProperty(globalThis, key);
  process.argv = argv;
  process.stdout.write = write;
}

const driver = JSON.parse(captured);
const calls = driver.rpcRows.filter((row: { method: string }) => row.method.startsWith('sender-ack-fetch'));
const accepted = (label: string) => driver.admissions.reduce((sum: number, row: Record<string, number>) =>
  sum + (row[label + ':accepted'] ?? 0), 0);
const offer = driver.offers[0];
const resources = driver.earlyAck.resources;
const checks: Record<string, boolean> = {
  firstPendingReadInterrupted: Number.isInteger(interruptedFront),
  recoveryRequestedOnce: fallbackRequests === 1,
  originalPaidDeposits: accepted('mailbox-deposit') === 5,
  observedCoverage: mode === 'offline-front'
    ? driver.postCommitCounts[0].relayAcks < 5 : driver.postCommitCounts[0].relayAcks === 5,
  firstReceiptReadFailed: calls.length > 0 && !calls[0].ok,
  originalAdmissionDeadline: driver.offers.length === 1 && !!driver.timingProfile && calls.every(
    (row: { startedMs: number; finishedMs: number; ok: boolean }) => row.startedMs >= offer.admittedMs
      && row.startedMs - offer.admittedMs < 10000 && (!row.ok || row.finishedMs - offer.admittedMs < 10000)),
  releasedWaitResources: resources.pending === 0 && resources.permits === 0 && resources.observerErrors === 0,
};
if (mode === 'alternate') {
  Object.assign(checks, {
    completed: driver.failure === null && driver.offers[0].ok && driver.postCommitCounts[0].activeMs < 10000,
    recoveredOnVerifiedDifferentFront: selectedFront !== undefined && calls.length === 2
      && calls[1].front === selectedFront && calls[1].ok && calls[1].status === 'acknowledged',
    freshPaidRead: accepted('mailbox-fetch') === 7,
    exactSenderProofAfterReopen: driver.reopened.length === 1 && driver.reopened[0].exactSenderAck
      && driver.reopened[0].inboxRows === 1 && driver.reopened[0].pendingAcks === 0,
  });
} else if (mode === 'offline-front') {
  const alternateRead = calls.find((r: { ok: boolean; status?: string }) => r.ok && r.status === 'acknowledged');
  Object.assign(checks, {
    fiveFrontCoverageIncomplete: driver.failure !== null && !driver.offers[0].ok,
    senderStateMatchesPaidEvidence: driver.finalOutboxes.length === 1 && driver.finalOutboxes[0].reopened
      && driver.finalOutboxes[0].exactSenderAck === !!alternateRead
      && (driver.finalOutboxes[0].state === 'acknowledged') === !!alternateRead,
    anyAlternateWasSignaled: !alternateRead || (alternateRead.front !== interruptedFront && senderWakes.has(alternateRead.front)),
    atMostOneAdditionalRead: calls.length <= 2,
  });
} else {
  Object.assign(checks, {
    incomplete: driver.failure !== null && !driver.offers[0].ok && driver.postCommitCounts[0].senderAck === 0,
    noSignedProofAfterReopen: driver.finalOutboxes.length === 1 && driver.finalOutboxes[0].reopened
      && !driver.finalOutboxes[0].exactSenderAck && driver.finalOutboxes[0].state !== 'acknowledged',
    noUnsignaledRead: selectedFront === undefined && calls.length === 1 && accepted('mailbox-fetch') === 6,
  });
}
console.log(JSON.stringify({
  qualified: false, mode, interruptedFront, selectedFront: selectedFront ?? null, verifiedWakeFronts: [...senderWakes],
  fallbackRequests, checks, driver,
  source: [import.meta.url, driverURL.href, new URL('./dec026-receipt-fallback.ts', import.meta.url).href]
    .map(url => ({ file: fileURLToPath(url).split('/').pop(), sha256: createHash('sha256').update(readFileSync(new URL(url))).digest('hex') })),
}, null, 2));
if (Object.values(checks).some(ok => !ok)) process.exitCode = 1;

/** Isolated wake-only authority and redelivery. The socket carries only signed hints. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createLeasedIndexGenerationIdV1, createMessage, parseMessage, publicKeyToDid, serializeMessage, verifyMessage,
  type Identity, type LeasedIndexV1, type Message, type SigningKeyPair } from '../packages/core/src/index.js';
import { issueFixtureWakeCoupon } from './dec026-fixture-wake-coupon.js';
import type { openFixtureWakeWire } from './dec026-wake-wire-fixture.js';

type Wire = Awaited<ReturnType<typeof openFixtureWakeWire>>;
type Fixture = {
  index: LeasedIndexV1; ownerKey: SigningKeyPair; relay: Identity; front: number; journal: string; wire: Wire;
  now(): number; advance(ms: number): void; current(): boolean; pending(): boolean;
  commit(notify: () => void): Promise<void>; receive(): Promise<void>; inbox(): number; paidReads(): number;
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const MAX_ATTEMPTS = 6;
const RETRY_MS = 100;
export async function exerciseStandingWake(f: Fixture) {
  const checks: string[] = [];
  function check(condition: unknown, name: string) { assert.ok(condition, name); checks.push(name); }
  const coupon = await issueFixtureWakeCoupon();
  const holder = { ...f.ownerKey, did: publicKeyToDid(f.ownerKey.publicKey) };
  const grant = { publication: f.index.publicationId, generation: createLeasedIndexGenerationIdV1(f.index),
    mailbox: f.index.mailbox.id, front: f.relay.did, route: randomBytes(24).toString('base64url'),
    start: f.now(), end: f.index.expiresAt, attempts: MAX_ATTEMPTS, couponHash: hash(coupon.coupon) };
  const signed = createMessage('fixture-wake-only-grant', grant, holder);
  type Signed = Message<typeof grant>;
  type Row = { receipt: string; attempts: number; couponHash: string };
  function openJournal() {
    let current: Row | undefined;
    if (existsSync(f.journal)) {
      current = JSON.parse(readFileSync(f.journal,'utf8')) as Row;
      assert(current && /^[0-9a-f]{64}$/.test(current.couponHash) && /^[0-9a-f]{64}$/.test(current.receipt)
        && Number.isSafeInteger(current.attempts) && current.attempts >= 0 && current.attempts <= MAX_ATTEMPTS);
    }
    return {
      get current() { return current; },
      persist(next: Row) {
        writeFileSync(f.journal + '.next', JSON.stringify(next), { mode: 0o600 });
        renameSync(f.journal + '.next', f.journal);
        current = next;
      }
    };
  }
  let ledger = openJournal();
  let revoked = false;
  function allowed(msg: Signed) {
    const p = msg.payload;
    return msg.type === 'fixture-wake-only-grant' && msg.from === publicKeyToDid(Buffer.from(f.index.publicationKey, 'base64'))
      && verifyMessage(msg) && p.mailbox === f.index.mailbox.id && p.publication === f.index.publicationId
      && p.generation === createLeasedIndexGenerationIdV1(f.index) && p.front === f.relay.did && f.current() && !revoked
      && Number.isSafeInteger(p.start) && Number.isSafeInteger(p.end) && f.now() >= p.start && f.now() < p.end
      && p.end <= f.index.expiresAt && p.attempts === MAX_ATTEMPTS
      && /^[A-Za-z0-9_-]{32}$/.test(p.route);
  }
  let debits = 0;
  async function register(msg: Signed, token: string) {
    if (!allowed(msg) || msg.payload.couponHash !== hash(token) || !await coupon.verify(token) || !allowed(msg)) return false;
    const receipt = hash(serializeMessage(msg));
    if (ledger.current) return ledger.current.couponHash === hash(token) && ledger.current.receipt === receipt;
    ledger.persist({ receipt, attempts: 0, couponHash: hash(token) });
    debits++;
    return true;
  }
  check(!await register(signed, 'invalid') && !await register(createMessage(signed.type, grant, f.relay), coupon.coupon),
    'invalid coupon and non-owner grant cannot install a route');
  assert(allowed(signed), 'original grant scope and signature');
  assert(await coupon.verify(coupon.coupon), 'original blind coupon verifies against designated issuer');
  check(await register(signed, coupon.coupon), 'dedicated blind wake coupon and exact owner grant install one bounded route');
  const overlong = createMessage(signed.type, { ...grant, end: f.index.expiresAt + 1 }, holder);
  const larger = createMessage(signed.type, { ...grant, attempts: MAX_ATTEMPTS + 1 }, holder);
  check(!allowed(overlong) && !allowed(larger), 'owner signatures cannot extend the current lease or increase the emission budget');
  const rebound = createMessage(signed.type, { ...grant, route: randomBytes(24).toString('base64url') }, holder);
  check(!await register(rebound, coupon.coupon), 'occupied single-grant ledger rejects a second route for the same coupon');
  const gc = { wakeDebits: debits, registrationLocalChecks: 0, pendingChecksAfterWork: 0,
    ignoredFrames: 0, acceptedFrames: 0, capStops: 0 };
  let discard = 0, highWater = 0, lastAccepted = '', clientError: unknown;
  let handling = Promise.resolve();
  function eligibleSequence(raw: string): number | undefined {
    const m = parseMessage(raw);
    const p = m.payload as { receipt: string; sequence: number };
    if (!allowed(signed) || m.type !== 'fixture-wake-ready' || !verifyMessage(m) || m.from !== f.relay.did
      || !p || Object.keys(p).sort().join() !== 'receipt,sequence' || p.receipt !== hash(serializeMessage(signed))
      || !Number.isSafeInteger(p.sequence) || p.sequence <= highWater || p.sequence > grant.attempts) return;
    return p.sequence;
  }
  function accept(raw: string): Promise<boolean> {
    let accepted = false;
    const job = handling.then(async () => {
      if (discard > 0) { discard--; gc.ignoredFrames++; return; }
      const sequence = eligibleSequence(raw);
      if (sequence === undefined) return;
      await f.receive();
      highWater = sequence;
      lastAccepted = raw;
      gc.acceptedFrames++;
      accepted = true;
    });
    handling = job.catch(() => {}); // A rejected frame must not poison subsequent deliveries.
    return job.then(() => accepted);
  }
  const exhaustedClose = 4008;
  let disconnected = false, closeReconciliations = 0;
  let reconciliation: Promise<void> | undefined;
  await f.wire.bind(f.front, accept, error => { clientError = error; }, code => {
    disconnected = true;
    if (code !== exhaustedClose || !allowed(signed) || reconciliation) return;
    // The verified TLS peer closed this particular wake route. Reconcile this
    // scope once with an ordinary paid fetch. The route stays disconnected.
    closeReconciliations++;
    reconciliation = handling.then(async () => {
      if (allowed(signed)) await f.receive();
    });
    void reconciliation.catch(error => { clientError = error; });
  });
  let active: Promise<void> | undefined;
  let dirty = false;
  let atEmptyBoundary: (() => Promise<void>) | undefined;
  function schedule() {
    dirty = true;
    if (active) return active;
    const retry = async () => {
      while (allowed(signed) && ledger.current && !disconnected) {
        gc.pendingChecksAfterWork++;
        if (!f.pending()) {
          const injected = atEmptyBoundary;
          atEmptyBoundary = undefined;
          await injected?.(); // deterministic commit-at-quiescence test hook
          break;
        }
        const row = ledger.current;
        if (row.attempts >= grant.attempts) {
          gc.capStops++;
          await f.wire.retire(f.front, exhaustedClose);
          break;
        }
        const sequence: number = row.attempts + 1;
        ledger.persist({ ...row, attempts: sequence });
        await f.wire.sendOnly(f.front, serializeMessage(createMessage('fixture-wake-ready',
          { receipt: row.receipt, sequence }, f.relay)));
        // Only the relay's durable mailbox state suppresses the next emission.
        await delay(RETRY_MS);
      }
    };
    active = Promise.resolve().then(async () => {
      try {
        do { dirty = false; await retry(); } while (dirty && !disconnected);
      } finally { active = undefined; }
    });
    return active;
  }
  async function drained(job: Promise<void>) {
    await job;
    await handling;
    if (clientError) throw clientError;
  }
  async function commitAndDrain() {
    let job: Promise<void> | undefined;
    await f.commit(() => { job = schedule(); });
    assert(job, 'durable commit must schedule relay work');
    await drained(job);
  }
  gc.registrationLocalChecks++;
  if (f.pending()) await drained(schedule());
  const start = f.inbox();
  const before = { reads: f.paidReads(), frames: f.wire.counts.serverPushFrames, checks: gc.pendingChecksAfterWork };
  f.advance(15_000);
  await delay(250);
  check(allowed(signed) && f.paidReads() === before.reads && f.wire.counts.serverPushFrames === before.frames
    && gc.pendingChecksAfterWork === before.checks, 'watch remains armed beyond fetch-grant lifetime with no idle job or network query');
  await assert.rejects(accept('{'));
  checks.push('malformed hint is rejected before the next valid notification');
  discard = 1;
  await commitAndDrain();
  check(f.inbox() === start + 1 && !f.pending() && gc.ignoredFrames === 1 && gc.acceptedFrames === 1
    && ledger.current?.attempts === 2, 'silently discarded WSS hint recovered on the same connection from durable pending state');
  const reads = f.paidReads();
  check(!await accept(lastAccepted) && f.paidReads() === reads, 'replayed accepted sequence cannot spend another fetch');
  const beforeReload = JSON.stringify(ledger.current);
  ledger = openJournal();
  check(JSON.stringify(ledger.current) === beforeReload && await register(signed, coupon.coupon) && debits === 1
    && ledger.current?.attempts === 2, 'reopened grant journal preserves exact-retry receipt, debit and attempt count');
  atEmptyBoundary = async () => {
    await f.commit(() => { void schedule(); });
  };
  await drained(schedule());
  check(f.inbox() === start + 2 && !f.pending() && ledger.current?.attempts === 3 && f.wire.counts.clientInitiatedConnections === 1,
    'a commit at scheduler quiescence reaches the durable inbox and relay ACK on the original route');
  discard = 100;
  await commitAndDrain();
  await reconciliation;
  const frames = f.wire.counts.serverPushFrames;
  await delay(RETRY_MS * 2);
  check(ledger.current?.attempts === MAX_ATTEMPTS && !f.pending() && gc.capStops === 1 && frames === f.wire.counts.serverPushFrames,
    'exhaustion terminates emissions and transport closure triggers one authorized catch-up');
  check(disconnected && closeReconciliations === 1 && f.inbox() === start + 3, 'client detects the retired route and commits the stranded deposit without polling');
  discard = 0;
  const lateHint = serializeMessage(createMessage('fixture-wake-ready', {
    receipt: hash(serializeMessage(signed)), sequence: MAX_ATTEMPTS }, f.relay));
  const readsAfterCatchup = f.paidReads();
  assert.equal(eligibleSequence(lateHint), MAX_ATTEMPTS);
  revoked = true;
  check(!await register(signed, coupon.coupon) && !await accept(lateHint) && f.paidReads() === readsAfterCatchup, 'revocation blocks retry of authenticated grant and hint');
  revoked = false;
  f.advance(grant.end - f.now());
  check(!allowed(signed) && !await register(signed, coupon.coupon), 'retired grant cannot be registered again at its expiry boundary');
  return { kind: 'isolated-standing-mailbox-wake', qualified: false, checks, counts: gc, attempts: ledger.current?.attempts, wire: f.wire.counts,
    durableInboxDeliveries: f.inbox() - start, closeReconciliations, routeDisconnected: disconnected, targetedPaidReads: f.paidReads() - before.reads, idleWallMs: 250,
    idleAdditionalSimulatedMs: 15000, authorizedMs: grant.end-grant.start, fundedWakeCoupons: 1, ordinaryOwnerTokensIssued: 7,
    connectionRecovery: 'one direct loopback TLS socket through silent loss recovery and the next arrival; cap closes route and triggers one scoped fetch; no replacement route installed',
    durability: 'original inbox, relay deposit and ACK stores; atomic standalone spend journal, no host-power-loss test' };
}

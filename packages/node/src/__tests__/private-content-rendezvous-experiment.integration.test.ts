/** Isolated variant harness. Requires separate recipient/comparator experiment commits. */
import { expect, it } from 'vitest';
import { fixture } from './private-content-rendezvous.integration.test.js';
import { createHandoffAdmission } from './fixtures/dec026-configured-admission.js';
import { sendPrivateContentComparatorForTest } from '../private-relay-client.js';

const options = { rearm: 'before-ack' as const, pollMs: 10000, admissionFactory: createHandoffAdmission };
function time(events: Array<{ event: string; elapsedMs: number }>, label: string) {
  const found = events.find(row => row.event === label); expect(found).toBeDefined(); return found!.elapsedMs;
}

it('experiment: recipient-only before-ACK rearm still misses M2 while remote P2 is held', async () => {
  const f = await fixture('recipient-only-desktop-poll', 250, options);
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  await f.p2Dispatched.promise;
  const second = await f.send(2); expect(second.outcome).toBe('counterparty_offline');
  await f.registrations[1].promise;
  expect(time(f.events, 'P2-dispatched')).toBeLessThan(time(f.events, 'recipient-ACK-start'));
  expect(time(f.events, 'destination-refusal-1')).toBeLessThan(time(f.events, 'P2-registered'));
  expect(f.depositCount()).toBe(2);
  await f.finish({ M1: 'ok', M2: second, senderPolicy: 'single-attempt' }, 1);
}, 20000);

it('experiment: one shared-deadline exact replay reaches registered P2 with configured admission replay', async () => {
  const f = await fixture('sender-comparator-favorable', 250, options);
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  await f.p2Dispatched.promise;
  const before = f.stats();
  const second = await f.send(2, sendPrivateContentComparatorForTest); expect(second.outcome).toBe('ok');
  expect(second.elapsedMs).toBeLessThan(10000);
  expect(f.stats()['mailbox-deposit:accepted'] - (before['mailbox-deposit:accepted'] ?? 0)).toBe(1);
  expect(f.stats()['mailbox-deposit:replay'] - (before['mailbox-deposit:replay'] ?? 0)).toBe(1);
  expect(f.depositCount()).toBe(3);
  expect(time(f.events, 'destination-refusal-1')).toBeLessThan(time(f.events, 'P2-registered'));
  expect(time(f.events, 'P2-registered')).toBeLessThan(time(f.events, 'content-send-admission-3'));
  await f.finish({ M1: 'ok', M2: second, senderPolicy: 'one-exact-replay-shared-deadline',
    admissionDelta: { accepted: 1, exactReplay: 1 } }, 2);
}, 20000);

it('experiment: registration held until after the one replay still refuses M2 without a third send', async () => {
  const f = await fixture('sender-comparator-late-registration', 1500,
    { rearm: 'before-ack', pollMs: 10000, releaseAfterRefusals: 2 });
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  await f.p2Dispatched.promise;
  const second = await f.send(2, sendPrivateContentComparatorForTest); expect(second.outcome).toBe('counterparty_offline');
  expect(second.elapsedMs).toBeLessThan(10000);
  await f.registrations[1].promise;
  expect(f.depositCount()).toBe(3); expect(f.refusalCount()).toBe(2);
  expect(time(f.events, 'destination-refusal-2')).toBeLessThan(time(f.events, 'P2-registered'));
  await f.finish({ M1: 'ok', M2: second, senderPolicy: 'one-exact-replay-shared-deadline',
    registrationHeldUntil: 'second-refusal', minimumHoldMs: 1500 }, 1);
}, 20000);

it('experiment: after-ACK rearm registers only after an already-refused first M2', async () => {
  const f = await fixture('recipient-after-ACK', 250, { rearm: 'after-ack', pollMs: 10000 });
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  await f.p2Dispatched.promise;
  const second = await f.send(2); expect(second.outcome).toBe('counterparty_offline');
  await f.registrations[1].promise;
  expect(time(f.events, 'recipient-ACK-complete')).toBeLessThan(time(f.events, 'P2-dispatched'));
  expect(time(f.events, 'destination-refusal-1')).toBeLessThan(time(f.events, 'P2-registered'));
  await f.finish({ M1: 'ok', M2: second, senderPolicy: 'single-attempt' }, 1);
}, 20000);

it('experiment: forced P2 before M1 ACK consumes retained duplicate M1 instead of registering', async () => {
  const f = await fixture('recipient-before-ACK-duplicate', 0,
    { rearm: 'before-ack', pollMs: 10000, awaitDuplicateBeforeAck: true });
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  expect(time(f.events, 'P2-dispatched')).toBeLessThan(time(f.events, 'M1-durable-duplicate'));
  expect(time(f.events, 'M1-durable-duplicate')).toBeLessThan(time(f.events, 'recipient-ACK-start'));
  expect(f.events.some(row => row.event === 'P2-registered')).toBe(false);
  expect(f.pollCount()).toBe(2);
  const second = await f.send(2); expect(second.outcome).toBe('counterparty_offline');
  await f.finish({ M1: 'ok', M2: second, senderPolicy: 'single-attempt', successorConsumedBy: 'duplicate-M1' }, 1);
}, 20000);

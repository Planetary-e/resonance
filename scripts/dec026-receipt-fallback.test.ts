import assert from 'node:assert/strict';
import { test } from './dec026-fixture-test.js';
import { FixtureReceiptFallback } from './dec026-receipt-fallback.js';

test('a different front signaled before transport loss can pay for recovery once', async () => {
  const hints = new FixtureReceiptFallback();
  const signal = new AbortController().signal;
  const deadline = performance.now() + 1000;
  hints.noteVerifiedWake(0);
  hints.noteVerifiedWake(2);
  assert.equal(await hints.takeAfterLoss(0, deadline, signal), 2);
  await assert.rejects(hints.takeAfterLoss(0, deadline, signal), /only one/);
});

test('a wake arriving after loss resumes the read, ignoring duplicate primary wakes', async () => {
  const hints = new FixtureReceiptFallback();
  const pending = hints.takeAfterLoss(1, performance.now() + 1000, new AbortController().signal);
  hints.noteVerifiedWake(1);
  hints.noteVerifiedWake(1);
  setImmediate(() => hints.noteVerifiedWake(4));
  assert.equal(await pending, 4);
});

test('an original deadline or cancellation prevails over a valid alternate wake', async () => {
  const hints = new FixtureReceiptFallback();
  hints.noteVerifiedWake(3);
  await assert.rejects(hints.takeAfterLoss(0, performance.now() - 1, new AbortController().signal), /expired/);
  const other = new FixtureReceiptFallback();
  other.noteVerifiedWake(2);
  await assert.rejects(other.takeAfterLoss(0, performance.now() + 1000, AbortSignal.abort()), /abort/i);
});

test('cancellation while waiting leaves the offer incomplete', async () => {
  const hints = new FixtureReceiptFallback();
  const controller = new AbortController();
  const pending = hints.takeAfterLoss(1, performance.now() + 1000, controller.signal);
  controller.abort();
  hints.noteVerifiedWake(4);
  await assert.rejects(pending, /abort/i);
});

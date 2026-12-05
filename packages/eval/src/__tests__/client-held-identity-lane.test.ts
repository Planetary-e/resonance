import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IntegratedIdentityLane } from '../client-held-identity-lane.js';
const held = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
test('FIFO serializes actual work and cancelled waiter cannot release active predecessor', async () => {
  const lane = new IntegratedIdentityLane(); const first = held(); const started = held(); const order: number[] = [];
  const a = lane.run(async () => { order.push(1); started.resolve(); await first.promise; order.push(2); });
  await started.promise;
  const cancel = new AbortController();
  const b = lane.run(async () => { order.push(99); }, cancel.signal);
  const rejected = assert.rejects(b, /cancelled/);
  const c = lane.run(async () => { order.push(3); });
  cancel.abort(new Error('cancelled')); await rejected; await Promise.resolve();
  assert.deepEqual(order, [1]); first.resolve(); await Promise.all([a, c]); assert.deepEqual(order, [1, 2, 3]);
});
test('active cancellation poisons later work even if HTTP callback returns normally', async () => {
  const lane = new IntegratedIdentityLane(); const block = held(); const started = held(); const cancel = new AbortController(); let ran = false;
  const a = lane.run(async () => { started.resolve(); await block.promise; }, cancel.signal);
  await started.promise; const b = lane.run(async () => { ran = true; });
  const ra = assert.rejects(a, /cancelled/); const rb = assert.rejects(b, /cancelled/);
  cancel.abort(new Error('cancelled')); block.resolve(); await Promise.all([ra, rb]); assert.equal(ran, false);
});
test('failed real initialization prevents another identity from starting', async () => {
  const lane = new IntegratedIdentityLane(); await assert.rejects(lane.run(async () => { throw new Error('HTTP failed'); }), /HTTP failed/);
  let ran = false; await assert.rejects(lane.run(async () => { ran = true; }), /HTTP failed/); assert.equal(ran, false);
});
test('without diagnostic lane independent work overlaps', async () => {
  let active = 0; let peak = 0; const block = held();
  const work = async () => { peak = Math.max(peak, ++active); await block.promise; active--; };
  const a = work(); const b = work(); assert.equal(peak, 2); block.resolve(); await Promise.all([a, b]);
});

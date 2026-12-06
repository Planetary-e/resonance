import { expect, it } from 'vitest';
import { runBoundedPreflightWorker } from '../client-held-integrated-scheduler.js';
import { operationKind, sixBoundedOffersGood, type IntegratedOperationRecord } from '../client-held-integrated-fixtures.js';

it('keeps three distinct work items with each funded pair when one desktop starts late', async () => {
  const signal = new AbortController().signal;
  const seen: number[][] = [[], []];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const run = (worker: number) => runBoundedPreflightWorker(worker, signal, async (sequence, owner) => {
    if (owner === 1) await held;
    seen[owner].push(sequence);
  });
  const slow = run(1);
  await run(0);
  expect(seen).toEqual([[0, 2, 4], []]);
  release();
  await slow;
  expect(seen).toEqual([[0, 2, 4], [1, 3, 5]]);
  for (const sequence of seen) expect(new Set(sequence.map(operationKind)).size).toBe(3);
});

it('stops future owned offers when the run is cancelled', async () => {
  const controller = new AbortController();
  const seen: number[] = [];
  await expect(runBoundedPreflightWorker(1, controller.signal, async seq => {
    seen.push(seq);
    controller.abort(Error('cancelled'));
  })).rejects.toThrow('cancelled');
  expect(seen).toEqual([1]);
});

it('grades the six primary offers independently of the separately checked exact replay', () => {
  const offers: IntegratedOperationRecord[] = Array.from({ length: 6 }, (_, sequence) => ({
    sequence, worker: sequence % 2, pair: 1 - sequence % 2, kind: operationKind(sequence),
    publicationId: sequence % 3 === 0 ? String(sequence) : undefined,
    outcome: 'good', latencyMs: 1, offeredWaitMs: 0,
  }));
  const retry: IntegratedOperationRecord = { ...offers[3], sequence: 6, outcome: 'retry' };
  expect(sixBoundedOffersGood(offers)).toBe(true);
  expect(sixBoundedOffersGood([retry, ...offers])).toBe(true);
  expect(sixBoundedOffersGood([...offers, retry, retry])).toBe(false);
  expect(sixBoundedOffersGood([...offers, { ...retry, publicationId: 'foreign' }])).toBe(false);
  expect(sixBoundedOffersGood([...offers.slice(1), offers[1], retry])).toBe(false);
  expect(sixBoundedOffersGood([{ ...offers[0], pair: offers[1].pair }, ...offers.slice(1), retry])).toBe(false);
  expect(sixBoundedOffersGood([{ ...offers[0], outcome: 'uncertain' }, ...offers.slice(1), retry])).toBe(false);
});

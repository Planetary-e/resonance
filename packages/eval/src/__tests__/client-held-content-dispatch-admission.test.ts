import { afterEach, expect, it, vi } from 'vitest';
import { createPrivateOperation } from '../../../node/src/private-operation.js';
import { ControlledContentDispatchPlan, ControlledDiscoverySource } from './fixtures/dec026-content-dispatch-plan.js';

afterEach(() => vi.useRealTimers());
const fixedDraw = (draws: number[]) => { let index = 0; return vi.fn(() => { if (index === draws.length) throw new Error('No extra random choice'); return draws[index++]; }); };

it('admits exact selected-source cold work at29 accepted units where a35-unit average cannot fit', () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource(); expect(source.charge('entry-0', 29)).toBe(true);
  expect(source.active('entry-0') + 35).toBeGreaterThan(60);
  const draw = fixedDraw([0]);
  const plan = new ControlledContentDispatchPlan(source, [0], draw);
  expect(plan.offer()).toBe(true);
  const parent = createPrivateOperation();
  try { plan.dispatch(parent, plan.tickets[0]); } finally { parent.dispose(); }
  expect(source.active('entry-0')).toBe(32);
  expect(source.active('destination-0')).toBe(2);
  expect(source.refused).toBe(0); expect(draw).toHaveBeenCalledTimes(1);
});

it('preserves selected-source capacity for the first two retained favorable dispatch counts without reserving35 everywhere', () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource();
  [27,27,30].forEach((count, i) => expect(source.charge(`entry-${i}`, count)).toBe(true));
  // These are a controlled route scenario matching observed per-entry totals,
  // not attribution of the retained source counters to a particular RPC.
  for (const draws of [[0,0,1,1,2,2,2,2,2,2,2,2], [0,1,2,2]]) {
    const plan = new ControlledContentDispatchPlan(source, draws.map((_, i) => i % 5), fixedDraw(draws));
    expect(plan.offer()).toBe(true);
    const parent = createPrivateOperation();
    try { for (const ticket of plan.tickets) plan.dispatch(parent, ticket); } finally { parent.dispose(); }
    expect(plan.remainingTickets).toBe(0);
  }
  expect([0,1,2].map(i => source.active(`entry-${i}`))).toEqual([36,36,60]);
  expect(source.refused).toBe(0);
});

it('withholds the held-out concentrated draw and retains it across a real fixed-window reset without rerolling', async () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource(); expect(source.charge('entry-2', 30)).toBe(true);
  const draw = fixedDraw(Array(12).fill(2));
  const plan = new ControlledContentDispatchPlan(source, Array(12).fill(0), draw);
  expect(plan.offer()).toBe(false); // 30+36 exceeds60; average per-entry12 would lie
  expect(draw).toHaveBeenCalledTimes(12);
  await vi.advanceTimersByTimeAsync(60_001);
  expect(plan.offer()).toBe(true);
  const parent = createPrivateOperation();
  try { for (const ticket of plan.tickets) plan.dispatch(parent, ticket); } finally { parent.dispose(); }
  expect(draw).toHaveBeenCalledTimes(12); expect(source.refused).toBe(0);
});

it('rejects a seventh/status/recovery RPC beyond a restrictive six-dispatch envelope before any new backend charge', () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource();
  const plan = new ControlledContentDispatchPlan(source, Array(6).fill(0), fixedDraw([0,1,2,0,1,2]));
  expect(plan.offer()).toBe(true);
  const parent = createPrivateOperation();
  try {
    for (const ticket of plan.tickets) plan.dispatch(parent, ticket);
    const charges = source.accepted.length;
    expect(() => plan.dispatch(parent, { entry: 0, destination: 0 })).toThrow('Unplanned');
    expect(source.accepted).toHaveLength(charges);
  } finally { parent.dispose(); }
});

it('rechecks authoritative intervening background and never claims the offered plan guarantees completion', () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource();
  const plan = new ControlledContentDispatchPlan(source, [0], fixedDraw([0]));
  expect(plan.offer()).toBe(true);
  expect(source.charge('entry-0', 58)).toBe(true);
  const parent = createPrivateOperation();
  try { expect(() => plan.dispatch(parent, plan.tickets[0])).toThrow('background'); } finally { parent.dispose(); }
  expect(source.active('entry-0')).toBe(58); expect(source.refused).toBe(0);
});

it('retains the real backend refusal for background arriving after the final local guard', () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource();
  const plan = new ControlledContentDispatchPlan(source, [0], fixedDraw([0]));
  expect(plan.offer()).toBe(true);
  const parent = createPrivateOperation();
  try {
    expect(() => plan.dispatch(parent, plan.tickets[0], { beforeActualGate: () => { expect(source.charge('entry-0', 59)).toBe(true); } })).toThrow('backend');
    expect(source.refused).toBe(1);
    expect(() => plan.dispatch(parent, plan.tickets[0])).toThrow('No usable');
  } finally { parent.dispose(); }
});

it('never releases unknown-disposition capacity or swaps the selected entry for a later retry', () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource();
  const plan = new ControlledContentDispatchPlan(source, [0], fixedDraw([2]));
  expect(plan.offer()).toBe(true);
  const parent = createPrivateOperation();
  try {
    expect(() => plan.dispatch(parent, plan.tickets[0], { unknownAfterFirstGate: true })).toThrow('Unknown socket');
    expect(source.active('entry-2')).toBe(1);
    expect(plan.fits()).toBe(false);
    expect(() => plan.dispatch(parent, { entry: 0, destination: 0 })).toThrow('No usable');
  } finally { parent.dispose(); }
});

it('does not renew the original active10s when a capacity wait or another stage returns late', async () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource();
  const plan = new ControlledContentDispatchPlan(source, [0], fixedDraw([1]));
  expect(plan.offer()).toBe(true);
  const parent = createPrivateOperation();
  try {
    await vi.advanceTimersByTimeAsync(10_000);
    expect(() => plan.dispatch(parent, plan.tickets[0])).toThrow('ten-second');
    expect(source.accepted).toHaveLength(0);
  } finally { parent.dispose(); }
});


it('rejects completion crossing the original deadline after the last actual backend gate', () => {
  vi.useFakeTimers(); vi.setSystemTime(1_000);
  const source = new ControlledDiscoverySource();
  const plan = new ControlledContentDispatchPlan(source, [0], fixedDraw([1]));
  expect(plan.offer()).toBe(true);
  const parent = createPrivateOperation();
  const original = source.charge.bind(source);
  let gates = 0;
  vi.spyOn(source, 'charge').mockImplementation((bucket, count) => {
    const result = original(bucket, count);
    if (++gates === 5) vi.advanceTimersByTime(10_000);
    return result;
  });
  try {
    expect(() => plan.dispatch(parent, plan.tickets[0])).toThrow('ten-second');
    expect(source.accepted).toHaveLength(5);
    expect(plan.remainingTickets).toBe(1);
    expect(plan.fits()).toBe(false);
  } finally { parent.dispose(); }
});

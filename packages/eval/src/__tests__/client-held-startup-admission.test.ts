import { afterEach, expect, it, vi } from 'vitest';
import { RateLimiter } from '@resonance/relay';
import { IntegratedDiscoveryScheduler, scheduleIntegratedOffer } from '../client-held-integrated-scheduler.js';
import { FixedWindowOfferScheduler, type FixedWindowAttempt } from '../client-held-retry-capacity.js';

afterEach(() => vi.useRealTimers());

it('admits four simultaneous warmups against the same entry and its real fixed-window boundary', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const known: FixedWindowAttempt[] = [];
  const limiter = new RateLimiter();
  const bucket = 'integrated-relay-5';
  const discovery = new IntegratedDiscoveryScheduler(3, 8, () => known, undefined, true);
  const charge = (units: number) => {
    expect(limiter.checkMany('transport:one-source', 'discovery', units)).toBe(true);
    for (let i = 0; i < units; i++) known.push({ bucket, timestamp: Date.now(),
      windowExpiresAt: limiter.windowExpiresAt('transport:one-source') });
  };
  const publish = new FixedWindowOfferScheduler({ releaseReservationsOnComplete: true, diagnostics: true });
  const granted: number[] = [];
  const tasks = Array.from({ length: 4 }, async () => {
    const unlock = await discovery.scheduleStartup('unlock', 5);
    charge(10);
    unlock.complete();
    const placement = await scheduleIntegratedOffer(publish, ['destination'], () => discovery.scheduleStartup('first-publication', 5));
    granted.push(Date.now());
    charge(45);
    placement.complete();
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(granted).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(granted).toEqual([61_001]);
  await vi.advanceTimersByTimeAsync(3 * 60_001);
  await Promise.all(tasks);
  expect(granted).toEqual([61_001, 121_002, 181_003, 241_004]);
  expect(discovery.diagnosticSnapshot().completedRequests).toBe(8);
  expect(publish.diagnosticSnapshot().grantedPendingOperations).toBe(0);
});

it('releases the action reservation if the subsequent discovery admission is interrupted', async () => {
  const interruption = new AbortController();
  const action = new FixedWindowOfferScheduler({ releaseReservationsOnComplete: true, diagnostics: true });
  const discovery = new IntegratedDiscoveryScheduler(3, 8, () => [], interruption.signal);
  interruption.abort();
  await expect(scheduleIntegratedOffer(action, ['destination'], () => discovery.scheduleStartup('first-publication', 5)))
    .rejects.toThrow('aborted');
  expect(action.diagnosticSnapshot()).toMatchObject({ grantedPendingOperations: 0, reservationUnits: 0, completedRequests: 1 });
});


it('bounds concentrated publication draws only in the named conservative control', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  const bucket = 'integrated-relay-7';
  const limiter = new RateLimiter();
  expect(limiter.checkMany('transport:one-source', 'discovery', 45)).toBe(true);
  const known = Array.from({ length: 45 }, () => ({ bucket, timestamp: Date.now(),
    windowExpiresAt: limiter.windowExpiresAt('transport:one-source') }));
  // Original average admits with only fifteen units remaining: forty-five fresh
  // charges concentrated at this entry would then be refused. No entry is steered.
  const ordinary = new IntegratedDiscoveryScheduler(3, 8, () => known);
  const original = await ordinary.schedule('publish');
  expect(original.weight).toBe(15);
  expect(limiter.checkMany('transport:one-source', 'discovery', 45)).toBe(false);
  original.complete();
  const bounded = new IntegratedDiscoveryScheduler(3, 8, () => known, undefined, true, true);
  let admitted = false;
  const waiting = bounded.schedule('publish').then(offer => { admitted = true; return offer; });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(admitted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  const offer = await waiting;
  expect(offer.weight).toBe(45);
  expect(limiter.checkMany('transport:one-source', 'discovery', 45)).toBe(true);
  offer.complete();
  // The change is limited to publication offers; ordinary campaign and other
  // operation reservations retain their existing policy and are not qualified here.
  expect((await new IntegratedDiscoveryScheduler(3, 8, () => []).schedule('search')).weight).toBe(5);
});

it('offers a ready bounded pair at measured capacity and preserves the historical warmup delay', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const scope = new AbortController();
  const known: FixedWindowAttempt[] = Array.from({ length: 46 }, () => ({
    bucket: 'integrated-relay-5', timestamp: 0, windowExpiresAt: 12_001,
  }));
  const bounded = new IntegratedDiscoveryScheduler(3, 8, () => known, scope.signal, false, true);
  await bounded.afterWarmup(scope.signal);
  expect(Date.now()).toBe(0);
  let granted = false;
  const offer = bounded.schedule('publish').then(permit => { granted = true; return permit; });
  let originalReady = false;
  const original = new IntegratedDiscoveryScheduler(3, 8, () => known);
  const ready = original.afterWarmup(scope.signal).then(() => { originalReady = true; });
  await vi.advanceTimersByTimeAsync(12_000);
  expect(granted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  (await offer).complete();
  expect(originalReady).toBe(false);
  await vi.advanceTimersByTimeAsync(47_999);
  await ready;
  scope.abort(Error('cancelled'));
  await expect(bounded.afterWarmup(scope.signal)).rejects.toThrow('cancelled');
});

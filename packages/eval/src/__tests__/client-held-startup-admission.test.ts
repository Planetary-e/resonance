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

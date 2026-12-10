import { describe, expect, it, vi } from 'vitest';
import { RateLimiter } from '../../../relay/src/rate-limiter.js';
import {
  attemptsInFixedWindow,
  fixedWindowRetryDelayMs,
  FixedWindowOfferScheduler,
  quietWindowRetryDelayMs,
  waitForFixedWindowRetryCapacity,
  waitForQuietWindowRetryCapacity,
  type FixedWindowAttempt,
} from '../client-held-retry-capacity.js';

const bucket = 'loopback:127.0.0.1';
function attempts(first: number[], second: number[], secondBucket = bucket): FixedWindowAttempt[] {
  return [
    ...first.map(timestamp => ({ bucket, timestamp })),
    ...second.map(timestamp => ({ bucket: secondBucket, timestamp })),
  ];
}

describe('client-held exact-retry fixed-window capacity', () => {
  it('aggregates both coordinators in the shared source-IP bucket', () => {
    const shared = attempts([0, 2_000, 4_000, 6_000, 8_000], [1_000, 3_000, 5_000, 7_000, 9_000]);
    expect(fixedWindowRetryDelayMs(shared, bucket, 30_000)).toBe(30_000);
    expect(attemptsInFixedWindow(shared, bucket, 30_000)).toHaveLength(10);
  });

  it('uses the actual fixed-window reset boundary rather than failing at capacity', () => {
    const shared = attempts([0, 1_000, 2_000, 3_000, 4_000], [500, 1_500, 2_500, 3_500, 4_500]);
    expect(fixedWindowRetryDelayMs(shared, bucket, 59_999)).toBe(1);
    expect(fixedWindowRetryDelayMs(shared, bucket, 60_000)).toBe(1);
    expect(fixedWindowRetryDelayMs(shared, bucket, 60_001)).toBe(0);
    expect(attemptsInFixedWindow(shared, bucket, 60_001)).toHaveLength(0);
  });

  it('leaves capacity available below ten attempts and does not conflate independent buckets', () => {
    const available = attempts([0, 1_000, 2_000, 3_000], [500, 1_500, 2_500, 3_500, 4_500]);
    expect(fixedWindowRetryDelayMs(available, bucket, 10_000)).toBe(0);
    const other = attempts(
      [0, 1_000, 2_000, 3_000, 4_000, 5_000, 6_000, 7_000, 8_000, 9_000],
      [500, 1_500, 2_500, 3_500, 4_500],
      'loopback:other',
    );
    expect(fixedWindowRetryDelayMs(other, bucket, 30_000)).toBe(30_000);
    expect(fixedWindowRetryDelayMs(other, 'loopback:other', 30_000)).toBe(0);
  });

  it('uses staggered relay-specific quiet windows and waits for every relay', async () => {
    const staggered: FixedWindowAttempt[] = [
      { bucket: `${bucket}:relay-0`, timestamp: 0 },
      { bucket: `${bucket}:relay-0`, timestamp: 10_000 },
      { bucket: `${bucket}:relay-1`, timestamp: 5_000 },
      { bucket: `${bucket}:relay-1`, timestamp: 15_000 },
    ];
    expect(quietWindowRetryDelayMs(staggered, `${bucket}:relay-0`, 30_000)).toBe(40_000);
    expect(quietWindowRetryDelayMs(staggered, `${bucket}:relay-1`, 30_000)).toBe(45_000);
    const now = Date.now();
    const actual = [
      { bucket: `${bucket}:relay-0`, timestamp: now - 5 },
      { bucket: `${bucket}:relay-1`, timestamp: now - 2 },
    ];
    const waits = await Promise.all([0, 1].map(relayIndex => waitForQuietWindowRetryCapacity(
      actual, `${bucket}:relay-${relayIndex}`, { windowMs: 10 },
    )));
    expect(waits).toHaveLength(2);
    expect(waits.every(wait => wait >= 0)).toBe(true);
    expect(quietWindowRetryDelayMs(actual, `${bucket}:relay-0`, Date.now(), { windowMs: 10 })).toBe(0);
    expect(quietWindowRetryDelayMs(actual, `${bucket}:relay-1`, Date.now(), { windowMs: 10 })).toBe(0);
  });

  it('does not infer capacity from a later request when the first relay request is missing', () => {
    const missingFirst: FixedWindowAttempt[] = [
      { bucket: `${bucket}:relay-1`, timestamp: 50_000 },
    ];
    expect(attemptsInFixedWindow(missingFirst, `${bucket}:relay-1`, 60_000)).toHaveLength(1);
    expect(quietWindowRetryDelayMs(missingFirst, `${bucket}:relay-1`, 60_000)).toBe(50_000);
    expect(quietWindowRetryDelayMs(missingFirst, `${bucket}:relay-1`, 110_000)).toBe(1);
    expect(quietWindowRetryDelayMs(missingFirst, `${bucket}:relay-1`, 110_001)).toBe(0);
  });

  it('waits for a short real reset and then reports available capacity', async () => {
    const now = Date.now();
    const shared = attempts([now], [now]);
    const waited = await waitForFixedWindowRetryCapacity(shared, bucket, { limit: 2, windowMs: 10 });
    expect(waited).toBeGreaterThanOrEqual(0);
    expect(fixedWindowRetryDelayMs(shared, bucket, Date.now(), { limit: 2, windowMs: 10 })).toBe(0);
  });

  it('serializes concurrent coordinators without overfilling any relay source bucket', async () => {
    const scheduler = new FixedWindowOfferScheduler({ limit: 2, windowMs: 20 });
    const buckets = [`${bucket}:relay-0`, `${bucket}:relay-1`];
    const scheduled = await Promise.all(Array.from({ length: 6 }, async () => {
      const offer = await scheduler.schedule(buckets);
      offer.complete();
      return offer;
    }));
    const reservations = scheduler.snapshot();
    expect(reservations).toHaveLength(12);
    for (const relayBucket of buckets) {
      const selected = reservations.filter(attempt => attempt.bucket === relayBucket);
      expect(selected).toHaveLength(6);
      for (let index = 0; index < selected.length; index++) {
        expect(attemptsInFixedWindow(
          selected.slice(0, index + 1), relayBucket, scheduled[index].scheduledAt,
          { limit: 2, windowMs: 20 },
        ).length).toBeLessThanOrEqual(2);
      }
    }
    expect(scheduled.some(value => value.waitedMs > 0)).toBe(true);
  });

  it('holds a full source window until its in-flight offered publish completes', async () => {
    const scheduler = new FixedWindowOfferScheduler({ limit: 1, windowMs: 20 });
    const first = await scheduler.schedule([bucket]);
    let secondScheduled = false;
    const secondPromise = scheduler.schedule([bucket]).then(offer => {
      secondScheduled = true;
      offer.complete();
      return offer;
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(secondScheduled).toBe(false);
    expect(scheduler.snapshot()).toHaveLength(1);
    first.complete();
    await secondPromise;
    expect(scheduler.snapshot()).toHaveLength(2);
  });

  it('grants at the shared relay window reset even when discovery began later', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const relay = new RateLimiter();
      expect(relay.check(bucket, 'publish')).toBe(true);
      vi.setSystemTime(50_000);
      expect(relay.checkMany(bucket, 'discovery', 60)).toBe(true);
      const known = Array.from({ length: 60 }, () => ({
        bucket, timestamp: Date.now(), windowExpiresAt: relay.windowExpiresAt(bucket),
      }));
      vi.setSystemTime(60_000);
      const scheduler = new FixedWindowOfferScheduler({ limit: 60, knownAttempts: () => known });
      const waiting = scheduler.schedule([bucket]);
      expect(fixedWindowRetryDelayMs(known, bucket, Date.now(), { limit: 60 })).toBe(1);
      expect(relay.check(bucket, 'discovery')).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const offer = await waiting;
      expect(offer.scheduledAt).toBe(60_001);
      expect(relay.check(bucket, 'discovery')).toBe(true);
      offer.complete();
    } finally { vi.useRealTimers(); }
  });

  it('holds a weighted offer until the real second window releases its observed charges', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const relay = new RateLimiter();
      const known: FixedWindowAttempt[] = [];
      expect(relay.check(bucket, 'publish')).toBe(true);
      for (const [timestamp, count] of [[50_000, 1], [60_001, 59]]) {
        vi.setSystemTime(timestamp);
        expect(relay.checkMany(bucket, 'discovery', count)).toBe(true);
        for (let index = 0; index < count; index++) {
          known.push({ bucket, timestamp, windowExpiresAt: relay.windowExpiresAt(bucket) });
        }
      }
      vi.setSystemTime(110_001);
      const scheduler = new FixedWindowOfferScheduler({ limit: 60, knownAttempts: () => known });
      expect(attemptsInFixedWindow(known, bucket, Date.now())).toHaveLength(59);
      const waiting = scheduler.schedule([bucket], 35);
      expect(relay.checkMany(bucket, 'discovery', 35)).toBe(false);
      await vi.advanceTimersByTimeAsync(10_001);
      const offer = await waiting;
      expect(offer.scheduledAt).toBe(120_002);
      expect(relay.checkMany(bucket, 'discovery', 35)).toBe(true);
      offer.complete();
    } finally { vi.useRealTimers(); }
  });

  it('retains a historical timestamp-only charge across an earlier observed expiry', () => {
    const rows = [
      { bucket, timestamp: 9, windowExpiresAt: 11 },
      { bucket, timestamp: 10 },
    ];
    expect(attemptsInFixedWindow(rows, bucket, 11, { windowMs: 10 })).toEqual([rows[1]]);
    expect(attemptsInFixedWindow(rows, bucket, 21, { windowMs: 10 })).toEqual([]);
  });

  it('rechecks authoritative capacity at the relay boundary and charges newly arrived background work', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const known: FixedWindowAttempt[] = [];
      const scheduler = new FixedWindowOfferScheduler({
        limit: 2, windowMs: 100, knownAttempts: () => known, releaseReservationsOnComplete: true, recheckObservedExpiry: true,
      });
      const first = await scheduler.schedule([bucket], 2);
      known.push({ bucket, timestamp: 0, windowExpiresAt: 101 }, { bucket, timestamp: 10, windowExpiresAt: 101 });
      await vi.advanceTimersByTimeAsync(80);
      first.complete();
      let granted = false;
      const second = scheduler.schedule([bucket], 2).then(offer => { granted = true; return offer; });
      await vi.advanceTimersByTimeAsync(20);
      expect(granted).toBe(false);
      known.push({ bucket, timestamp: 101, windowExpiresAt: 120 });
      await vi.advanceTimersByTimeAsync(1);
      expect(granted).toBe(false);
      await vi.advanceTimersByTimeAsync(19);
      const offer = await second;
      expect(offer.scheduledAt).toBe(120);
      offer.complete();
      let quiet = false;
      const replay = scheduler.quiet([bucket]).then(() => { quiet = true; });
      await vi.advanceTimersByTimeAsync(100);
      expect(quiet).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await replay;
    } finally { vi.useRealTimers(); }
  });

  it('holds an unfinished offer across multiple real windows until completion', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const scheduler = new FixedWindowOfferScheduler({
        limit: 60, knownAttempts: () => [{ bucket, timestamp: 0, windowExpiresAt: 60_001 }],
        releaseReservationsOnComplete: true,
      });
      const first = await scheduler.schedule([bucket], 59);
      await vi.advanceTimersByTimeAsync(120_002);
      let granted = false;
      const second = scheduler.schedule([bucket], 60).then(offer => {
        granted = true;
        return offer;
      });
      await vi.advanceTimersByTimeAsync(1);
      expect(granted).toBe(false);
      first.complete();
      (await second).complete();
    } finally { vi.useRealTimers(); }
  });

  it('applies weighted offers across the fixed-window boundary and rejects impossible offers', async () => {
    const scheduler = new FixedWindowOfferScheduler({ limit: 60, windowMs: 20 });
    const first = await scheduler.schedule([bucket], 60);
    expect(first.weight).toBe(60);
    first.complete();
    const second = await scheduler.schedule([bucket], 1);
    expect(second.waitedMs).toBeGreaterThan(0);
    second.complete();
    await expect(scheduler.schedule([bucket], 61)).rejects.toThrow('exceeds fixed-window capacity');
  });

  it('waits for enough units for the entire offer before any local completion', async () => {
    vi.useFakeTimers();
    try {
      const now = Date.now();
      const known = Array.from({ length: 26 }, () => ({ bucket, timestamp: now }));
      const scheduler = new FixedWindowOfferScheduler({ limit: 60, knownAttempts: () => known });
      let granted = false;
      const waiting = scheduler.schedule([bucket], 35).then(offer => {
        granted = true;
        offer.complete();
      });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(granted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await waiting;
      expect(granted).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('subtracts known demand from other apps sharing the same bucket', async () => {
    const now = Date.now();
    const known = Array.from({ length: 59 }, () => ({ bucket, timestamp: now }));
    const scheduler = new FixedWindowOfferScheduler({
      limit: 60,
      windowMs: 20,
      knownAttempts: () => known,
      releaseReservationsOnComplete: true,
    });
    const first = await scheduler.schedule([bucket]);
    let secondScheduled = false;
    const secondPromise = scheduler.schedule([bucket]).then(offer => {
      secondScheduled = true;
      offer.complete();
      return offer;
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(secondScheduled).toBe(false);
    first.complete();
    await secondPromise;
    expect(scheduler.snapshot()).toHaveLength(59);
  });

  it('keeps continuously refreshed background demand out of quiet but inside capacity and aborts waiting', async () => {
    let background = false;
    let refreshes = 0;
    const controller = new AbortController();
    const scheduler = new FixedWindowOfferScheduler({
      limit: 1,
      windowMs: 20,
      signal: controller.signal,
      knownAttempts: () => {
        refreshes++;
        return background ? [{ bucket, timestamp: Date.now() }] : [];
      },
    });
    const offered = await scheduler.schedule([bucket]);
    offered.complete();
    background = true;
    await scheduler.quiet([bucket]);
    expect(refreshes).toBeGreaterThan(0);

    let scheduled = false;
    const waiting = scheduler.schedule([bucket]).then(value => {
      scheduled = true;
      value.complete();
    });
    setTimeout(() => controller.abort(), 5);
    await expect(waiting).rejects.toThrow('Offered-load wait aborted');
    expect(scheduled).toBe(false);
  });
});

import { describe, it, expect, vi } from 'vitest';
import { RateLimiter } from '../rate-limiter.js';

describe('RateLimiter', () => {
  it('allows up to the publish limit', () => {
    const limiter = new RateLimiter({ maxPublishesPerMin: 3 });
    expect(limiter.check('did:a', 'publish')).toBe(true);
    expect(limiter.check('did:a', 'publish')).toBe(true);
    expect(limiter.check('did:a', 'publish')).toBe(true);
    expect(limiter.check('did:a', 'publish')).toBe(false);
  });

  it('allows up to the search limit', () => {
    const limiter = new RateLimiter({ maxSearchesPerMin: 2 });
    expect(limiter.check('did:a', 'search')).toBe(true);
    expect(limiter.check('did:a', 'search')).toBe(true);
    expect(limiter.check('did:a', 'search')).toBe(false);
  });

  it('tracks each action independently', () => {
    const limiter = new RateLimiter({
      maxPublishesPerMin: 1,
      maxSearchesPerMin: 1,
      maxDiscoveriesPerMin: 1,
      maxReplicasPerMin: 1,
    });
    expect(limiter.check('did:a', 'publish')).toBe(true);
    expect(limiter.check('did:a', 'search')).toBe(true);
    expect(limiter.check('did:a', 'discovery')).toBe(true);
    expect(limiter.check('did:a', 'replica')).toBe(true);
    expect(limiter.check('did:a', 'publish')).toBe(false);
    expect(limiter.check('did:a', 'search')).toBe(false);
    expect(limiter.check('did:a', 'discovery')).toBe(false);
    expect(limiter.check('did:a', 'replica')).toBe(false);
  });

  it('tracks different DIDs independently', () => {
    const limiter = new RateLimiter({ maxPublishesPerMin: 1 });
    expect(limiter.check('did:a', 'publish')).toBe(true);
    expect(limiter.check('did:b', 'publish')).toBe(true);
    expect(limiter.check('did:a', 'publish')).toBe(false);
    expect(limiter.check('did:b', 'publish')).toBe(false);
  });

  it('charges batches atomically', () => {
    const limiter = new RateLimiter({ maxReplicasPerMin: 3 });
    expect(limiter.checkMany('relay', 'replica', 2)).toBe(true);
    expect(limiter.checkMany('relay', 'replica', 2)).toBe(false);
    expect(limiter.check('relay', 'replica')).toBe(true);
    expect(limiter.check('relay', 'replica')).toBe(false);
  });

  it('resets after window expires', () => {
    const limiter = new RateLimiter({ maxPublishesPerMin: 1, windowMs: 10 });
    expect(limiter.check('did:a', 'publish')).toBe(true);
    expect(limiter.check('did:a', 'publish')).toBe(false);

    // Wait for window to expire
    const start = Date.now();
    while (Date.now() - start < 15) { /* spin */ }

    expect(limiter.check('did:a', 'publish')).toBe(true);
  });

  it('reports the strict fixed-window retry boundary without changing admission', () => {
    vi.useFakeTimers();
    try {
      const start = Date.now();
      const limiter = new RateLimiter({ maxPublishesPerMin: 1, windowMs: 60_000 });
      expect(limiter.retryAfterMs('did:a', 'publish')).toBe(0);
      expect(limiter.check('did:a', 'publish')).toBe(true);
      expect(limiter.retryAfterMs('did:a', 'publish')).toBe(60_001);

      vi.setSystemTime(start + 1_234);
      expect(limiter.retryAfterMs('did:a', 'publish')).toBe(58_767);
      expect(limiter.check('did:a', 'publish')).toBe(false);

      vi.setSystemTime(start + 60_000);
      expect(limiter.retryAfterMs('did:a', 'publish')).toBe(1);
      expect(limiter.check('did:a', 'publish')).toBe(false);

      vi.setSystemTime(start + 60_001);
      expect(limiter.retryAfterMs('did:a', 'publish')).toBe(0);
      expect(limiter.check('did:a', 'publish')).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('cleanup removes expired windows', () => {
    const limiter = new RateLimiter({ windowMs: 10 });
    limiter.check('did:a', 'publish');

    const start = Date.now();
    while (Date.now() - start < 15) { /* spin */ }

    limiter.cleanup();
    // After cleanup, the window is gone — next check starts fresh
    expect(limiter.check('did:a', 'publish')).toBe(true);
  });
});

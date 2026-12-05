/**
 * Fixed-window rate limiter per caller key.
 * Resets counters every 60 seconds.
 */

export interface RateLimiterConfig {
  maxPublishesPerMin: number;
  maxSearchesPerMin: number;
  maxDiscoveriesPerMin: number;
  maxReplicasPerMin: number;
  windowMs: number;
}

interface Window {
  publish: number;
  search: number;
  discovery: number;
  replica: number;
  start: number;
}

export class RateLimiter {
  private windows = new Map<string, Window>();
  private config: RateLimiterConfig;

  constructor(config?: Partial<RateLimiterConfig>) {
    this.config = {
      maxPublishesPerMin: config?.maxPublishesPerMin ?? 10,
      maxSearchesPerMin: config?.maxSearchesPerMin ?? 30,
      maxDiscoveriesPerMin: config?.maxDiscoveriesPerMin ?? 60,
      maxReplicasPerMin: config?.maxReplicasPerMin ?? 120,
      windowMs: config?.windowMs ?? 60_000,
    };
  }

  /** Returns true if the action is allowed, false if rate limited. */
  check(did: string, action: 'publish' | 'search' | 'discovery' | 'replica'): boolean {
    return this.checkMany(did, action, 1);
  }

  /** Atomically charges a bounded batch against one fixed-window allowance. */
  checkMany(
    did: string,
    action: 'publish' | 'search' | 'discovery' | 'replica',
    count: number,
  ): boolean {
    if (!Number.isSafeInteger(count) || count < 1) return false;
    const now = Date.now();
    let window = this.windows.get(did);

    if (!window || now - window.start > this.config.windowMs) {
      window = { publish: 0, search: 0, discovery: 0, replica: 0, start: now };
      this.windows.set(did, window);
    }

    const limit = action === 'publish'
      ? this.config.maxPublishesPerMin
      : action === 'search'
        ? this.config.maxSearchesPerMin
        : action === 'discovery'
          ? this.config.maxDiscoveriesPerMin
          : this.config.maxReplicasPerMin;

    if (window[action] + count > limit) return false;
    window[action] += count;
    return true;
  }

  /** First millisecond in which a new counter window may begin for this caller. */
  windowExpiresAt(did: string): number | undefined {
    const window = this.windows.get(did);
    return window && window.start + this.config.windowMs + 1;
  }

  retryAfterMs(did: string, action: 'publish' | 'search' | 'discovery' | 'replica'): number {
    const expiresAt = this.windowExpiresAt(did);
    return expiresAt === undefined ? 0 : Math.max(0, expiresAt - Date.now());
  }

  /** Remove expired windows to prevent memory growth. */
  cleanup(): void {
    const now = Date.now();
    for (const [did, window] of this.windows) {
      if (now - window.start > this.config.windowMs) {
        this.windows.delete(did);
      }
    }
  }
}

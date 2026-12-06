export interface FixedWindowAttempt {
  bucket: string;
  timestamp: number;
  /** Relay-observed expiration, shared across actions for this caller. */
  windowExpiresAt?: number;
}

export interface RetryCapacityOptions {
  limit?: number;
  windowMs?: number;
}

function currentWindow(
  attempts: readonly FixedWindowAttempt[],
  bucket: string,
  now: number,
  windowMs: number,
) {
  const ordered = attempts.filter(attempt => attempt.bucket === bucket && attempt.timestamp <= now)
    .sort((first, second) => first.timestamp - second.timestamp);
  let active: FixedWindowAttempt[] = [];
  let nextExpiry = Infinity;
  const observed = ordered.some(attempt => attempt.windowExpiresAt !== undefined);
  if (observed) {
    for (const attempt of ordered) {
      // A timestamp-only historical charge has no authoritative epoch.
      // With mixed evidence, retain it for its own full window.
      const expiry = attempt.windowExpiresAt ?? attempt.timestamp + windowMs + 1;
      if (expiry <= now) continue;
      active.push(attempt);
      nextExpiry = Math.min(nextExpiry, expiry);
    }
  } else {
    // Older receipts and reservation-only callers infer windows from timestamps.
    for (const attempt of ordered) {
      if (!active.length || attempt.timestamp - active[0].timestamp > windowMs) {
        active = [];
        nextExpiry = attempt.timestamp + windowMs + 1;
      }
      active.push(attempt);
    }
    if (active.length && now - active[0].timestamp > windowMs) active = [];
  }
  return { active, nextExpiry, observed };
}

export function attemptsInFixedWindow(
  attempts: readonly FixedWindowAttempt[],
  bucket: string,
  now: number,
  options: RetryCapacityOptions = {},
): FixedWindowAttempt[] {
  return currentWindow(attempts, bucket, now, options.windowMs ?? 60_000).active;
}

export function fixedWindowRetryDelayMs(
  attempts: readonly FixedWindowAttempt[],
  bucket: string,
  now: number,
  options: RetryCapacityOptions = {},
): number {
  const { active, nextExpiry, observed } = currentWindow(attempts, bucket, now, options.windowMs ?? 60_000);
  if (active.length < (options.limit ?? 10)) return 0;
  // Timestamp-only callers historically recheck at the inclusive boundary.
  return Math.max(1, nextExpiry - now - (observed ? 0 : 1));
}

export async function waitForFixedWindowRetryCapacity(
  attempts: readonly FixedWindowAttempt[],
  bucket: string,
  options: RetryCapacityOptions = {},
): Promise<number> {
  const started = performance.now();
  while (fixedWindowRetryDelayMs(attempts, bucket, Date.now(), options) > 0) {
    const delay = fixedWindowRetryDelayMs(attempts, bucket, Date.now(), options);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  return performance.now() - started;
}

export function quietWindowRetryDelayMs(
  attempts: readonly FixedWindowAttempt[],
  bucket: string,
  now: number,
  options: RetryCapacityOptions = {},
): number {
  const windowMs = options.windowMs ?? 60_000;
  const possible = attempts.filter(attempt => attempt.bucket === bucket && attempt.timestamp <= now);
  if (possible.length === 0) return 0;
  const lastPossibleAttempt = Math.max(...possible.map(attempt => attempt.timestamp));
  const remaining = lastPossibleAttempt + windowMs - now;
  return remaining < 0 ? 0 : Math.max(1, remaining);
}

export async function waitForQuietWindowRetryCapacity(
  attempts: readonly FixedWindowAttempt[],
  bucket: string,
  options: RetryCapacityOptions = {},
): Promise<number> {
  const started = performance.now();
  while (quietWindowRetryDelayMs(attempts, bucket, Date.now(), options) > 0) {
    const delay = quietWindowRetryDelayMs(attempts, bucket, Date.now(), options);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  return performance.now() - started;
}

export interface FixedWindowSchedulerOptions extends RetryCapacityOptions {
  knownAttempts?: () => readonly FixedWindowAttempt[] | Promise<readonly FixedWindowAttempt[]>;
  releaseReservationsOnComplete?: boolean;
  /** Recheck a measured relay epoch at expiry. Requires a fresh relay snapshot on every grant. */
  recheckObservedExpiry?: boolean;
  signal?: AbortSignal;
  diagnostics?: boolean;
}

export class FixedWindowOfferScheduler {
  private readonly reservations: FixedWindowAttempt[] = [];
  private readonly inFlight = new Set<FixedWindowAttempt>();
  private readonly completions: FixedWindowAttempt[] = [];
  private readonly pending = new Set<Promise<void>>();
  private known: FixedWindowAttempt[] = [];
  private queue: Promise<void> = Promise.resolve();
  private queued = 0;
  private reserving = 0;
  private quietRequests = 0;
  private capacityWaiters = 0;
  private completionWaiters = 0;
  private refreshingKnown = 0;
  private completedRequests = 0;
  private knownUpdatedAt: number | null = null;

  constructor(private readonly options: FixedWindowSchedulerOptions = {}) {}

  schedule(buckets: readonly string[], weight = 1): Promise<{
    scheduledAt: number;
    waitedMs: number;
    weight: number;
    complete: () => void;
  }> {
    return this.scheduleVector([...new Set(buckets)].map(bucket => ({ bucket, weight })));
  }

  /** Atomic heterogeneous reservation; draws have already been frozen by the owner. */
  scheduleVector(vector: readonly { bucket: string; weight: number }[]): Promise<{
    scheduledAt: number; waitedMs: number; weight: number; complete: () => void;
  }> {
    if (this.options.signal?.aborted) return Promise.reject(this.abortError());
    const limit = this.options.limit ?? 10;
    if (!vector.length || new Set(vector.map(row => row.bucket)).size !== vector.length
      || vector.some(row => !row.bucket || !Number.isSafeInteger(row.weight) || row.weight < 1 || row.weight > limit)) {
      return Promise.reject(new Error('Offered-load vector exceeds fixed-window capacity'));
    }
    const frozen = vector.map(row => Object.freeze({ ...row }));
    if (this.options.diagnostics) this.queued++;
    const result = !this.options.diagnostics ? this.queue.then(() => this.reserve(frozen)) : this.queue.then(async () => {
      this.queued--; this.reserving++;
      try { return await this.reserve(frozen); }
      finally { this.reserving--; }
    });
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  snapshot(): FixedWindowAttempt[] {
    return [...this.reservations, ...this.known].map(attempt => ({ ...attempt }));
  }

  diagnosticSnapshot() {
    return {
      queuedRequests: this.queued, reservingRequests: this.reserving, quietRequests: this.quietRequests,
      capacityWaiters: this.capacityWaiters, completionWaiters: this.completionWaiters,
      grantedPendingOperations: this.pending.size, reservationUnits: this.reservations.length,
      completedRequests: this.completedRequests, completionBucketEntries: this.completions.length,
      cachedKnownAttempts: this.known.length, cachedKnownBuckets: new Set(this.known.map(value => value.bucket)).size,
      cachedKnownUpdatedAt: this.knownUpdatedAt, refreshingKnown: this.refreshingKnown,
    };
  }

  async quiet(buckets: readonly string[]): Promise<number> {
    const started = performance.now();
    if (this.options.diagnostics) this.quietRequests++;
    try { while (true) {
      this.throwIfAborted();
      if (this.pending.size > 0) await this.waitForCompletions();
      this.throwIfAborted();
      await this.refreshKnown();
      const now = Date.now();
      const delay = Math.max(0, ...buckets.map(bucket => (
        quietWindowRetryDelayMs(this.completions, bucket, now, this.options)
      )));
      if (!delay) return performance.now() - started;
      await this.wait(delay);
    } } finally { if (this.options.diagnostics) this.quietRequests--; }
  }

  private async waitForCompletions(): Promise<void> {
    if (this.options.diagnostics) this.completionWaiters++;
    try { await Promise.all([...this.pending]); }
    finally { if (this.options.diagnostics) this.completionWaiters--; }
  }

  private async reserve(vector: readonly { bucket: string; weight: number }[]): Promise<{
    scheduledAt: number;
    waitedMs: number;
    weight: number;
    complete: () => void;
  }> {
    const buckets = vector.map(row => row.bucket);
    const weight = Math.max(...vector.map(row => row.weight));
    const started = performance.now();
    while (true) {
      this.throwIfAborted();
      await this.refreshKnown();
      const now = Date.now();
      const attempts = [...this.reservations.filter(attempt => !this.inFlight.has(attempt)), ...this.known];
      const held = new Map<string, number>();
      for (const attempt of this.inFlight) held.set(attempt.bucket, (held.get(attempt.bucket) ?? 0) + 1);
      const delay = Math.max(0, ...vector.map(({ bucket, weight }) =>
        this.capacityDelayMs(attempts, bucket, now, weight + (held.get(bucket) ?? 0))));
      if (delay === 0) break;
      if (this.pending.size > 0) {
        await this.waitForCompletions();
        continue;
      }
      if (this.options.diagnostics) this.capacityWaiters++;
      try { await this.wait(delay); }
      finally { if (this.options.diagnostics) this.capacityWaiters--; }
    }
    const scheduledAt = Date.now();
    const reserved: FixedWindowAttempt[] = [];
    for (const { bucket, weight } of vector) {
      for (let index = 0; index < weight; index++) {
        const attempt = { bucket, timestamp: scheduledAt };
        this.reservations.push(attempt);
        this.inFlight.add(attempt);
        reserved.push(attempt);
      }
    }
    let accept!: () => void;
    const completion = new Promise<void>(resolve => { accept = resolve; });
    this.pending.add(completion);
    let completed = false;
    return {
      scheduledAt,
      waitedMs: performance.now() - started,
      weight,
      complete: () => {
        if (completed) return;
        completed = true;
        if (this.options.diagnostics) this.completedRequests++;
        const timestamp = Date.now();
        for (const bucket of buckets) this.completions.push({ bucket, timestamp });
        for (const attempt of reserved) this.inFlight.delete(attempt);
        if (this.options.releaseReservationsOnComplete) {
          for (const attempt of reserved) {
            const index = this.reservations.indexOf(attempt);
            if (index >= 0) this.reservations.splice(index, 1);
          }
        }
        this.pending.delete(completion);
        accept();
      },
    };
  }

  private abortError(): Error {
    const reason = this.options.signal?.reason;
    const detail = reason instanceof Error ? reason.message : reason ? String(reason) : '';
    return new Error(`Offered-load wait aborted${detail ? `: ${detail}` : ''}`);
  }

  private throwIfAborted(): void {
    if (this.options.signal?.aborted) throw this.abortError();
  }

  private async wait(delayMs: number): Promise<void> {
    this.throwIfAborted();
    await new Promise<void>((accept, reject) => {
      const signal = this.options.signal;
      let timer: ReturnType<typeof setTimeout>;
      const cleanup = () => signal?.removeEventListener('abort', onAbort);
      const onAbort = () => {
        clearTimeout(timer);
        cleanup();
        reject(this.abortError());
      };
      timer = setTimeout(() => {
        cleanup();
        accept();
      }, delayMs);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async refreshKnown(): Promise<void> {
    if (this.options.diagnostics) this.refreshingKnown++;
    try {
      this.known = (await this.options.knownAttempts?.() ?? []).map(attempt => ({ ...attempt }));
      if (this.options.diagnostics) this.knownUpdatedAt = Date.now();
    } finally { if (this.options.diagnostics) this.refreshingKnown--; }
  }

  private capacityDelayMs(attempts: readonly FixedWindowAttempt[], bucket: string, now: number, weight: number): number {
    const limit = this.options.limit ?? 10;
    // A grant can wait on another scheduler before its first network charge.
    // Only completion releases these units, even across a relay window reset.
    if (weight > limit) return Infinity;
    const { active, nextExpiry } = currentWindow(attempts, bucket, now, this.options.windowMs ?? 60_000);
    if (active.length + weight <= limit) return 0;
    if (this.options.recheckObservedExpiry && this.options.knownAttempts && this.options.releaseReservationsOnComplete
      && active.every(attempt => Number.isSafeInteger(attempt.windowExpiresAt) && attempt.windowExpiresAt! > now)) {
      return Math.max(1, nextExpiry - now);
    }
    return Math.max(
      nextExpiry - now,
      quietWindowRetryDelayMs(this.completions, bucket, now, this.options),
    );
  }
}

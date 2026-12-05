import {
  FixedWindowOfferScheduler,
  type FixedWindowAttempt,
} from './client-held-retry-capacity.js';

type KnownAttempts = () => readonly FixedWindowAttempt[] | Promise<readonly FixedWindowAttempt[]>;

export class IntegratedDiscoveryScheduler {
  private readonly scheduler: FixedWindowOfferScheduler;

  constructor(
    private readonly entries: number,
    private readonly relays: number,
    knownAttempts: KnownAttempts,
    signal?: AbortSignal,
    diagnostics = false,
  ) {
    if (!Number.isSafeInteger(entries) || entries < 1 || !Number.isSafeInteger(relays) || relays < entries) {
      throw new Error('Invalid integrated relay count');
    }
    this.scheduler = new FixedWindowOfferScheduler({
      limit: 60,
      windowMs: 60_000,
      knownAttempts,
      releaseReservationsOnComplete: true,
      signal,
      diagnostics,
    });
  }

  schedule(kind: 'publish' | 'search' | 'mailbox' | 'content') {
    const operationCost = kind === 'publish' ? 45 : kind === 'search' ? 15 : 105;
    const weight = Math.ceil(operationCost / this.entries);
    return this.scheduler.schedule(this.buckets(), weight);
  }

  snapshot(): FixedWindowAttempt[] {
    return this.scheduler.snapshot();
  }

  diagnosticSnapshot() { return this.scheduler.diagnosticSnapshot(); }

  quiet(): Promise<number> {
    return this.scheduler.quiet(this.buckets());
  }

  private buckets(): string[] {
    return Array.from({ length: this.relays }, (_, index) => `integrated-relay-${index}`);
  }
}

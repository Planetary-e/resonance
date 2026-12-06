import { publicationVectorAdmission, type PublicationVectorRow, type SupportedConcurrentMaintenanceRounds } from './client-held-publication-vector-control.js';
import { interruptibleDelay } from './client-held-worker-lifetime.js';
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
    private readonly boundedSix = false,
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
      recheckObservedExpiry: boundedSix,
    });
  }

  schedule(kind: 'publish' | 'search' | 'mailbox' | 'content') {
    const operationCost = kind === 'publish' ? 45 : kind === 'search' ? 15 : 105;
    // The named six-offer diagnostic reserves the cold maximum against every
    // possible source. Independent fresh entry draws cannot justify dividing a
    // single publication's demand by the entry count. Campaign pacing stays unchanged.
    const weight = kind === 'publish' && this.boundedSix
      ? operationCost : Math.ceil(operationCost / this.entries);
    return this.scheduler.schedule(this.buckets(), weight);
  }

  schedulePublicationVector(vector: readonly PublicationVectorRow[], endpoints: readonly string[],
    options: { concurrentMaintenanceScan?: boolean; supportedConcurrentMaintenanceRounds?: SupportedConcurrentMaintenanceRounds } = {}) {
    if (!this.boundedSix) throw new Error('Publication vectors require the bounded six');
    if (options.concurrentMaintenanceScan !== undefined && options.supportedConcurrentMaintenanceRounds !== undefined
      && (options.concurrentMaintenanceScan ? 1 : 0) !== options.supportedConcurrentMaintenanceRounds) throw new Error('Conflicting maintenance forecast options');
    const rounds = options.supportedConcurrentMaintenanceRounds ?? (options.concurrentMaintenanceScan ? 1 : 0);
    const admission = publicationVectorAdmission(vector, endpoints, this.entries, rounds);
    // The existing atomic reservation re-reads real accepted source windows after
    // every wait and holds both foreground and allowance until complete(). No
    // automatic work is paused, rerouted, discounted or presented as a hard cap.
    return this.scheduler.scheduleVector(admission.total).then(permit => ({ ...permit, admission }));
  }

  /** Ready desktops in the bounded control still acquire both actual offer permits. */
  async afterWarmup(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (!this.boundedSix) await interruptibleDelay(60_000, signal);
  }

  // A fresh desktop probes every configured destination during unlock. Each probe may
  // select the same entry and pay for both entry contact and indirect discovery there.
  // This fixture installs a policy without observers. A first publication can require
  // lookup, submission and readback, each costing up to three entry discovery units.
  scheduleStartup(kind: 'unlock' | 'first-publication', replicas: number) {
    const units = replicas * (kind === 'unlock' ? 2 : 9);
    return this.scheduler.schedule(this.buckets(), units);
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


// Acquire in the same order for setup and load. A failed discovery admission must
// release the first reservation, including when another worker cancelled the run.
export async function scheduleIntegratedOffer(
  action: FixedWindowOfferScheduler, buckets: readonly string[],
  discovery: () => ReturnType<IntegratedDiscoveryScheduler['schedule']>,
) {
  const operation = await action.schedule(buckets);
  try {
    const route = await discovery();
    return { complete() { route.complete(); operation.complete(); } };
  } catch (error) {
    operation.complete();
    throw error;
  }
}

/** Each of the two funded pairs owns one publish, search and mailbox operation in the six-offer control. */
export async function runBoundedPreflightWorker(worker: number, signal: AbortSignal,
  execute: (sequence: number, worker: number) => Promise<void>): Promise<void> {
  if (worker !== 0 && worker !== 1) throw new Error('Invalid bounded preflight worker');
  for (let sequence = worker; sequence < 6; sequence += 2) {
    signal.throwIfAborted();
    await execute(sequence, worker);
  }
}

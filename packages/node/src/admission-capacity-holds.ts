import { AsyncLocalStorage } from 'node:async_hooks';
import type { AdmissionCapabilityRequestContextV2 } from './relay-client.js';

export const OWNER_REPLY_BUDGET_ERROR = 'Owner receive/reply budget unavailable';
export interface AdmissionCapacityLease {
  active(): boolean;
  funded(): boolean;
  /** Transfer a live poll's one slot to its one durably received request. */
  extendTo(expiresAt: number): void;
  withAllocation<T>(context: AdmissionCapabilityRequestContextV2, work: () => T): T;
  release(): void;
}
interface LeaseState { expiresAt: number; monotonicDeadline: number; released: boolean; extended: boolean; spent: boolean }
/** Process-local exclusion only. Every actual spend still uses a normal independent capability. */
export class AdmissionCapacityHolds {
  private readonly counts = { attempted: 0, acquired: 0, funded: 0, refused: 0, released: 0 };
  private readonly holds = new Set<LeaseState>();
  private readonly allocation = new AsyncLocalStorage<{ state: LeaseState; context: AdmissionCapabilityRequestContextV2 }>();
  private closed = false;
  private invalidated = false;
  private readonly pinnedGeneration: string;
  constructor(private readonly available: () => number, private readonly now = Date.now, private readonly generation = () => '') {
    this.pinnedGeneration = generation();
  }
  private fail(): never { this.counts.refused++; throw new Error(OWNER_REPLY_BUDGET_ERROR); }
  private release(state: LeaseState, funded = false) {
    if (!this.holds.delete(state)) return;
    state.released = true; state.spent = funded;
    if (funded) this.counts.funded++; else this.counts.released++;
  }
  private prune() {
    if (this.generation() !== this.pinnedGeneration) {
      this.invalidated = true;
      for (const state of this.holds) this.release(state);
    }
    for (const state of this.holds) if (state.released || this.now() >= state.expiresAt || performance.now() >= state.monotonicDeadline) {
      this.release(state);
    }
  }
  acquire(expiresAt: number, minimumUnheld: number): AdmissionCapacityLease {
    this.counts.attempted++;
    if (this.closed) this.fail();
    this.prune();
    if (this.closed || this.invalidated || !Number.isSafeInteger(expiresAt) || expiresAt <= this.now()
      || !Number.isSafeInteger(minimumUnheld) || minimumUnheld < 0 || minimumUnheld > 1
      || this.holds.size >= 64 || this.available() < this.holds.size + 1 + minimumUnheld) this.fail();
    const state: LeaseState = { expiresAt, monotonicDeadline: performance.now() + expiresAt - this.now(), released: false, extended: false, spent: false };
    this.holds.add(state); this.counts.acquired++;
    const active = () => { if (this.closed) return false; this.prune(); return !this.invalidated && this.holds.has(state); };
    return {
      active,
      funded: () => state.spent,
      release: () => this.release(state),
      extendTo: (expiry: number) => {
        if (!active() || state.extended || !Number.isSafeInteger(expiry) || expiry <= this.now()) this.fail();
        state.extended = true; state.expiresAt = expiry; state.monotonicDeadline = performance.now() + expiry - this.now();
      },
      withAllocation: (context, work) => {
        // A spent lease may still accompany an exact prior reservation. The
        // managed wallet checks that path first; fresh allocation below fails.
        if (this.closed) this.fail();
        this.prune();
        // Let the managed wallet inspect a genuine prior reservation first.
        // If this would be a fresh spend, fresh() still rejects invalidation.
        return this.allocation.run({ state, context: { ...context } }, work);
      },
    };
  }
  fresh<T>(context: AdmissionCapabilityRequestContextV2, work: () => T): T {
    if (this.closed) this.fail();
    this.prune();
    const claimed = this.allocation.getStore();
    const owns = claimed && this.holds.has(claimed.state)
      && claimed.context.action === context.action && claimed.context.relayUrl === context.relayUrl
      && claimed.context.requestBinding === context.requestBinding;
    if (this.closed || this.invalidated || (claimed && !owns) || this.available() < this.holds.size + (owns ? 0 : 1)) this.fail();
    const before = this.available();
    try {
      const value = work();
      if (owns) this.release(claimed.state, true);
      return value;
    } catch (error) {
      // A flushed reservation can precede a later presentation/check failure.
      // Its slot is already paid; never protect a second slot for that binding.
      if (owns && this.available() < before) this.release(claimed.state, true);
      throw error;
    }
  }
  snapshot() { this.prune(); return { enabled: true as const, ...this.counts, active: this.holds.size, invalidated: this.invalidated }; }
  close() { this.closed = true; for (const state of this.holds) this.release(state); }
}

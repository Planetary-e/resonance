/** Fixture-only grading fence. Does not issue queries, cancel sockets, or confer read authority. */
import assert from 'node:assert/strict';
import { SummaryRecoveryProgress, type SummaryOriginPlan } from './dec026-recovery-summary.js';

type Proof = Parameters<SummaryRecoveryProgress<unknown>['record']>[2];
export type RecoveryProgressWindow =
  | { kind: 'foreground'; originalStartedAtMs: number; originalDeadlineMs: number }
  | { kind: 'background-recovery'; originalStartedAtMs: number; originalDeadlineMs: number;
      recoveryStartedAtMs: number; recoveryDeadlineMs: number };
export type ProgressDecision = {
  accepted: boolean;
  mode: RecoveryProgressWindow['kind'];
  reason: 'original-foreground-complete' | 'later-background-recovery-complete'
    | 'foreground-scope-recorded' | 'background-recovery-scope-recorded'
    | 'pinned-deadline-mismatch' | 'outside-pinned-window' | 'scope-proof-rejected'
    | 'scope-reconciliation-incomplete';
  originalSuccess: boolean;
};
const timestamp = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** A new query can never extend the window selected at construction.
 * Timestamps/proof authority remain the caller's evidence responsibility, as in the underlying helper.
 */
export class DeadlineBoundSummaryRecoveryProgress<T> {
  readonly #progress: SummaryRecoveryProgress<T>;
  readonly #window: Readonly<RecoveryProgressWindow>;
  readonly #startedAt: number;
  readonly #deadline: number;
  #latestProofCompletion = 0;

  constructor(origins: readonly SummaryOriginPlan<T>[], window: RecoveryProgressWindow) {
    assert(timestamp(window.originalStartedAtMs) && timestamp(window.originalDeadlineMs));
    assert(window.originalDeadlineMs > window.originalStartedAtMs
      && window.originalDeadlineMs <= window.originalStartedAtMs + 10000);
    this.#window = Object.freeze({ ...window });
    if (window.kind === 'background-recovery') {
      assert(timestamp(window.recoveryStartedAtMs) && timestamp(window.recoveryDeadlineMs));
      assert(window.recoveryStartedAtMs >= window.originalDeadlineMs);
      assert(window.recoveryDeadlineMs > window.recoveryStartedAtMs
        && window.recoveryDeadlineMs <= window.recoveryStartedAtMs + 10000);
      this.#startedAt = window.recoveryStartedAtMs;
      this.#deadline = window.recoveryDeadlineMs;
    } else {
      this.#startedAt = window.originalStartedAtMs;
      this.#deadline = window.originalDeadlineMs;
    }
    this.#progress = new SummaryRecoveryProgress(origins);
  }

  private decision(accepted: boolean, reason: ProgressDecision['reason'], originalSuccess = false): ProgressDecision {
    return { accepted, mode: this.#window.kind, reason, originalSuccess };
  }

  record(front: number, id: string, proof: Proof): ProgressDecision {
    if (proof.operationDeadline !== this.#deadline)
      return this.decision(false, 'pinned-deadline-mismatch');
    if (!timestamp(proof.queryCreatedAt) || !timestamp(proof.completedAt)
      || proof.queryCreatedAt < this.#startedAt || proof.completedAt < this.#startedAt
      || proof.queryCreatedAt >= this.#deadline || proof.completedAt >= this.#deadline)
      return this.decision(false, 'outside-pinned-window');
    if (!this.#progress.record(front, id, proof)) return this.decision(false, 'scope-proof-rejected');
    this.#latestProofCompletion = Math.max(this.#latestProofCompletion, proof.completedAt);
    // Recording one scope is never itself an original-operation success grade.
    return this.decision(true, this.#window.kind === 'foreground'
      ? 'foreground-scope-recorded' : 'background-recovery-scope-recorded');
  }

  completion(completedAtMs: number): ProgressDecision {
    if (!timestamp(completedAtMs) || completedAtMs < this.#startedAt
      || completedAtMs < this.#latestProofCompletion || completedAtMs >= this.#deadline)
      return this.decision(false, 'outside-pinned-window');
    if (!this.#progress.frontierComplete()) return this.decision(false, 'scope-reconciliation-incomplete');
    const foreground = this.#window.kind === 'foreground';
    return this.decision(true, foreground ? 'original-foreground-complete'
      : 'later-background-recovery-complete', foreground);
  }

  covered(front: number) { return this.#progress.covered(front); }
  checkpoint(front: number) { return this.#progress.checkpoint(front); }
}

/** Deterministic local grading controls; no network, new tokens, crypto benchmark, or product changes. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SummaryRecoveryProgress, type SummaryOriginPlan } from './dec026-recovery-summary.js';
import { DeadlineBoundSummaryRecoveryProgress, type RecoveryProgressWindow } from './dec026-recovery-progress-deadline.js';

const labels: string[] = [];
const check = (condition: unknown, label: string) => { assert(condition, label); labels.push(label); };
const origins = (): SummaryOriginPlan<string>[] => [{
  front: 0, cutoffMs: 1000, kind: 'summary', required: [{ id: 'scope', scope: 'owner', direction: 'inbox' }],
  previous: { sequence: 0, digest: Buffer.alloc(32), epoch: Buffer.alloc(16) },
  next: { sequence: 1, digest: Buffer.alloc(32, 1), epoch: Buffer.alloc(16) },
}];
const original = (): RecoveryProgressWindow => ({ kind: 'foreground', originalStartedAtMs: 1000, originalDeadlineMs: 11000 });
const proof = (createdAt: number, completedAt: number, deadline = 11000) => ({
  authenticated: true, current: true, complete: true, lastPageCount: 0,
  queryCreatedAt: createdAt, queryExpiresAt: createdAt + 10000,
  completedAt, operationDeadline: deadline,
});

// Distinguishing baseline: per-query expiry alone incorrectly accepts a brand-new late window.
const late = proof(12000, 12001, 22000);
check(new SummaryRecoveryProgress(origins()).record(0, 'scope', late),
  'unwrapped helper accepts late new query under its own fresh ten-second window');
const pinned = new DeadlineBoundSummaryRecoveryProgress(origins(), original());
check(pinned.record(0, 'scope', late).reason === 'pinned-deadline-mismatch',
  'late query cannot substitute its later deadline for the original pinned deadline');
check(!pinned.covered(0), 'rejected late query does not advance coverage');
check(pinned.record(0, 'scope', { ...late, operationDeadline: 11000 }).reason === 'outside-pinned-window',
  'late completion is rejected even when caller echoes the original deadline');
check(!pinned.completion(12001).originalSuccess, 'late new query cannot produce original success');

const exact = new DeadlineBoundSummaryRecoveryProgress(origins(), original());
check(!exact.record(0, 'scope', proof(10999, 11000)).accepted,
  'completion exactly at original cutoff is rejected');
check(!exact.record(0, 'scope', proof(11000, 11000)).accepted,
  'query dispatched exactly at original cutoff is rejected');
check(!exact.completion(11000).accepted, 'frontier completion exactly at cutoff is rejected');

const timely = new DeadlineBoundSummaryRecoveryProgress(origins(), original());
const timelyRecord = timely.record(0, 'scope', proof(10998, 10999));
check(timelyRecord.accepted && !timelyRecord.originalSuccess,
  'timely exact scope proof is recorded without prematurely grading original operation');
const onTime = timely.completion(10999);
check(onTime.accepted && onTime.originalSuccess && onTime.reason === 'original-foreground-complete',
  'complete timely foreground is explicitly original success');
check(!timely.completion(11000).originalSuccess, 'late final completion cannot borrow an earlier scope proof');
check(!timely.completion(10998).accepted, 'final completion cannot be backdated before its accepted scope proof');

const mutableWindow = { kind: 'foreground' as const, originalStartedAtMs: 1000, originalDeadlineMs: 11000 };
const immutable = new DeadlineBoundSummaryRecoveryProgress(origins(), mutableWindow);
mutableWindow.originalDeadlineMs = 22000;
check(immutable.record(0, 'scope', late).reason === 'pinned-deadline-mismatch',
  'mutating caller window after construction cannot extend pinned deadline');

const background = new DeadlineBoundSummaryRecoveryProgress(origins(), {
  kind: 'background-recovery', originalStartedAtMs: 1000, originalDeadlineMs: 11000,
  recoveryStartedAtMs: 12000, recoveryDeadlineMs: 22000,
});
const recovered = background.record(0, 'scope', late);
check(recovered.accepted && recovered.mode === 'background-recovery' && !recovered.originalSuccess,
  'explicit later background recovery can record a new independently bounded query');
const backgroundCompletion = background.completion(12001);
check(backgroundCompletion.accepted && !backgroundCompletion.originalSuccess
  && backgroundCompletion.reason === 'later-background-recovery-complete',
  'completed background recovery is permanently distinct from original success');
check(!background.record(0, 'scope', proof(21999, 22000, 22000)).accepted,
  'background recovery also rejects its exact cutoff');

const noObligations = origins(); noObligations[0].required = [];
const empty = new DeadlineBoundSummaryRecoveryProgress(noObligations, original());
check(!empty.completion(11000).accepted,
  'even no-obligation summary frontier cannot claim original success after deadline');
assert.throws(() => new DeadlineBoundSummaryRecoveryProgress(origins(), {
  kind: 'foreground', originalStartedAtMs: 1000, originalDeadlineMs: 11001,
}));
labels.push('foreground creation cannot extend the original ten-second maximum');
assert.throws(() => new DeadlineBoundSummaryRecoveryProgress(origins(), {
  kind: 'background-recovery', originalStartedAtMs: 1000, originalDeadlineMs: 11000,
  recoveryStartedAtMs: 10999, recoveryDeadlineMs: 20999,
}));
labels.push('later background mode cannot overlap and relabel the original foreground window');

const sourcePaths = ['scripts/dec026-recovery-progress-deadline.ts',
  'scripts/dec026-recovery-progress-deadline-control.ts', 'scripts/dec026-recovery-summary.ts'];
console.log(JSON.stringify({ kind: 'recovery-progress-immutable-deadline-control', qualified: false,
  checks: labels.length, passed: labels,
  originalWindow: original(), lateQuery: late, onTime, backgroundCompletion,
  scope: 'Pure local evidence-grading wrapper; no new query, authorization, store, network, runtime cancellation or workload. Existing measured store and joined receipts remain unchanged.',
  limits: ['Caller must pin the genuine original operation window at creation and provide trustworthy same-clock observed timestamps and protected-service proof.',
    'The wrapper prevents deadline substitution in grading; it does not cancel in-flight service, prove its timestamps, or turn later recovery into original delivery success.'],
  source: sourcePaths.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })),
}, null, 2));

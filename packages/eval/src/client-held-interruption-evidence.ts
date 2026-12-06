import { randomUUID } from 'node:crypto';
import { linkSync, unlinkSync, writeFileSync } from 'node:fs';

export interface InterruptionOperation { sequence: number; kind: 'publish' | 'search' | 'mailbox'; worker: number; substage: string }
/** Observer-only state: no RPCs, private identifiers, payloads or transport destinations. */
export class IntegratedInterruptionEvidence {
  private stage = 'initialization';
  private substage = 'initialization';
  private phaseStarted = performance.now();
  private readonly phaseHistory: Array<{ stage: string; substage: string; elapsedMs: number }> = [];
  private readonly active = new Map<number, InterruptionOperation>();
  private readonly recent: Array<InterruptionOperation & { outcome: string; latencyMs: number | null }> = [];
  private started = 0;
  private completed = 0;
  private failed = 0;
  private good = 0;
  private captured = false;
  private cleanupStarted = false;

  constructor(private readonly path: string, private readonly profile: string, private readonly run: number,
    private readonly observations: () => { schedulers: unknown; edges: unknown }) {}

  beginCleanup(): void { this.cleanupStarted = true; }

  phase(stage: string, substage = stage): void {
    const now = performance.now();
    this.phaseHistory.push({ stage: this.stage, substage: this.substage, elapsedMs: now - this.phaseStarted });
    if (this.phaseHistory.length > 64) this.phaseHistory.shift();
    this.phaseStarted = now;
    this.stage = stage.slice(0, 64);
    this.substage = substage.slice(0, 64);
  }
  begin(sequence: number, kind: InterruptionOperation['kind'], worker: number): void {
    this.started++;
    if (this.active.size < 8 || this.active.has(worker)) this.active.set(worker, { sequence, kind, worker, substage: 'pair-startup' });
  }
  advance(worker: number, substage: string): void {
    const operation = this.active.get(worker);
    if (operation) operation.substage = substage.slice(0, 64);
  }
  finish(worker: number, outcome?: string, latencyMs?: number): void {
    const operation = this.active.get(worker);
    if (operation) {
      const known = ['good', 'refused', 'uncertain', 'inconclusive', 'deadline_exceeded', 'retry'];
      this.recent.push({ ...operation, outcome: outcome === undefined ? 'failed' : known.includes(outcome) ? outcome : 'other',
        latencyMs: typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0 ? latencyMs : null });
      if (this.recent.length > 8) this.recent.shift();
    }
    if (outcome === undefined) this.failed++;
    else { this.completed++; if (outcome === 'good') this.good++; }
    this.active.delete(worker);
  }

  capture(cause: { kind: 'signal'; signal: 'SIGINT' | 'SIGTERM' } | { kind: 'run-failure'; signal: null }): void {
    if (this.captured) return;
    this.captured = true;
    let temporary: string | undefined;
    try {
      const artifact = {
        schema_version: 1, authorization_id: 'DEC-026', status: 'partial-interrupted',
        complete: false, pass: false, qualificationEligible: false,
        cause, profile: this.profile, run: this.run,
        capturedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
        capturedBeforeAbort: true, capturedBeforeCleanup: !this.cleanupStarted,
        stage: this.stage, substage: this.substage,
        phaseElapsedMs: performance.now() - this.phaseStarted, phaseHistory: this.phaseHistory,
        operations: { started: this.started, completed: this.completed, failed: this.failed, good: this.good,
          recent: this.recent, current: [...this.active.values()].map(operation => ({ ...operation })) },
        ...this.observations(),
        limitations: 'Partial unreconciled socket-stream observations only; no closed-flow, packet-coverage, forecast or qualification result.',
      };
      const bytes = Buffer.from(JSON.stringify(artifact, null, 2) + '\n');
      if (bytes.length > 32768) throw new Error('Interruption evidence exceeds its size limit');
      temporary = `${this.path}.${process.pid}.${randomUUID()}.tmp`;
      writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
      // Publish a complete file without replacing an earlier checkpoint.
      linkSync(temporary, this.path);
    } catch {
      try { process.stderr.write('DEC-026 interruption checkpoint unavailable or already recorded\n'); }
      catch { /* Evidence reporting must not prevent abortion or cleanup. */ }
    } finally {
      if (temporary) {
        try { unlinkSync(temporary); } catch { /* A force-stop may leave an unpublished temporary file. */ }
      }
    }
  }
}

/** Capture synchronously before AbortSignal listeners can mutate progress or begin cleanup. */
export function installInterruptionCheckpoint(controller: AbortController, evidence?: IntegratedInterruptionEvidence): () => void {
  const interrupt = (signal: 'SIGINT' | 'SIGTERM') => {
    if (controller.signal.aborted) return;
    evidence?.capture({ kind: 'signal', signal });
    controller.abort(new Error(`Integrated run interrupted by ${signal}`));
  };
  const onSigint = () => interrupt('SIGINT'), onSigterm = () => interrupt('SIGTERM');
  process.on('SIGINT', onSigint); process.on('SIGTERM', onSigterm);
  return () => { process.removeListener('SIGINT', onSigint); process.removeListener('SIGTERM', onSigterm); };
}

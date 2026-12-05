import { writeFileSync } from 'node:fs';
export type MemoryPhase = 'setup' | 'foreground' | 'content' | 'shutdown' | 'post-shutdown' | 'mixed' | 'unknown';
/** Evaluator-only schedule marks, not application profiling or a memory estimate. */
export class IntegratedMemoryPhases {
  private stage = 'initialization';
  private active = new Map<number, 'startup' | 'foreground'>();
  private events: Array<{ atMicros: number; phase: MemoryPhase }> = [];
  private overflow = false;
  constructor(private readonly path: string, private readonly clock = () => Number(process.hrtime.bigint() / 1000n)) { this.mark(); }
  phase(stage: string): void { this.stage = stage; this.mark(); }
  activity(worker: number, kind: 'startup' | 'foreground' | null): void {
    if (!Number.isSafeInteger(worker) || worker < 0 || worker > 7) { this.overflow = true; return; }
    if (kind === null) this.active.delete(worker); else this.active.set(worker, kind);
    this.mark();
  }
  private mark(): void {
    let phase: MemoryPhase = 'unknown';
    if (['initialization', 'relay-startup', 'pair-startup-control'].includes(this.stage)) phase = 'setup';
    else if (this.stage === 'load') {
      const startup = [...this.active.values()].includes('startup');
      const foreground = [...this.active.values()].includes('foreground');
      phase = startup && foreground ? 'mixed' : startup ? 'setup' : foreground ? 'foreground' : 'unknown';
    } else if (['content', 'shutdown', 'post-shutdown'].includes(this.stage)) phase = this.stage as MemoryPhase;
    // Quiet/replay/probes deliberately remain unknown instead of being called foreground.
    if (this.events.at(-1)?.phase === phase) return;
    if (this.events.length >= 512) { this.overflow = true; return; }
    this.events.push({ atMicros: this.clock(), phase });
  }
  snapshot() { return { schemaVersion: 1, clock: 'linux-monotonic-microseconds', parentPid: process.pid,
    complete: true, overflow: this.overflow, events: this.events.map(value => ({ ...value })) }; }
  finish(): void {
    try { writeFileSync(this.path, JSON.stringify(this.snapshot()), { flag: 'wx', mode: 0o600 }); }
    catch { try { process.stderr.write('Native memory phase journal unavailable\n'); } catch { /* Observer failure never changes cleanup. */ } }
  }
}

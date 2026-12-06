import type { ChildProcess } from 'node:child_process';
/** Evaluator ownership only: no protocol, application lifetime, or auth changes. */
export function interrupted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) { void work.catch(() => {}); return Promise.reject(signal.reason); }
  return new Promise<T>((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    work.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
export function interruptibleDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(signal!.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
export class IntegratedWorkerLifetime<T extends { stop(): Promise<unknown> }> {
  readonly workers: T[] = [];
  private tasks = new Set<Promise<unknown>>();
  private stops = new Map<T, Promise<unknown>>();
  private sealed = false;
  private firstFailure: unknown;
  constructor(private controller: AbortController, private capture: (error: unknown) => void = () => {}) {}
  get signal() { return this.controller.signal; }
  get failure() { return this.firstFailure; }
  register(worker: T): T {
    if (this.sealed || this.signal.aborted) { void worker.stop().catch(() => {}); throw this.signal.reason ?? Error('Worker registry closed'); }
    this.workers.push(worker); return worker;
  }
  fail(error: unknown): void {
    if (this.firstFailure === undefined) {
      this.firstFailure = error;
      try { this.capture(error); } catch { /* Reporting cannot replace the original failure. */ }
      this.controller.abort(error);
      // Stop children immediately; never wait for their still-pending setup tasks.
      for (const worker of this.workers) void this.stop(worker);
    }
  }
  private stop(worker: T): Promise<unknown> {
    let stopped = this.stops.get(worker);
    if (!stopped) { stopped = Promise.resolve().then(() => worker.stop()); this.stops.set(worker, stopped); void stopped.catch(() => {}); }
    return stopped;
  }
  run<R>(work: () => Promise<R>): Promise<R> {
    const task = Promise.resolve().then(() => { this.signal.throwIfAborted(); return work(); }).catch(error => { this.fail(error); throw error; });
    this.tasks.add(task); void task.finally(() => this.tasks.delete(task)).catch(() => {}); return task;
  }
  async group<R>(work: Array<() => Promise<R>>): Promise<R[]> {
    const results = await Promise.allSettled(work.map(task => this.run(task)));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw this.firstFailure ?? (failure as PromiseRejectedResult).reason;
    return results.map(result => (result as PromiseFulfilledResult<R>).value);
  }
  async close(): Promise<void> {
    this.sealed = true;
    // Abort first so blocked scheduling/readiness/resolver waiters can settle.
    if (!this.signal.aborted) this.controller.abort(Error('Evaluator worker lifetime ended'));
    for (const worker of this.workers) void this.stop(worker);
    while (this.tasks.size) await Promise.allSettled([...this.tasks]);
    await Promise.allSettled(this.workers.map(worker => this.stop(worker)));
  }
}

/** Only for a child created with detached:true; never a host-wide process kill. */
export function killOwnedProcessGroup(child: Pick<ChildProcess, 'pid' | 'kill'>, detached: boolean): void {
  if (detached && child.pid) {
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  } else child.kill('SIGKILL');
}

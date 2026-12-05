/** Diagnostic FIFO: failure poisons the lane because aborting HTTP does not prove KDF termination. */
export class IntegratedIdentityLane {
  private tail: Promise<void> = Promise.resolve();
  private failed: unknown;
  async run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>(resolve => { release = resolve; });
    let abort!: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(signal?.reason ?? new Error('Identity initialization cancelled'));
      signal?.addEventListener('abort', abort, { once: true });
    });
    try {
      await Promise.race([previous, cancelled]);
      signal?.throwIfAborted();
      if (this.failed !== undefined) throw this.failed;
      try {
        const result = await work();
        signal?.throwIfAborted();
        return result;
      } catch (error) {
        this.failed = error ?? new Error('Identity lane failed');
        throw error;
      }
    } finally {
      signal?.removeEventListener('abort', abort);
      // A cancelled queued entry must not let its successor overtake active work.
      void previous.then(release);
    }
  }
}

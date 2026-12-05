/** Explicit experimental public-contact lifetime; never a socket or authorization cache. */
export class ExperimentalPublicationContactScope {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly deadline = performance.now() + 10_000;
  private readonly contacts = new Map<object, Map<string, unknown>>();
  private readonly timer: ReturnType<typeof setTimeout>;

  constructor(readonly publicationId: string, private readonly assertActive: () => void) {
    if (!publicationId || typeof assertActive !== 'function') throw new Error('Publication contact scope requires an active-call guard');
    this.signal = this.controller.signal;
    this.timer = setTimeout(() => this.close(), 10_000);
  }
  check(publicationId = this.publicationId): void {
    if (performance.now() >= this.deadline) this.close();
    this.signal.throwIfAborted();
    try {
      this.assertActive();
      if (publicationId !== this.publicationId) throw new Error('Publication contact scope binding mismatch');
    } catch (error) { this.close(error instanceof Error ? error : new Error(String(error))); throw error; }
  }
  get<T>(client: object, pair: string): T | undefined {
    this.check(); return this.contacts.get(client)?.get(pair) as T | undefined;
  }
  put(client: object, pair: string, contact: unknown): void {
    this.check();
    let rows = this.contacts.get(client);
    if (!rows) { rows = new Map(); this.contacts.set(client, rows); }
    // Runtime selection has five replicas. Fail closed if used beyond this bounded experiment.
    if ((!rows.has(pair) && rows.size >= 16) || this.contacts.size > 16) {
      this.close(); throw new Error('Publication contact scope capacity exceeded');
    }
    rows.set(pair, contact);
  }
  close(reason = new Error('Publication contact scope ended')): void {
    clearTimeout(this.timer);
    this.contacts.clear();
    if (!this.signal.aborted) this.controller.abort(reason);
  }
}

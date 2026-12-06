import type { ExperimentalPublicationDispatchPlan } from './experimental-publication-dispatch-plan.js';
/** Explicit experimental public-contact lifetime; never a socket or authorization cache. */
interface DestinationContacts {
  readonly controller: AbortController;
  readonly contacts: Map<string, unknown>;
}

export class ExperimentalPublicationContactScope {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly deadline = performance.now() + 10_000;
  private readonly clients = new Map<object, Map<string, DestinationContacts>>();
  private destinations = 0;
  private contactCount = 0;
  private readonly cancelPlan = () => this.close(new Error('Publication dispatch plan ended'));
  private readonly timer: ReturnType<typeof setTimeout>;

  constructor(readonly publicationId: string, private readonly assertActive: () => void, readonly dispatchPlan?: ExperimentalPublicationDispatchPlan) {
    if (!publicationId || typeof assertActive !== 'function') throw new Error('Publication contact scope requires an active-call guard');
    this.signal = this.controller.signal;
    this.timer = setTimeout(() => this.close(), 10_000);
    dispatchPlan?.signal.addEventListener('abort', this.cancelPlan, { once: true });
    if (dispatchPlan?.signal.aborted) this.cancelPlan();
  }
  check(publicationId = this.publicationId): void {
    if (performance.now() >= this.deadline) this.close();
    this.signal.throwIfAborted();
    try {
      this.assertActive();
      this.dispatchPlan?.check(publicationId);
      if (publicationId !== this.publicationId) throw new Error('Publication contact scope binding mismatch');
    } catch (error) { this.close(error instanceof Error ? error : new Error(String(error))); throw error; }
  }
  private destination(client: object, destination: string): DestinationContacts {
    this.check();
    let rows = this.clients.get(client);
    if (!rows) { rows = new Map(); this.clients.set(client, rows); }
    let state = rows.get(destination);
    if (!state) {
      if (this.destinations >= 16) { this.close(); throw new Error('Publication destination scope capacity exceeded'); }
      state = { controller: new AbortController(), contacts: new Map() };
      rows.set(destination, state); this.destinations++;
    }
    state.controller.signal.throwIfAborted();
    return state;
  }
  destinationSignal(client: object, destination: string): AbortSignal {
    return this.destination(client, destination).controller.signal;
  }
  get<T>(client: object, destination: string, entry: string): T | undefined {
    return this.destination(client, destination).contacts.get(entry) as T | undefined;
  }
  /** Call only after the final application response has been authenticated and validated. */
  put(client: object, destination: string, entry: string, contact: unknown): void {
    const state = this.destination(client, destination);
    if (!state.contacts.has(entry)) {
      if (this.contactCount >= 16) { this.close(); throw new Error('Publication contact scope capacity exceeded'); }
      this.contactCount++;
    }
    state.contacts.set(entry, contact);
  }
  /** A failed replica cannot replay in this call; independent healthy replicas retain their budget. */
  fail(client: object, destination: string, reason: Error): void {
    const state = this.clients.get(client)?.get(destination);
    if (!state || state.controller.signal.aborted) return;
    this.contactCount -= state.contacts.size;
    state.contacts.clear();
    state.controller.abort(reason);
  }
  close(reason = new Error('Publication contact scope ended')): void {
    clearTimeout(this.timer);
    this.dispatchPlan?.signal.removeEventListener('abort', this.cancelPlan);
    if (!this.signal.aborted) this.controller.abort(reason);
    this.clients.clear(); this.destinations = 0; this.contactCount = 0;
  }
}

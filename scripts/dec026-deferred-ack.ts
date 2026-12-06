/** Evaluation only. A permit opts an already-paid exact ACK query into bounded waiting. */
import assert from 'node:assert/strict';
import { createAdmissionRequestBindingV2, verifyOfflineAckFetchRequestV1, parseOfflineDiscoveryAckV1,
  type OfflineAckFetchRequestV1 } from '../packages/core/src/index.js';
export type AckResult = { status: 'pending' | 'not_found' } | { status: 'acknowledged'; ackBytes: string };
export type DeferredAckEvent = { kind: string; front: string; queryId: string; offlineRequestId: string;
  atMs: number; heldMs?: number; pending: number; status?: string };
export type DeferredAckContext = {
  front: string; request: OfflineAckFetchRequestV1; read(now: number): AckResult;
  alive(): boolean; mayWait(): boolean; onClose(listener: () => void): () => void;
  closeTransport?(): void;
};
type Permit = { front: string; request: OfflineAckFetchRequestV1; binding: string; deadline: number };
type Held = { permit: Permit; check(): void; cancel(reason: string): void; closeTransport(): void };
export class EvaluationDeferredAckController {
  private permits = new Map<string, Permit>();
  private held = new Map<string, Held>();
  private observer?: (event: DeferredAckEvent, interrupt?: () => void) => void;
  private readonly now: () => number;
  private readonly maxPending: number;
  private readonly maxPerFront: number;
  private readonly maxHoldMs: number;
  private peak = 0; private observerErrors = 0;
  constructor(options: { maxPending?: number; maxPerFront?: number; maxHoldMs?: number; now?: () => number;
    observer?: (event: DeferredAckEvent, interrupt?: () => void) => void } = {}) {
    this.now = options.now ?? Date.now; this.maxPending = options.maxPending ?? 8;
    this.maxPerFront = options.maxPerFront ?? 2; this.maxHoldMs = options.maxHoldMs ?? 10000;
    assert(Number.isSafeInteger(this.maxPending) && this.maxPending > 0 && this.maxPending <= 16);
    assert(Number.isSafeInteger(this.maxPerFront) && this.maxPerFront > 0 && this.maxPerFront <= this.maxPending);
    assert(Number.isSafeInteger(this.maxHoldMs) && this.maxHoldMs > 0 && this.maxHoldMs <= 10000);
    this.observer = options.observer;
  }
  setObserver(observer?: (event: DeferredAckEvent, interrupt?: () => void) => void) { this.observer = observer; }
  private key(front: string, request: OfflineAckFetchRequestV1) {
    return front + '/' + createAdmissionRequestBindingV2('mailbox-fetch', request);
  }
  /** Client-side fixture opt-in only, never substitutes for the destination verifier. */
  register(front: string, request: OfflineAckFetchRequestV1, originalDeadlineMs: number) {
    const now = this.now();
    assert(verifyOfflineAckFetchRequestV1(request) && now >= request.createdAt && now < request.expiresAt);
    assert(Number.isSafeInteger(originalDeadlineMs) && request.expiresAt <= originalDeadlineMs
      && originalDeadlineMs > now && originalDeadlineMs <= now + 10000, 'existing absolute operation deadline required');
    const key = this.key(front, request);
    assert(!this.permits.has(key) && this.permits.size < this.maxPending, 'bounded unique exact query permit');
    const permit = { front, request: structuredClone(request), binding: createAdmissionRequestBindingV2('mailbox-fetch', request), deadline: originalDeadlineMs };
    this.permits.set(key, permit);
    return () => { if(this.permits.get(key)!==permit)return; const held=this.held.get(key);if(held?.permit===permit)held.cancel('permit-retired');if(this.permits.get(key)===permit)this.permits.delete(key); };
  }
  private emit(kind: string, permit: Permit, status?: string, heldMs?: number, interrupt?: () => void) {
    try { this.observer?.({ kind, front: permit.front, queryId: permit.request.requestId,
      offlineRequestId: permit.request.offlineRequestId, atMs: this.now(), pending: this.held.size, status, heldMs }, interrupt); } catch { this.observerErrors++; }
  }
  /** Called only AFTER original destination admission and search charging have succeeded. */
  async await(context: DeferredAckContext): Promise<AckResult> {
    const key = this.key(context.front, context.request), permit = this.permits.get(key), initial = context.read(this.now());
    if (!context.alive()) { if (permit) this.permits.delete(key); throw new Error('Deferred ACK connection closed'); }
    if (!permit || initial.status !== 'pending') {
      if (permit) { this.emit('immediate', permit, initial.status, 0); this.permits.delete(key); }
      return initial;
    }
    assert(permit.binding === createAdmissionRequestBindingV2('mailbox-fetch', context.request));
    assert(!this.held.has(key), 'duplicate held query cannot replace existing connection');
    if (!context.alive() || !context.mayWait()) { this.permits.delete(key); return initial; }
    assert(this.held.size < this.maxPending && [...this.held.values()].filter(row => row.permit.front === context.front).length < this.maxPerFront,
      'bounded paid pending state');
    const installed = this.now(), until = Math.min(permit.deadline, permit.request.expiresAt, installed + this.maxHoldMs);
    assert(installed >= permit.request.createdAt && installed < until, 'no late installation');
    return new Promise<AckResult>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined, detach = () => {}, done = false;
      const finish = (result?: AckResult, error?: Error) => {
        if (done) return; done = true; if (timer) clearTimeout(timer); detach(); this.held.delete(key); this.permits.delete(key);
        this.emit(error ? 'cancelled' : 'released', permit, error ? 'error' : result!.status, this.now() - installed);
        if (error) reject(error); else resolve(result!);
      };
      const check = () => {
        if (done) return;
        const now = this.now();
        if (!context.alive()) { finish(undefined, new Error('Deferred ACK connection closed')); return; }
        if (now < permit.request.createdAt || now >= until) { finish(undefined, new Error('Deferred ACK original deadline expired')); return; }
        if (!verifyOfflineAckFetchRequestV1(context.request) || permit.binding !== createAdmissionRequestBindingV2('mailbox-fetch', context.request)) {
          finish(undefined, new Error('Deferred ACK exact query changed')); return;
        }
        let current: AckResult;
        try { current = context.read(now); } catch { finish(undefined, new Error('Deferred ACK original read failed')); return; } // original exact signature/key/generation/state check, real current time
        // Existing durable history is deliberately readable even after a later lifecycle change.
        if (current.status === 'acknowledged' || current.status === 'not_found' || !context.mayWait()) finish(current);
      };
      const cancel = (reason: string) => finish(undefined, new Error('Deferred ACK ' + reason));
      const row = { permit, check, cancel, closeTransport: () => { context.closeTransport?.(); cancel('transport-interrupted'); } };
      this.held.set(key, row); this.peak = Math.max(this.peak, this.held.size);
      detach = context.onClose(() => cancel('connection-closed'));
      if (done) { detach(); return; }
      timer = setTimeout(() => cancel('original-deadline-expired'), Math.max(1, until - this.now()));
      this.emit('installed', permit, 'pending', 0, row.closeTransport);
      check(); // install-then-read closes the arrival race without polling or another paid operation
    });
  }
  /** Notify only after the actual original store has durably accepted the recipient's ACK. */
  notify(front: string, ackBytes: string) {
    const ack = parseOfflineDiscoveryAckV1(ackBytes);
    for (const row of this.held.values()) {
      const q = row.permit.request;
      if (row.permit.front === front && q.offlineRequestId === ack.requestId && q.clientLeaseId === ack.clientLeaseId && q.generationId === ack.generationId) row.check();
    }
  }
  recheck(front: string) { for (const row of this.held.values()) if (row.permit.front === front) row.check(); }
  cancelAll() { for (const row of [...this.held.values()]) row.cancel('controller-closed'); this.permits.clear(); }
  snapshot() { return { permits: this.permits.size, pending: this.held.size, peakPending: this.peak,
    observerErrors: this.observerErrors, maxPending: this.maxPending, maxPerFront: this.maxPerFront, maxHoldMs: this.maxHoldMs }; }
}
export const evaluationDeferredAck = new EvaluationDeferredAckController();

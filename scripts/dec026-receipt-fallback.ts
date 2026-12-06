/** One sender offer. Call noteVerifiedWake only after the normal ticket and replay checks. */
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';

export class FixtureReceiptFallback {
  private readonly signaled = new Set<number>();
  private readonly events = new EventEmitter();
  private used = false;

  noteVerifiedWake(front: number): void {
    assert(Number.isInteger(front) && front >= 0 && front < 5);
    if (!this.signaled.has(front)) {
      this.signaled.add(front);
      this.events.emit('wake');
    }
  }

  async takeAfterLoss(lostFront: number, deadlineMs: number, signal: AbortSignal): Promise<number> {
    assert(!this.used, 'only one alternate paid read per offer');
    assert(Number.isInteger(lostFront) && lostFront >= 0 && lostFront < 5);
    this.used = true;
    const remaining = Math.ceil(deadlineMs - performance.now());
    if (remaining <= 0) throw new Error('original receipt deadline expired');
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
    for (;;) {
      bounded.throwIfAborted();
      if (performance.now() >= deadlineMs) throw new Error('original receipt deadline expired');
      for (const front of this.signaled) {
        if (front !== lostFront) return front;
      }
      await once(this.events, 'wake', { signal: bounded });
    }
  }
}

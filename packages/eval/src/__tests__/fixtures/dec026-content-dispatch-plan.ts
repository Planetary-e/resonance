/** Diagnostic control only. No application/evaluator imports this module.
 * Models a fully enumerated immutable dispatch stage, never infers an envelope
 * from observed average demand. Real backend admission stays authoritative.
 */
import { RateLimiter } from '@resonance/relay';
import type { createPrivateOperation } from '../../../../node/src/private-operation.js';

type Parent = Pick<ReturnType<typeof createPrivateOperation>, 'check'>;
export interface Dispatch { readonly entry: number; readonly destination: number }
export interface Charge { bucket: string; timestamp: number; windowExpiresAt: number }
const units = (dispatch: Dispatch) => [[`entry-${dispatch.entry}`, 3], [`destination-${dispatch.destination}`, 2]] as const;

export class ControlledDiscoverySource {
  readonly limiter = new RateLimiter();
  readonly accepted: Charge[] = [];
  refused = 0;
  charge(bucket: string, count: number): boolean {
    const accepted = this.limiter.checkMany(bucket, 'discovery', count);
    if (!accepted) { this.refused++; return false; }
    const windowExpiresAt = this.limiter.windowExpiresAt(bucket)!;
    for (let i = 0; i < count; i++) this.accepted.push({ bucket, timestamp: Date.now(), windowExpiresAt });
    return true;
  }
  active(bucket: string): number {
    return this.accepted.filter(row => row.bucket === bucket && row.timestamp <= Date.now() && row.windowExpiresAt > Date.now()).length;
  }
}

export class ControlledContentDispatchPlan {
  readonly tickets: readonly Dispatch[];
  private cursor = 0;
  private granted = false;
  private poisoned = false;
  constructor(private readonly source: ControlledDiscoverySource, destinations: readonly number[], draw: () => number) {
    this.tickets = Object.freeze(destinations.map(destination => {
      const entry = draw();
      if (!Number.isSafeInteger(entry) || entry < 0 || entry >= 3 || !Number.isSafeInteger(destination) || destination < 0 || destination >= 5) throw new Error('Invalid fixed route draw');
      return Object.freeze({ entry, destination });
    }));
  }
  private remaining() {
    const demand = new Map<string, number>();
    for (const ticket of this.tickets.slice(this.cursor)) for (const [bucket, count] of units(ticket)) demand.set(bucket, (demand.get(bucket) ?? 0) + count);
    return demand;
  }
  fits(): boolean {
    return !this.poisoned && [...this.remaining()].every(([bucket, count]) => this.source.active(bucket) + count <= 60);
  }
  /** Before the original active window starts; never redraws a blocked plan. */
  offer(): boolean { if (this.granted) throw new Error('Already offered'); return this.granted = this.fits(); }
  get remainingTickets() { return this.tickets.length - this.cursor; }
  /** Each represented cold RPC is exactly E:contact+indirect+DATA, D:contact+forward.
   * Real policies may require further RPCs. Those need explicit tickets too.
   * A callback after the last guard models out-of-process background contention.
   */
  dispatch(parent: Parent, expected: Dispatch, options: { beforeActualGate?: () => void; unknownAfterFirstGate?: boolean } = {}): void {
    parent.check();
    if (!this.granted || this.poisoned) throw new Error('No usable offered plan');
    const ticket = this.tickets[this.cursor];
    if (!ticket || ticket.entry !== expected.entry || ticket.destination !== expected.destination) throw new Error('Unplanned dispatch or route substitution');
    if (!this.fits()) throw new Error('Authoritative background consumed offered capacity');
    // Admission evidence is fresh at the guard, but another independent backend
    // caller may race it. Its real backend refusal must remain a failure.
    options.beforeActualGate?.();
    const gates = [`entry-${ticket.entry}`, `entry-${ticket.entry}`, `destination-${ticket.destination}`, `entry-${ticket.entry}`, `destination-${ticket.destination}`];
    for (const [index, bucket] of gates.entries()) {
      try {
        parent.check();
        if (!this.source.charge(bucket, 1)) throw new Error('Actual backend discovery refusal');
        if (index === 0 && options.unknownAfterFirstGate) throw new Error('Unknown socket disposition');
      } catch (error) {
        // Never free/rebind the unsatisfied reservation using a residual count,
        // timer assumption or a different entry. A real observer would be needed.
        this.poisoned = true;
        throw error;
      }
    }
    try { parent.check(); }
    catch (error) { this.poisoned = true; throw error; }
    this.cursor++;
  }
}

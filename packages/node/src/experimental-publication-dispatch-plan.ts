import { randomInt } from 'node:crypto';
import { LEASED_INDEX_LOOKUP_FRAME_TYPE, LEASED_INDEX_OPERATION_FRAME_TYPE, parseLeasedIndexOperationV1 } from '@resonance/core';

type Kind = 'lookup' | 'submit';
export interface PublicationSourceUnits { endpoint: string; units: number }
export interface PublicationDispatchStep {
  readonly entry: string;
  contact(kind: 'entry' | 'indirect', entry: string, destination: string): void;
  data(raw: string, entry: string, destination: string): void;
  submitted(): void;
  complete(value: unknown): void;
  fail(): void;
}

/** Default-off, one fresh publication only. Draws stay local; no plan identifier is exported. */
export class ExperimentalPublicationDispatchPlan {
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private readonly entries: readonly string[];
  private readonly destinations: readonly string[];
  private readonly draws: readonly (readonly string[])[];
  private readonly state: ('unused' | 'open' | 'complete' | 'unknown')[][];
  private armed = false;
  private claimed = false;
  private closed = false;
  private deadline = Infinity;
  private publicationId?: string;
  private exactBytes?: string;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(entries: readonly string[], destinations: readonly string[], private readonly guard: () => void) {
    if (!entries.length || entries.length > 3 || new Set(entries).size !== entries.length || destinations.length !== 5
      || new Set(destinations).size !== 5 || entries.some(entry => destinations.includes(entry))) throw new Error('Publication plan needs separate exact entry and five-destination rosters');
    this.entries = Object.freeze([...entries]); this.destinations = Object.freeze([...destinations]);
    // Same independent uniform selection as ordinary discoverRoute, made once before the offer.
    this.draws = Object.freeze(Array.from({ length: 3 }, () => Object.freeze(destinations.map(() => entries[randomInt(entries.length)]))));
    this.state = Array.from({ length: 3 }, () => destinations.map(() => 'unused'));
    this.check();
  }
  check(publicationId = this.publicationId): void {
    if (this.closed || performance.now() >= this.deadline) throw new Error('Publication dispatch plan ended');
    this.guard();
    if (this.publicationId !== undefined && publicationId !== this.publicationId) throw new Error('Publication dispatch subject changed');
  }
  vector(): PublicationSourceUnits[] {
    this.check(); const units = new Map<string, number>(this.destinations.map(endpoint => [endpoint, 6]));
    for (const phase of this.draws) for (const endpoint of phase) units.set(endpoint, (units.get(endpoint) ?? 0) + 3);
    return [...units].map(([endpoint, units]) => ({ endpoint, units }));
  }
  arm(): void { this.check(); if (this.armed || this.claimed) throw new Error('Publication plan already armed'); this.armed = true; }
  claim(): void {
    this.check(); if (!this.armed || this.claimed) throw new Error('Publication plan is not admitted');
    this.claimed = true; this.deadline = performance.now() + 10_000;
    this.timer = setTimeout(() => this.close(), 10_000);
  }
  bind(publicationId: string, bytes: string, destinations: readonly string[]): void {
    this.check();
    if (!this.claimed || this.publicationId !== undefined || JSON.stringify(destinations) !== JSON.stringify(this.destinations)) throw new Error('Publication plan binding changed');
    const operation = parseLeasedIndexOperationV1(bytes);
    if (operation.kind !== 'leased-discovery-index' || operation.publicationId !== publicationId || operation.leaseSequence !== 0 || operation.semanticRevision !== 0) throw new Error('Publication plan requires the original fresh signed subject');
    this.publicationId = publicationId; this.exactBytes = bytes;
  }
  begin(kind: Kind, destination: string, entries: readonly string[], subject: string): PublicationDispatchStep {
    this.check(subject);
    if (!this.claimed || !this.publicationId || JSON.stringify(entries) !== JSON.stringify(this.entries)) throw new Error('Publication plan is not bound to this route');
    const index = this.destinations.indexOf(destination);
    if (index < 0) throw new Error('Unplanned publication destination');
    const phase = this.state.findIndex(rows => rows[index] === 'unused');
    if (phase < 0 || (phase === 1 ? kind !== 'submit' : kind !== 'lookup')
      || (phase > 0 && this.state[phase - 1].some(value => value !== 'complete'))) throw new Error('Unplanned publication phase or extra dispatch');
    this.state[phase][index] = 'open';
    const entry = this.draws[phase][index];
    let entryContacts = 0, indirectContacts = 0, data = 0, submitted = false;
    const check = (actualEntry = entry, actualDestination = destination) => {
      this.check(subject);
      if (this.state[phase][index] !== 'open' || actualEntry !== entry || actualDestination !== destination) throw new Error('Publication frozen route changed');
    };
    return Object.freeze({ entry,
      contact: (kind: 'entry' | 'indirect', actualEntry: string, actualDestination: string) => {
        check(actualEntry, actualDestination);
        if (kind === 'entry' ? ++entryContacts > 1 : ++indirectContacts > 1) throw new Error('Unplanned contact fallback');
      },
      data: (raw: string, actualEntry: string, actualDestination: string) => {
        check(actualEntry, actualDestination); if (++data !== 1) throw new Error('Unplanned policy or extra DATA dispatch');
        const frame = JSON.parse(raw);
        if (phase === 1 ? frame.type !== LEASED_INDEX_OPERATION_FRAME_TYPE || frame.operationBytes !== this.exactBytes
          : frame.type !== LEASED_INDEX_LOOKUP_FRAME_TYPE || frame.request?.publicationId !== subject || frame.request?.generationId !== undefined) throw new Error('Publication DATA subject changed');
      },
      submitted: () => { check(); if (data !== 1 || submitted) throw new Error('Unplanned publication submit'); submitted = true; },
      complete: (value: any) => {
        check(); if (!submitted) throw new Error('Publication result without actual dispatch');
        if (phase === 0 && value !== null) throw new Error('Publication initial lookup was not absent');
        if (phase === 1 && (value?.status !== 'ok' || value?.ref !== subject)) throw new Error('Publication exact submit was not accepted');
        if (phase === 2 && value !== this.exactBytes) throw new Error('Publication exact readback mismatch');
        this.state[phase][index] = 'complete';
      },
      fail: () => { if (this.state[phase][index] === 'open') this.state[phase][index] = 'unknown'; },
    });
  }
  snapshot() {
    const values = this.state.flat();
    return { armed: this.armed, claimed: this.claimed, closed: this.closed, requested: 15,
      begun: values.filter(value => value !== 'unused').length, completed: values.filter(value => value === 'complete').length,
      unknown: values.filter(value => value === 'unknown' || value === 'open').length,
      unused: values.filter(value => value === 'unused').length, complete: values.every(value => value === 'complete') };
  }
  close(): void { if (this.timer) clearTimeout(this.timer); this.closed = true; if (!this.signal.aborted) this.controller.abort(new Error('Publication dispatch plan ended')); }
}

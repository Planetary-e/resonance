import { setTimeout as wait } from 'node:timers/promises';
import type { PrivateRouteCandidateV1 } from '@resonance/core';
import type { discoverRelayContactV1 } from './relay-discovery-client.js';

export interface PrivateContact {
  entryChallenge?: { createdAt: number; expiresAt: number };
  candidate: PrivateRouteCandidateV1;
  key: NonNullable<Awaited<ReturnType<typeof discoverRelayContactV1>>['transportKey']>;
}

type ReadEntry = (endpoint: string, signal: AbortSignal) => Promise<PrivateContact>;
interface EntryGroup {
  controller: AbortController;
  members: number;
  arrivals: Promise<void>[];
  firstDispatch?: number;
  contact?: Promise<{ value: PrivateContact; receivedAt: number }>;
}

export interface EntryContactTicket {
  endpoint: string;
  read: (discover: ReadEntry, signal: AbortSignal) => Promise<PrivateContact>;
  release: () => void;
}

/** One synchronous launch of independent requests for one exact publication operation. */
export class PublicationEntryFanout {
  private readonly groups = new Map<string, EntryGroup>();
  private readonly remaining: Map<string, string>;
  private open = true;

  constructor(private readonly owner: string, private readonly binding: string, fronts: readonly { relayUrl: string; relayId: string }[]) {
    this.remaining = new Map(fronts.map(front => [front.relayUrl, front.relayId]));
    if (this.remaining.size > 5 || this.remaining.size < 2) this.seal();
    queueMicrotask(() => this.seal());
  }

  private seal(): void {
    this.open = false;
    this.remaining.clear();
    this.groups.clear();
  }

  register(owner: string, binding: string, front: string, relayId: string, endpoint: string, lifetime: AbortSignal): EntryContactTicket | undefined {
    if (!this.open || this.owner !== owner || this.binding !== binding || this.remaining.get(front) !== relayId || lifetime.aborted) return;
    this.remaining.delete(front);
    const group: EntryGroup = this.groups.get(endpoint) ?? { controller: new AbortController(), members: 0, arrivals: [] };
    this.groups.set(endpoint, group);
    group.members++;
    let arrive!: () => void;
    group.arrivals.push(new Promise<void>(resolve => { arrive = resolve; }));
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      arrive(); // A cancelled or unscheduled member cannot hold its peers.
      lifetime.removeEventListener('abort', release);
      if (--group.members === 0) group.controller.abort();
    };
    lifetime.addEventListener('abort', release, { once: true });
    let taken = false;
    return { endpoint, release, read: async (discover, signal) => {
      signal.throwIfAborted();
      lifetime.throwIfAborted();
      if (taken || released) throw new Error('Fresh entry contact ticket already used');
      taken = true;
      this.seal(); // No member can be added during or after the physical challenge.
      const live = AbortSignal.any([signal, lifetime]);
      const dispatchTime = performance.now();
      group.firstDispatch ??= dispatchTime;
      arrive();
      // The physical challenge starts AFTER all receivers entered their independently
      // jittered dispatches (or cancelled). No receiver can consume a pre-dispatch proof.
      group.contact ??= Promise.all(group.arrivals).then(async () => {
        group.controller.signal.throwIfAborted();
        const value = await discover(endpoint, group.controller.signal);
        return { value, receivedAt: performance.now() };
      });
      let cancel!: () => void;
      const aborted = new Promise<never>((_, reject) => {
        cancel = () => { release(); reject(live.reason); };
        live.addEventListener('abort', cancel, { once: true });
      });
      try {
        live.throwIfAborted();
        const contact = await Promise.race([group.contact, aborted]);
        // The shared result must not release all downstream requests in a burst.
        const downstreamRelease = contact.receivedAt + dispatchTime - group.firstDispatch;
        const remaining = Math.ceil(downstreamRelease - performance.now());
        if (remaining > 0) await wait(remaining, undefined, { signal: live });
        live.throwIfAborted();
        return contact.value;
      } finally { live.removeEventListener('abort', cancel); release(); }
    } };
  }
}

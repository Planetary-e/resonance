import type { LocalStore } from './store.js';
import type { RelayClient } from './relay-client.js';

export interface RelationshipDispatch {
  signal: AbortSignal;
  /** Synchronously persist uncertainty immediately before each socket handoff. */
  beforeSend(): void;
}

type Deposit = RelayClient['depositRelationshipMailboxEnvelope'];
const guarded = new WeakSet<Deposit>();

// An opaque adapter may write before returning, ignore extra arguments, or
// lose a receipt. Only the built-in writers can defer accounting to the socket.
export function guardedDeposit(deposit: Deposit): Deposit {
  guarded.add(deposit);
  return deposit;
}

export function guardsDispatch(deposit: Deposit): boolean {
  return guarded.has(deposit);
}

// Managers sharing a store must also share cancellation. Closing the store
// fences every outstanding send before another process can open its snapshot.
const attempts = new WeakMap<LocalStore, Map<string, Set<AbortController>>>();

export function trackAttempt(store: LocalStore, messageId: string) {
  const active = attempts.get(store) ?? new Map<string, Set<AbortController>>();
  attempts.set(store, active);
  const controller = new AbortController();
  const group = active.get(messageId) ?? new Set<AbortController>();
  group.add(controller);
  active.set(messageId, group);
  return {
    signal: controller.signal,
    release() {
      group.delete(controller);
      if (!group.size) active.delete(messageId);
    },
  };
}

export function cancelAttempts(store: LocalStore, messageId?: string) {
  const active = attempts.get(store);
  if (!active) return;
  for (const [id, group] of active) {
    if (messageId !== undefined && messageId !== id) continue;
    for (const attempt of group) attempt.abort(new Error(messageId ? 'Disclosure cancelled' : 'Store closed'));
  }
}

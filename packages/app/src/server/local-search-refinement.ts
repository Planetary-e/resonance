import { randomBytes } from 'node:crypto';
import { assertEmbeddingText, decodeBase64, getSharedProjectionMatrix, hammingSimilarity,
  hashEmbedding, isLeasedIndexActiveV1, type EmbeddingEngine, type ItemType, type LeasedIndexV1 } from '@resonance/core';
import { onSessionTokenChange } from './local-session-auth.js';

const LIFETIME_MS = 120_000;

// Keep each score paired with its exact signed generation through filtering and truncation.
export function rankSearchHits(hash: Uint8Array, indexes: readonly LeasedIndexV1[]) {
  return indexes.map(index => ({
    index, similarity: hammingSimilarity(hash, decodeBase64(index.fingerprint.value)),
  })).filter(hit => hit.similarity >= 0.65)
    .sort((a, b) => b.similarity - a.similarity || a.index.publicationId.localeCompare(b.index.publicationId))
    .slice(0, 10);
}

interface Snapshot {
  handle: string;
  type: ItemType;
  indexes: LeasedIndexV1[];
  expiresAt: number;
  deadline: number;
  busy: boolean;
  controller: AbortController;
  dispose(): void;
}

/** One slot per unlocked desktop. No relay, outbox, original or interaction cache access. */
export class LocalSearchRefinement {
  private current?: Snapshot;

  open(type: ItemType, indexes: LeasedIndexV1[]) {
    if (this.current) this.cancel(this.current.handle);
    const handle = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + LIFETIME_MS;
    const controller = new AbortController();
    const invalidate = () => this.cancel(handle);
    const unsubscribe = onSessionTokenChange(invalidate);
    const timer = setTimeout(invalidate, LIFETIME_MS).unref();
    this.current = {
      handle, type, indexes, expiresAt, deadline: performance.now() + LIFETIME_MS, busy: false, controller,
      dispose() { clearTimeout(timer); unsubscribe(); controller.abort(); },
    };
    return { handle, expiresAt };
  }

  cancel(handle: string): boolean {
    const snapshot = this.current;
    if (!snapshot || snapshot.handle !== handle) return false;
    this.current = undefined;
    snapshot.dispose();
    return true;
  }

  async refine(handle: string, clarification: string, engine: Pick<EmbeddingEngine, 'embedForMatching'>,
    withdrawn: (id: string) => boolean, signal: AbortSignal) {
    const snapshot = this.current;
    if (!snapshot || snapshot.handle !== handle || snapshot.busy) return;
    const expired = () => Date.now() >= snapshot.expiresAt || performance.now() >= snapshot.deadline;
    // Reserve the only attempt before yielding, including failed inference.
    snapshot.busy = true;
    const lifetime = AbortSignal.any([signal, snapshot.controller.signal]);
    try {
      if (expired()) return;
      assertEmbeddingText(clarification);
      const vector = await engine.embedForMatching(clarification, snapshot.type, 'search_document', { signal: lifetime });
      if (lifetime.aborted || expired()) return;
      const hash = hashEmbedding(vector, getSharedProjectionMatrix());
      const active = snapshot.indexes.filter(index => !withdrawn(index.publicationId) && isLeasedIndexActiveV1(index, Date.now()));
      const ids = rankSearchHits(hash, active).map(hit => hit.index.publicationId);
      if (expired()) return;
      return { publicationIds: [...new Set(ids)], remoteFreshness: 'unknown', requiresAuthorizedCheck: true };
    } catch (error) {
      if (!lifetime.aborted) throw error;
    } finally {
      this.cancel(handle);
    }
  }
}

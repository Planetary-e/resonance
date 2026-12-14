import type { RelationshipDispatch } from './relationship-dispatch.js';
import type { ChannelOperationV2 } from '@resonance/core';
import { PRIVATE_OPERATION_DEADLINE_MS, PrivateOperationError } from './private-operation.js';

/** Structural subset of #13's authenticated ICE channel. Only return an already
 * opted-in link. A socket write or an unauthenticated reply is not delivery. */
export interface PairwiseDirectTransportV2 {
  /** Resolve only on the peer's authenticated post-commit ACK for this message ID. */
  send(operation: ChannelOperationV2): Promise<void>;
  stop(): void;
}

export interface PairwiseTransportQuality {
  lastMode: 'direct' | 'relay-bridged' | null;
  directAttempts: number;
  directFailures: number;
  lastDirectRttMs: number | null;
  lastRelayRttMs: number | null;
  relayFailures: number;
  retryDirectInMs: number;
}

// Leave most of the existing budget for the mailbox. Probe again only on user traffic.
const DIRECT_TIMEOUT_MS = 2_000;
const SLOW_RECEIPT_MS = 1_000;
const COOLDOWN_MS = 30_000;

export function createPairwiseTransport(directFor?: (channelId: string) => PairwiseDirectTransportV2 | undefined) {
  type Metrics = Omit<PairwiseTransportQuality, 'retryDirectInMs'> & { retryAt: number };
  const quality = new Map<string, Metrics>();

  async function deliver(
    operation: ChannelOperationV2,
    relay: (deadline: number) => Promise<unknown>,
    dispatch?: RelationshipDispatch,
  ): Promise<void> {
    const { channelId } = operation;
    const start = performance.now();
    // Bound a single attempt by both the transport budget and the signed
    // wall-clock expiry. A clock step forward can shorten either route.
    const remaining = operation.expiresAt - Date.now();
    if (remaining <= 0) throw new Error('Pairwise operation expired');
    const deadline = start + Math.min(PRIVATE_OPERATION_DEADLINE_MS, remaining);
    const metrics: Metrics = quality.get(channelId) ?? {
      lastMode: null, directAttempts: 0, directFailures: 0, lastDirectRttMs: null,
      lastRelayRttMs: null, relayFailures: 0, retryAt: 0,
    };
    quality.set(channelId, metrics);
    const link = start >= metrics.retryAt ? directFor?.(channelId) : undefined;
    if (link) {
      dispatch?.beforeSend();
      metrics.directAttempts++;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cancelled = Promise.withResolvers<never>();
      let stopped = false;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        try { link.stop(); } catch { /* A failed teardown cannot prevent fallback. */ }
      };
      const abort = () => {
        cancelled.reject(dispatch!.signal.reason);
        stop();
      };
      try {
        dispatch?.signal.addEventListener('abort', abort, { once: true });
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Direct receipt timeout')), Math.min(DIRECT_TIMEOUT_MS, remaining));
        });
        if (Date.now() >= operation.expiresAt || performance.now() >= deadline) throw new Error('Pairwise operation expired');
        await Promise.race([link.send(Object.freeze({ ...operation })), timeout, cancelled.promise]);
        const elapsed = performance.now() - start;
        if (elapsed >= DIRECT_TIMEOUT_MS) throw new Error('Late direct receipt');
        metrics.lastDirectRttMs = elapsed;
        if (elapsed >= SLOW_RECEIPT_MS) metrics.retryAt = performance.now() + COOLDOWN_MS;
        metrics.lastMode = 'direct';
        return;
      } catch {
        // Stop the failed path before handing the pending operation to the relay.
        stop();
        metrics.directFailures++;
        metrics.retryAt = performance.now() + COOLDOWN_MS;
      } finally {
        dispatch?.signal.removeEventListener('abort', abort);
        clearTimeout(timer);
      }
    }

    const relayStart = performance.now();
    try {
      if (Date.now() >= operation.expiresAt) throw new Error('Pairwise operation expired');
      if (relayStart >= deadline) throw new Error('Pairwise delivery deadline exceeded');
      dispatch?.signal.throwIfAborted();
      await relay(deadline);
      if (performance.now() >= deadline) throw new Error('Pairwise delivery deadline exceeded');
      metrics.lastRelayRttMs = performance.now() - relayStart;
      metrics.lastMode = 'relay-bridged';
    } catch (error) {
      metrics.relayFailures++;
      // The peer might have committed before the receipt was lost. A subsequent
      // pre-dispatch failure at the relay cannot establish non-delivery.
      if (link && !(error instanceof PrivateOperationError && error.outcome === 'unknown')) {
        const code = error instanceof PrivateOperationError ? error.code : 'PRIVATE_OPERATION_FAILED';
        throw new PrivateOperationError(code, 'unknown', error instanceof Error ? error : new Error('Relay failed'));
      }
      throw error;
    }
  }

  return {
    deliver,
    getQuality(channelId: string): PairwiseTransportQuality | null {
      const current = quality.get(channelId);
      if (!current) return null;
      const { retryAt, ...metrics } = current;
      return { ...metrics, retryDirectInMs: Math.max(0, retryAt - performance.now()) };
    },
  };
}

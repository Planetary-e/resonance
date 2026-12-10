/** Volatile scheduling state only. The placement tracker owns durable pending work. */
export class ReplicaPeerBackoff {
  private failures = new Map<string, { count: number; until: number }>();

  ready(peer: string): boolean {
    return (this.failures.get(peer)?.until ?? 0) <= Date.now();
  }

  prune(connected: ReadonlySet<string>): void {
    for (const [peer, failure] of this.failures) {
      if (!connected.has(peer) && failure.until <= Date.now()) this.failures.delete(peer);
    }
  }

  observe(targets: Iterable<string>, replies: readonly { responderRelayId: string; reason: string | null }[]): void {
    const reasons = new Map<string, string | null>();
    for (const { responderRelayId, reason } of replies) {
      const prior = reasons.get(responderRelayId);
      if (prior === 'rate-limited' || (prior === 'persistence-failed' && reason !== 'rate-limited')) continue;
      reasons.set(responderRelayId, reason);
    }
    for (const peer of new Set(targets)) {
      const reason = reasons.get(peer);
      // Concurrent mailbox calls may finish after another request imposed a cooldown.
      if (!this.ready(peer) && reason !== 'rate-limited') continue;
      if (reason !== undefined && reason !== 'rate-limited' && reason !== 'persistence-failed') {
        this.failures.delete(peer);
        continue;
      }
      const count = this.failures.get(peer)?.count ?? 0;
      const window = Math.min(60_000, 1000 * 2 ** count);
      const cooldown = reason === 'rate-limited' ? 60_001 : 0;
      this.failures.set(peer, { count: Math.min(count + 1, 7),
        until: Date.now() + cooldown + Math.ceil(window * (0.5 + Math.random() / 2)) });
    }
  }
}

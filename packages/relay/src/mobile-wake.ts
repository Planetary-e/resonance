import { request } from 'node:https';
import type { Socket } from 'node:net';
import { WAKE_LIFETIME_MS, type MailboxRequest, type PublicationRecord } from '@resonance/core';

export type WakeSender = (ticket: string, signal: AbortSignal) => Promise<void>;

export function gatewaySender(config: unknown, observe?: (socket: Socket) => void): WakeSender {
  const { endpoint, bearer } = (config ?? {}) as Record<string, unknown>;
  if (typeof endpoint !== 'string' || typeof bearer !== 'string' || !/^[\w-]{32,128}$/.test(bearer)) {
    throw new Error('Invalid mobile gateway configuration');
  }
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('A fixed HTTPS mobile gateway is required');
  }
  return (ticket, signal) => new Promise<void>((resolve, reject) => {
    const req = request(url, {
      method: 'POST', signal, agent: false, maxHeaderSize: 4096,
      headers: { authorization: 'Bearer ' + bearer, 'content-type': 'text/plain' },
    }, response => {
      // Ignore the response body and never follow a redirect with credentials.
      response.destroy();
      resolve();
    });
    if (observe) req.once('socket', observe);
    req.once('error', reject);
    req.end(ticket);
  });
}

interface Watch {
  timestamp: number;
  expires: number;
  ticket?: string;
}

// One volatile watch per publication mailbox. A signed fetch without a
// ticket cancels it. Retain the timestamp through the replay window even
// after cancellation or consumption. This never grants access to a mailbox.
export class MobileWakes {
  private watches = new Map<string, Watch>();
  private active = new Set<AbortController>();
  private windowStart = 0;
  private sends = 0;

  constructor(private send: WakeSender, private authWindowMs: number,
    private allow?: (bytes: number) => boolean) {}

  register(request: MailboxRequest, record: PublicationRecord, now: number) {
    const {publicationId, timestamp, wakeTicket} = request;
    if (request.action !== 'fetch' || record.groupId !== 'public' || record.sequence !== 0
      || record.publicationId !== publicationId || record.mailbox.id !== request.mailboxId
      || record.createdAt > now || record.expiresAt <= now
      || Math.abs(now - timestamp) > this.authWindowMs) return;
    const previous = this.watches.get(publicationId);
    if (previous && timestamp <= previous.timestamp) return;
    if (!wakeTicket && !previous) return;
    if (this.watches.size >= 1024 && !previous) {
      this.prune(now);
      if (this.watches.size >= 1024) return;
    }
    const expires = Math.min(record.expiresAt, timestamp + WAKE_LIFETIME_MS);
    this.watches.set(publicationId, {timestamp, expires, ticket: wakeTicket});
  }

  prune(now: number) {
    for (const [id, watch] of this.watches) {
      if (watch.expires <= now) watch.ticket = undefined;
      if (!watch.ticket && watch.timestamp + this.authWindowMs < now) this.watches.delete(id);
    }
  }

  cancel(publicationId: string) { this.watches.delete(publicationId); }

  notify(publicationId: string, now: number) {
    const watch = this.watches.get(publicationId);
    if (!watch?.ticket || now >= watch.expires || this.active.size >= 4) return;
    if (now - this.windowStart >= 60_000) { this.windowStart = now; this.sends = 0; }
    if (this.sends >= 30) return;
    const ticket = watch.ticket;
    watch.ticket = undefined;
    this.sends++;
    const controller = new AbortController();
    this.active.add(controller);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    // No gateway I/O or errors on the commit path.
    void Promise.resolve().then(() => {
      if (!signal.aborted && this.allow?.(ticket.length) !== false) return this.send(ticket, signal);
    }).catch(() => {}).finally(() => this.active.delete(controller));
  }

  clear() {
    this.watches.clear();
    for (const controller of this.active) controller.abort();
  }
}

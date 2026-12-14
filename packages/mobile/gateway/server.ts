import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { openWakeTicket, type PushAddress } from '@resonance/core';

// Deploy separately from the relays behind an HTTPS reverse proxy. No
// subscriber database. Never return device or provider status to the relay.
export function wakeGateway(key: CryptoKey, bearer: string, send: (address: PushAddress) => Promise<void>) {
  if (!/^[\w-]{32,128}$/.test(bearer)) throw new Error('Invalid gateway credential');
  const auth = Buffer.from('Bearer ' + bearer);
  const seen = new Map<string, number>();
  let active = 0;
  let windowStart = 0;
  let attempts = 0;

  async function deliver(ticket: string) {
    const now = Date.now();
    const id = createHash('sha256').update(ticket).digest('hex');
    if (seen.has(id)) return;
    const {provider, token, expiresAt} = await openWakeTicket(key, ticket, now);
    if (seen.size >= 4096) {
      for (const [hash, end] of seen) if (end <= now) seen.delete(hash);
    }
    if (seen.has(id) || seen.size >= 4096 || expiresAt <= Date.now()) return;
    seen.set(id, expiresAt);
    await send({provider, token});
  }

  const server = createServer({requestTimeout:5000, headersTimeout:5000, maxHeaderSize:4096}, async (req, res) => {
    const supplied = Buffer.from(req.headers.authorization ?? '');
    if (req.method !== 'POST' || req.url !== '/wake' || auth.length !== supplied.length || !timingSafeEqual(auth, supplied)) {
      res.writeHead(404, {connection:'close'}).end();
      return;
    }
    if (Date.now() - windowStart >= 60_000) { windowStart = Date.now(); attempts = 0; }
    if (active >= 8 || attempts++ >= 60) { res.writeHead(429, {connection:'close'}).end(); return; }
    active++;
    try {
      let ticket = '';
      for await (const chunk of req) {
        if (ticket.length + chunk.length > 1500) { res.writeHead(413, {connection:'close'}).end(); return; }
        ticket += chunk.toString('latin1');
      }
      res.writeHead(202).end();
      await deliver(ticket);
    } catch { /* No request bodies, tokens, or provider errors in logs. */ }
    finally { active--; }
  });
  server.maxConnections = 32;
  server.setTimeout(5000);
  return server;
}

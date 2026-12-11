export { bridgeOrigin } from '../../core/src/bridge-discovery';
import { ticketSponsor, bridgePin, bridgeOrigin, bridgeEndpoint, bridgeHints, readBridgeCatalog, type BridgeCatalog, type BridgeHint } from '../../core/src/bridge-discovery';
import { createPrivateRequestV1, serializePrivateRequestLayerV1, parsePrivateResponseV1, openPrivateResponseV1 } from '../../core/src/private-envelope';
import { parseMessage, verifyMessage } from '../../core/src/protocol';
import type { Post } from './exchange';

// Keep only the most recent signed directory in memory. A failed transfer
// immediately invalidates it. Application relaunch always challenges the peer.
let recent: {seed: string; endpoint: string; catalog: BridgeCatalog; ticket?: string; until: number} | undefined;

function request(endpoint: string, raw: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(endpoint);
    const timer = setTimeout(() => finish(), timeoutMs);
    function finish(reply?: string) {
      clearTimeout(timer);
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      ws.close();
      if (reply === undefined) reject(new Error('Bridge is unavailable'));
      else resolve(reply);
    }
    ws.onopen = () => { try { ws.send(raw); } catch { finish(); } };
    ws.onmessage = e => finish(typeof e.data === 'string' && e.data.length <= 524288 ? e.data : undefined);
    ws.onerror = ws.onclose = () => finish();
  });
}

export async function exchangeThroughBridge(post: Post, save: (p: Post) => void, frame: unknown, destination = post.bridgeTarget, deadline = Date.now() + 18000) {
  const seed = bridgeOrigin(post.relay)!;
  const community = post.relay;
  const cacheKey = 'resonance-bridge-contacts-v1:' + community;
  const hints = new Map<string, BridgeHint>([[seed, {endpoint:seed, relayId:bridgePin(post.relay)}]]);
  // Build-time introductions apply only to the community bundled with this app.
  if (import.meta.env?.VITE_PILOT_RELAY && new URL(import.meta.env.VITE_PILOT_RELAY).href === post.relay) {
    for (const value of (import.meta.env?.VITE_PILOT_BRIDGE_SEEDS || '').split(',').slice(0, 7)) {
      if (value.trim()) { const endpoint = bridgeEndpoint(value.trim()); if (!hints.has(endpoint)) hints.set(endpoint, {endpoint}); }
    }
  }
  function remember(hint: BridgeHint) {
    const endpoint = bridgeEndpoint(hint.endpoint);
    const old = hints.get(endpoint);
    if (!hint.relayId || (old?.relayId && old.relayId !== hint.relayId) || (!old && hints.size >= 16)) return;
    hints.set(endpoint, {endpoint, relayId:hint.relayId});
  }
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    if (Array.isArray(saved)) saved.slice(0, 16).forEach(remember);
  } catch { /* The configured introduction also works without a cache. */ }

  if (recent?.seed === community && hints.has(recent.endpoint)) {
    const order = [...hints.values()].sort((a,b) => Number(b.endpoint === recent?.endpoint) - Number(a.endpoint === recent?.endpoint));
    hints.clear();
    for (const hint of order) hints.set(hint.endpoint, hint);
  }
  let lastError: unknown;
  const end = deadline;
  for (const hint of hints.values()) {
    if (end <= Date.now()) break;
    const cached = recent;
    const reusable = cached?.seed === community && cached.endpoint === hint.endpoint && cached.until > Date.now();
    try {
      const c = reusable ? cached.catalog : await readBridgeCatalog(hint, (url, raw) => request(url, raw, Math.min(2200, end - Date.now())));
      for (const peer of bridgeHints(c.peers)) remember(peer);
      try { localStorage.setItem(cacheKey, JSON.stringify([...hints.values()])); } catch { /* Session routes still work. */ }
      const target = destination ? c.targets.find(k => k.relayId === destination) : c.targets[0];
      if (!target) continue;
      if (!post.bridgeTarget) {
        destination = target.relayId;
        post.bridgeTarget = target.relayId;
        // An ambiguous write must always retry against the very same destination.
        try { save(post); } catch (error) { delete post.bridgeTarget; throw error; }
      }
      const sealed = await createPrivateRequestV1(new TextEncoder().encode(JSON.stringify(frame)), c.entry, target);
      const raw = await request(hint.endpoint, serializePrivateRequestLayerV1(sealed.request), Math.max(1, Math.min(9000, end - Date.now())));
      const bytes = await openPrivateResponseV1(parsePrivateResponseV1(raw), sealed.responsePrivateKey, sealed.request.requestId, target.relayId);
      const reply = parseMessage(new TextDecoder().decode(bytes));
      if (!verifyMessage(reply) || reply.from !== target.relayId) throw new Error('Unverified storage relay reply');
      const issued = (reply.payload as { publicRelayTicket?: string })?.publicRelayTicket;
      const ticket = reply.type === 'mailbox_response' && ticketSponsor(issued, c.entry.relayId) === reply.from
        ? issued : (cached?.seed === community && cached.endpoint === hint.endpoint ? cached.ticket : undefined);
      recent = {ticket, seed:community, endpoint:hint.endpoint, catalog:c,
        until: reusable ? cached.until : Math.min(Date.now()+30000, c.entry.expiresAt, ...c.targets.map(k=>k.expiresAt))};
      return reply;
    } catch (e) {
      if (recent?.endpoint === hint.endpoint) recent = undefined;
      if (reusable) {
        // A storage restart rotates its encryption key. Re-challenge this bridge
        // once after the other candidates, even when it is the sole live route.
        hints.delete(hint.endpoint);
        hints.set(hint.endpoint, hint);
      }
      lastError = e;
    }
  }
  throw lastError ?? new Error('Waiting for a bridge to your storage relay.');
}

export function recentBridgeInvitation(community: string, volunteer = false) {
  if (!recent || recent.seed !== community || recent.until <= Date.now()) return;
  return recent.endpoint + '#bridges=' + recent.catalog.entry.relayId +
    (volunteer && recent.ticket ? '&join=' + encodeURIComponent(recent.ticket) : '');
}

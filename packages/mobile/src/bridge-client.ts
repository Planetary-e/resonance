export { bridgeOrigin } from '../../core/src/bridge-discovery';
import { ticketSponsor, bridgePin, bridgeOrigin, bridgeEndpoint, bridgeHints, readBridgeCatalog, type BridgeCatalog, type BridgeHint } from '../../core/src/bridge-discovery';
import { createPrivateRequestV1, serializePrivateRequestLayerV1, parsePrivateResponseV1, openPrivateResponseV1 } from '../../core/src/private-envelope';
import { parseMessage, verifyMessage } from '../../core/src/protocol';
import type { Post } from './exchange';
import { initialBridge, newBridgeSeed, orderBridgeHints } from './bridge-rotation';

export class BridgeStateError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Could not save the bridge selection', { cause });
  }
}

// Keep only the most recent signed directory in memory. A failed transfer
// immediately invalidates it. Application relaunch always challenges the peer.
let recent: {seed: string; endpoint: string; catalog: BridgeCatalog; defaultTarget: string; ticket?: string; until: number} | undefined;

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
    if (typeof hint.relayId !== 'string' || !hint.relayId || (old?.relayId && old.relayId !== hint.relayId) || (!old && hints.size >= 16)) return;
    hints.set(endpoint, {endpoint, relayId:hint.relayId});
  }
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    if (Array.isArray(saved)) saved.slice(0, 16).forEach(remember);
  } catch { /* The configured introduction also works without a cache. */ }

  // Cold invitations still go first. A warm directory supplies candidates,
  // not a shared preference inherited from the last successful post.
  const day = Math.floor(Date.now() / 86400000);
  const introduction = recent?.seed === community && recent.until > Date.now() ? recent : undefined;
  const peers = introduction ? bridgeHints(introduction.catalog.peers.filter(p => p.expiresAt > Date.now())) : [];
  for (const peer of peers) remember(peer);
  const selectionSeed = post.bridgeRotation?.seed ?? newBridgeSeed();
  if (post.bridgeRotation || introduction) {
    const order = [...hints.values()];
    if (post.bridgeRotation) orderBridgeHints(order, post.bridgeRotation, day);
    else if (introduction) {
      // Only draw from current signed contacts that survived the endpoint
      // pins and contact cap. Cached hints alone are fallback routes.
      const eligible = peers.filter(p => hints.get(p.endpoint)?.relayId === p.relayId);
      const first = initialBridge(eligible, selectionSeed, day);
      const selected = eligible.find(p => p.relayId === first);
      const priority = (hint: BridgeHint) => hint.endpoint === selected?.endpoint ? 0
        : hint.endpoint === introduction.endpoint ? 1 : 2;
      order.sort((a, b) => priority(a) - priority(b));
    }
    hints.clear();
    for (const hint of order) hints.set(hint.endpoint, hint);
  }
  let lastError: unknown;
  const end = deadline;
  for (const hint of hints.values()) {
    if (end <= Date.now()) break;
    const cached = recent;
    const reusable = cached?.seed === community && cached.endpoint === hint.endpoint && cached.until > Date.now()
      && (!hint.relayId || cached.catalog.entry.relayId === hint.relayId);
    let reply: ReturnType<typeof parseMessage>;
    let relayId: string;
    try {
      const c = reusable ? cached.catalog : await readBridgeCatalog(hint, (url, raw) => request(url, raw, Math.min(2200, end - Date.now())));
      for (const peer of bridgeHints(c.peers)) remember(peer);
      // The public contact cache must not encode the post's private preference.
      try {
        const contacts = [...hints.values()].sort((a, b) => a.endpoint.localeCompare(b.endpoint));
        localStorage.setItem(cacheKey, JSON.stringify(contacts));
      } catch { /* Session routes still work. */ }
      // A different bridge may list unrelated storage first. Try the original
      // default through the elected entry, then fall back to the introduction.
      const preferred = destination ?? introduction?.defaultTarget;
      const target = preferred ? c.targets.find(k => k.relayId === preferred) : c.targets[0];
      if (!target) continue;
      if (!post.bridgeTarget) {
        destination = target.relayId;
        post.bridgeTarget = target.relayId;
        // An ambiguous write must always retry against the very same destination.
        try { save(post); } catch (error) { delete post.bridgeTarget; throw new BridgeStateError(error); }
      }
      const sealed = await createPrivateRequestV1(new TextEncoder().encode(JSON.stringify(frame)), c.entry, target);
      if (end <= Date.now()) break;
      const raw = await request(hint.endpoint, serializePrivateRequestLayerV1(sealed.request), Math.max(1, Math.min(9000, end - Date.now())));
      const bytes = await openPrivateResponseV1(parsePrivateResponseV1(raw), sealed.responsePrivateKey, sealed.request.requestId, target.relayId);
      reply = parseMessage(new TextDecoder().decode(bytes));
      if (!verifyMessage(reply) || reply.from !== target.relayId) throw new Error('Unverified storage relay reply');
      relayId = c.entry.relayId;
      const issued = (reply.payload as { publicRelayTicket?: string })?.publicRelayTicket;
      const ticket = reply.type === 'mailbox_response' && ticketSponsor(issued, c.entry.relayId) === reply.from
        ? issued : (cached?.seed === community && cached.endpoint === hint.endpoint && cached.catalog.entry.relayId === relayId ? cached.ticket : undefined);
      const defaultTarget = c.targets.find(k => k.relayId === introduction?.defaultTarget) ?? c.targets[0];
      recent = {ticket, seed:community, endpoint:hint.endpoint, catalog:c, defaultTarget:defaultTarget.relayId,
        until: reusable ? cached.until : Math.min(Date.now()+30000, c.entry.expiresAt, ...c.targets.map(k=>k.expiresAt))};
    } catch (e) {
      if (e instanceof BridgeStateError) throw e;
      if (recent?.endpoint === hint.endpoint) recent = undefined;
      if (reusable) {
        // A storage restart rotates its encryption key. Re-challenge this bridge
        // once after the other candidates, even when it is the sole live route.
        hints.delete(hint.endpoint);
        hints.set(hint.endpoint, hint);
      }
      lastError = e;
      continue;
    }
    // Record the actual authenticated path, including any outage fallback.
    // A vault failure must not trigger a network retry of an accepted operation.
    const previous = post.bridgeRotation;
    if (!previous || previous.relayId !== relayId || previous.day < day) {
      post.bridgeRotation = {
        seed: selectionSeed,
        day: Math.max(day, previous?.day ?? day), relayId,
      };
      try { save(post); } catch (error) { post.bridgeRotation = previous; throw new BridgeStateError(error); }
    }
    return reply;
  }
  throw lastError ?? new Error('Waiting for a bridge to your storage relay.');
}

export function recentBridgeInvitation(community: string, volunteer = false) {
  if (!recent || recent.seed !== community || recent.until <= Date.now()) return;
  return recent.endpoint + '#bridges=' + recent.catalog.entry.relayId +
    (volunteer && recent.ticket ? '&join=' + encodeURIComponent(recent.ticket) : '');
}

// The bridge directory carries public infrastructure identities only.
import { isRelayDescriptorActiveV1, type RelayDescriptorV1 } from './relay-discovery.js';
import { isRelayTransportKeyActiveV1, type RelayTransportKeyV1 } from './private-envelope.js';
import { createMessage, parseMessage, verifyMessage } from './protocol.js';

export const BRIDGE_GROUP = 'resonance-wss-bridge-v1';
export const BRIDGE_LIST = 'bridge_list_v1';
export const BRIDGE_CATALOG = 'bridge_catalog_v1';
export const BRIDGE_UPLINK = '/.well-known/resonance/bridge-uplink-v1';
export interface BridgeCatalog {
  nonce: string;
  peers: RelayDescriptorV1[];
  entry: RelayTransportKeyV1;
  targets: RelayTransportKeyV1[];
}
export type BridgeQuery = (url: string, raw: string) => Promise<string>;
export type BridgeHint = { endpoint: string; relayId?: string };

export function bridgeEndpoint(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Expected a secure bridge origin');
  }
  return url.href;
}

export async function readBridgeCatalog(hint: BridgeHint, query: BridgeQuery): Promise<BridgeCatalog> {
  const nonce = globalThis.crypto.randomUUID();
  const raw = await query(bridgeEndpoint(hint.endpoint), JSON.stringify({type: BRIDGE_LIST, nonce}));
  if (raw.length > 128 * 1024) throw new Error('Oversized bridge directory');
  const message = parseMessage(raw);
  const c = message.payload as BridgeCatalog;
  const now = Date.now();
  if (message.type !== BRIDGE_CATALOG || !verifyMessage(message) || !c || c.nonce !== nonce ||
      (hint.relayId && message.from !== hint.relayId) ||
      !isRelayTransportKeyActiveV1(c.entry, now) || c.entry.relayId !== message.from ||
      !Array.isArray(c.peers) || c.peers.length > 16 || !Array.isArray(c.targets) || c.targets.length > 32 ||
      !c.targets.every(t => isRelayTransportKeyActiveV1(t, now) && t.relayId !== message.from) ||
      !c.peers.every(p => isRelayDescriptorActiveV1(p, now) && p.reachability === 'direct' && p.supportedGroups.includes(BRIDGE_GROUP)) ||
      !c.peers.some(p => p.relayId === message.from && p.endpoints.includes(bridgeEndpoint(hint.endpoint)))) {
    throw new Error('Unverified bridge directory');
  }
  return c;
}

export function bridgeHints(peers: RelayDescriptorV1[]): BridgeHint[] {
  return peers.flatMap(peer => peer.endpoints.slice(0, 1).flatMap(endpoint => {
    try { return [{endpoint: bridgeEndpoint(endpoint), relayId: peer.relayId}]; }
    catch { return []; }
  })).slice(0, 16);
}

export function bridgeOrigin(relay: string): string | undefined {
  if (!relay.includes('#bridges')) return;
  const url = new URL(relay);
  if (url.hash !== '#bridges' && !bridgePin(relay)) return;
  url.hash = '';
  return bridgeEndpoint(url.href);
}

export function bridgePin(relay: string): string | undefined {
  return /^#bridges=(did:key:z[1-9A-HJ-NP-Za-km-z]{40,60})(?:&join=[^&]{1,2048})?$/.exec(new URL(relay).hash)?.[1];
}

const INVITE_TTL = 7 * 86400000;
export function publicRelayTicket(bridge: string, identity: Parameters<typeof createMessage>[2]) {
  return JSON.stringify(createMessage('public_replica_invitation_v1', {bridge, group:'public'}, identity));
}
export function ticketSponsor(raw: unknown, bridge: string, now = Date.now()): string | undefined {
  if (typeof raw !== 'string' || raw.length > 1024) return;
  try {
    const m = parseMessage(raw);
    const p = m.payload as { bridge?: string; group?: string };
    if (m.type === 'public_replica_invitation_v1' && p?.bridge === bridge && p.group === 'public'
      && m.timestamp <= now + 30000 && now - m.timestamp < INVITE_TTL && verifyMessage(m)) return m.from;
  } catch { /* Invalid invites confer no placement permission. */ }
}
export function bridgeTicket(url: string) {
  return new URLSearchParams(new URL(url).hash.slice(1)).get('join') ?? undefined;
}

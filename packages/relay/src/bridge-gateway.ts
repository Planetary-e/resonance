import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import WebSocket from 'ws';
import {
  ticketSponsor, parseMessage, verifyMessage, isRelayTransportKeyActiveV1, parsePrivateResponseV1,
  serializeRelayPrivateForwardV1, type RelayPrivateForwardV1, type RelayTransportKeyV1,
} from '@resonance/core';

export interface BridgePolicy {
  targetIds: string[];
  peerIds?: string[];
  directoryKey?: string;
}

export function bridgeAnnouncement(key: string, linkId: string, from: string, to: string) {
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update(JSON.stringify(['resonance:bridge-directory:v1', linkId, from, to])).digest('hex');
}

export function matchesBridgeAnnouncement(expected: string, proof: unknown) {
  return typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof) &&
    timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(expected, 'hex'));
}

export function bridgePolicy(value: unknown): BridgePolicy {
  if (!value || typeof value !== 'object') throw new Error('Invalid bridge enrollment');
  const policy = value as Record<string, unknown>;
  function ids(list: unknown): string[] {
    if (!Array.isArray(list) || list.length > 32 || !list.every(id =>
      typeof id === 'string' && /^did:key:z[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(id))) {
      throw new Error('Expected up to 32 enrolled relay identities');
    }
    return [...new Set(list)];
  }
  const key = policy.directoryKey;
  if (key !== undefined && (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))) {
    throw new Error('Invalid bridge directory enrollment key');
  }
  return {targetIds: ids(policy.targetIds), peerIds: ids(policy.peerIds ?? []), directoryKey: key};
}

interface ConnectedTarget {
  delegated: boolean;
  family: string;
  notify: boolean;
  ready: boolean;
  ws: WebSocket;
  key: RelayTransportKeyV1;
  waiting: Map<string, (reply?: string) => void>;
}

// Each connection proves possession of an explicitly admitted storage identity.
// A circuit can only carry a private Resonance forward for that same identity.
export class BridgeGateway {
  private readonly targets = new Map<string, ConnectedTarget>();
  constructor(private readonly allowed: ReadonlySet<string>, private readonly registered?: (id: string) => void) {}
  invited(id: string) { return this.targets.get(id)?.delegated === true; }
  canHost(id: string, controller: string) {
    const t = this.targets.get(id);
    return !!t?.delegated && t.family === (this.targets.get(controller)?.family ?? controller);
  }
  confirmPublicCopy(id: string) {
    const target = this.targets.get(id);
    if (target?.delegated) target.ready = true;
  }
  keys() {
    return [...this.targets.values()].filter(t => !t.delegated || t.ready).map(t => t.key).filter(k => k.expiresAt > Date.now())
      .sort((a,b) => a.relayId.localeCompare(b.relayId));
  }
  has(id: string) { const t = this.targets.get(id); return !!t && (!t.delegated || t.ready); }
  accept(ws: WebSocket, ownId: string) {
    const nonce = randomUUID();
    let target: ConnectedTarget | undefined;
    let timer = setTimeout(() => ws.terminate(), 5000);
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(timer);
      if (!target) return;
      if (this.targets.get(target.key.relayId) === target) this.targets.delete(target.key.relayId);
      for (const finish of target.waiting.values()) finish();
    });
    ws.on('message', (data, binary) => {
      try {
        if (binary) throw new Error();
        const raw = data.toString();
        if (target) {
          const reply = parsePrivateResponseV1(raw);
          if (reply.destinationRelayId !== target.key.relayId) throw new Error();
          target.waiting.get(reply.requestId)?.(raw);
          return;
        }
        if (raw.length > 8192) throw new Error();
        const offer = parseMessage(raw);
        const p = offer.payload as { nonce: string; bridge: string; key: RelayTransportKeyV1; ticket?: string; succession?: boolean };
        const delegated = !this.allowed.has(offer.from);
        const sponsor = delegated ? ticketSponsor(p.ticket, ownId) : undefined;
        if (offer.type !== 'bridge_offer_v1' || (delegated && (!sponsor ||
            !(this.allowed.has(sponsor) || this.targets.get(sponsor)?.ready) ||
            [...this.targets.values()].filter(t=>t.delegated).length >= 16)) || offer.from === ownId ||
            !verifyMessage(offer) || p.nonce !== nonce || p.bridge !== ownId ||
            !isRelayTransportKeyActiveV1(p.key, Date.now()) || p.key.relayId !== offer.from ||
            this.targets.size >= 32 || this.targets.has(offer.from)) throw new Error();
        const family = sponsor ? this.targets.get(sponsor)?.family ?? sponsor : offer.from;
        target = { delegated, family, notify:p.succession === true, ready:false, ws, key: p.key, waiting: new Map() };
        this.targets.set(offer.from, target);
        if (p.succession === true) ws.send(JSON.stringify({type:'public_replica_registered_v1',nonce, custody:delegated || [...this.targets.values()].some(t=>t.delegated && t.family===family)}));
        if (delegated) {
          this.registered?.(offer.from);
          const controller = this.targets.get(family);
          if (controller?.notify && controller.ws.readyState === WebSocket.OPEN)
            controller.ws.send(JSON.stringify({type:'public_replica_capacity_v1'}));
        }
        clearTimeout(timer);
        timer = setTimeout(() => ws.terminate(), p.key.expiresAt - Date.now());
      } catch { ws.close(4003, 'invalid_bridge_frame'); }
    });
    ws.send(JSON.stringify({type:'bridge_challenge_v1', nonce}));
  }
  async forward(frame: RelayPrivateForwardV1, signal: AbortSignal): Promise<string | undefined> {
    const {relayId, requestId, keyId} = frame.destination;
    const target = this.targets.get(relayId);
    if (!target || target.key.keyId !== keyId || target.key.expiresAt <= Date.now() ||
        target.waiting.size >= 8 || target.waiting.has(requestId) || signal.aborted ||
        target.ws.readyState !== WebSocket.OPEN || target.ws.bufferedAmount > 524288) return;
    return new Promise(resolve => {
      const finish = (raw?: string) => {
        if (!target.waiting.delete(requestId)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolve(raw);
      };
      const abort = () => finish();
      const timer = setTimeout(abort, Math.max(1, Math.min(8000, frame.expiresAt - Date.now())));
      target.waiting.set(requestId, finish);
      signal.addEventListener('abort', abort, {once:true});
      try { target.ws.send(serializeRelayPrivateForwardV1(frame), e => { if (e) finish(); }); }
      catch { finish(); }
    });
  }
}

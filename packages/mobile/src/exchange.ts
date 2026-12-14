import { portableAccept, portableFinish, portableOfferKeys, validPortableOffer } from '../../core/src/portable-hybrid-channel';
import { sealWakeTicket, WAKE_LIFETIME_MS, type PushAddress } from '../../core/src/mobile-wake';
import { bridgeOrigin, BridgeStateError, exchangeThroughBridge } from './bridge-client';
import type { BridgeRotation } from './bridge-rotation';
import { generatePublicationKeyMaterial, createPublicationRecord, createPublicationOperationFrame, createPublicationTombstone, type PublicationTombstone, type PublicationRecord, type PublicationKeyMaterial } from '../../core/src/protocol-v2';
import { createMailboxRequest, createMailboxRequestFrame, createMailboxDepositRequest, createMailboxDepositFrame, decryptMatchNotice, decryptRelationshipMessage, encryptRelationshipMessage, type MailboxResponsePayload, type MatchNoticePayload } from '../../core/src/mailbox-v2';
import { generateRelationshipKeyMaterial, createConsentOfferV2, createConsentAcceptV2, createPairwiseChannelId, type RelationshipKeyMaterial, type RelationshipMessageV2, type ConsentOfferV2 } from '../../core/src/relationship-v2';
import { parseMessage, verifyMessage, type Message, type AckPayload } from '../../core/src/protocol';

export interface Connection {
  notice: MatchNoticePayload;
  incoming?: ConsentOfferV2;
  keys?: RelationshipKeyMaterial;
  outgoing?: RelationshipMessageV2;
  sent?: boolean;
  connected?: boolean;
  pendingKemSecret?: Uint8Array;
  sharedKey?: Uint8Array;
  acceptance?: import('../../core/src/relationship-v2').ConsentAcceptV2;
}

export interface Post {
  text: string;
  relay: string;
  bridgeTarget?: string;
  bridgeRotation?: BridgeRotation;
  replicaRelayIds?: string[];
  record: PublicationRecord;
  keys: PublicationKeyMaterial;
  published: boolean;
  withdrawal?: PublicationTombstone;
  withdrawn?: boolean;
  matches: Connection[];
}

export function makePost(text: string, type: 'need' | 'offer', fingerprint: Uint8Array, relay: string): Post {
  const keys = generatePublicationKeyMaterial();
  const createdAt = Date.now();
  const record = createPublicationRecord({
    groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint, itemType: type,
    createdAt, expiresAt: createdAt + 7 * 86400000,
  }, keys);
  return { text, relay, record, keys, published: false, matches: [] };
}

class RelayDeclined extends Error {}

async function exchange(post: Post, save: (post: Post) => void, frame: unknown, ref: string, destination?: string, deadline?: number): Promise<Message> {
  const relay = post.relay;
  if (bridgeOrigin(relay)) {
    const reply = await exchangeThroughBridge(post, save, frame, destination, deadline);
    const payload = reply.payload as Partial<AckPayload & MailboxResponsePayload>;
    if (payload.ref !== ref && payload.requestId !== ref) throw new Error('Unexpected storage relay response.');
    if (reply.type === 'ack' && payload.status !== 'ok') throw new RelayDeclined(payload.message || 'The relay declined the request.');
    return reply;
  }
  return new Promise((resolve, reject) => {
    const remaining = deadline === undefined ? 12000 : Math.min(12000, deadline - Date.now());
    if (remaining <= 0) return reject(new Error('The network took too long to reply.'));
    const socket = new WebSocket(relay);
    const timer = setTimeout(() => finish(new Error('The network took too long to reply.')), remaining);
    function finish(error?: Error, message?: Message) {
      clearTimeout(timer);
      socket.onclose = socket.onerror = socket.onmessage = socket.onopen = null;
      socket.close();
      if (error) reject(error);
      else resolve(message!);
    }
    socket.onopen = () => socket.send(JSON.stringify(frame));
    socket.onerror = socket.onclose = () => finish(new Error('Couldn’t reach the relay. Try again when online.'));
    socket.onmessage = event => {
      try {
        const message = parseMessage(event.data);
        if (!verifyMessage(message)) throw new Error('Unverified relay reply.');
        const payload = message.payload as Partial<AckPayload & MailboxResponsePayload>;
        if (payload.ref !== ref && payload.requestId !== ref) return;
        if (message.type === 'ack' && payload.status !== 'ok') throw new RelayDeclined(payload.message || 'The relay declined the request.');
        finish(undefined, message);
      } catch (error) { finish(error as Error); }
    };
  });
}

async function acknowledged(post: Post, save: (post: Post) => void, frame: unknown, ref: string) {
  const reply = await exchange(post, save, frame, ref);
  if (reply.type !== 'ack' || (reply.payload as AckPayload).ref !== ref) throw new Error('Missing relay acknowledgement.');
}

export async function connect(post: Post, match: Connection, save: (post: Post) => void) {
  const recipient = { publicationId: match.notice.partnerPublicationId, mailbox: match.notice.partnerMailbox };
  match.keys ??= generateRelationshipKeyMaterial();
  const policy = import.meta.env?.VITE_RESONANCE_CHANNEL_PQ;
  if (policy !== undefined && policy !== 'require-hybrid') throw new Error('Invalid mobile channel policy');
  if (match.connected) return;
  if (!match.outgoing || (match.incoming && match.outgoing.kind === 'consent-offer')) {
    if (match.incoming?.hybrid) {
      const result = portableAccept(match.incoming, post.record, post.keys, match.keys);
      match.outgoing = result.acceptance;
      match.sharedKey = result.sharedKey;
      match.pendingKemSecret?.fill(0);
      delete match.pendingKemSecret;
    } else if (match.incoming) {
      if (policy || match.outgoing?.hybrid) throw new Error('A hybrid invitation is required.');
      match.outgoing = createConsentAcceptV2(match.incoming, post.record, post.keys, match.keys);
    } else {
      const kem = policy ? portableOfferKeys() : undefined;
      match.outgoing = createConsentOfferV2(match.notice.matchId, post.record, recipient, post.keys, match.keys,
        undefined, undefined, kem?.publicKey);
      if (kem) match.pendingKemSecret = kem.secret;
    }
    match.sent = false;
  }
  if (policy && !match.outgoing.hybrid) throw new Error('A hybrid invitation is required.');
  save(post);
  const envelope = encryptRelationshipMessage(match.outgoing, recipient);
  const request = createMailboxDepositRequest(match.notice.matchId, post.record, recipient, post.keys, envelope);
  await acknowledged(post, save, createMailboxDepositFrame(request), request.requestId);
  match.sent = true;
  if (match.outgoing.kind === 'consent-accept') match.connected = true;
  save(post);
}

export async function stopMatching(post: Post, save: (post: Post) => void) {
  post.withdrawal ??= createPublicationTombstone(post.record, 'withdrawn', post.keys.signingKeyPair, Date.now());
  save(post);
  await acknowledged(post, save, createPublicationOperationFrame(post.withdrawal), post.record.publicationId);
  post.withdrawn = true;
  save(post);
}

export type MobilePush = { publicKey: string; address: PushAddress };
const supported = new WeakSet<Post>();

// A relay acknowledgement can remove an envelope. Always commit the recovered
// match or consent locally first, including across a crash between these steps.
export async function recover(post: Post, save: (post: Post) => void, push?: MobilePush) {
  if (post.withdrawn || post.record.expiresAt <= Date.now()) return;
  if (post.withdrawal) return stopMatching(post, save);
  if (!post.published) {
    await acknowledged(post, save, createPublicationOperationFrame(post.record), post.record.publicationId);
    post.published = true;
    save(post);
  }
  const deadline = Date.now() + (bridgeOrigin(post.relay) ? 18000 : 12000);
  const ordinary = createMailboxRequest('fetch', post.record, post.keys);
  const origin = post.bridgeTarget;
  const destinations = [origin, ...(bridgeOrigin(post.relay) ? post.replicaRelayIds ?? [] : [])];

  async function read(id: string | undefined, request: typeof ordinary, until: number) {
    const reply = await exchange(post, save, createMailboxRequestFrame(request), request.requestId, id, until);
    const page = reply.payload as MailboxResponsePayload;
    if (reply.type !== 'mailbox_response' || page.mailboxId !== post.keys.mailboxId ||
        page.requestId !== request.requestId || !Array.isArray(page.envelopes))
      throw new Error('Unexpected inbox response.');
    return reply;
  }

  // A ticket is valid for one origin only. Reserve time for a normal read
  // if an upgraded relay is replaced or declines the optional extension.
  async function register(config: MobilePush) {
    try {
      const expiresAt = Math.min(post.record.expiresAt, Date.now() + WAKE_LIFETIME_MS);
      const ticket = await sealWakeTicket(config.publicKey, config.address, expiresAt);
      const request = createMailboxRequest('fetch', post.record, post.keys, [], Date.now(), ticket);
      return await read(origin, request, Math.min(deadline, Date.now() + 4000));
    } catch (error) {
      // The bridge already authenticated a reply. Retrying an accepted
      // exchange cannot repair a failed local rotation write.
      if (error instanceof BridgeStateError) throw error;
      supported.delete(post);
      return undefined;
    }
  }

  const known = supported.has(post);
  let reply = push && known ? await register(push) : undefined;
  let failure: unknown;
  if (!reply) {
    for (const id of destinations) {
      try {
        reply = await read(id, ordinary, deadline);
        if (id === origin || (reply.payload as MailboxResponsePayload).envelopes.length) break;
      } catch (error) {
        if (error instanceof BridgeStateError) throw error;
        if (error instanceof RelayDeclined && (id === origin || error.message !== 'unknown_mailbox')) throw error;
        failure = error;
      }
    }
  }
  if (!reply) throw failure ?? new Error('Inbox unavailable');
  const atOrigin = !post.bridgeTarget || reply.from === post.bridgeTarget;
  const advertised = (reply.payload as MailboxResponsePayload).mobileWake === true;
  if (atOrigin && advertised) supported.add(post);
  else if (atOrigin) supported.delete(post);
  await commitPage(post, save, reply);
  if (push && !known && atOrigin && advertised && Date.now() < deadline) {
    // The first normal read already succeeded. Only the optional registration
    // can fail silently. Persist any intervening envelopes before ACK as usual.
    const extra = await register(push);
    if (extra) await commitPage(post, save, extra);
  }
}

async function commitPage(post: Post, save: (post: Post) => void, reply: Message) {
  const page = reply.payload as MailboxResponsePayload;
  if (post.bridgeTarget && reply.from === post.bridgeTarget && Array.isArray(page.replicaRelayIds)) {
    post.replicaRelayIds = [...new Set(page.replicaRelayIds.slice(0,5).filter(id =>
      typeof id === 'string' && id.startsWith('did:key:') && id !== post.bridgeTarget))];
    save(post);
  }
  const received: string[] = [];
  for (const envelope of page.envelopes.filter(e => e.payloadType === 'match-notice')) {
    const { payload } = decryptMatchNotice(envelope, post.keys);
    if (!post.matches.some(m => m.notice.matchId === payload.matchId)) post.matches.push({ notice: payload });
    received.push(envelope.envelopeId);
  }
  for (const envelope of page.envelopes.filter(e => e.payloadType === 'relationship-message')) {
    const msg = decryptRelationshipMessage(envelope, post.keys);
    const match = post.matches.find(m => m.notice.matchId === msg.matchId);
    if (!match || msg.senderPublicationKey !== match.notice.partnerPublicationKey ||
        msg.senderPublicationId !== match.notice.partnerPublicationId || msg.expiresAt <= Date.now()) continue;
    if (msg.recipientPublicationId !== post.record.publicationId || match.connected) {
      received.push(envelope.envelopeId);
      continue;
    }
    if (!msg.hybrid && import.meta.env?.VITE_RESONANCE_CHANNEL_PQ) continue;
    if (!msg.hybrid && (match.outgoing?.hybrid || match.incoming?.hybrid)) {
      received.push(envelope.envelopeId);
      continue;
    }
    if (msg.kind === 'consent-offer') {
      if (msg.hybrid && (!validPortableOffer(msg)
        || (match.outgoing?.kind === 'consent-offer' && match.outgoing.hybrid
          && match.outgoing.messageId < msg.messageId))) {
        received.push(envelope.envelopeId);
        continue;
      }
      if (msg.hybrid && !match.incoming?.hybrid && match.outgoing?.kind !== 'consent-accept') match.incoming = msg;
      if (!match.connected && (!match.incoming || match.incoming.messageId === msg.messageId)) match.incoming = msg;
    } else {
      if (match.outgoing?.kind !== 'consent-offer' || msg.offerId !== match.outgoing.messageId ||
          msg.recipientRelationshipId !== match.keys?.relationshipId ||
          msg.channelId !== createPairwiseChannelId(msg.matchId, msg.senderRelationshipId, msg.recipientRelationshipId)) continue;
      if (!!msg.hybrid !== !!match.outgoing.hybrid) continue;
      if (msg.hybrid) {
        if (!match.pendingKemSecret || !match.keys) continue;
        try { match.sharedKey = portableFinish(match.outgoing, msg, match.keys, match.pendingKemSecret); }
        catch { received.push(envelope.envelopeId); continue; }
        match.pendingKemSecret.fill(0);
        delete match.pendingKemSecret;
        match.acceptance = msg;
      }
      match.connected = true;
    }
    received.push(envelope.envelopeId);
  }
  if (received.length) {
    save(post);
    const ack = createMailboxRequest('ack', post.record, post.keys, received);
    const response = await exchange(post, save, createMailboxRequestFrame(ack), ack.requestId, reply.from);
    if (response.type !== 'ack' || (response.payload as AckPayload).ref !== ack.requestId)
      throw new Error('Missing relay acknowledgement.');
  }
}

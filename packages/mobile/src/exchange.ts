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
    const socket = new WebSocket(relay);
    const timer = setTimeout(() => finish(new Error('The network took too long to reply.')), 12000);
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
  if (!match.outgoing || (match.incoming && match.outgoing.kind === 'consent-offer')) {
    match.outgoing = match.incoming
      ? createConsentAcceptV2(match.incoming, post.record, post.keys, match.keys)
      : createConsentOfferV2(match.notice.matchId, post.record, recipient, post.keys, match.keys);
    match.sent = false;
  }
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

// A relay acknowledgement can remove an envelope. Always commit the recovered
// match or consent locally first, including across a crash between these steps.
export async function recover(post: Post, save: (post: Post) => void) {
  if (post.withdrawn || post.record.expiresAt <= Date.now()) return;
  if (post.withdrawal) return stopMatching(post, save);
  if (!post.published) {
    await acknowledged(post, save, createPublicationOperationFrame(post.record), post.record.publicationId);
    post.published = true;
    save(post);
  }
  const request = createMailboxRequest('fetch', post.record, post.keys);
  const destinations = [post.bridgeTarget, ...(bridgeOrigin(post.relay) ? post.replicaRelayIds ?? [] : [])];
  let reply: Message | undefined;
  let failure: unknown;
  const deadline = Date.now() + 18000;
  for (const id of destinations) {
    try {
      const candidate = await exchange(post, save, createMailboxRequestFrame(request), request.requestId, id, deadline);
      const inbox = candidate.payload as MailboxResponsePayload;
      if (candidate.type !== 'mailbox_response' || inbox.mailboxId !== post.keys.mailboxId ||
          inbox.requestId !== request.requestId || !Array.isArray(inbox.envelopes))
        throw new Error('Unexpected inbox response.');
      reply = candidate;
      if (id === post.bridgeTarget || inbox.envelopes.length) break;
    } catch (error) {
      if (error instanceof BridgeStateError) throw error;
      if (error instanceof RelayDeclined && (id === post.bridgeTarget || error.message !== 'unknown_mailbox')) throw error;
      failure = error;
    }
  }
  if (!reply) throw failure ?? new Error('Inbox unavailable');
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
    if (msg.kind === 'consent-offer') {
      if (!match.connected && (!match.incoming || match.incoming.messageId === msg.messageId)) match.incoming = msg;
    } else {
      if (match.outgoing?.kind !== 'consent-offer' || msg.offerId !== match.outgoing.messageId ||
          msg.recipientRelationshipId !== match.keys?.relationshipId ||
          msg.channelId !== createPairwiseChannelId(msg.matchId, msg.senderRelationshipId, msg.recipientRelationshipId)) continue;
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

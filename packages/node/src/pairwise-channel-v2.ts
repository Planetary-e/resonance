/** Durable protocol v2 consent and pairwise channel establishment. */

import { setTimeout as delay } from 'node:timers/promises';
import {
  MAX_MAILBOX_ENVELOPE_LIFETIME_MS,
  createChannelCloseOperationV2,
  createChannelMessageOperationV2,
  createConsentAcceptV2,
  createConsentOfferV2,
  createMailboxEnvelopeId,
  createPairwiseChannelId,
  decodeBase64,
  deriveSharedSecret,
  decryptChannelOperationV2,
  decryptChannelPayloadV2,
  isApplicationContentV2,
  type ApplicationContentV2,
  encryptChannelOperationV2,
  encryptRelationshipMessage,
  generateRelationshipKeyMaterial,
  verifyChannelOperationV2,
  verifyRelationshipMessageV2,
  type ConsentAcceptV2,
  type ConsentOfferV2,
  type ChannelContentV2,
  type ChannelOperationV2,
  type PublicationMailboxRecipient,
  type RelationshipMessageV2,
} from '@resonance/core';
import {
  createPairwiseTransport, type PairwiseDirectTransportV2, type PairwiseTransportQuality,
} from './pairwise-transport-v2.js';
import { acceptHybridOffer, finishHybridOffer, generateHybridOfferKeys, supportsHybridChannel } from './hybrid-channel.js';
import { openDirectChannel, type DirectChannel, type DirectPath } from './direct-channel.js';
import { readIce, type IceConfig } from './ice-signaling.js';
import { cancelAttempts, guardsDispatch, trackAttempt } from './relationship-dispatch.js';
import type { RelayClient } from './relay-client.js';
import type {
  InvitationPolicy,
  ApplicationPolicyV2,
  StoredApplicationMessageV2,
  LocalStore,
  StoredMailboxMatch,
  StoredPairwiseChannel,
  StoredPairwiseMessage,
  StoredPublication,
} from './store.js';

function validateDisclosureDeadline(expiresAt: number | undefined, now: number): void {
  if (expiresAt !== undefined && (!Number.isSafeInteger(expiresAt)
    || expiresAt <= now || expiresAt - now > MAX_MAILBOX_ENVELOPE_LIFETIME_MS)) {
    throw new Error('Invalid or elapsed disclosure deadline');
  }
}

function nextSequence(last: number, operation: ChannelOperationV2): boolean {
  return operation.sequence === last + 1
    || (Object.hasOwn(operation, 'cancelledSequence') && operation.cancelledSequence === last + 1
      && (operation.cancelAfter === undefined || Date.now() >= operation.cancelAfter));
}

// Preserve the original wire format for ordinary, live seven-day disclosures.
// An explicit cutoff can elapse while the next operation is already in transit.
function previousCutoff(channel: StoredPairwiseChannel, now: number): number | undefined {
  const prior = channel.lastDisclosure;
  return prior && (prior.explicit || prior.expiresAt <= now) ? prior.expiresAt : undefined;
}

function acceptsApplication(channel: StoredPairwiseChannel, content: ApplicationContentV2): boolean {
  return channel.application?.protocol === content.protocol && channel.application.version === content.version;
}

class RejectedConsent extends Error {}
class DeferredConsent extends Error {}

function processHybridConsent<T>(exchange: () => T): T {
  if (!supportsHybridChannel()) throw new DeferredConsent('Unsupported hybrid channel');
  // Limit rejection to processing authenticated peer material. Storage and
  // transport errors outside this boundary must keep their retry semantics.
  try { return exchange(); }
  catch (cause) { throw new RejectedConsent('Invalid hybrid consent', { cause }); }
}

export interface PairwiseChannelSyncResult {
  matchesAdded: number;
  messagesProcessed: number;
  channelsActivated: number;
  channelOperationsProcessed: number;
}

export interface MailboxSyncScope {
  publicationIds: readonly string[];
  relationshipIds: readonly string[];
  /** A direct session must not flush a previous unconfirmed send via the relay at startup. */
  receiveOnly?: boolean;
}
export interface PendingInvitation {
  matchId: string;
  offerId: string;
  partnerPublicationId: string;
  similarity: number;
  expiresAt: number;
  hybrid: boolean;
}

export interface PairwiseChannelManagerV2 {
  setInvitationPolicy(publicationId: string, policy: InvitationPolicy): void;
  getInvitationPolicy(publicationId: string): InvitationPolicy;
  listPendingInvitations(publicationId: string): PendingInvitation[];
  acceptInvitation(matchId: string, offerId: string): Promise<StoredPairwiseChannel>;
  declineInvitation(matchId: string, offerId: string): void;
  cancelPending(matchId: string): void;
  /** Return true only for an authenticated operation durably received here. */
  receiveDirect(channelId: string, operation: ChannelOperationV2): boolean;
  getTransportQuality(channelId: string): PairwiseTransportQuality | null;
  openDirect(channelId: string, config: IceConfig, onMessage?: (message: StoredPairwiseMessage) => void): Promise<DirectPath | 'relay-bridged'>;
  disconnectDirect(channelId: string): void;
  initiate(matchId: string): Promise<StoredPairwiseChannel>;
  syncMailboxes(scope?: MailboxSyncScope): Promise<PairwiseChannelSyncResult>;
  setApplicationPolicy(channelId: string, policy: ApplicationPolicyV2 | null): void;
  sendApplication(channelId: string, content: ApplicationContentV2, expiresAt: number): Promise<string>;
  listApplicationMessages(channelId: string): StoredApplicationMessageV2[];
  /** Acknowledge and release one local handoff, or delete an explicitly retained copy. */
  removeApplicationMessage(channelId: string, messageId: string): boolean;
  sendDisclosure(
    channelId: string,
    text: string,
    level: ChannelContentV2['level'],
    /** Absolute Unix milliseconds, exclusive. Defaults to seven days from creation. */
    expiresAt?: number,
  ): Promise<StoredPairwiseMessage>;
  /** Local only. Returns the prior disclosure outcome, never a remote recall guarantee. */
  cancelAndClose(channelId: string): 'not-sent' | 'unknown';
  close(channelId: string): Promise<StoredPairwiseChannel>;
  getByMatchId(matchId: string): StoredPairwiseChannel | null;
  getByChannelId(channelId: string): StoredPairwiseChannel | null;
  listMessages(channelId: string): StoredPairwiseMessage[];
  list(): StoredPairwiseChannel[];
}

export function createPairwiseChannelManagerV2(
  store: LocalStore,
  relayClient: RelayClient,
  directFor?: (channelId: string) => PairwiseDirectTransportV2 | undefined,
): PairwiseChannelManagerV2 {
  const policy = process.env.RESONANCE_CHANNEL_PQ;
  if (policy !== undefined && policy !== 'require-hybrid') throw new Error('Invalid RESONANCE_CHANNEL_PQ policy');
  const requireHybrid = policy === 'require-hybrid';

  function matchesSigningKey(channel: StoredPairwiseChannel, operation: ChannelOperationV2) {
    const peer = channel.role === 'initiator' ? channel.accept : channel.offer;
    return operation.pqProof?.publicKey === peer?.hybrid?.relationshipSigningKey;
  }

  const direct = new Map<string, DirectChannel>();
  let connected: DirectChannel | undefined;
  const sending = new Map<string, Promise<StoredPairwiseChannel>>();
  const transport = createPairwiseTransport(channelId => {
    if (relayClient.allowsDirectChannels !== true) return undefined;
    const link = direct.get(channelId);
    if (!link) return directFor?.(channelId);
    if (link !== connected) return undefined;
    return {
      send: operation => link.send(operation),
      stop() { if (direct.get(channelId) === link) disconnectDirect(channelId); },
    };
  });

  function disconnectDirect(channelId: string) {
    if (direct.get(channelId) === connected) connected = undefined;
    direct.get(channelId)?.stop();
    direct.delete(channelId);
  }

  function channelById(channelId: string): StoredPairwiseChannel {
    const channel = store.listPairwiseChannels().find((candidate) => candidate.channelId === channelId);
    if (!channel) throw new Error(`No protocol v2 channel found for ${channelId}`);
    return channel;
  }

  function findMatch(matchId: string, localPublicationId?: string): StoredMailboxMatch {
    const match = store.listMailboxMatches().find((candidate) => (
      candidate.matchId === matchId
      && (!localPublicationId || candidate.publicationId === localPublicationId)
    ));
    if (!match) throw new Error(`No protocol v2 mailbox match found for ${matchId}`);
    return match;
  }

  function publicationForMatch(match: StoredMailboxMatch): StoredPublication {
    const publication = store.getPublication(match.publicationId);
    if (!publication || publication.tombstone
      || Math.min(publication.record.expiresAt, match.notice.payload.expiresAt) <= Date.now()) {
      throw new Error(`Active local publication is unavailable for match ${match.matchId}`);
    }
    return publication;
  }

  function pendingOffer(matchId: string, offerId: string): ConsentOfferV2 {
    const invitation = store.getInvitation(matchId);
    if (invitation?.status !== 'pending' || invitation.offer.messageId !== offerId) {
      throw new Error('No matching pending invitation');
    }
    return invitation.offer;
  }

  function currentChannel(matchId: string): StoredPairwiseChannel {
    const current = store.getPairwiseChannelByMatchId(matchId);
    if (!current) throw new Error('Pending consent was cancelled');
    return current;
  }

  function partnerRecipient(match: StoredMailboxMatch): PublicationMailboxRecipient {
    return {
      publicationId: match.notice.payload.partnerPublicationId,
      mailbox: match.notice.payload.partnerMailbox,
    };
  }

  function verifyCounterparty(
    message: RelationshipMessageV2,
    match: StoredMailboxMatch,
  ): void {
    if (!verifyRelationshipMessageV2(message) || message.matchId !== match.matchId
      || message.recipientPublicationId !== match.publicationId
      || message.senderPublicationId !== match.partnerPublicationId
      || message.senderPublicationKey !== match.notice.payload.partnerPublicationKey) {
      throw new RejectedConsent('Relationship message is not from the matched publication');
    }
    if (message.expiresAt <= Date.now() || match.notice.payload.expiresAt <= Date.now()) {
      throw new RejectedConsent('Relationship message has expired');
    }
  }

  // Crossed offers and late responses may confirm the original binding, never rotate it.
  function checkEstablishedBinding(channel: StoredPairwiseChannel, message: RelationshipMessageV2): void {
    if (channel.channelId && (channel.partnerRelationshipId !== message.senderRelationshipId
      || channel.partnerRelationshipKey !== message.senderRelationshipKey
      || channel.partnerChannelKey !== message.senderChannelKey
      || channel.partnerMailbox?.id !== message.senderMailbox.id
      || channel.partnerMailbox.encryptionKey !== message.senderMailbox.encryptionKey)) {
      throw new RejectedConsent('Matched publication attempted to replace established relationship keys');
    }
  }

  async function sendAcceptance(
    acceptance: ConsentAcceptV2,
    publication: StoredPublication,
    match: StoredMailboxMatch,
  ): Promise<boolean> {
    if (requireHybrid && !acceptance.hybrid) throw new DeferredConsent('Cannot send classical acceptance under hybrid policy');
    if (acceptance.expiresAt <= Date.now()) throw new Error('Consent acceptance has expired');
    const recipient = partnerRecipient(match);
    const envelope = encryptRelationshipMessage(acceptance, recipient);
    await relayClient.depositMailboxEnvelope(
      match.matchId,
      publication.record,
      recipient,
      publication.keys,
      envelope,
    );
    const current = store.getPairwiseChannelByMatchId(match.matchId);
    if (current?.status !== 'accept-pending' || current.accept?.messageId !== acceptance.messageId) return false;
    publicationForMatch(match);
    if (acceptance.expiresAt <= Date.now()) throw new Error('Consent acceptance has expired');
    store.upsertPairwiseChannel({ ...current, status: 'active', updatedAt: new Date().toISOString() });
    return true;
  }

  async function handleOffer(
    offer: ConsentOfferV2,
    publication: StoredPublication,
    match: StoredMailboxMatch,
    approved = false,
  ): Promise<boolean> {
    const existing = store.getPairwiseChannelByMatchId(match.matchId);
    const invitation = store.getInvitation(match.matchId);
    if (invitation && invitation.status !== 'pending') throw new RejectedConsent('Consent refused');
    if (!approved && !existing && (invitation || store.getInvitationPolicy(match.publicationId) === 'review')) {
      // Pin the first live offer. A later sync or policy change cannot approve or replace it.
      if (!invitation || invitation.offer.expiresAt <= Date.now()) store.saveInvitation(offer);
      return false;
    }
    if (existing) checkEstablishedBinding(existing, offer);
    if (existing?.status === 'closed' || existing?.status === 'closing') return false;

    const existingAcceptance = existing?.accept;
    if (existingAcceptance?.offerId === offer.messageId) {
      return sendAcceptance(existingAcceptance, publication, match);
    }

    if (!offer.hybrid && (requireHybrid || existing?.offer.hybrid)) return false;
    // Crossed hybrid offers need a single encapsulation, even on redelivery.
    // Prefer hybrid to classical, then the lexicographically first offer.
    if (offer.hybrid && existing && (existing.channelId
      || (existing.offer.hybrid && existing.offer.messageId < offer.messageId))) return false;

    const localKeys = existing?.localKeys ?? generateRelationshipKeyMaterial();
    const hybrid = offer.hybrid
      ? processHybridConsent(() => acceptHybridOffer(offer, publication, localKeys))
      : undefined;
    const acceptance = hybrid?.acceptance ?? createConsentAcceptV2(
      offer, publication.record, publication.keys, localKeys, Date.now(), offer.expiresAt,
    );
    if (existing?.status === 'active') {
      // A crossed offer arrived after the peer already accepted ours. Keep
      // its exact reply for redelivery without resetting channel progress.
      store.upsertPairwiseChannel({ ...existing, accept: acceptance, updatedAt: new Date().toISOString() });
      return sendAcceptance(acceptance, publication, match);
    }
    const sharedKey = hybrid?.sharedKey ?? deriveSharedSecret(
      localKeys.channelKeyPair.secretKey,
      decodeBase64(offer.senderChannelKey),
    );
    const now = new Date().toISOString();
    const pending: StoredPairwiseChannel = {
      channelId: acceptance.channelId,
      matchId: match.matchId,
      localPublicationId: publication.publicationId,
      partnerPublicationId: match.partnerPublicationId,
      role: hybrid ? 'responder' : existing?.role ?? 'responder',
      status: 'accept-pending',
      localKeys,
      partnerRelationshipId: offer.senderRelationshipId,
      partnerRelationshipKey: offer.senderRelationshipKey,
      partnerChannelKey: offer.senderChannelKey,
      partnerMailbox: offer.senderMailbox,
      sharedKey,
      nextOutboundSequence: existing?.nextOutboundSequence ?? 0,
      lastInboundSequence: existing?.lastInboundSequence ?? -1,
      pendingOutbound: existing?.pendingOutbound ?? null,
      offer: hybrid ? offer : existing?.offer ?? offer,
      accept: acceptance,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    // Persist the established keys before acknowledging either the sender or relay.
    store.upsertPairwiseChannel(pending);
    return sendAcceptance(acceptance, publication, match);
  }

  function handleAcceptance(
    acceptance: ConsentAcceptV2,
    match: StoredMailboxMatch,
  ): boolean {
    const existing = store.getPairwiseChannelByMatchId(match.matchId);
    if (existing?.role !== 'initiator' || existing.offer.messageId !== acceptance.offerId) {
      throw new RejectedConsent('Consent acceptance does not reference a local offer');
    }
    if (existing.offer.expiresAt <= Date.now()) throw new RejectedConsent('Local offer has expired');
    if (acceptance.recipientRelationshipId !== existing.localKeys.relationshipId) {
      throw new RejectedConsent('Consent acceptance targets a different relationship identity');
    }
    const expectedChannelId = createPairwiseChannelId(
      match.matchId,
      existing.localKeys.relationshipId,
      acceptance.senderRelationshipId,
    );
    if (acceptance.channelId !== expectedChannelId
      || (existing.channelId && existing.channelId !== expectedChannelId)) {
      throw new RejectedConsent('Consent acceptance channel binding is invalid');
    }
    checkEstablishedBinding(existing, acceptance);
    if (existing.status === 'closed' || existing.status === 'closing' || existing.status === 'active') return false;
    if (!!existing.offer.hybrid !== !!acceptance.hybrid) {
      throw new RejectedConsent('Consent key exchange suite mismatch');
    }
    if (requireHybrid && !acceptance.hybrid) throw new DeferredConsent('Classical acceptance under hybrid policy');
    const sharedKey = existing.offer.hybrid
      ? processHybridConsent(() => finishHybridOffer(
        existing.offer, acceptance, existing.localKeys, existing.pendingKemSecret,
      ))
      : deriveSharedSecret(existing.localKeys.channelKeyPair.secretKey, decodeBase64(acceptance.senderChannelKey));
    store.upsertPairwiseChannel({
      ...existing,
      pendingKemSecret: undefined,
      channelId: acceptance.channelId,
      status: 'active',
      partnerRelationshipId: acceptance.senderRelationshipId,
      partnerRelationshipKey: acceptance.senderRelationshipKey,
      partnerChannelKey: acceptance.senderChannelKey,
      partnerMailbox: acceptance.senderMailbox,
      sharedKey,
      accept: acceptance,
      updatedAt: new Date().toISOString(),
    });
    return true;
  }

  function retireExpired(channel: StoredPairwiseChannel): StoredPairwiseChannel {
    const pending = channel.pendingOutbound;
    if (pending?.kind !== 'channel-message' || pending.expiresAt > Date.now()) return channel;
    // Expiry ends retry permission, even if a previous dispatch is uncertain.
    // Never rewind the sequence or report a new send as delivered on expiry.
    const expired = {
      ...channel, pendingOutbound: null, disclosureDispatched: undefined,
      lastDisclosure: { expiresAt: pending.expiresAt, explicit: true },
      updatedAt: new Date().toISOString(),
    };
    store.upsertPairwiseChannel(expired);
    cancelAttempts(store, pending.messageId);
    return expired;
  }

  // Both payload types use the same signed deadline, retry slot and cancellation fence.
  function prepareMessage(
    channel: StoredPairwiseChannel, content: ChannelContentV2 | ApplicationContentV2,
    createdAt: number, expiresAt: number | undefined,
  ) {
    if (channel.pendingOutbound) throw new Error('Another channel operation is pending');
    if (channel.status !== 'active' || !channel.channelId || !channel.sharedKey || !channel.partnerRelationshipId) {
      throw new Error('Pairwise channel is not active');
    }
    validateDisclosureDeadline(expiresAt, createdAt);
    const operation = createChannelMessageOperationV2(
      channel.channelId, channel.partnerRelationshipId, channel.nextOutboundSequence, content,
      channel.sharedKey, channel.localKeys, createdAt, expiresAt, !!channel.offer.hybrid,
      previousCutoff(channel, createdAt),
    );
    return {
      ...channel,
      nextOutboundSequence: channel.nextOutboundSequence + 1,
      pendingOutbound: operation,
      lastDisclosure: { expiresAt: operation.expiresAt, explicit: expiresAt !== undefined },
      disclosureDispatched: false,
      updatedAt: new Date().toISOString(),
    };
  }

  function queueClose(channel: StoredPairwiseChannel): StoredPairwiseChannel {
    const { channelId, partnerRelationshipId, pendingOutbound: previous } = channel;
    if (!channelId || !partnerRelationshipId) throw new Error('Missing established channel');
    const createdAt = Date.now();
    // A provably unsent slot can carry an ordinary close. Never reuse a
    // possibly dispatched sequence. Sign its omission into the next close.
    const sequence = previous && (previous.kind === 'channel-close' || channel.cancelledDisclosure === 'not-sent')
      ? previous.sequence : channel.nextOutboundSequence;
    // A close can be queued before the previous disclosure disappears from
    // the relay. Permit the same one-slot skip only once that deadline passes.
    const cancelAfter = channel.cancelledDisclosure ? undefined : previousCutoff(channel, createdAt);
    const skip = channel.cancelledDisclosure === 'unknown' || cancelAfter !== undefined;
    const operation = createChannelCloseOperationV2(
      channelId, partnerRelationshipId, sequence, channel.localKeys, createdAt, undefined,
      !!channel.offer.hybrid, skip ? sequence - 1 : undefined, cancelAfter,
    );
    const closing: StoredPairwiseChannel = {
      ...channel, status: channel.status === 'closed' ? 'closed' : 'closing',
      nextOutboundSequence: sequence + 1, disclosureDispatched: undefined,
      pendingOutbound: operation, updatedAt: new Date(createdAt).toISOString(),
    };
    store.commitPairwiseOutbound(closing, {
      messageId: operation.messageId, channelId, direction: 'sent', sequence,
      kind: 'close', content: null, createdAt: closing.updatedAt,
    }, previous?.messageId);
    return closing;
  }

  async function flushPending(channel: StoredPairwiseChannel): Promise<StoredPairwiseChannel> {
    if (channel.cancelledDisclosure && channel.pendingOutbound?.kind === 'channel-close'
      && channel.pendingOutbound.expiresAt <= Date.now()) channel = queueClose(channel);
    const pending = channel.pendingOutbound;
    if (!pending) return channel;
    const existing = sending.get(pending.messageId);
    if (existing) return existing;
    const { partnerMailbox, partnerRelationshipId, partnerRelationshipKey } = channel;
    if (!partnerMailbox || !partnerRelationshipId || !partnerRelationshipKey) {
      throw new Error('Pairwise channel is missing its partner mailbox or key');
    }
    const link = direct.get(pending.channelId);
    const attempt = trackAttempt(store, pending.messageId);
    let recorded = false;
    const dispatch = {
      signal: attempt.signal,
      beforeSend() {
        attempt.signal.throwIfAborted();
        const current = store.getPairwiseChannelByMatchId(channel.matchId);
        if (current?.pendingOutbound?.messageId !== pending.messageId) throw new Error('Operation superseded');
        // A failed snapshot write may have updated only the in-memory DB.
        // Require a successful write before the first handoff of this attempt.
        if (pending.kind === 'channel-message' && !recorded) {
          store.upsertPairwiseChannel({ ...current, disclosureDispatched: true });
          recorded = true;
        }
        if (Date.now() >= pending.expiresAt) throw new Error('Pairwise operation expired');
      },
    };
    const delivery = transport.deliver(pending, deadline => {
      const envelope = encryptChannelOperationV2(pending, partnerMailbox);
      if (!guardsDispatch(relayClient.depositRelationshipMailboxEnvelope)) dispatch.beforeSend();
      return relayClient.depositRelationshipMailboxEnvelope(
        partnerRelationshipId, channel.localKeys, envelope, deadline, dispatch,
      );
    }, dispatch).then(async () => {
      attempt.signal.throwIfAborted();
      // A peer may have sent a disclosure or close while the receipt was in flight.
      const current = store.getPairwiseChannelByMatchId(channel.matchId)!;
      if (current.pendingOutbound?.messageId !== pending.messageId) return current;
      const sent: StoredPairwiseChannel = {
        ...current,
        status: pending.kind === 'channel-close' ? 'closed' : current.status,
        pendingOutbound: null,
        disclosureDispatched: undefined,
        updatedAt: new Date().toISOString(),
      };
      // Until confirmation, the signed pending operation is the only outbound application copy.
      const payload = pending.kind === 'channel-message' && current.application?.retention === 'history'
        ? decryptChannelPayloadV2(pending, current.sharedKey!) : null;
      if (payload?.kind === 'application') {
        store.commitApplication(sent, {
          ...payload, channelId: pending.channelId, messageId: pending.messageId, direction: 'sent',
          sequence: pending.sequence, expiresAt: pending.expiresAt, retention: 'history',
        });
      } else {
        store.upsertPairwiseChannel(sent);
      }
      if (link && pending.kind === 'channel-close' && direct.get(pending.channelId) === link) {
        // A simultaneous peer close can arrive after our ACK. Keep the receiver
        // alive for the original ICE retry window, even when the CLI exits.
        if (transport.getQuality(pending.channelId)?.lastMode === 'direct') await delay(4000);
        if (direct.get(pending.channelId) === link) disconnectDirect(pending.channelId);
        return store.getPairwiseChannelByMatchId(channel.matchId)!;
      }
      return sent;
    });
    sending.set(pending.messageId, delivery);
    try { return await delivery; }
    catch (error) {
      // A failure can itself observe expiry. Persist that decision before
      // returning to a caller whose wall clock might subsequently move back.
      if (!attempt.signal.aborted && pending.kind === 'channel-message' && pending.expiresAt <= Date.now()) {
        const current = store.getPairwiseChannelByMatchId(channel.matchId);
        if (current?.pendingOutbound?.messageId === pending.messageId) retireExpired(current);
      }
      throw error;
    } finally {
      sending.delete(pending.messageId);
      attempt.release();
    }
  }

  // The expiry receipt is shared by direct and mailbox delivery. A clock
  // rollback must not revive an authenticated operation already refused here.
  function expiredIncoming(channel: StoredPairwiseChannel, operation: ChannelOperationV2, id: string): boolean {
    if (operation.expiresAt > Date.now()) return store.hasMailboxReceipt(id, 'expired-channel-operation');
    if (!store.hasMailboxReceipt(id)) store.recordMailboxReceipt(id, channel.localKeys.mailboxId, 'expired-channel-operation');
    return true;
  }

  function commitIncoming(
    channel: StoredPairwiseChannel, operation: ChannelOperationV2, envelopeId: string, allowSimultaneousClose: boolean,
  ) {
    // Both transports enter synchronously after authentication and duplicate checks.
    // Only an in-order peer close can still commit once local consent ends.
    const next = nextSequence(channel.lastInboundSequence, operation);
    if (channel.status === 'closing' || channel.status === 'closed') {
      if (operation.kind !== 'channel-close' || !allowSimultaneousClose || !next) return 'discard';
    } else if (channel.status !== 'active' || !next) {
      return 'defer';
    }

    const updated: StoredPairwiseChannel = {
      ...channel,
      status: operation.kind === 'channel-close' ? 'closed' : channel.status,
      lastInboundSequence: operation.sequence,
      updatedAt: new Date().toISOString(),
    };
    const content = operation.kind === 'channel-message'
      ? decryptChannelPayloadV2(operation, channel.sharedKey!) : null;
    // Recheck after decryption. Expiry is terminal, a full handoff inbox is retryable.
    if (expiredIncoming(channel, operation, envelopeId)) return 'expired';
    if (operation.kind === 'channel-message' && content?.kind !== 'disclosure') {
      // Fail closed on unknown or denied formats. Consume the sequence without
      // delivering bytes, so a later valid disclosure or close can progress.
      const application: StoredApplicationMessageV2 | null =
        content && acceptsApplication(channel, content) ? {
          ...content, channelId: operation.channelId, messageId: operation.messageId, direction: 'received',
          sequence: operation.sequence, expiresAt: operation.expiresAt, retention: channel.application!.retention,
        } : null;
      if (!store.commitApplication(updated, application, envelopeId)) return 'defer'; // Inbox full, retry later.
      return { channel: updated, message: null, accepted: application !== null };
    }
    const message: StoredPairwiseMessage = {
      messageId: operation.messageId,
      channelId: operation.channelId,
      direction: 'received',
      sequence: operation.sequence,
      kind: operation.kind === 'channel-close' ? 'close' : 'disclosure',
      content: content?.kind === 'disclosure' ? content : null,
      createdAt: new Date(operation.createdAt).toISOString(),
    };
    store.commitPairwiseInbound(updated, message, envelopeId, channel.localKeys.mailboxId);
    return { channel: updated, message, accepted: true };
  }

  async function syncRelationshipMailboxes(scope?: MailboxSyncScope): Promise<number> {
    let processed = 0;
    for (const listed of store.listPairwiseChannels()) {
      if (scope && !scope.relationshipIds.includes(listed.localKeys.relationshipId)) continue;
      let channel = store.getPairwiseChannelByMatchId(listed.matchId);
      // A pending negotiation may have been cancelled while syncing another channel.
      if (!channel) continue;
      if (channel.pendingOutbound && !scope?.receiveOnly) channel = await flushPending(retireExpired(channel));
      if (!channel.channelId || !channel.partnerRelationshipId || !channel.partnerRelationshipKey
        || !channel.sharedKey || channel.status === 'accept-pending') continue;
      const inbox = await relayClient.fetchRelationshipMailbox(channel.localKeys);
      // Merge the fetched page into the state after the network wait.
      channel = store.getPairwiseChannelByMatchId(listed.matchId)!;
      const acknowledgements: string[] = [];
      const incoming: Array<{ envelope: (typeof inbox.envelopes)[number]; operation: ChannelOperationV2 }> = [];
      for (const envelope of inbox.envelopes) {
        try {
          incoming.push({ envelope, operation: decryptChannelOperationV2(envelope, channel.localKeys) });
        } catch {
          // Leave a fresh offer for an explicit opt-in, even across a CLI startup sync.
          if (!store.hasMailboxReceipt(envelope.envelopeId) && readIce(channel, envelope)) continue;
          // A malformed opaque deposit must not permanently poison a mailbox.
          store.recordMailboxReceipt(envelope.envelopeId, channel.localKeys.mailboxId, 'invalid-channel-operation');
          acknowledgements.push(envelope.envelopeId);
        }
      }
      // Only an unconditional cancellation preempts its predecessor. Keep a
      // disclosure and its deadline-dependent successor in normal order.
      const firstSlot = (op: ChannelOperationV2) =>
        op.kind === 'channel-close' && op.cancelAfter === undefined ? op.cancelledSequence ?? op.sequence : op.sequence;
      incoming.sort(({ operation: a }, { operation: b }) =>
        firstSlot(a) - firstSlot(b) || b.sequence - a.sequence);
      for (const { envelope, operation } of incoming) {
        if (store.hasMailboxReceipt(envelope.envelopeId)) {
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        if (!matchesSigningKey(channel, operation) || operation.channelId !== channel.channelId
          || operation.senderRelationshipId !== channel.partnerRelationshipId
          || operation.senderRelationshipKey !== channel.partnerRelationshipKey
          || operation.recipientRelationshipId !== channel.localKeys.relationshipId) {
          store.recordMailboxReceipt(envelope.envelopeId, channel.localKeys.mailboxId, 'foreign-channel-operation');
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        if (expiredIncoming(channel, operation, envelope.envelopeId)) {
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        if (operation.sequence <= channel.lastInboundSequence) {
          store.recordMailboxReceipt(envelope.envelopeId, channel.localKeys.mailboxId, 'duplicate-channel-operation');
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        const result = commitIncoming(channel, operation, envelope.envelopeId, true);
        if (result === 'defer') continue;
        if (result === 'discard') {
          // A mailbox cleanup receipt must never authorize a direct delivery ACK.
          store.recordMailboxReceipt(envelope.envelopeId, channel.localKeys.mailboxId, 'closed-channel-operation');
        }
        if (result === 'discard' || result === 'expired') {
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        channel = result.channel;
        if (channel.status === 'closed') disconnectDirect(operation.channelId);
        acknowledgements.push(envelope.envelopeId);
        if (result.accepted) processed++;
      }
      if (acknowledgements.length > 0) {
        await relayClient.acknowledgeRelationshipMailbox(channel.localKeys, acknowledgements);
      }
    }
    return processed;
  }

  function receivePeer(
    current: StoredPairwiseChannel, operation: ChannelOperationV2,
    allowSimultaneousClose = false, onCommit?: (message: StoredPairwiseMessage) => void,
  ): boolean {
    if (!verifyChannelOperationV2(operation)
      || !matchesSigningKey(current, operation)
      || operation.channelId !== current.channelId || operation.senderRelationshipId !== current.partnerRelationshipId
      || operation.senderRelationshipKey !== current.partnerRelationshipKey
      || operation.recipientRelationshipId !== current.localKeys.relationshipId) return false;
    const id = createMailboxEnvelopeId(operation.messageId, current.localKeys.mailboxId);
    if (expiredIncoming(current, operation, id)) return false;
    if (operation.sequence <= current.lastInboundSequence) {
      if (store.hasMailboxReceipt(id, 'application-operation')) return true;
      return store.hasMailboxReceipt(id, 'channel-operation')
        && store.hasReceivedPairwiseMessage(operation.channelId, operation.messageId);
    }
    const result = commitIncoming(current, operation, id, allowSimultaneousClose);
    if (typeof result === 'string') return false;
    if (!result.accepted) return false;
    if (result.message) onCommit?.(result.message);
    return true;
  }

  return {
    setInvitationPolicy: store.setInvitationPolicy,
    getInvitationPolicy: store.getInvitationPolicy,
    listPendingInvitations(publicationId) {
      const publication = store.getPublication(publicationId);
      if (!publication || publication.tombstone) return [];
      const invitations: PendingInvitation[] = [];
      for (const match of store.listMailboxMatches()) {
        if (match.publicationId !== publicationId) continue;
        const invitation = store.getInvitation(match.matchId);
        if (invitation?.status !== 'pending') continue;
        const { offer } = invitation;
        const expiresAt = Math.min(offer.expiresAt, match.notice.payload.expiresAt, publication.record.expiresAt);
        if (expiresAt <= Date.now()) continue;
        const { matchId, partnerPublicationId, similarity } = match;
        invitations.push({ matchId, partnerPublicationId, similarity, expiresAt,
          offerId: offer.messageId, hybrid: !!offer.hybrid });
      }
      return invitations;
    },
    async acceptInvitation(matchId, offerId) {
      const offer = pendingOffer(matchId, offerId);
      const match = findMatch(matchId, offer.recipientPublicationId);
      const publication = publicationForMatch(match);
      verifyCounterparty(offer, match);
      if (requireHybrid && !offer.hybrid) throw new Error('Cannot accept classical offer under hybrid policy');
      await handleOffer(offer, publication, match, true);
      return currentChannel(matchId);
    },
    declineInvitation(matchId, offerId) {
      pendingOffer(matchId, offerId);
      store.refuseInvitation(matchId, 'declined');
    },
    cancelPending(matchId) {
      store.refuseInvitation(matchId, 'cancelled');
    },
    getTransportQuality: transport.getQuality,
    receiveDirect(channelId, operation) {
      if (relayClient.allowsDirectChannels !== true || !directFor?.(channelId)) return false;
      // Recheck permission after the adapter callback, before reading channel state.
      if (relayClient.allowsDirectChannels !== true) return false;
      return receivePeer(channelById(channelId), operation);
    },
    disconnectDirect,
    async openDirect(channelId, config, onMessage) {
      if (direct.size) throw new Error('A direct channel is already open');
      const channel = channelById(channelId);
      let peerClosed = false;
      const link = openDirectChannel(channel, config, store, relayClient, operation => {
        if (relayClient.allowsDirectChannels !== true) return false;
        const current = store.getPairwiseChannelByMatchId(channel.matchId);
        if (!current || current.channelId !== channelId || direct.get(channelId) !== link) return false;
        return receivePeer(current, operation, !peerClosed, message => {
          if (message.kind === 'close') {
            peerClosed = true;
            setTimeout(() => { if (direct.get(channelId) === link) disconnectDirect(channelId); }, 4000).unref();
          }
          onMessage?.(message);
        });
      });
      direct.set(channelId, link);
      try {
        const path = await link.ready;
        if (direct.get(channelId) !== link) throw new Error('Direct channel cancelled');
        connected = link;
        return path;
      } catch (error) {
        // Explicit cancellation, invalid configuration and missing consent remain errors.
        if (direct.get(channelId) !== link) throw error;
        disconnectDirect(channelId);
        if (!relayClient.allowsDirectChannels || channelById(channelId).status !== 'active') throw error;
        return 'relay-bridged';
      }
    },
    async initiate(matchId: string): Promise<StoredPairwiseChannel> {
      const invitation = store.getInvitation(matchId);
      if (invitation?.status === 'pending') throw new Error('Use acceptInvitation to approve the pending offer');
      if (invitation) throw new Error('Consent was ' + invitation.status);
      const match = findMatch(matchId);
      const publication = publicationForMatch(match);
      const recipient = partnerRecipient(match);
      let channel = store.getPairwiseChannelByMatchId(matchId);
      const needsKem = channel ? !!channel.offer.hybrid && !channel.channelId : requireHybrid;
      if (needsKem && !supportsHybridChannel()) {
        throw new Error('Hybrid channel establishment requires native ML-KEM support (Node.js 24.7 or later)');
      }
      if (!channel) {
        const localKeys = generateRelationshipKeyMaterial();
        const now = Date.now();
        const kem = requireHybrid ? generateHybridOfferKeys() : undefined;
        const offer = createConsentOfferV2(
          matchId,
          publication.record,
          recipient,
          publication.keys,
          localKeys,
          now,
          Math.min(match.notice.payload.expiresAt, publication.record.expiresAt),
          kem?.publicKey,
        );
        const timestamp = new Date(now).toISOString();
        channel = {
          channelId: null,
          matchId,
          localPublicationId: publication.publicationId,
          partnerPublicationId: match.partnerPublicationId,
          role: 'initiator',
          status: 'offer-pending',
          localKeys,
          pendingKemSecret: kem?.secret,
          partnerRelationshipId: null,
          partnerRelationshipKey: null,
          partnerChannelKey: null,
          partnerMailbox: null,
          sharedKey: null,
          nextOutboundSequence: 0,
          lastInboundSequence: -1,
          pendingOutbound: null,
          offer,
          accept: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        // Persist first so a failed send can safely retry the identical offer.
        store.upsertPairwiseChannel(channel);
      }

      if (channel.status === 'accept-pending') {
        // Explicit Connect can finish a response even before the next fetch.
        // Leave the relay ACK for the authorized publication mailbox sync.
        const acceptance = channel.accept!;
        await sendAcceptance(acceptance, publication, match);
        const mailboxId = publication.record.mailbox.id;
        store.recordMailboxReceipt(createMailboxEnvelopeId(acceptance.offerId, mailboxId), mailboxId, 'relationship-message');
      } else if (channel.status === 'offer-pending' || channel.status === 'offer-sent') {
        if (requireHybrid && !channel.offer.hybrid) throw new Error('Cannot resend classical offer under hybrid policy');
        if (channel.offer.expiresAt <= Date.now()) throw new Error('Consent offer has expired');
        const envelope = encryptRelationshipMessage(channel.offer, recipient);
        await relayClient.depositMailboxEnvelope(
          matchId,
          publication.record,
          recipient,
          publication.keys,
          envelope,
        );
        const current = currentChannel(matchId);
        if (current.status === 'offer-pending' && current.offer.messageId === channel.offer.messageId) {
          store.upsertPairwiseChannel({ ...current, status: 'offer-sent', updatedAt: new Date().toISOString() });
        }
      }
      return currentChannel(matchId);
    },

    async syncMailboxes(scope?: MailboxSyncScope): Promise<PairwiseChannelSyncResult> {
      let matchesAdded = 0;
      let messagesProcessed = 0;
      let channelsActivated = 0;

      for (const publication of store.listPublications()) {
        if (publication.tombstone || (scope && !scope.publicationIds.includes(publication.publicationId))) continue;
        const inbox = await relayClient.fetchMailbox(publication.record, publication.keys);

        for (const notice of inbox.notices) {
          if (store.insertMailboxMatch(publication.itemId, notice)) matchesAdded++;
        }

        const deferred = new Set<string>();
        for (const message of inbox.relationshipMessages) {
          const envelopeId = createMailboxEnvelopeId(message.messageId, publication.record.mailbox.id);
          if (store.hasMailboxReceipt(envelopeId)) continue;
          const match = findMatch(message.matchId, publication.publicationId);
          try {
            verifyCounterparty(message, match);
            // The publication can be withdrawn during fetch or a preceding deposit.
            const local = store.getPublication(match.publicationId);
            if (!local || local.tombstone || local.record.expiresAt <= Date.now()) {
              throw new RejectedConsent('Local publication is no longer active');
            }
            const activated = message.kind === 'consent-offer'
              ? await handleOffer(message, local, match)
              : handleAcceptance(message, match);
            store.recordMailboxReceipt(envelopeId, publication.record.mailbox.id, 'relationship-message');
            messagesProcessed++;
            if (activated) channelsActivated++;
          } catch (error) {
            if (error instanceof DeferredConsent) {
              // Preserve valid consent across runtime or policy changes
              // without blocking acknowledgements for other matches.
              deferred.add(envelopeId);
              continue;
            }
            if (!(error instanceof RejectedConsent)) throw error;
            store.recordMailboxReceipt(envelopeId, publication.record.mailbox.id, 'rejected-consent');
          }
        }

        const acknowledgements = inbox.envelopes.map(envelope => envelope.envelopeId).filter(id => !deferred.has(id));
        if (acknowledgements.length > 0) {
          await relayClient.acknowledgeMailbox(publication.record, publication.keys, acknowledgements);
        }
      }
      const channelOperationsProcessed = await syncRelationshipMailboxes(scope);
      return { matchesAdded, messagesProcessed, channelsActivated, channelOperationsProcessed };
    },

    setApplicationPolicy(channelId, policy) {
      const channel = channelById(channelId);
      if (channel.pendingOutbound) throw new Error('Resolve the pending operation before changing application policy');
      if (channel.status !== 'active' && policy !== null) throw new Error('Pairwise channel is not active');
      const application = policy === null ? undefined : {
        protocol: policy.protocol, version: policy.version, retention: policy.retention,
      };
      store.upsertPairwiseChannel({ ...channel, application, updatedAt: new Date().toISOString() });
    },

    async sendApplication(channelId, content, expiresAt) {
      const payload = { ...content };
      const channel = channelById(channelId);
      if (!isApplicationContentV2(payload) || !acceptsApplication(channel, payload)) {
        throw new Error('Invalid or disabled application payload');
      }
      if (expiresAt === undefined) throw new Error('Application deadline required');
      const queued = prepareMessage(retireExpired(channel), payload, Date.now(), expiresAt);
      store.upsertPairwiseChannel(queued);
      await flushPending(queued);
      return queued.pendingOutbound.messageId;
    },

    listApplicationMessages: store.listApplicationMessages,
    removeApplicationMessage: store.removeApplicationMessage,

    async sendDisclosure(channelId, text, level, expiresAt): Promise<StoredPairwiseMessage> {
      // Invalid input must not flush a previous disclosure. A valid deadline
      // can still elapse while waiting for that earlier operation.
      validateDisclosureDeadline(expiresAt, Date.now());
      let channel = channelById(channelId);
      if (channel.cancelledDisclosure) throw new Error('Pairwise channel is not active');
      if (channel.pendingOutbound) {
        await flushPending(retireExpired(channel));
        channel = channelById(channelId);
      }
      const createdAt = Date.now();
      const content: ChannelContentV2 = { kind: 'disclosure', text, level, createdAt };
      const queued = prepareMessage(channel, content, createdAt, expiresAt);
      const operation = queued.pendingOutbound;
      const message: StoredPairwiseMessage = {
        messageId: operation.messageId,
        channelId,
        direction: 'sent',
        sequence: operation.sequence,
        kind: 'disclosure',
        content,
        createdAt: new Date(createdAt).toISOString(),
      };
      store.commitPairwiseOutbound(queued, message);
      await flushPending(queued);
      return message;
    },

    cancelAndClose(channelId) {
      const channel = channelById(channelId);
      if (channel.cancelledDisclosure) {
        // Retry persistence if a previous snapshot write failed after SQLite committed.
        store.upsertPairwiseChannel(channel);
        return channel.cancelledDisclosure;
      }
      if (channel.pendingOutbound?.kind !== 'channel-message') throw new Error('No pending disclosure');
      const outcome = channel.disclosureDispatched === false ? 'not-sent' : 'unknown';
      queueClose({ ...channel, cancelledDisclosure: outcome });
      cancelAttempts(store, channel.pendingOutbound.messageId);
      disconnectDirect(channelId);
      return outcome;
    },

    async close(channelId): Promise<StoredPairwiseChannel> {
      let channel = channelById(channelId);
      if (channel.pendingOutbound) {
        await flushPending(retireExpired(channel));
        channel = channelById(channelId);
        if (channel.pendingOutbound) throw new Error('Another channel operation is pending');
      }
      if (channel.status === 'closed') return channel;
      if (channel.status !== 'active' || !channel.partnerRelationshipId) {
        throw new Error('Pairwise channel is not active');
      }
      return flushPending(queueClose(channel));
    },

    getByMatchId(matchId: string): StoredPairwiseChannel | null {
      return store.getPairwiseChannelByMatchId(matchId);
    },

    getByChannelId(channelId: string): StoredPairwiseChannel | null {
      return store.listPairwiseChannels().find((channel) => channel.channelId === channelId) ?? null;
    },

    listMessages(channelId: string): StoredPairwiseMessage[] {
      return store.listPairwiseMessages(channelId);
    },

    list(): StoredPairwiseChannel[] {
      return store.listPairwiseChannels();
    },
  };
}

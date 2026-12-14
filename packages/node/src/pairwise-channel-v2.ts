/** Durable protocol v2 consent and pairwise channel establishment. */

import { setTimeout as delay } from 'node:timers/promises';
import {
  createChannelCloseOperationV2,
  createChannelMessageOperationV2,
  createConsentAcceptV2,
  createConsentOfferV2,
  createMailboxEnvelopeId,
  createPairwiseChannelId,
  decodeBase64,
  deriveSharedSecret,
  decryptChannelOperationV2,
  decryptChannelContentV2,
  encryptChannelOperationV2,
  encryptRelationshipMessage,
  generateRelationshipKeyMaterial,
  type ConsentAcceptV2,
  type ConsentOfferV2,
  type ChannelContentV2,
  type ChannelOperationV2,
  type PublicationMailboxRecipient,
  type RelationshipMessageV2,
} from '@resonance/core';
import { openDirectChannel, type DirectChannel, type DirectPath } from './direct-channel.js';
import { readIce, type IceConfig } from './ice-signaling.js';
import type { RelayClient } from './relay-client.js';
import type {
  LocalStore,
  StoredMailboxMatch,
  StoredPairwiseChannel,
  StoredPairwiseMessage,
  StoredPublication,
} from './store.js';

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
export interface PairwiseChannelManagerV2 {
  openDirect(channelId: string, config: IceConfig, onMessage?: (message: StoredPairwiseMessage) => void): Promise<DirectPath>;
  disconnectDirect(channelId: string): void;
  initiate(matchId: string): Promise<StoredPairwiseChannel>;
  syncMailboxes(scope?: MailboxSyncScope): Promise<PairwiseChannelSyncResult>;
  sendDisclosure(
    channelId: string,
    text: string,
    level: ChannelContentV2['level'],
  ): Promise<StoredPairwiseMessage>;
  close(channelId: string): Promise<StoredPairwiseChannel>;
  getByMatchId(matchId: string): StoredPairwiseChannel | null;
  getByChannelId(channelId: string): StoredPairwiseChannel | null;
  listMessages(channelId: string): StoredPairwiseMessage[];
  list(): StoredPairwiseChannel[];
}

export function createPairwiseChannelManagerV2(
  store: LocalStore,
  relayClient: RelayClient,
): PairwiseChannelManagerV2 {
  const direct = new Map<string, DirectChannel>();
  function disconnectDirect(channelId: string) {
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
    if (!publication || publication.tombstone) {
      throw new Error(`Active local publication is unavailable for match ${match.matchId}`);
    }
    return publication;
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
    if (message.matchId !== match.matchId
      || message.recipientPublicationId !== match.publicationId
      || message.senderPublicationId !== match.partnerPublicationId
      || message.senderPublicationKey !== match.notice.payload.partnerPublicationKey) {
      throw new Error('Relationship message is not from the matched publication');
    }
    if (message.expiresAt <= Date.now()) throw new Error('Relationship message has expired');
  }

  // Crossed offers and late responses may confirm the original binding, never rotate it.
  function checkEstablishedBinding(channel: StoredPairwiseChannel, message: RelationshipMessageV2): void {
    if (channel.channelId && (channel.partnerRelationshipId !== message.senderRelationshipId
      || channel.partnerRelationshipKey !== message.senderRelationshipKey
      || channel.partnerChannelKey !== message.senderChannelKey
      || channel.partnerMailbox?.id !== message.senderMailbox.id
      || channel.partnerMailbox.encryptionKey !== message.senderMailbox.encryptionKey)) {
      throw new Error('Matched publication attempted to replace established relationship keys');
    }
  }

  async function sendAcceptance(
    acceptance: ConsentAcceptV2,
    publication: StoredPublication,
    match: StoredMailboxMatch,
  ): Promise<boolean> {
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
    const current = store.getPairwiseChannelByMatchId(match.matchId)!;
    if (current.status !== 'accept-pending' || current.accept?.messageId !== acceptance.messageId) return false;
    store.upsertPairwiseChannel({ ...current, status: 'active', updatedAt: new Date().toISOString() });
    return true;
  }

  async function handleOffer(
    offer: ConsentOfferV2,
    publication: StoredPublication,
    match: StoredMailboxMatch,
  ): Promise<boolean> {
    const existing = store.getPairwiseChannelByMatchId(match.matchId);
    if (existing) checkEstablishedBinding(existing, offer);
    if (existing?.status === 'closed' || existing?.status === 'closing') return false;

    const existingAcceptance = existing?.accept;
    if (existingAcceptance?.offerId === offer.messageId) {
      return sendAcceptance(existingAcceptance, publication, match);
    }

    const localKeys = existing?.localKeys ?? generateRelationshipKeyMaterial();
    const acceptance = createConsentAcceptV2(
      offer,
      publication.record,
      publication.keys,
      localKeys,
      Date.now(),
      offer.expiresAt,
    );
    if (existing?.status === 'active') {
      // A crossed offer arrived after the peer already accepted ours. Keep
      // its exact reply for redelivery without resetting channel progress.
      store.upsertPairwiseChannel({ ...existing, accept: acceptance, updatedAt: new Date().toISOString() });
      return sendAcceptance(acceptance, publication, match);
    }
    const sharedKey = deriveSharedSecret(
      localKeys.channelKeyPair.secretKey,
      decodeBase64(offer.senderChannelKey),
    );
    const now = new Date().toISOString();
    const pending: StoredPairwiseChannel = {
      channelId: acceptance.channelId,
      matchId: match.matchId,
      localPublicationId: publication.publicationId,
      partnerPublicationId: match.partnerPublicationId,
      role: existing?.role ?? 'responder',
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
      offer: existing?.offer ?? offer,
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
      throw new Error('Consent acceptance does not reference a local offer');
    }
    if (acceptance.recipientRelationshipId !== existing.localKeys.relationshipId) {
      throw new Error('Consent acceptance targets a different relationship identity');
    }
    const expectedChannelId = createPairwiseChannelId(
      match.matchId,
      existing.localKeys.relationshipId,
      acceptance.senderRelationshipId,
    );
    if (acceptance.channelId !== expectedChannelId
      || (existing.channelId && existing.channelId !== expectedChannelId)) {
      throw new Error('Consent acceptance channel binding is invalid');
    }
    checkEstablishedBinding(existing, acceptance);
    if (existing.status === 'closed' || existing.status === 'closing' || existing.status === 'active') return false;
    const sharedKey = deriveSharedSecret(
      existing.localKeys.channelKeyPair.secretKey,
      decodeBase64(acceptance.senderChannelKey),
    );
    store.upsertPairwiseChannel({
      ...existing,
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

  async function flushPending(channel: StoredPairwiseChannel): Promise<StoredPairwiseChannel> {
    if (!channel.pendingOutbound) return channel;
    if (!channel.partnerMailbox || !channel.partnerRelationshipId) {
      throw new Error('Pairwise channel is missing its partner mailbox');
    }
    const link = channel.channelId && direct.get(channel.channelId);
    if (link) {
      await link.send(channel.pendingOutbound);
    } else {
      const envelope = encryptChannelOperationV2(channel.pendingOutbound, channel.partnerMailbox);
      await relayClient.depositRelationshipMailboxEnvelope(channel.partnerRelationshipId, channel.localKeys, envelope);
    }
    // A peer can commit an inbound operation while we await its ACK.
    const current = store.getPairwiseChannelByMatchId(channel.matchId)!;
    if (current.pendingOutbound?.messageId !== channel.pendingOutbound.messageId) return current;
    const sent = {
      ...current,
      status: channel.pendingOutbound.kind === 'channel-close' ? 'closed' as const : current.status,
      pendingOutbound: null,
      updatedAt: new Date().toISOString(),
    };
    store.upsertPairwiseChannel(sent);
    if (link && channel.pendingOutbound.kind === 'channel-close') {
      // Our ACK can overtake a simultaneous peer close. Keep the socket and
      // store open through the peer's retry window, including on CLI exit.
      await delay(4000);
      if (direct.get(channel.channelId!) === link) disconnectDirect(channel.channelId!);
      return store.getPairwiseChannelByMatchId(channel.matchId)!;
    }
    return sent;
  }

  function commitIncoming(channel: StoredPairwiseChannel, operation: ChannelOperationV2, envelopeId: string) {
    let message: StoredPairwiseMessage;
    if (operation.kind === 'channel-message') {
      const content = decryptChannelContentV2(operation, channel.sharedKey!);
      message = {
        messageId: operation.messageId,
        channelId: operation.channelId,
        direction: 'received',
        sequence: operation.sequence,
        kind: 'disclosure',
        content,
        createdAt: new Date(operation.createdAt).toISOString(),
      };
    } else {
      message = {
        messageId: operation.messageId,
        channelId: operation.channelId,
        direction: 'received',
        sequence: operation.sequence,
        kind: 'close',
        content: null,
        createdAt: new Date(operation.createdAt).toISOString(),
      };
    }
    // Persist content and the sequence watermark before acknowledging either transport.
    channel = {
      ...channel,
      status: operation.kind === 'channel-close' ? 'closed' : channel.status,
      lastInboundSequence: operation.sequence,
      updatedAt: new Date().toISOString(),
    };
    store.commitPairwiseInbound(channel, message, envelopeId, channel.localKeys.mailboxId);
    return { channel, message };
  }

  async function syncRelationshipMailboxes(scope?: MailboxSyncScope): Promise<number> {
    let processed = 0;
    for (const listed of store.listPairwiseChannels()) {
      if (scope && !scope.relationshipIds.includes(listed.localKeys.relationshipId)) continue;
      let channel = store.getPairwiseChannelByMatchId(listed.matchId)!;
      if (channel.pendingOutbound && !scope?.receiveOnly) channel = await flushPending(channel);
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
      incoming.sort((a, b) => a.operation.sequence - b.operation.sequence);
      for (const { envelope, operation } of incoming) {
        if (store.hasMailboxReceipt(envelope.envelopeId)) {
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        if (operation.channelId !== channel.channelId
          || operation.senderRelationshipId !== channel.partnerRelationshipId
          || operation.senderRelationshipKey !== channel.partnerRelationshipKey
          || operation.recipientRelationshipId !== channel.localKeys.relationshipId) {
          store.recordMailboxReceipt(envelope.envelopeId, channel.localKeys.mailboxId, 'foreign-channel-operation');
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        if (operation.expiresAt <= Date.now()) {
          store.recordMailboxReceipt(envelope.envelopeId, channel.localKeys.mailboxId, 'expired-channel-operation');
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        if (operation.sequence <= channel.lastInboundSequence) {
          store.recordMailboxReceipt(envelope.envelopeId, channel.localKeys.mailboxId, 'duplicate-channel-operation');
          acknowledgements.push(envelope.envelopeId);
          continue;
        }
        if (operation.sequence !== channel.lastInboundSequence + 1) continue;

        channel = commitIncoming(channel, operation, envelope.envelopeId).channel;
        if (channel.status === 'closed') disconnectDirect(operation.channelId);
        acknowledgements.push(envelope.envelopeId);
        processed++;
      }
      if (acknowledgements.length > 0) {
        await relayClient.acknowledgeRelationshipMailbox(channel.localKeys, acknowledgements);
      }
    }
    return processed;
  }

  return {
    disconnectDirect,
    async openDirect(channelId, config, onMessage) {
      if (direct.size) throw new Error('A direct channel is already open');
      const channel = channelById(channelId);
      let peerClosed = false;
      const link = openDirectChannel(channel, config, store, relayClient, operation => {
        const current = store.getPairwiseChannelByMatchId(channel.matchId);
        if (!current || current.channelId !== channelId) return false;
        if (operation.channelId !== channelId || operation.senderRelationshipId !== current.partnerRelationshipId
          || operation.senderRelationshipKey !== current.partnerRelationshipKey
          || operation.recipientRelationshipId !== current.localKeys.relationshipId
          || operation.expiresAt <= Date.now()) return false;
        const id = createMailboxEnvelopeId(operation.messageId, current.localKeys.mailboxId);
        if (operation.sequence <= current.lastInboundSequence) {
          return store.hasMailboxReceipt(id, 'channel-operation');
        }
        const simultaneousClose = !peerClosed && operation.kind === 'channel-close'
          && (current.status === 'closing' || current.status === 'closed');
        if ((current.status !== 'active' && !simultaneousClose)
          || operation.sequence !== current.lastInboundSequence + 1) return false;
        const { message } = commitIncoming(current, operation, id);
        if (message.kind === 'close') {
          peerClosed = true;
          // Keep the receiver alive briefly to re-ACK an exact close retry.
          setTimeout(() => { if (direct.get(channelId) === link) disconnectDirect(channelId); }, 4000).unref();
        }
        onMessage?.(message);
        return true;
      });
      direct.set(channelId, link);
      try {
        return await link.ready;
      } catch (error) {
        if (direct.get(channelId) === link) disconnectDirect(channelId);
        throw error;
      }
    },
    async initiate(matchId: string): Promise<StoredPairwiseChannel> {
      const match = findMatch(matchId);
      const publication = publicationForMatch(match);
      const recipient = partnerRecipient(match);
      let channel = store.getPairwiseChannelByMatchId(matchId);
      if (!channel) {
        const localKeys = generateRelationshipKeyMaterial();
        const now = Date.now();
        const offer = createConsentOfferV2(
          matchId,
          publication.record,
          recipient,
          publication.keys,
          localKeys,
          now,
          Math.min(match.notice.payload.expiresAt, publication.record.expiresAt),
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
        if (channel.offer.expiresAt <= Date.now()) throw new Error('Consent offer has expired');
        const envelope = encryptRelationshipMessage(channel.offer, recipient);
        await relayClient.depositMailboxEnvelope(
          matchId,
          publication.record,
          recipient,
          publication.keys,
          envelope,
        );
        const current = store.getPairwiseChannelByMatchId(matchId)!;
        if (current.status === 'offer-pending' && current.offer.messageId === channel.offer.messageId) {
          store.upsertPairwiseChannel({ ...current, status: 'offer-sent', updatedAt: new Date().toISOString() });
        }
      }
      return store.getPairwiseChannelByMatchId(matchId)!;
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

        for (const message of inbox.relationshipMessages) {
          const envelopeId = createMailboxEnvelopeId(message.messageId, publication.record.mailbox.id);
          if (store.hasMailboxReceipt(envelopeId)) continue;
          const match = findMatch(message.matchId, publication.publicationId);
          verifyCounterparty(message, match);
          const activated = message.kind === 'consent-offer'
            ? await handleOffer(message, publication, match)
            : handleAcceptance(message, match);
          store.recordMailboxReceipt(envelopeId, publication.record.mailbox.id, 'relationship-message');
          messagesProcessed++;
          if (activated) channelsActivated++;
        }

        if (inbox.envelopes.length > 0) {
          await relayClient.acknowledgeMailbox(
            publication.record,
            publication.keys,
            inbox.envelopes.map((envelope) => envelope.envelopeId),
          );
        }
      }
      const channelOperationsProcessed = await syncRelationshipMailboxes(scope);
      return { matchesAdded, messagesProcessed, channelsActivated, channelOperationsProcessed };
    },

    async sendDisclosure(channelId, text, level): Promise<StoredPairwiseMessage> {
      let channel = channelById(channelId);
      if (channel.pendingOutbound) {
        await flushPending(channel);
        channel = channelById(channelId);
        if (channel.pendingOutbound) throw new Error('Another channel operation is pending');
      }
      if (channel.status !== 'active' || !channel.sharedKey || !channel.partnerRelationshipId) {
        throw new Error('Pairwise channel is not active');
      }
      const createdAt = Date.now();
      const content: ChannelContentV2 = { kind: 'disclosure', text, level, createdAt };
      const operation = createChannelMessageOperationV2(
        channelId,
        channel.partnerRelationshipId,
        channel.nextOutboundSequence,
        content,
        channel.sharedKey,
        channel.localKeys,
        createdAt,
      );
      const message: StoredPairwiseMessage = {
        messageId: operation.messageId,
        channelId,
        direction: 'sent',
        sequence: operation.sequence,
        kind: 'disclosure',
        content,
        createdAt: new Date(createdAt).toISOString(),
      };
      channel = {
        ...channel,
        nextOutboundSequence: channel.nextOutboundSequence + 1,
        pendingOutbound: operation,
        updatedAt: new Date().toISOString(),
      };
      store.commitPairwiseOutbound(channel, message);
      await flushPending(channel);
      return message;
    },

    async close(channelId): Promise<StoredPairwiseChannel> {
      let channel = channelById(channelId);
      if (channel.pendingOutbound) {
        await flushPending(channel);
        channel = channelById(channelId);
        if (channel.pendingOutbound) throw new Error('Another channel operation is pending');
      }
      if (channel.status === 'closed') return channel;
      if (channel.status !== 'active' || !channel.partnerRelationshipId) {
        throw new Error('Pairwise channel is not active');
      }
      const createdAt = Date.now();
      const operation: ChannelOperationV2 = createChannelCloseOperationV2(
        channelId,
        channel.partnerRelationshipId,
        channel.nextOutboundSequence,
        channel.localKeys,
        createdAt,
      );
      const message: StoredPairwiseMessage = {
        messageId: operation.messageId,
        channelId,
        direction: 'sent',
        sequence: operation.sequence,
        kind: 'close',
        content: null,
        createdAt: new Date(createdAt).toISOString(),
      };
      channel = {
        ...channel,
        status: 'closing',
        nextOutboundSequence: channel.nextOutboundSequence + 1,
        pendingOutbound: operation,
        updatedAt: new Date().toISOString(),
      };
      store.commitPairwiseOutbound(channel, message);
      return flushPending(channel);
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

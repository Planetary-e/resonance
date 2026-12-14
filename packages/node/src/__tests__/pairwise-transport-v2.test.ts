import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_FILENAME, deriveStoreKey, IDENTITY_FILENAME } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createChannelCloseOperationV2, createConsentAcceptV2, createConsentOfferV2,
  createDeterministicMatchId, createPublicationRecord, deriveSharedSecret,
  decryptChannelOperationV2, encryptChannelOperationV2, verifyChannelOperationV2, generatePublicationKeyMaterial, generateRelationshipKeyMaterial,
  type EncryptedMailboxEnvelope,
} from '@resonance/core';
import { createPairwiseChannelManagerV2 } from '../pairwise-channel-v2.js';
import { createPairwiseTransport, type PairwiseDirectTransportV2 } from '../pairwise-transport-v2.js';
import { PrivateOperationError } from '../private-operation.js';
import { createRelayClient, type RelayClient } from '../relay-client.js';
import { openStoreAsync, type LocalStore } from '../store.js';

const stores: LocalStore[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const store of stores.splice(0)) store.close();
});

async function pair() {
  const a = await openStoreAsync(':memory:', randomBytes(32));
  const b = await openStoreAsync(':memory:', randomBytes(32));
  stores.push(a, b);
  const pa = generatePublicationKeyMaterial(), pb = generatePublicationKeyMaterial();
  const ka = generateRelationshipKeyMaterial(), kb = generateRelationshipKeyMaterial();
  const now = Date.now();
  const input = {
    groupId: 'transport', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64),
    createdAt: now, expiresAt: now + 86_400_000,
  };
  const alice = createPublicationRecord({ ...input, itemType: 'offer' }, pa);
  const bob = createPublicationRecord({ ...input, itemType: 'need' }, pb);
  const matchId = createDeterministicMatchId(alice.publicationId, bob.publicationId);
  const offer = createConsentOfferV2(matchId, alice, bob, pa, ka);
  const accept = createConsentAcceptV2(offer, bob, pb, kb);
  const id = accept.channelId;
  for (const [store, localKeys, peer, partner, role] of [
    [a, ka, kb, accept, 'initiator'], [b, kb, ka, offer, 'responder'],
  ] as const) {
    store.upsertPairwiseChannel({
      channelId: id, matchId, role, status: 'active', localKeys, offer, accept,
      localPublicationId: partner.recipientPublicationId,
      partnerPublicationId: partner.senderPublicationId,
      partnerRelationshipId: partner.senderRelationshipId,
      partnerRelationshipKey: partner.senderRelationshipKey,
      partnerChannelKey: partner.senderChannelKey,
      partnerMailbox: partner.senderMailbox,
      sharedKey: deriveSharedSecret(localKeys.channelKeyPair.secretKey, peer.channelKeyPair.publicKey),
      nextOutboundSequence: 0, lastInboundSequence: -1, pendingOutbound: null,
      createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
    });
  }
  const deposit = vi.fn<RelayClient['depositRelationshipMailboxEnvelope']>()
    .mockResolvedValue({ ref: 'relay', status: 'ok' });
  const relay = {
    ...createRelayClient({ relayUrl: 'ws://127.0.0.1:9090' }),
    depositRelationshipMailboxEnvelope: deposit,
    fetchRelationshipMailbox: vi.fn<RelayClient['fetchRelationshipMailbox']>().mockResolvedValue({ envelopes: [] }),
  };
  const allowDirect = vi.fn((channelId: string) => channelId === id);
  const send = vi.fn<PairwiseDirectTransportV2['send']>();
  const stop = vi.fn();
  const link = (channelId: string) => allowDirect(channelId) ? { send, stop } : undefined;
  const sender = createPairwiseChannelManagerV2(a, relay, link);
  const receiver = createPairwiseChannelManagerV2(b, relay, channel => allowDirect(channel) ? {
    async send(operation) {
      if (!sender.receiveDirect(channel, operation)) throw new Error('unconfirmed');
    },
    stop,
  } : undefined);
  send.mockImplementation(async operation => {
    if (!receiver.receiveDirect(id, operation)) throw new Error('unconfirmed');
  });
  return { id, sender, receiver, deposit, allowDirect, send, stop, relay, a, b, ka, kb, accept, link };
}

describe('v2 pairwise channel delivery', () => {
  it('binds the owner deadline before dispatch and keeps the seven-day default', async () => {
    const { id, sender, send, deposit, kb } = await pair();
    vi.useFakeTimers();
    const now = Date.now();
    const expiresAt = now + 5_000;
    send.mockRejectedValueOnce(new Error('offline'));
    deposit.mockRejectedValueOnce(new Error('offline'));
    await expect(sender.sendDisclosure(id, 'synthetic', 'general', expiresAt)).rejects.toThrow();
    const saved = sender.getByChannelId(id)!.pendingOutbound!;
    expect(saved.expiresAt - saved.createdAt).toBe(5_000);
    expect(verifyChannelOperationV2({ ...saved, expiresAt: expiresAt + 1 })).toBe(false);
    const envelope = deposit.mock.calls[0][2];
    expect(() => decryptChannelOperationV2({ ...envelope, expiresAt: expiresAt + 1 }, kb)).toThrow(/binding/);
    expect(send.mock.calls[0][0]).toEqual(saved);
    expect(decryptChannelOperationV2(deposit.mock.calls[0][2], kb)).toEqual(saved);
    await vi.advanceTimersByTimeAsync(1_000);
    await sender.syncMailboxes();
    expect(decryptChannelOperationV2(deposit.mock.calls[1][2], kb)).toEqual(saved);
    await sender.sendDisclosure(id, 'synthetic', 'specific');
    const standard = deposit.mock.calls[2][2];
    expect(standard.expiresAt - standard.createdAt).toBe(7 * 86_400_000);
  });

  it('rejects invalid deadlines before flushing and rechecks after waiting for a prior send', async () => {
    const { id, sender, send, deposit } = await pair();
    vi.useFakeTimers();
    const now = Date.now();
    const prior = Promise.withResolvers<void>();
    send.mockReturnValueOnce(prior.promise);
    const first = sender.sendDisclosure(id, 'synthetic', 'general');
    for (const invalid of [now - 1, now, now + 1.5, NaN, Infinity, now + 31 * 86_400_000]) {
      await expect(sender.sendDisclosure(id, 'synthetic', 'general', invalid)).rejects.toThrow(/deadline/);
    }
    const delayed = sender.sendDisclosure(id, 'synthetic', 'general', now + 500);
    vi.setSystemTime(now + 500);
    prior.resolve();
    await first;
    await expect(delayed).rejects.toThrow(/deadline/);
    expect(send).toHaveBeenCalledTimes(1);
    expect(deposit).not.toHaveBeenCalled();
    expect(sender.getByChannelId(id)?.nextOutboundSequence).toBe(1);
    expect(sender.listMessages(id)).toHaveLength(1);
  });

  it('stops a silent direct attempt at expiry without depositing or renewing on retry', async () => {
    const { id, sender, send, stop, deposit } = await pair();
    vi.useFakeTimers();
    send.mockReturnValueOnce(new Promise(() => {}));
    const deadline = Date.now() + 500;
    const failure = expect(sender.sendDisclosure(id, 'synthetic', 'general', deadline))
      .rejects.toMatchObject({ outcome: 'unknown' });
    await vi.advanceTimersByTimeAsync(500);
    await failure;
    expect(stop).toHaveBeenCalledOnce();
    vi.setSystemTime(deadline - 1);
    await sender.syncMailboxes();
    expect(deposit).not.toHaveBeenCalled();
    expect(sender.getByChannelId(id)?.pendingOutbound).toBeNull();
    expect(send).toHaveBeenCalledOnce();
  });

  it('checks wall time again before fallback and while a private deposit is queued', async () => {
    const { id, sender, send, deposit, ka, kb, accept } = await pair();
    vi.useFakeTimers();
    const deadline = Date.now() + 5_000;
    send.mockImplementationOnce(async () => {
      vi.setSystemTime(deadline);
      throw new Error('unconfirmed');
    });
    await expect(sender.sendDisclosure(id, 'synthetic', 'general', deadline)).rejects.toThrow(/expired/);
    expect(deposit).not.toHaveBeenCalled();

    const privateRelay = createRelayClient({
      relayUrl: 'ws://127.0.0.1:9090', privateEntryUrls: ['ws://127.0.0.1:9091'],
      privateTraffic: { batchWindowMs: 100, jitterMs: 0 },
    });
    try {
      const envelope = encryptChannelOperationV2(send.mock.calls[0][0], accept.senderMailbox);
      vi.setSystemTime(deadline - 1);
      const rejected = expect(privateRelay.depositRelationshipMailboxEnvelope(kb.relationshipId, ka, envelope))
        .rejects.toMatchObject({ outcome: 'not-sent', message: expect.stringMatching(/expired/) });
      await vi.advanceTimersByTimeAsync(200);
      await rejected;
    } finally { privateRelay.disconnect(); }
  });

  it.each([false, true])('waits for the signed previous slot or its deadline (expired=%s)', async expired => {
    const { id, sender, receiver, deposit, allowDirect, relay, kb } = await pair();
    vi.useFakeTimers();
    const expiresAt = Date.now() + 5_000;
    allowDirect.mockReturnValue(false);
    await sender.sendDisclosure(id, 'synthetic', 'general', expiresAt);
    await sender.close(id);
    const [queued, terminal] = deposit.mock.calls.map(call => call[2]);
    const disclosure = decryptChannelOperationV2(queued, kb);
    const close = decryptChannelOperationV2(terminal, kb);
    expect(close).toMatchObject({ sequence: 1, cancelledSequence: 0, cancelAfter: expiresAt });
    expect(verifyChannelOperationV2({ ...close, cancelAfter: expiresAt - 1 })).toBe(false);
    allowDirect.mockReturnValue(true);
    expect(receiver.receiveDirect(id, close)).toBe(false);
    const ack = vi.spyOn(relay, 'acknowledgeRelationshipMailbox').mockResolvedValue({ ref: 'relay', status: 'ok' });
    relay.fetchRelationshipMailbox.mockResolvedValueOnce({ envelopes: [terminal] });
    await receiver.syncMailboxes();
    expect(ack).not.toHaveBeenCalled();
    relay.fetchRelationshipMailbox.mockImplementationOnce(async () => {
      // The relay can be behind the recipient, or the page can arrive late.
      if (expired) vi.setSystemTime(expiresAt);
      return { envelopes: [terminal, queued] };
    });
    await receiver.syncMailboxes();
    expect(ack.mock.calls[0][1]).toHaveLength(2);
    expect(receiver.listMessages(id).map(m => m.kind)).toEqual(expired ? ['close'] : ['disclosure', 'close']);
    vi.setSystemTime(expiresAt);
    expect(receiver.receiveDirect(id, disclosure)).toBe(false);
    expect(receiver.listMessages(id)).toHaveLength(expired ? 1 : 2);
    expect(receiver.getByChannelId(id)?.lastInboundSequence).toBe(1);
  });

  it('accepts a direct close at the exact cutoff without accepting expired content', async () => {
    const { id, sender, receiver, deposit, allowDirect, kb } = await pair();
    vi.useFakeTimers();
    const expiresAt = Date.now() + 5_000;
    allowDirect.mockReturnValue(false);
    await sender.sendDisclosure(id, 'synthetic', 'general', expiresAt);
    await sender.close(id);
    const [disclosure, close] = deposit.mock.calls.map(call => decryptChannelOperationV2(call[2], kb));
    allowDirect.mockReturnValue(true);
    vi.setSystemTime(expiresAt);
    expect(receiver.receiveDirect(id, disclosure)).toBe(false);
    expect(receiver.receiveDirect(id, close)).toBe(true);
    expect(receiver.receiveDirect(id, close)).toBe(true);
    expect(receiver.listMessages(id).map(m => m.kind)).toEqual(['close']);
  });

  it.each(['direct', 'mailbox'])('remembers an authenticated expiry from %s after clock rollback', async path => {
    const { id, sender, receiver, deposit, allowDirect, relay, kb } = await pair();
    vi.useFakeTimers();
    const expiresAt = Date.now() + 5_000;
    allowDirect.mockReturnValue(false);
    await sender.sendDisclosure(id, 'synthetic', 'general', expiresAt);
    const envelope = deposit.mock.calls[0][2];
    const operation = decryptChannelOperationV2(envelope, kb);
    allowDirect.mockReturnValue(true);
    vi.setSystemTime(expiresAt);
    vi.spyOn(relay, 'acknowledgeRelationshipMailbox').mockResolvedValue({ ref: 'relay', status: 'ok' });
    relay.fetchRelationshipMailbox.mockResolvedValue({ envelopes: [envelope] });
    if (path === 'direct') expect(receiver.receiveDirect(id, operation)).toBe(false);
    else await receiver.syncMailboxes();
    vi.setSystemTime(expiresAt - 1);
    expect(receiver.receiveDirect(id, operation)).toBe(false);
    await receiver.syncMailboxes();
    expect(receiver.listMessages(id)).toHaveLength(0);
  });

  it.each([false, true])('continues past one purged slot and then closes (default=%s)', async standard => {
    const { id, sender, receiver, deposit, allowDirect, kb } = await pair();
    vi.useFakeTimers();
    const expiresAt = Date.now() + (standard ? 7 * 86_400_000 : 5_000);
    allowDirect.mockReturnValue(false);
    await sender.sendDisclosure(id, 'synthetic', 'general', standard ? undefined : expiresAt);
    if (standard) vi.setSystemTime(expiresAt);
    if (!standard) await sender.sendDisclosure(id, 'synthetic', 'specific');
    await sender.close(id);
    const next = decryptChannelOperationV2(deposit.mock.calls[1][2], kb);
    allowDirect.mockReturnValue(true);
    if (!standard) {
      expect(receiver.receiveDirect(id, next)).toBe(false);
      vi.setSystemTime(expiresAt);
    }
    expect(receiver.receiveDirect(id, next)).toBe(true);
    if (!standard) expect(receiver.receiveDirect(id, decryptChannelOperationV2(deposit.mock.calls[2][2], kb))).toBe(true);
    expect(receiver.listMessages(id).map(m => m.sequence)).toEqual(standard ? [1] : [1, 2]);
    expect(receiver.getByChannelId(id)?.status).toBe('closed');
  });

  it('keeps the configured relay when direct access is absent or denied, including receive', async () => {
    const { id, sender, receiver, allowDirect, send, deposit, relay, a, b, kb, link } = await pair();
    const defaultSender = createPairwiseChannelManagerV2(a, relay);
    await defaultSender.sendDisclosure(id, 'default', 'general');
    allowDirect.mockReturnValue(false);
    await sender.sendDisclosure(id, 'private', 'specific');
    expect(send).not.toHaveBeenCalled();
    expect(deposit).toHaveBeenCalledTimes(2);
    const operation = decryptChannelOperationV2(deposit.mock.calls[0][2], kb);
    expect(receiver.receiveDirect(id, operation)).toBe(false);
    expect(createPairwiseChannelManagerV2(b, relay).receiveDirect(id, operation)).toBe(false);
    allowDirect.mockClear().mockReturnValue(true);
    const privateRelay = createRelayClient({
      relayUrl: 'ws://127.0.0.1:9090', privateEntryUrls: ['ws://127.0.0.1:9091'],
    });
    try {
      const privateManager = createPairwiseChannelManagerV2(a, {
        ...privateRelay, depositRelationshipMailboxEnvelope: deposit,
      }, link);
      await privateManager.sendDisclosure(id, 'stay private', 'general');
      expect(privateManager.receiveDirect(id, operation)).toBe(false);
      expect(allowDirect).not.toHaveBeenCalled();
      expect(deposit).toHaveBeenCalledTimes(3);
    } finally { privateRelay.disconnect(); }
    expect(receiver.listMessages(id)).toHaveLength(0);
  });

  it('rechecks direct permission after construction and keeps the pending message if revoked', async () => {
    const { a, id, link, send, allowDirect, ka, kb } = await pair();
    let allowed = true;
    const client = createRelayClient({
      relayUrl: 'ws://127.0.0.1:9090',
      assertDirectExchangeAllowed() { if (!allowed) throw new Error('permission revoked'); },
    });
    const manager = createPairwiseChannelManagerV2(a, client, link);
    allowed = false;
    expect(manager.receiveDirect(id, createChannelCloseOperationV2(id, ka.relationshipId, 0, kb))).toBe(false);
    await expect(manager.sendDisclosure(id, 'stay local', 'general')).rejects.toThrow('permission revoked');
    expect(allowDirect).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(manager.getByChannelId(id)?.pendingOutbound?.sequence).toBe(0);
    client.disconnect();
  });

  it('isolates cooldowns by channel, even when both use the same adapter', async () => {
    const { id, ka, accept } = await pair();
    const other = await pair();
    const send = vi.fn<PairwiseDirectTransportV2['send']>().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const selector = createPairwiseTransport(() => ({ send, stop() {} }));
    const relay = vi.fn(async () => {});
    await selector.deliver(createChannelCloseOperationV2(id, accept.senderRelationshipId, 0, ka), relay);
    await selector.deliver(createChannelCloseOperationV2(other.id, other.accept.senderRelationshipId, 0, other.ka), relay);
    expect(selector.getQuality(id)?.lastMode).toBe('relay-bridged');
    expect(selector.getQuality(other.id)?.lastMode).toBe('direct');
    expect(relay).toHaveBeenCalledTimes(1);
  });

  it('bounds a silent peer, cancels the attempt and gives the relay only the remaining time', async () => {
    const { sender, receiver, send, stop, deposit, id, kb } = await pair();
    vi.useFakeTimers();
    let resolveLate!: () => void;
    send.mockReturnValueOnce(new Promise(resolve => { resolveLate = resolve; }));
    const sending = sender.sendDisclosure(id, 'encrypted only', 'specific');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(deposit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await sending;
    const [operation] = send.mock.calls[0];
    expect(stop).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(operation)).not.toContain('encrypted only');
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(decryptChannelOperationV2(deposit.mock.calls[0][2], kb)).toEqual(operation);
    const deadline = deposit.mock.calls[0][3]!;
    expect(deadline - performance.now()).toBe(8_000);
    const client = createRelayClient({ relayUrl: 'ws://127.0.0.1:9090' });
    const [recipient, keys, envelope] = deposit.mock.calls[0];
    await expect(client.depositRelationshipMailboxEnvelope(recipient, keys, envelope, performance.now()))
      .rejects.toThrow('timeout');
    client.disconnect();
    expect(receiver.receiveDirect(id, operation)).toBe(true);
    resolveLate();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(sender.getTransportQuality(id)).toMatchObject({
      lastMode: 'relay-bridged', directAttempts: 1, directFailures: 1, retryDirectInMs: 22_000,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses a slow valid receipt once, bridges subsequent traffic and retries only on demand', async () => {
    const { sender, receiver, send, deposit, id, kb } = await pair();
    vi.useFakeTimers();
    send.mockImplementationOnce(async operation => {
      await new Promise(resolve => setTimeout(resolve, 1_100));
      if (!receiver.receiveDirect(id, operation)) throw new Error('unconfirmed');
    });
    const sending = sender.sendDisclosure(id, 'slow', 'general');
    await vi.advanceTimersByTimeAsync(1_100);
    await sending;
    expect(sender.getTransportQuality(id)).toMatchObject({
      lastMode: 'direct', lastDirectRttMs: 1_100, directFailures: 0,
    });
    expect(deposit).not.toHaveBeenCalled();
    await sender.sendDisclosure(id, 'via relay', 'general');
    receiver.receiveDirect(id, decryptChannelOperationV2(deposit.mock.calls[0][2], kb));
    expect(sender.getTransportQuality(id)?.lastMode).toBe('relay-bridged');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(1);
    await sender.close(id);
    expect(receiver.getByChannelId(id)?.status).toBe('closed');
    expect(sender.getTransportQuality(id)).toMatchObject({ lastMode: 'direct', directAttempts: 2 });
    expect(deposit).toHaveBeenCalledTimes(1);
  });

  it('rejects a bad signature, a conflicting sequence and a gap, and bridges an unconfirmed send', async () => {
    const { id, sender, receiver, send, deposit, ka, accept } = await pair();
    await sender.sendDisclosure(id, 'first', 'general');
    expect(receiver.receiveDirect(id, { ...send.mock.calls[0][0], signature: 'invalid' })).toBe(false);
    send.mockRejectedValueOnce(new Error('unconfirmed'));
    await sender.sendDisclosure(id, 'second', 'general');
    expect(sender.getTransportQuality(id)).toMatchObject({ lastMode: 'relay-bridged', directFailures: 1 });
    expect(deposit).toHaveBeenCalledTimes(1);
    for (const sequence of [0, 2]) {
      const close = createChannelCloseOperationV2(id, accept.senderRelationshipId, sequence, ka);
      expect(receiver.receiveDirect(id, close)).toBe(false);
    }
    expect(receiver.getByChannelId(id)).toMatchObject({ status: 'active', lastInboundSequence: 0 });
  });

  it.each(['disclosure', 'close'])('recovers a lost %s receipt when the relay is down', async kind => {
    const { id, sender, receiver, send, deposit } = await pair();
    vi.useFakeTimers();
    send.mockImplementationOnce(async operation => {
      receiver.receiveDirect(id, operation);
      throw new Error('receipt lost');
    });
    deposit.mockRejectedValue(new PrivateOperationError('PRIVATE_OPERATION_FAILED', 'not-sent', new Error('offline')));
    const result = kind === 'close' ? sender.close(id) : sender.sendDisclosure(id, 'once', 'general');
    await expect(result).rejects.toMatchObject({ outcome: 'unknown' });
    const pending = sender.getByChannelId(id)!.pendingOutbound!;
    expect(pending.messageId).toBe(receiver.listMessages(id)[0].messageId);
    await vi.advanceTimersByTimeAsync(30_000);
    await sender.syncMailboxes();
    expect(sender.getByChannelId(id)).toMatchObject({
      pendingOutbound: null, nextOutboundSequence: 1, status: kind === 'close' ? 'closed' : 'active',
    });
    expect(receiver.listMessages(id)).toHaveLength(1);
    expect(deposit).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
  });

  it('retains the inbound watermark across concurrent sends, mailbox fetch and direct receipts', async () => {
    const { id, sender, receiver, relay, send } = await pair();
    let resolveInbox!: (value: { envelopes: EncryptedMailboxEnvelope[] }) => void;
    relay.fetchRelationshipMailbox.mockReturnValueOnce(new Promise(resolve => { resolveInbox = resolve; }));
    const sync = sender.syncMailboxes();
    const outbound = sender.sendDisclosure(id, 'a', 'general');
    await receiver.sendDisclosure(id, 'b', 'general');
    await outbound;
    resolveInbox({ envelopes: [] });
    await sync;
    expect(send).toHaveBeenCalledTimes(1);
    for (const manager of [sender, receiver]) {
      expect(manager.getByChannelId(id)).toMatchObject({
        pendingOutbound: null, nextOutboundSequence: 1, lastInboundSequence: 0,
      });
    }
  });
});

describe('terminal disclosure cancellation', () => {
  it.each([true, false])('stops direct fallback across managers (committed=%s)', async committed => {
    const { id, sender, receiver, send, deposit, stop, a, relay } = await pair();
    const delayed = Promise.withResolvers<void>();
    send.mockImplementationOnce(operation => {
      if (committed) expect(receiver.receiveDirect(id, operation)).toBe(true);
      return delayed.promise;
    });
    const sending = sender.sendDisclosure(id, 'synthetic', 'general');
    const other = createPairwiseChannelManagerV2(a, relay);
    expect(other.cancelAndClose(id)).toBe('unknown');
    await expect(sending).rejects.toMatchObject({ outcome: 'unknown' });
    delayed.resolve();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(deposit).not.toHaveBeenCalled();
    await expect(sender.sendDisclosure(id, 'synthetic', 'general')).rejects.toThrow('not active');
    expect(deposit).not.toHaveBeenCalled();
    const close = other.getByChannelId(id)!.pendingOutbound!;
    expect(close.kind).toBe('channel-close');
    expect(receiver.receiveDirect(id, close)).toBe(true);
    expect(receiver.receiveDirect(id, close)).toBe(true);
    expect(receiver.receiveDirect(id, send.mock.calls[0][0])).toBe(committed);
    expect(receiver.listMessages(id).map(m => m.kind)).toEqual(committed ? ['disclosure', 'close'] : ['close']);
    expect(receiver.getByChannelId(id)?.lastInboundSequence).toBe(1);
  });

  it('keeps prior uncertainty across a denied retry, ignores late ACKs and isolates another channel', async () => {
    const { id, a, relay, deposit, sender, allowDirect } = await pair();
    const other = await pair();
    a.upsertPairwiseChannel(other.sender.getByChannelId(other.id)!);
    allowDirect.mockReturnValue(false);
    const late = Promise.withResolvers<{ ref: string; status: 'ok' }>();
    deposit.mockReturnValueOnce(late.promise);
    const pending = sender.sendDisclosure(id, 'synthetic', 'specific');
    const deny = createRelayClient({
      relayUrl: 'ws://127.0.0.1:9090', assertDirectExchangeAllowed() { throw new Error('denied'); },
    });
    const second = createPairwiseChannelManagerV2(a, deny);
    await expect(second.close(id)).rejects.toThrow('denied');
    expect(second.cancelAndClose(id)).toBe('unknown');
    deny.disconnect();
    late.resolve({ ref: 'relay', status: 'ok' });
    await expect(pending).rejects.toThrow('cancelled');
    expect(sender.getByChannelId(id)?.pendingOutbound?.kind).toBe('channel-close');
    expect(sender.listMessages(id).map(m => m.kind)).toEqual(['close']);
    await sender.sendDisclosure(other.id, 'synthetic', 'specific');
    expect(sender.getByChannelId(other.id)?.status).toBe('active');
    expect(deposit).toHaveBeenCalledTimes(2);
    expect(() => sender.cancelAndClose(other.id)).toThrow('No pending');
    expect(relay.fetchRelationshipMailbox).not.toHaveBeenCalled();
  });

  it('treats a pre-upgrade pending record as uncertain and cannot skip a second missing slot', async () => {
    const { id, a, sender, receiver, relay } = await pair();
    const original = sender.getByChannelId(id)!;
    a.upsertPairwiseChannel({ ...original, nextOutboundSequence: 1 });
    const offline = createPairwiseChannelManagerV2(a, {
      ...relay, async depositRelationshipMailboxEnvelope() { throw new Error('offline'); },
    });
    await expect(offline.sendDisclosure(id, 'synthetic', 'general')).rejects.toThrow('offline');
    a.upsertPairwiseChannel({ ...sender.getByChannelId(id)!, disclosureDispatched: undefined });
    expect(sender.cancelAndClose(id)).toBe('unknown');
    expect(receiver.receiveDirect(id, sender.getByChannelId(id)!.pendingOutbound!)).toBe(false);
    expect(receiver.listMessages(id)).toHaveLength(0);
  });
});

it('prevents stale snapshots from undoing withdrawal and recovers after exit without close', async () => {
  const { sender, id } = await pair();
  const data = mkdtempSync(join(tmpdir(), 'withdrawal-'));
  const password = 'synthetic-password';
  const file = join(data, DB_FILENAME);
  const identity = await createIdentityManager(join(data, IDENTITY_FILENAME)).create(password);
  const key = deriveStoreKey(identity);
  const client = createRelayClient({
    relayUrl: 'ws://127.0.0.1:9090', assertDirectExchangeAllowed() { throw new Error('offline'); },
  });
  const cli = fileURLToPath(new URL('../cli.ts', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', ...args], {
    encoding: 'utf8', env: { ...process.env, RESONANCE_DATA_DIR: data }, timeout: 10000,
  });
  const cancel = () => run(cli, 'channel', id, '--password', password, '--cancel-and-close',
    '--ice', 'nonexistent', '--relay', 'invalid');
  const store = await openStoreAsync(file, key);
  try {
    store.upsertPairwiseChannel(sender.getByChannelId(id)!);
    const manager = createPairwiseChannelManagerV2(store, client);
    await expect(manager.sendDisclosure(id, 'synthetic', 'general')).rejects.toThrow('offline');
    await expect(openStoreAsync(file, key)).rejects.toThrow('already open');
    expect(cancel().status).toBe(1);
    store.close({ persist: false });
    // Exit immediately after cancellation, leaving ownership recovery to the next process.
    const result = run('--input-type=module', '-e', `
      import { openStoreAsync, createRelayClient, createPairwiseChannelManagerV2,
        createIdentityManager, getDbPath, deriveStoreKey } from '@resonance/node';
      const identity = await createIdentityManager().load('synthetic-password');
      const store = await openStoreAsync(getDbPath(), deriveStoreKey(identity));
      const manager = createPairwiseChannelManagerV2(store, createRelayClient({ relayUrl: 'ws://127.0.0.1:9090' }));
      process.exit(manager.cancelAndClose(process.argv[1]) === 'not-sent' ? 0 : 1);
    `, id);
    expect(result.status).toBe(0);
    const reopened = await openStoreAsync(file, key);
    try {
      const current = createPairwiseChannelManagerV2(reopened, client);
      expect(current.getByChannelId(id)?.pendingOutbound?.kind).toBe('channel-close');
      expect(current.listMessages(id).map(m => m.kind)).toEqual(['close']);
    } finally { reopened.close({ persist: false }); }
    const retried = cancel();
    expect(retried.status).toBe(0);
    expect(retried.stdout.includes('before dispatch')).toBe(true);
    expect(retried.stdout.includes('synthetic')).toBe(false);
  } finally {
    store.close();
    client.disconnect();
    rmSync(data, { force: true, recursive: true });
  }
}, 20000);

it('refreshes only an expired cancellation close after a long offline interval', async () => {
  const { id, a, relay, deposit, receiver, kb } = await pair();
  vi.useFakeTimers();
  const manager = createPairwiseChannelManagerV2(a, relay);
  deposit.mockRejectedValueOnce(new Error('unconfirmed'));
  await expect(manager.sendDisclosure(id, 'synthetic', 'general')).rejects.toThrow('unconfirmed');
  expect(manager.cancelAndClose(id)).toBe('unknown');
  const expired = manager.getByChannelId(id)!.pendingOutbound!;
  vi.setSystemTime(expired.expiresAt + 1);
  await manager.close(id);
  expect(deposit).toHaveBeenCalledTimes(2);
  const close = decryptChannelOperationV2(deposit.mock.calls[1][2], kb);
  expect(close.kind).toBe('channel-close');
  expect(close.sequence).toBe(expired.sequence);
  expect(close.expiresAt).toBeGreaterThan(Date.now());
  expect(receiver.receiveDirect(id, close)).toBe(true);
  expect(manager.listMessages(id).map(m => m.kind)).toEqual(['close']);
});

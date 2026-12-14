import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  createChannelCloseOperationV2, createConsentAcceptV2, createConsentOfferV2, createPublicationRecord, encryptRelationshipMessage,
  createChannelMessageOperationV2, decryptChannelOperationV2, encryptChannelOperationV2,
  createPublicationTombstone, generateSigningKeyPair, hybridPublicKey,
  deriveSharedSecret, generatePublicationKeyMaterial, verifyConsentAcceptV2, verifyConsentOfferV2,
} from '@resonance/core';
import { createRelayServer, loadOrCreateRelayIdentity } from '@resonance/relay';
import { attest, releaseTask, type PeerPin } from './fixtures/verified-first-contact.js';
import * as hybridChannel from '../hybrid-channel.js';
import { createPairwiseChannelManagerV2 } from '../pairwise-channel-v2.js';
import { createRelayClient, type RelayClient } from '../relay-client.js';
import { openStoreAsync } from '../store.js';

async function pair(hybridResponses = false) {
  const dir = mkdtempSync(join(tmpdir(), 'pairwise-recovery-'));
  const persistDir = join(dir, 'relay');
  const server = (port: number) => createRelayServer({
    host: '127.0.0.1', port, persistDir, hybridResponses,
  });
  const identity = hybridResponses && loadOrCreateRelayIdentity(persistDir);
  const pin = identity && { did: identity.did, mlDsa65: hybridPublicKey(identity) };
  if (identity) identity.secretKey.fill(0);
  let relay = server(0);
  await relay.start();
  const port = relay.getListeningPort()!;
  const relayUrl = 'ws://127.0.0.1:' + port;
  const client = createRelayClient({ relayUrl, hybridResponsePins: pin ? new Map([[relayUrl, pin]]) : undefined });
  const cleanups: (() => void)[] = [];
  onTestFinished(async () => {
    client.disconnect();
    for (const close of cleanups) close();
    await relay.stop({ graceful: false });
    rmSync(dir, { recursive: true, force: true });
  });
  async function peer(type: 'offer' | 'need', name: string = type) {
    const key = randomBytes(32);
    const open = () => openStoreAsync(join(dir, name + '.db'), key);
    let store = await open();
    cleanups.push(() => store.close());
    const keys = generatePublicationKeyMaterial();
    const now = Date.now();
    const record = createPublicationRecord({
      groupId: 'public', fingerprintEpoch: 'pilot-static-v1', itemType: type,
      fingerprint: new Uint8Array(64).fill(42), createdAt: now, expiresAt: now + 86_400_000,
    }, keys);
    store.insertItem({ id: type, type, rawText: type, embedding: new Float32Array([1]), privacyLevel: 'medium' });
    store.insertPublication(type, record, keys);
    await client.submitPublicationOperation(record);
    return {
      record, keys,
      withdraw: () => store.setPublicationTombstone(type,
        createPublicationTombstone(record, 'withdrawn', keys.signingKeyPair, Date.now())),
      database: () => readFileSync(join(dir, name + '.db')),
      direct: () => createPairwiseChannelManagerV2(store, { ...client, allowsDirectChannels: true },
        () => ({ async send() {}, stop() {} })),
      manager: (overrides?: Partial<RelayClient>) => createPairwiseChannelManagerV2(store, { ...client, ...overrides }),
      reopen: async () => { store.close(); store = await open(); },
      publication: { publicationIds: [record.publicationId], relationshipIds: [] },
      matchId: () => store.listMailboxMatches()[0].matchId,
      notifications: (all = false) => store.listMatchNotifications({ all }),
    };
  }
  const alice = await peer('offer');
  const bob = await peer('need');
  await alice.manager().syncMailboxes();
  await bob.manager().syncMailboxes();
  return {
    alice, bob, client, peer, match: alice.matchId(), relayUrl,
    restart: async () => {
      await relay.stop({ graceful: false });
      relay = server(port);
      await relay.start();
    },
  };
}

it('recovers the exact consent after disconnect, relay restart and lost acceptance response', async () => {
  const { alice, bob, client, match, restart } = await pair();
  const offline = alice.manager({ async depositMailboxEnvelope() { throw new Error('offline'); } });
  await expect(offline.initiate(match)).rejects.toThrow('offline');
  const saved = offline.getByMatchId(match)!;
  expect(saved.status).toBe('offer-pending');
  await alice.reopen();
  expect(alice.notifications()).toEqual([]);
  expect(alice.notifications(true)).toMatchObject([{ matchId: match, status: 'handled' }]);
  const offered = await alice.manager().initiate(match);
  expect(offered.offer).toEqual(saved.offer);
  expect(offered.status).toBe('offer-sent');
  await restart();

  const interrupted = bob.manager({
    async depositMailboxEnvelope(...args) {
      await client.depositMailboxEnvelope(...args);
      throw new Error('reply lost');
    },
  });
  await expect(interrupted.syncMailboxes(bob.publication)).rejects.toThrow('reply lost');
  const pending = interrupted.getByMatchId(match)!;
  expect(pending.status).toBe('accept-pending');
  await expect(interrupted.openDirect(pending.channelId!, { stun: { host: '127.0.0.1', port: 3478 } }))
    .rejects.toThrow(/consent/);
  expect(interrupted.getTransportQuality(pending.channelId!)).toBeNull();
  await expect(interrupted.sendDisclosure(pending.channelId!, 'too soon', 'general')).rejects.toThrow('not active');
  await bob.reopen();
  expect(bob.notifications()).toEqual([]);
  expect(bob.notifications(true)).toMatchObject([{ matchId: match, status: 'handled' }]);
  await restart();
  await bob.manager().syncMailboxes({ publicationIds: [], relationshipIds: [] });
  expect(bob.manager().getByMatchId(match)?.status).toBe('accept-pending');

  // The initiator can consume the acceptance before the responder learns it arrived.
  expect((await alice.manager().syncMailboxes(alice.publication)).channelsActivated).toBe(1);
  const channel = alice.manager().getByMatchId(match)!;
  await alice.manager().sendDisclosure(channel.channelId!, 'first', 'specific');
  expect((await bob.manager().syncMailboxes()).channelsActivated).toBe(1);
  const recovered = bob.manager().getByMatchId(match)!;
  expect(recovered.accept).toEqual(pending.accept);
  expect(recovered.channelId).toBe(channel.channelId);
  expect(recovered.sharedKey).toEqual(channel.sharedKey);
  expect(bob.manager().listMessages(channel.channelId!)).toMatchObject([{ sequence: 0, content: { text: 'first' } }]);
  expect((await alice.manager().syncMailboxes()).messagesProcessed).toBe(0);
}, 15000);

it('refuses a deadline reached during a relay dial before handing over the envelope', async () => {
  const { alice, bob, match, client, relayUrl } = await pair();
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const id = alice.manager().getByMatchId(match)!.channelId!;
  const peer = bob.manager().getByChannelId(id)!.localKeys;
  const now = Date.now();
  const expiresAt = now + 30_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  let checks = 0;
  const delayed = createRelayClient({
    relayUrl,
    assertDirectExchangeAllowed() { if (++checks === 2) clock.mockReturnValue(expiresAt); },
  });
  try {
    const sender = alice.manager({ depositRelationshipMailboxEnvelope: delayed.depositRelationshipMailboxEnvelope });
    await expect(sender.sendDisclosure(id, 'synthetic', 'general', expiresAt)).rejects.toThrow(/expired/);
    expect(checks).toBe(2);
    expect(sender.getByChannelId(id)?.pendingOutbound).toBeNull();
    clock.mockReturnValue(now);
    expect((await client.fetchRelationshipMailbox(peer)).envelopes).toHaveLength(0);
  } finally { clock.mockRestore(); delayed.disconnect(); }
}, 15000);

it.each([false, true])('preserves a deadline across restart and closes after relay purge (hybrid=%s)', async hybrid => {
  const { alice, bob, client, id } = await activePair(hybrid);
  const peer = bob.manager().getByChannelId(id)!.localKeys;
  const offline = alice.manager({ async depositRelationshipMailboxEnvelope() { throw new Error('offline'); } });
  const expiresAt = Date.now() + 30_000;
  await expect(offline.sendDisclosure(id, 'synthetic', 'general', expiresAt)).rejects.toThrow('offline');
  const saved = offline.getByChannelId(id)!.pendingOutbound!;
  expect(saved.expiresAt).toBe(expiresAt);
  expect(!!saved.pqProof).toBe(hybrid);
  await alice.reopen();
  await alice.manager().syncMailboxes();
  const { envelopes } = await client.fetchRelationshipMailbox(peer);
  expect(envelopes.map(e => e.expiresAt)).toEqual([expiresAt]);
  expect(decryptChannelOperationV2(envelopes[0], peer)).toEqual(saved);
  await alice.reopen();

  const clock = vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
  try {
    expect((await client.fetchRelationshipMailbox(peer)).envelopes).toHaveLength(0);
    await alice.manager().close(id);
    await bob.manager().syncMailboxes();
    expect(bob.manager().getByChannelId(id)).toMatchObject({ status: 'closed', lastInboundSequence: 1 });
    await bob.reopen();
    clock.mockReturnValue(expiresAt - 1);
    expect(bob.direct().receiveDirect(id, saved)).toBe(false);
    expect(bob.manager().listMessages(id).map(m => m.kind)).toEqual(['close']);
  } finally { clock.mockRestore(); }
}, 20000);

it.each([false, true])('never retries expired content on reopen before close (hybrid=%s)', async hybrid => {
  const { alice, bob, client, id } = await activePair(hybrid);
  const offline = alice.manager({ async depositRelationshipMailboxEnvelope() { throw new Error('offline'); } });
  const expiresAt = Date.now() + 10_000;
  await expect(offline.sendDisclosure(id, 'synthetic', 'general', expiresAt)).rejects.toThrow('offline');
  await alice.reopen();
  const deposit = vi.fn(client.depositRelationshipMailboxEnvelope);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
  try {
    const sender = alice.manager({ depositRelationshipMailboxEnvelope: deposit });
    await sender.syncMailboxes();
    expect(deposit).not.toHaveBeenCalled();
    await alice.reopen();
    await alice.manager({ depositRelationshipMailboxEnvelope: deposit }).close(id);
    expect(deposit).toHaveBeenCalledOnce();
    await bob.manager().syncMailboxes();
    expect(bob.manager().listMessages(id).map(m => [m.sequence, m.kind])).toEqual([[1, 'close']]);
  } finally { clock.mockRestore(); }
}, 20000);

it('keeps a failed outbound commit when an earlier mailbox read completes and its ACK is lost', async () => {
  const { alice, bob, client, match, restart } = await pair();
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const id = alice.manager().getByMatchId(match)!.channelId!;
  await bob.manager().sendDisclosure(id, 'incoming', 'general');
  const interrupted = alice.manager({
    async fetchRelationshipMailbox(keys) {
      const inbox = await client.fetchRelationshipMailbox(keys);
      const offline = alice.manager({ async depositRelationshipMailboxEnvelope() { throw new Error('offline'); } });
      await expect(offline.sendDisclosure(id, 'outgoing', 'general')).rejects.toThrow('offline');
      return inbox;
    },
    async acknowledgeRelationshipMailbox() { throw new Error('ACK interrupted'); },
  });
  await expect(interrupted.syncMailboxes()).rejects.toThrow('ACK interrupted');
  await alice.reopen();
  await restart();
  expect(alice.manager().getByMatchId(match)).toMatchObject({
    nextOutboundSequence: 1, lastInboundSequence: 0, pendingOutbound: { sequence: 0 },
  });
  expect((await alice.manager().syncMailboxes()).channelOperationsProcessed).toBe(0);
  expect((await bob.manager().syncMailboxes()).channelOperationsProcessed).toBe(1);
  expect(alice.manager().listMessages(id)).toHaveLength(2);
  expect(bob.manager().listMessages(id)).toHaveLength(2);
}, 15000);

it('never rolls a close back when an earlier deposit completes late', async () => {
  const { alice, bob, client, match } = await pair();
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const id = alice.manager().getByMatchId(match)!.channelId!;
  const slow = alice.manager({
    async depositRelationshipMailboxEnvelope(...args) {
      const result = await client.depositRelationshipMailboxEnvelope(...args);
      await alice.manager().close(id);
      return result;
    },
  });
  await slow.sendDisclosure(id, 'last', 'general');
  expect(slow.getByChannelId(id)).toMatchObject({ status: 'closed', nextOutboundSequence: 2 });
  await bob.manager().syncMailboxes();
  expect(bob.manager().listMessages(id)).toMatchObject([{ sequence: 0, kind: 'disclosure' }, { sequence: 1, kind: 'close' }]);
}, 15000);

it('does not reopen a closed channel on a delayed acceptance of a crossed offer', async () => {
  const { alice, bob, match, restart } = await pair();
  await alice.manager().initiate(match);
  await bob.manager().initiate(match);
  await alice.manager().syncMailboxes(alice.publication);
  await bob.manager().syncMailboxes(bob.publication);
  const channel = alice.manager().getByMatchId(match)!;
  expect(channel.channelId).toBe(bob.manager().getByMatchId(match)?.channelId);
  await alice.manager().close(channel.channelId!);
  await alice.reopen();
  await restart();
  const result = await alice.manager().syncMailboxes(alice.publication);
  expect(result.messagesProcessed).toBe(1);
  expect(result.channelsActivated).toBe(0);
  expect(alice.manager().getByMatchId(match)).toMatchObject({
    status: 'closed', channelId: channel.channelId, nextOutboundSequence: 1,
  });
  await bob.manager().syncMailboxes();
  expect(bob.manager().getByMatchId(match)?.status).toBe('closed');
}, 15000);

it('resumes a saved acceptance on explicit Connect without an extra deposit on mailbox sync', async () => {
  const { alice, bob, match } = await pair();
  await alice.manager().initiate(match);
  const offline = bob.manager({ async depositMailboxEnvelope() { throw new Error('offline'); } });
  await expect(offline.syncMailboxes(bob.publication)).rejects.toThrow('offline');
  const pending = offline.getByMatchId(match)!;
  await bob.reopen();
  const resumed = await bob.manager().initiate(match);
  expect(resumed.status).toBe('active');
  expect(resumed.accept).toEqual(pending.accept);
  const noRepeat = bob.manager({ async depositMailboxEnvelope() { throw new Error('unexpected deposit'); } });
  expect((await noRepeat.syncMailboxes(bob.publication)).messagesProcessed).toBe(0);
  await alice.manager().syncMailboxes(alice.publication);
  expect(alice.manager().getByMatchId(match)?.channelId).toBe(resumed.channelId);
}, 15000);

function requireHybrid() {
  vi.stubEnv('RESONANCE_CHANNEL_PQ', 'require-hybrid');
  onTestFinished(() => { vi.unstubAllEnvs(); });
}

async function activePair(hybrid: boolean) {
  if (hybrid) requireHybrid();
  const { alice, bob, match, client } = await pair(hybrid);
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const channel = alice.manager().getByMatchId(match)!;
  expect(!!channel.offer.hybrid).toBe(hybrid);
  const scope = { publicationIds: [], relationshipIds: [channel.localKeys.relationshipId], receiveOnly: true };
  return { alice, bob, client, id: channel.channelId!, keys: channel.localKeys, scope };
}

it.each([false, true])('drains late mail after local close and reopen without a delivery receipt (hybrid=%s)', async hybrid => {
  const { alice, bob, client, id, keys, scope } = await activePair(hybrid);
  await bob.manager().sendDisclosure(id, 'authorized', 'general');
  const [first] = (await client.fetchRelationshipMailbox(keys)).envelopes;
  const original = decryptChannelOperationV2(first, keys);
  expect(alice.direct().receiveDirect(id, original)).toBe(true);
  await alice.manager().close(id);
  const history = alice.manager().listMessages(id);
  await bob.manager().sendDisclosure(id, 'late', 'general');
  await alice.reopen();
  const pending = (await client.fetchRelationshipMailbox(keys)).envelopes;
  expect(pending).toHaveLength(2);
  const late = decryptChannelOperationV2(pending.find(e => e.envelopeId !== first.envelopeId)!, keys);
  expect(alice.direct().receiveDirect(id, late)).toBe(false);
  const interrupted = alice.manager({
    async acknowledgeRelationshipMailbox() { throw new Error('ACK lost'); },
  });
  await expect(interrupted.syncMailboxes(scope)).rejects.toThrow('ACK lost');
  await alice.reopen();
  expect((await alice.manager().syncMailboxes(scope)).channelOperationsProcessed).toBe(0);
  expect((await client.fetchRelationshipMailbox(keys)).envelopes).toHaveLength(0);
  expect(alice.direct().receiveDirect(id, original)).toBe(true);
  expect(alice.direct().receiveDirect(id, late)).toBe(false);
  expect(alice.manager().listMessages(id)).toEqual(history);
  await bob.manager().syncMailboxes();
  expect(bob.manager().getByChannelId(id)?.status).toBe('closed');
}, 20000);

it.each([false, true])('honors local close during fetch even before deposit succeeds (hybrid=%s)', async hybrid => {
  const { alice, bob, client, id, keys, scope } = await activePair(hybrid);
  await bob.manager().sendDisclosure(id, 'in flight', 'general');
  const reader = alice.manager({
    async fetchRelationshipMailbox(localKeys) {
      const inbox = await client.fetchRelationshipMailbox(localKeys);
      const offline = alice.manager({ async depositRelationshipMailboxEnvelope() { throw new Error('offline'); } });
      await expect(offline.close(id)).rejects.toThrow('offline');
      expect(alice.direct().receiveDirect(id, decryptChannelOperationV2(inbox.envelopes[0], keys))).toBe(false);
      return inbox;
    },
  });
  expect((await reader.syncMailboxes(scope)).channelOperationsProcessed).toBe(0);
  expect(reader.getByChannelId(id)).toMatchObject({ status: 'closing', pendingOutbound: { kind: 'channel-close' } });
  expect(reader.listMessages(id).map(m => m.kind)).toEqual(['close']);
  expect((await client.fetchRelationshipMailbox(keys)).envelopes).toHaveLength(0);
}, 20000);

it.each([false, true])('drains disclosures following a peer close in the same page (hybrid=%s)', async hybrid => {
  const { alice, bob, client, id, keys, scope } = await activePair(hybrid);
  const peer = bob.manager().getByChannelId(id)!;
  await bob.manager().close(id);
  const [close] = (await client.fetchRelationshipMailbox(keys)).envelopes;
  for (const sequence of [1, 3]) {
    const late = createChannelMessageOperationV2(id, keys.relationshipId, sequence,
      { kind: 'disclosure', text: 'after close', level: 'general', createdAt: Date.now() },
      peer.sharedKey!, peer.localKeys, Date.now(), undefined, hybrid);
    const envelope = encryptChannelOperationV2(late, peer.partnerMailbox!);
    await client.depositRelationshipMailboxEnvelope(keys.relationshipId, peer.localKeys, envelope);
  }
  expect((await alice.manager().syncMailboxes(scope)).channelOperationsProcessed).toBe(1);
  expect((await client.fetchRelationshipMailbox(keys)).envelopes).toHaveLength(0);
  expect(alice.direct().receiveDirect(id, decryptChannelOperationV2(close, keys))).toBe(true);
  expect(alice.manager().listMessages(id).map(m => m.kind)).toEqual(['close']);
  expect(alice.manager().getByChannelId(id)?.lastInboundSequence).toBe(0);
}, 20000);

it.each([false, true])('keeps concurrent mailbox closes exactly once (hybrid=%s)', async hybrid => {
  const { alice, bob, id } = await activePair(hybrid);
  await Promise.all([alice.manager().close(id), bob.manager().close(id)]);
  for (const peer of [alice, bob]) {
    expect((await peer.manager().syncMailboxes()).channelOperationsProcessed).toBe(1);
    expect(peer.manager().getByChannelId(id)?.status).toBe('closed');
    expect(peer.manager().listMessages(id).map(m => m.kind)).toEqual(['close', 'close']);
  }
}, 20000);

it('recovers hybrid consent across lost deposits and sends disclosures to an updated default peer', async () => {
  const { alice, bob, match, client, restart } = await pair();
  requireHybrid();
  const offline = alice.manager({ async depositMailboxEnvelope() { throw new Error('offline'); } });
  await expect(offline.initiate(match)).rejects.toThrow('offline');
  const pending = offline.getByMatchId(match)!;
  expect(pending.offer.hybrid?.suite).toBe('x25519-ml-kem-768-hkdf-sha256-v1');
  expect(pending.pendingKemSecret).toBeTruthy();
  expect(verifyConsentOfferV2({ ...pending.offer, pqProof: undefined })).toBe(false);
  expect(verifyConsentOfferV2({ ...pending.offer, hybrid: { ...pending.offer.hybrid, suite: 'unknown' } })).toBe(false);
  await alice.reopen();
  expect(alice.database().includes(pending.pendingKemSecret!)).toBe(false);
  expect(alice.database().includes(Buffer.from(pending.pendingKemSecret!, 'base64'))).toBe(false);
  vi.stubEnv('RESONANCE_CHANNEL_PQ', undefined);
  const sent = await alice.manager().initiate(match);
  expect(sent.offer).toEqual(pending.offer);
  await alice.reopen();
  const interrupted = bob.manager({
    async depositMailboxEnvelope(...args) {
      await client.depositMailboxEnvelope(...args);
      throw new Error('reply lost');
    },
  });
  await expect(interrupted.syncMailboxes()).rejects.toThrow('reply lost');
  const saved = interrupted.getByMatchId(match)!;
  expect(saved.status).toBe('accept-pending');
  expect(saved.accept?.hybrid).toBeDefined();
  expect(verifyConsentAcceptV2({ ...saved.accept, hybrid: undefined })).toBe(false);
  await bob.reopen();
  await restart();
  await bob.manager().syncMailboxes();
  expect(bob.manager().getByMatchId(match)?.accept).toEqual(saved.accept);
  await alice.manager().syncMailboxes();
  await alice.reopen();
  const active = alice.manager().getByMatchId(match)!;
  expect(active.status).toBe('active');
  expect(active.pendingKemSecret).toBeUndefined();
  expect(active.sharedKey).toEqual(saved.sharedKey);
  expect(active.sharedKey).not.toEqual(deriveSharedSecret(
    active.localKeys.channelKeyPair.secretKey, saved.localKeys.channelKeyPair.publicKey,
  ));
  const id = active.channelId!;
  const downgrade = createChannelCloseOperationV2(id, active.localKeys.relationshipId, 0, saved.localKeys);
  expect(alice.direct().receiveDirect(id, downgrade)).toBe(false);
  await alice.manager().sendDisclosure(id, 'first', 'specific');
  await bob.manager().syncMailboxes();
  expect(bob.manager().listMessages(id)).toMatchObject([{ content: { text: 'first' } }]);
  await bob.manager().sendDisclosure(id, 'second', 'general');
  await alice.manager().syncMailboxes();
  expect(alice.manager().listMessages(id).find(message => message.direction === 'received')?.content?.text).toBe('second');
  await alice.manager().close(id);
  await bob.manager().syncMailboxes();
  expect(bob.manager().getByMatchId(match)?.status).toBe('closed');
}, 20000);

it('first contact: verifies a fresh external relationship proof before release, including after recovery', async () => {
  requireHybrid();
  const { alice, bob, match } = await pair(true);
  const sender = alice.manager();
  const receiver = bob.manager();
  await sender.initiate(match);
  await receiver.syncMailboxes();
  await sender.syncMailboxes();
  const id = sender.getByMatchId(match)!.channelId!;
  expect(sender.getByChannelId(id)?.status).toBe('active');
  expect(receiver.getByChannelId(id)?.status).toBe('active');

  const pins = new Map<string, PeerPin>();
  const key = generateSigningKeyPair();
  const replacement = generateSigningKeyPair();
  const prove = vi.fn(async (challenge: string) => attest(receiver, id, key, challenge));
  const send = vi.spyOn(sender, 'sendDisclosure');
  await expect(releaseTask(sender, id, pins, prove, 'blocked')).rejects.toThrow('Missing peer binding');
  expect(prove).not.toHaveBeenCalled();

  // Simulate independent enrollment of Bob's disposable public pair.
  const pin = { ed25519: key.publicKey, mlDsa65: hybridPublicKey(key) };
  pins.set(id, { ...pin, mlDsa65: hybridPublicKey(replacement) });
  await expect(releaseTask(sender, id, pins, prove, 'blocked')).rejects.toThrow('verification failed');
  pins.set(id, pin);
  await expect(releaseTask(sender, id, pins, async nonce => attest(receiver, id, replacement, nonce), 'blocked'))
    .rejects.toThrow('verification failed');
  await expect(releaseTask(sender, id, pins, async nonce => attest(sender, id, key, nonce), 'reflected'))
    .rejects.toThrow('verification failed');
  // Even the right signer and role cannot authorize a different transcript.
  const other = await pair();
  await other.alice.manager().initiate(other.match);
  const otherPeer = other.bob.manager();
  await otherPeer.syncMailboxes();
  const otherId = otherPeer.getByMatchId(other.match)!.channelId!;
  await expect(releaseTask(sender, id, pins, async nonce => attest(otherPeer, otherId, key, nonce), 'misbound'))
    .rejects.toThrow('verification failed');
  const request = new AbortController();
  await expect(releaseTask(sender, id, pins, async nonce => {
    request.abort(new Error('expired'));
    return prove(nonce);
  }, 'late', request.signal)).rejects.toThrow('expired');
  await expect(releaseTask(sender, id, pins, async nonce => {
    pins.delete(id);
    return prove(nonce);
  }, 'revoked')).rejects.toThrow('verification failed');
  expect(send).not.toHaveBeenCalled();
  expect(sender.getByChannelId(id)).toMatchObject({ nextOutboundSequence: 0, pendingOutbound: null });

  pins.set(id, { ...pin });
  await releaseTask(sender, id, pins, prove, 'one');
  const previous = await prove.mock.results.at(-1)!.value;
  await receiver.syncMailboxes();
  expect(receiver.listMessages(id)).toMatchObject([{ content: { text: 'one' } }]);

  // Even restoring exactly the same encrypted channel keys does not grant approval.
  pins.clear();
  await alice.reopen();
  await bob.reopen();
  const restored = alice.manager();
  const peer = bob.manager();
  expect(restored.getByChannelId(id)?.status).toBe('active');
  const replay = async () => previous;
  await expect(releaseTask(restored, id, pins, replay, 'blocked')).rejects.toThrow('Missing peer binding');
  pins.set(id, { ed25519: key.publicKey, mlDsa65: hybridPublicKey(key) });
  await expect(releaseTask(restored, id, pins, replay, 'replay')).rejects.toThrow('verification failed');
  expect(restored.getByChannelId(id)).toMatchObject({ nextOutboundSequence: 1, pendingOutbound: null });
  pins.set(id, { ed25519: replacement.publicKey, mlDsa65: hybridPublicKey(replacement) });
  await releaseTask(restored, id, pins, async nonce => attest(peer, id, replacement, nonce), 'two');
  await peer.syncMailboxes();
  expect(peer.listMessages(id).map(message => message.content?.text)).toEqual(['one', 'two']);
}, 20000);

it('first contact: refuses an established classical channel reopened under strict policy', async () => {
  vi.stubEnv('RESONANCE_CHANNEL_PQ', undefined);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const { alice, bob, match } = await pair();
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  await alice.reopen();
  vi.stubEnv('RESONANCE_CHANNEL_PQ', 'require-hybrid');
  const strict = alice.manager();
  const id = strict.getByMatchId(match)!.channelId!;
  expect(strict.getByChannelId(id)?.status).toBe('active');
  const key = generateSigningKeyPair();
  const pins = new Map([[id, { ed25519: key.publicKey, mlDsa65: hybridPublicKey(key) }]]);
  const prove = vi.fn(async () => { throw new Error('unexpected challenge'); });
  await expect(releaseTask(strict, id, pins, prove, 'blocked')).rejects.toThrow('active hybrid');
  expect(prove).not.toHaveBeenCalled();
  expect(strict.listMessages(id)).toEqual([]);
}, 15000);

it('rejects a signed but incorrect KEM ciphertext or transcript before committing the channel', async () => {
  const { alice, bob, match } = await pair();
  requireHybrid();
  const { offer } = await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  const { accept, localKeys } = bob.manager().getByMatchId(match)!;
  const { ciphertext, confirmation } = accept!.hybrid!;
  expect(() => createConsentAcceptV2(offer, bob.record, bob.keys, localKeys)).toThrow('suite mismatch');
  for (const corruptCiphertext of [true, false]) {
    const changed = Buffer.from(ciphertext, 'base64');
    if (corruptCiphertext) changed[0] ^= 1;
    const invalid = createConsentAcceptV2(offer, bob.record, bob.keys, localKeys,
      accept!.createdAt + (corruptCiphertext ? 0 : 1), accept!.expiresAt, {
        ciphertext: changed.toString('base64'), confirm: () => confirmation,
      });
    expect(verifyConsentAcceptV2(invalid)).toBe(true);
    const manager = alice.manager({
      async fetchMailbox() { return { envelopes: [], notices: [], relationshipMessages: [invalid] }; },
    });
    expect(await manager.syncMailboxes()).toMatchObject({ messagesProcessed: 0, channelsActivated: 0 });
    expect(manager.getByMatchId(match)?.status).toBe('offer-sent');
  }
  await alice.manager().syncMailboxes();
  expect(alice.manager().getByMatchId(match)?.status).toBe('active');
}, 15000);

it.each([false, true])('converges on one hybrid exchange for crossed offers (both hybrid = %s)', async (both) => {
  const { alice, bob, match } = await pair();
  if (both) requireHybrid();
  await alice.manager().initiate(match);
  if (!both) {
    requireHybrid();
    await bob.manager().syncMailboxes();
    expect(bob.manager().getByMatchId(match)).toBeNull();
  }
  const response = await bob.manager().initiate(match);
  expect(response.offer.hybrid).toBeDefined();
  vi.stubEnv('RESONANCE_CHANNEL_PQ', undefined);
  await alice.manager().syncMailboxes();
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const first = alice.manager().getByMatchId(match)!;
  const second = bob.manager().getByMatchId(match)!;
  expect(first.status).toBe('active');
  expect(second.status).toBe('active');
  expect(first.offer.hybrid).toBeDefined();
  expect(first.offer).toEqual(second.offer);
  expect(first.sharedKey).toEqual(second.sharedKey);
}, 15000);

it('blocks classical retries and activations after a strict restart but preserves established channels', async () => {
  const { alice, bob, match, restart } = await pair();
  await alice.manager().initiate(match);
  const offline = bob.manager({ async depositMailboxEnvelope() { throw new Error('offline'); } });
  await expect(offline.syncMailboxes()).rejects.toThrow('offline');
  await alice.reopen();
  await bob.reopen();
  await restart();
  requireHybrid();
  const depositMailboxEnvelope = vi.fn(async () => { throw new Error('unexpected deposit'); });
  const strict = bob.manager({ depositMailboxEnvelope });
  await expect(alice.manager({ depositMailboxEnvelope }).initiate(match)).rejects.toThrow('classical offer');
  await expect(strict.initiate(match)).rejects.toThrow('classical acceptance');
  expect((await strict.syncMailboxes()).channelsActivated).toBe(0);
  expect(depositMailboxEnvelope).not.toHaveBeenCalled();
  expect(strict.getByMatchId(match)?.status).toBe('accept-pending');

  // A response legitimately sent under the old policy must not activate a strict initiator.
  vi.stubEnv('RESONANCE_CHANNEL_PQ', undefined);
  const established = await bob.manager().initiate(match);
  vi.stubEnv('RESONANCE_CHANNEL_PQ', 'require-hybrid');
  expect((await alice.manager().syncMailboxes()).channelsActivated).toBe(0);
  expect(alice.manager().getByMatchId(match)?.status).toBe('offer-sent');

  vi.stubEnv('RESONANCE_CHANNEL_PQ', undefined);
  await alice.manager().syncMailboxes();
  vi.stubEnv('RESONANCE_CHANNEL_PQ', 'require-hybrid');
  await alice.manager().sendDisclosure(established.channelId!, 'legacy', 'general');
  await bob.manager().syncMailboxes();
  expect(bob.manager().listMessages(established.channelId!)).toMatchObject([{ content: { text: 'legacy' } }]);
}, 15000);

it('acknowledges a signed invalid ML-KEM key and processes the next valid offer in the same mailbox', async () => {
  const { alice, bob, match, client } = await pair();
  requireHybrid();
  const offline = alice.manager({ async depositMailboxEnvelope() { throw new Error('offline'); } });
  await expect(offline.initiate(match)).rejects.toThrow('offline');
  const pending = offline.getByMatchId(match)!;
  const malformed = createConsentOfferV2(match, alice.record, bob.record, alice.keys,
    pending.localKeys, Date.now(), pending.offer.expiresAt, Buffer.alloc(1206).toString('base64'));
  expect(verifyConsentOfferV2(malformed)).toBe(true);
  await client.depositMailboxEnvelope(match, alice.record, bob.record, alice.keys,
    encryptRelationshipMessage(malformed, bob.record));
  await alice.manager().initiate(match);
  vi.stubEnv('RESONANCE_CHANNEL_PQ', undefined);
  const responses = vi.fn(client.depositMailboxEnvelope);
  const manager = bob.manager({
    depositMailboxEnvelope: responses,
    async fetchMailbox(...args) {
      // The relay sorts by randomized envelope ID. Exercise malformed-first
      // processing even when the valid offer would otherwise activate first.
      const page = await client.fetchMailbox(...args);
      expect(page.relationshipMessages).toHaveLength(2);
      if (page.relationshipMessages[0].messageId !== malformed.messageId) page.relationshipMessages.reverse();
      return page;
    },
  });
  expect(await manager.syncMailboxes()).toMatchObject({ messagesProcessed: 1, channelsActivated: 1 });
  expect(responses).toHaveBeenCalledTimes(1);
  expect(manager.getByMatchId(match)?.offer).toEqual(pending.offer);
  expect((await client.fetchMailbox(bob.record, bob.keys)).envelopes).toHaveLength(0);
  expect((await alice.manager().syncMailboxes()).channelsActivated).toBe(1);
}, 15000);

it('defers hybrid offers and acceptances on unsupported runtimes until upgrade', async () => {
  const { alice, bob, match, client } = await pair();
  requireHybrid();
  await alice.manager().initiate(match);
  const unavailable = vi.spyOn(hybridChannel, 'supportsHybridChannel').mockReturnValue(false);
  onTestFinished(() => { unavailable.mockRestore(); });
  const depositMailboxEnvelope = vi.fn(async () => { throw new Error('unexpected deposit'); });
  await expect(bob.manager({ depositMailboxEnvelope }).initiate(match)).rejects.toThrow('native ML-KEM');
  await expect(alice.manager({ depositMailboxEnvelope }).initiate(match)).rejects.toThrow('native ML-KEM');
  vi.stubEnv('RESONANCE_CHANNEL_PQ', undefined);
  const manager = bob.manager({ depositMailboxEnvelope });
  expect(await manager.syncMailboxes()).toMatchObject({ messagesProcessed: 0, channelsActivated: 0 });
  expect(manager.getByMatchId(match)).toBeNull();
  expect(depositMailboxEnvelope).not.toHaveBeenCalled();
  expect((await client.fetchMailbox(bob.record, bob.keys)).envelopes).toHaveLength(1);
  unavailable.mockReturnValue(true);
  expect((await bob.manager().syncMailboxes()).channelsActivated).toBe(1);
  unavailable.mockReturnValue(false);
  await alice.reopen();
  expect((await alice.manager().syncMailboxes()).channelsActivated).toBe(0);
  expect((await client.fetchMailbox(alice.record, alice.keys)).envelopes).toHaveLength(1);
  unavailable.mockRestore();
  await alice.reopen();
  expect((await alice.manager().syncMailboxes()).channelsActivated).toBe(1);
  expect(alice.manager().getByMatchId(match)?.sharedKey).toEqual(bob.manager().getByMatchId(match)?.sharedKey);
}, 15000);

it.each([false, true])('distinguishes withdrawal from normal close after reconnect (hybrid=%s)', async hybrid => {
  for (const cancel of [false, true]) {
    const { alice, bob, match, client } = await pair(hybrid);
    if (hybrid) requireHybrid();
    await alice.manager().initiate(match);
    await bob.manager().syncMailboxes();
    await alice.manager().syncMailboxes();
    const { channelId, localKeys } = alice.manager().getByMatchId(match)!;
    const id = channelId!;
    const peer = bob.manager().getByMatchId(match)!.localKeys;
    const count = async () => (await client.fetchRelationshipMailbox(peer)).envelopes.length;
    const deny = vi.fn(() => { throw new Error('offline'); });
    const denied = createRelayClient({ relayUrl: 'ws://127.0.0.1:9090', assertDirectExchangeAllowed: deny });
    const offline = alice.manager({ depositRelationshipMailboxEnvelope: denied.depositRelationshipMailboxEnvelope });
    await expect(offline.sendDisclosure(id, 'synthetic', 'general')).rejects.toThrow('offline');
    await expect(offline.close(id)).rejects.toThrow('offline');
    expect(await count()).toBe(0);
    deny.mockClear();
    if (cancel) expect(offline.cancelAndClose(id)).toBe('not-sent');
    expect(deny).not.toHaveBeenCalled();
    denied.disconnect();
    await alice.reopen();
    const resumed = alice.manager();
    if (cancel) expect(resumed.cancelAndClose(id)).toBe('not-sent');
    await resumed.syncMailboxes({ publicationIds: [], relationshipIds: [localKeys.relationshipId], receiveOnly: true });
    expect(await count()).toBe(0);
    await resumed.syncMailboxes();
    await resumed.close(id);
    expect(await count()).toBe(cancel ? 1 : 2);
    await bob.manager().syncMailboxes();
    expect(bob.manager().listMessages(id).map(m => m.kind)).toEqual(cancel ? ['close'] : ['disclosure', 'close']);
    expect(bob.manager().getByChannelId(id)?.status).toBe('closed');
    expect(await count()).toBe(0);
  }
}, 20000);

it.each([false, true])('keeps lost relay receipt uncertain after restart (hybrid=%s)', async hybrid => {
  const { alice, bob, match, client } = await pair(hybrid);
  if (hybrid) requireHybrid();
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const id = alice.manager().getByMatchId(match)!.channelId!;
  const lost = alice.manager({
    async depositRelationshipMailboxEnvelope(...args) {
      await client.depositRelationshipMailboxEnvelope(...args);
      throw new Error('receipt lost');
    },
  });
  await expect(lost.sendDisclosure(id, 'synthetic', 'general')).rejects.toThrow('receipt lost');
  await alice.reopen();
  const peer = bob.manager().getByMatchId(match)!.localKeys;
  const count = async () => (await client.fetchRelationshipMailbox(peer)).envelopes.length;
  expect(await count()).toBe(1);
  expect(alice.manager().cancelAndClose(id)).toBe('unknown');
  expect(await count()).toBe(1);
  await alice.reopen();
  const resumed = alice.manager();
  expect(resumed.cancelAndClose(id)).toBe('unknown');
  await resumed.close(id);
  expect(await count()).toBe(2);
  await bob.manager().syncMailboxes();
  expect(bob.manager().listMessages(id).map(m => m.kind)).toEqual(['close']);
  expect(bob.manager().getByChannelId(id)?.lastInboundSequence).toBe(1);
  expect(await count()).toBe(0);
}, 20000);

it('aborts a connecting relay before its socket can hand off the disclosure', async () => {
  const { alice, bob, match, client } = await pair();
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const id = alice.manager().getByMatchId(match)!.channelId!;
  const pending = alice.manager().sendDisclosure(id, 'synthetic', 'general');
  expect(alice.manager().cancelAndClose(id)).toBe('not-sent');
  await expect(pending).rejects.toThrow('cancelled');
  const peer = bob.manager().getByMatchId(match)!.localKeys;
  expect((await client.fetchRelationshipMailbox(peer)).envelopes.length).toBe(0);
  await alice.manager().close(id);
  await bob.manager().syncMailboxes();
  expect(bob.manager().listMessages(id).map(m => m.kind)).toEqual(['close']);
}, 15000);

it.each([false, true])('preserves automatic consent with receiveOnly (hybrid=%s)', async hybrid => {
  if (hybrid) requireHybrid();
  const { alice, bob, match } = await pair(hybrid);
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes({ publicationIds: [], relationshipIds: [] });
  expect(bob.manager().list()).toHaveLength(0);
  await bob.manager().syncMailboxes({ ...bob.publication, receiveOnly: true });
  await alice.manager().syncMailboxes(alice.publication);
  for (const peer of [alice, bob]) {
    expect(peer.manager().getByMatchId(match)?.status).toBe('active');
    expect(!!peer.manager().getByMatchId(match)?.offer.hybrid).toBe(hybrid);
  }
}, 15000);

it.each([false, true])('reviews two matches independently across ACK loss and restart (hybrid=%s)', async hybrid => {
  if (hybrid) requireHybrid();
  const { alice, bob, client, match, peer, restart } = await pair(hybrid);
  const carol = await peer('offer', 'carol');
  await carol.manager().syncMailboxes();
  const other = carol.matchId();
  const publicationId = bob.record.publicationId;
  bob.manager().setInvitationPolicy(publicationId, 'review');
  await bob.reopen();
  const first = await alice.manager().initiate(match);
  const second = await carol.manager().initiate(other);
  const scope = { ...bob.publication, receiveOnly: true };
  const depositMailboxEnvelope = vi.fn(client.depositMailboxEnvelope);
  const interrupted = bob.manager({
    depositMailboxEnvelope,
    async acknowledgeMailbox() { throw new Error('ACK interrupted'); },
  });
  await expect(interrupted.syncMailboxes(scope)).rejects.toThrow('ACK interrupted');
  expect(interrupted.list()).toEqual([]);
  expect(bob.database().includes(first.offer.senderRelationshipKey)).toBe(false);
  await bob.reopen();
  await restart();
  const manager = bob.manager({ depositMailboxEnvelope });
  expect(manager.getInvitationPolicy(publicationId)).toBe('review');
  expect(await manager.syncMailboxes(scope)).toMatchObject({ messagesProcessed: 0, channelsActivated: 0 });
  expect(manager.listPendingInvitations(alice.record.publicationId)).toEqual([]);
  const pending = manager.listPendingInvitations(publicationId);
  expect(pending).toHaveLength(2);
  expect(pending).toContainEqual(expect.objectContaining({ matchId: match, offerId: first.offer.messageId, hybrid }));
  expect(pending).toContainEqual(expect.objectContaining({ matchId: other, offerId: second.offer.messageId, hybrid }));
  expect(manager.list()).toEqual([]);
  await expect(manager.initiate(match)).rejects.toThrow('acceptInvitation');
  await expect(manager.acceptInvitation(match, second.offer.messageId)).rejects.toThrow('pending invitation');
  expect(() => manager.declineInvitation(other, first.offer.messageId)).toThrow('pending invitation');
  expect(depositMailboxEnvelope).not.toHaveBeenCalled();
  const channel = await manager.acceptInvitation(match, first.offer.messageId);
  expect(channel.status).toBe('active');
  expect(manager.listMessages(channel.channelId!)).toEqual([]);
  expect(manager.getTransportQuality(channel.channelId!)).toBeNull();
  expect(() => manager.cancelPending(match)).toThrow('No pending');
  expect(manager.listPendingInvitations(publicationId)).toMatchObject([{ matchId: other }]);
  manager.declineInvitation(other, second.offer.messageId);
  expect(manager.listPendingInvitations(publicationId)).toEqual([]);
  expect(depositMailboxEnvelope).toHaveBeenCalledTimes(1);
  expect(bob.notifications()).toEqual([]);
  await bob.reopen();
  await alice.manager().syncMailboxes(alice.publication);
  await carol.manager().syncMailboxes(carol.publication);
  expect(alice.manager().getByMatchId(match)?.sharedKey).toEqual(channel.sharedKey);
  expect(carol.manager().getByMatchId(other)?.status).toBe('offer-sent');

  // A fresh signed message ID must also hit the refusal barrier, even in automatic mode.
  const replacement = createConsentOfferV2(other, carol.record, bob.record, carol.keys, second.localKeys,
    Date.now(), second.offer.expiresAt, second.offer.hybrid?.publicKey);
  expect(replacement.messageId).not.toBe(second.offer.messageId);
  const replay = bob.manager({ depositMailboxEnvelope, async fetchMailbox() {
    return { notices: [], envelopes: [], relationshipMessages: [second.offer, replacement] };
  } });
  replay.setInvitationPolicy(publicationId, 'automatic');
  expect((await replay.syncMailboxes(scope)).channelsActivated).toBe(0);
  await expect(replay.initiate(other)).rejects.toThrow('declined');
  await expect(replay.acceptInvitation(other, second.offer.messageId)).rejects.toThrow('pending invitation');
  expect(depositMailboxEnvelope).toHaveBeenCalledTimes(1);
  expect(replay.list()).toMatchObject([{ matchId: match, status: 'active' }]);
}, 20000);

it.each([false, true])('cancels before activation despite late receipts and replies (hybrid=%s)', async hybrid => {
  if (hybrid) requireHybrid();
  const { alice, bob, match, client } = await pair(hybrid);
  const sender = alice.manager({ async depositMailboxEnvelope(...args) {
    const receipt = await client.depositMailboxEnvelope(...args);
    alice.manager().cancelPending(match);
    return receipt;
  } });
  await expect(sender.initiate(match)).rejects.toThrow('cancelled');
  await alice.reopen();
  const manager = bob.manager({ async depositMailboxEnvelope(...args) {
    const receipt = await client.depositMailboxEnvelope(...args);
    bob.manager().cancelPending(match);
    return receipt;
  } });
  manager.setInvitationPolicy(bob.record.publicationId, 'review');
  await manager.syncMailboxes(bob.publication);
  const [invitation] = manager.listPendingInvitations(bob.record.publicationId);
  await expect(manager.acceptInvitation(match, invitation.offerId)).rejects.toThrow('cancelled');
  await bob.reopen();
  expect((await client.fetchMailbox(alice.record, alice.keys)).relationshipMessages).toHaveLength(1);
  expect((await alice.manager().syncMailboxes()).channelsActivated).toBe(0);
  for (const peer of [alice, bob]) {
    expect(peer.manager().list()).toEqual([]);
    await expect(peer.manager().initiate(match)).rejects.toThrow('cancelled');
  }
}, 15000);

it.each(['expiry', 'withdrawal', 'peer withdrawal'])('rejects reviewed offers after %s', async reason => {
  const { alice, bob, match, client } = await pair();
  const { offer } = await alice.manager().initiate(match);
  const depositMailboxEnvelope = vi.fn(client.depositMailboxEnvelope);
  const manager = bob.manager({ depositMailboxEnvelope });
  manager.setInvitationPolicy(bob.record.publicationId, 'review');
  await manager.syncMailboxes(bob.publication);
  if (reason === 'peer withdrawal') {
    await client.submitPublicationOperation(createPublicationTombstone(
      alice.record, 'withdrawn', alice.keys.signingKeyPair, Date.now()));
    await expect(manager.acceptInvitation(match, offer.messageId)).rejects.toThrow('unknown_recipient_mailbox');
    expect(manager.getByMatchId(match)?.status).toBe('accept-pending');
    manager.cancelPending(match);
  } else {
    if (reason === 'expiry') {
      const now = vi.spyOn(Date, 'now').mockReturnValue(offer.expiresAt);
      onTestFinished(() => { now.mockRestore(); });
    } else bob.withdraw();
    await expect(manager.acceptInvitation(match, offer.messageId)).rejects.toThrow(/expired|unavailable/);
    expect(depositMailboxEnvelope).not.toHaveBeenCalled();
  }
  expect(manager.listPendingInvitations(bob.record.publicationId)).toEqual([]);
  expect(manager.list()).toEqual([]);
}, 15000);

it('keeps the approved hybrid acceptance recoverable after the offer was acknowledged', async () => {
  requireHybrid();
  const { alice, bob, match, client } = await pair(true);
  const { offer } = await alice.manager().initiate(match);
  const interrupted = bob.manager({ async depositMailboxEnvelope(...args) {
    await client.depositMailboxEnvelope(...args);
    throw new Error('receipt lost');
  } });
  interrupted.setInvitationPolicy(bob.record.publicationId, 'review');
  await interrupted.syncMailboxes(bob.publication);
  expect((await client.fetchMailbox(bob.record, bob.keys)).envelopes).toEqual([]);
  await expect(interrupted.acceptInvitation(match, offer.messageId)).rejects.toThrow('receipt lost');
  const pending = interrupted.getByMatchId(match)!;
  expect(pending.status).toBe('accept-pending');
  await bob.reopen();
  const manager = bob.manager();
  expect(manager.listPendingInvitations(bob.record.publicationId)).toEqual([]);
  const active = await manager.initiate(match);
  expect(active.status).toBe('active');
  expect(active.accept).toEqual(pending.accept);
  await alice.manager().syncMailboxes(alice.publication);
  expect(alice.manager().getByMatchId(match)?.sharedKey).toEqual(active.sharedKey);
}, 15000);

it('checks the current hybrid policy before approving a stored classical offer', async () => {
  const { alice, bob, match } = await pair();
  const { offer } = await alice.manager().initiate(match);
  bob.manager().setInvitationPolicy(bob.record.publicationId, 'review');
  await bob.manager().syncMailboxes(bob.publication);
  await bob.reopen();
  requireHybrid();
  const strict = bob.manager();
  await expect(strict.acceptInvitation(match, offer.messageId)).rejects.toThrow('hybrid policy');
  expect(strict.list()).toEqual([]);
  strict.declineInvitation(match, offer.messageId);
}, 15000);

import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { createPublicationRecord, generatePublicationKeyMaterial } from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { createPairwiseChannelManagerV2 } from '../pairwise-channel-v2.js';
import { createRelayClient, type RelayClient } from '../relay-client.js';
import { openStoreAsync } from '../store.js';

async function pair() {
  const dir = mkdtempSync(join(tmpdir(), 'pairwise-recovery-'));
  const server = (port: number) => createRelayServer({
    host: '127.0.0.1', port, persistDir: join(dir, 'relay'),
  });
  let relay = server(0);
  await relay.start();
  const port = relay.getListeningPort()!;
  const client = createRelayClient({ relayUrl: 'ws://127.0.0.1:' + port });
  const cleanups: (() => void)[] = [];
  onTestFinished(async () => {
    client.disconnect();
    for (const close of cleanups) close();
    await relay.stop({ graceful: false });
    rmSync(dir, { recursive: true, force: true });
  });
  async function peer(type: 'offer' | 'need') {
    const key = randomBytes(32);
    const open = () => openStoreAsync(join(dir, type + '.db'), key);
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
    alice, bob, client, match: alice.matchId(),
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

import initSqlJs from 'sql.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  decryptChannelContentV2, decryptChannelOperationV2, MAX_APPLICATION_BYTES_V2,
} from '@resonance/core';
import { MAX_APPLICATION_HANDOFFS_V2 } from '../store.js';
import { createRelayClient } from '../relay-client.js';
import { pair } from './pairwise-fixture.js';

const policy = { protocol: 'example.binary', version: 1, retention: 'handoff' } as const;
const content = {
  kind: 'application', protocol: policy.protocol, version: policy.version,
  payload: Buffer.from([0, 0xff, 1, 0xfe, 2, 0xfd]).toString('base64'),
} as const;

async function ciphertextSample(snapshot: Buffer, column: 'encrypted' | 'state_encrypted') {
  const SQL = await initSqlJs();
  const db = new SQL.Database(snapshot);
  try {
    const query = column === 'encrypted'
      ? 'SELECT encrypted FROM application_messages ORDER BY rowid LIMIT 1'
      : 'SELECT state_encrypted FROM pairwise_channels LIMIT 1';
    const value = db.exec(query)[0].values[0][0] as Uint8Array;
    const sample = Buffer.from(value.subarray(0, 64));
    expect(snapshot.includes(sample)).toBe(true);
    return sample;
  } finally { db.close(); }
}

async function connected(hybrid: boolean) {
  vi.stubEnv('RESONANCE_CHANNEL_PQ', hybrid ? 'require-hybrid' : undefined);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  const { alice, bob, match, client } = await pair(hybrid);
  await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await alice.manager().syncMailboxes();
  const channel = alice.manager().getByMatchId(match)!;
  expect(!!channel.offer.hybrid).toBe(hybrid);
  const id = channel.channelId!;
  const peer = bob.manager().getByChannelId(id)!;
  return { alice, bob, client, id, peer, deadline: Date.now() + 60_000 };
}

it.each([false, true])('separates local history from handoff across lost ACK, replay and close (hybrid=%s)', async hybrid => {
  const { alice, bob, client, id, peer, deadline } = await connected(hybrid);
  alice.manager().setApplicationPolicy(id, policy);
  bob.manager().setApplicationPolicy(id, { ...policy, retention: 'history' });
  const first = await alice.manager().sendApplication(id, content, deadline);
  expect(alice.manager().listApplicationMessages(id)).toHaveLength(0);
  const [envelope] = (await client.fetchRelationshipMailbox(peer.localKeys)).envelopes;
  expect(envelope.expiresAt).toBe(deadline);
  const operation = decryptChannelOperationV2(envelope, peer.localKeys);
  expect(!!operation.pqProof).toBe(hybrid);
  if (operation.kind !== 'channel-message') throw new Error('Expected message');
  expect(() => decryptChannelContentV2(operation, peer.sharedKey!)).toThrow();
  const lost = { async acknowledgeRelationshipMailbox() { throw new Error('lost ACK'); } };
  await expect(bob.manager(lost).syncMailboxes()).rejects.toThrow('lost ACK');
  await bob.reopen();
  expect(bob.manager().listApplicationMessages(id)).toMatchObject([{ ...content, messageId: first, direction: 'received' }]);
  expect(bob.database().includes(content.payload)).toBe(false);
  expect(bob.database().includes(policy.protocol)).toBe(false);
  const sample = await ciphertextSample(bob.database(), 'encrypted');
  expect(bob.manager().removeApplicationMessage('wrong-channel', first)).toBe(false);
  expect(bob.manager().removeApplicationMessage(id, first)).toBe(true);
  expect(bob.database().includes(sample)).toBe(false);
  await bob.reopen();
  expect(bob.direct().receiveDirect(id, operation)).toBe(true);
  expect((await bob.manager().syncMailboxes()).channelOperationsProcessed).toBe(0);
  expect(bob.manager().listApplicationMessages(id)).toHaveLength(0);

  const reply = await bob.manager().sendApplication(id, content, deadline);
  await alice.manager().syncMailboxes();
  await alice.reopen();
  expect(alice.manager().listApplicationMessages(id)).toMatchObject([{ ...content, messageId: reply, retention: 'handoff' }]);
  expect(alice.manager().removeApplicationMessage(id, reply)).toBe(true);
  await alice.manager().sendDisclosure(id, 'synthetic-control', 'general');
  await alice.manager().close(id);
  await bob.manager().syncMailboxes();
  await alice.reopen();
  await bob.reopen();
  expect(alice.manager().listApplicationMessages(id)).toHaveLength(0);
  expect(bob.manager().listApplicationMessages(id)).toMatchObject([{ messageId: reply, direction: 'sent' }]);
  for (const owner of [alice, bob]) {
    expect(owner.manager().listMessages(id).map(m => m.kind)).toEqual(['disclosure', 'close']);
  }
  expect(bob.manager().removeApplicationMessage(id, reply)).toBe(true);
  await bob.reopen();
  expect(bob.manager().listApplicationMessages(id)).toHaveLength(0);
}, 20000);

it.each([false, true])('requires explicit matching protocols and versions without blocking chat (hybrid=%s)', async hybrid => {
  const { alice, bob, id, deadline, client, peer } = await connected(hybrid);
  await expect(alice.manager().sendApplication(id, content, deadline)).rejects.toThrow('disabled');
  alice.manager().setApplicationPolicy(id, policy);
  for (const bad of [
    { ...content, version: 2 }, { ...content, protocol: 'other' }, { ...content, payload: '' },
    { ...content, payload: 'AA' }, { ...content, payload: 'AB==' }, { ...content, text: 'synthetic' },
    { ...content, payload: Buffer.alloc(MAX_APPLICATION_BYTES_V2 + 1).toString('base64') },
  ]) await expect(alice.manager().sendApplication(id, bad, deadline)).rejects.toThrow();
  await expect(alice.manager().sendApplication(id, content, Date.now())).rejects.toThrow();
  expect(alice.manager().getByChannelId(id)?.nextOutboundSequence).toBe(0);
  for (const local of [null, { ...policy, version: 2 }, { ...policy, protocol: 'other' }]) {
    bob.manager().setApplicationPolicy(id, local);
    await alice.manager().sendApplication(id, content, deadline);
    const [envelope] = (await client.fetchRelationshipMailbox(peer.localKeys)).envelopes;
    const op = decryptChannelOperationV2(envelope, peer.localKeys);
    // Exercise both a direct refusal followed by fallback and a relay-only refusal.
    if (local?.version !== 2) expect(bob.direct().receiveDirect(id, op)).toBe(false);
    expect((await bob.manager().syncMailboxes()).channelOperationsProcessed).toBe(0);
    await bob.reopen();
    bob.manager().setApplicationPolicy(id, policy);
    expect(bob.direct().receiveDirect(id, op)).toBe(false);
  }
  expect(bob.manager().listApplicationMessages(id)).toEqual([]);
  await alice.manager().sendDisclosure(id, 'synthetic-control', 'general');
  await bob.manager().syncMailboxes();
  expect(bob.manager().listMessages(id).map(m => m.sequence)).toEqual([3]);
}, 20000);

it('defers a full handoff inbox, resumes after release and expires unclaimed bytes', async () => {
  const { alice, bob, client, id, peer, deadline } = await connected(false);
  alice.manager().setApplicationPolicy(id, policy);
  bob.manager().setApplicationPolicy(id, policy);
  const full = { ...content, payload: Buffer.alloc(MAX_APPLICATION_BYTES_V2, 255).toString('base64') };
  const receiver = bob.direct();
  const direct = alice.direct(async operation => {
    if (!receiver.receiveDirect(id, operation)) throw new Error('Inbox full');
  });
  for (let i = 0; i <= MAX_APPLICATION_HANDOFFS_V2; i++) {
    await direct.sendApplication(id, full, deadline);
  }
  expect(direct.getTransportQuality(id)).toMatchObject({
    directAttempts: MAX_APPLICATION_HANDOFFS_V2 + 1, directFailures: 1, lastMode: 'relay-bridged',
  });
  await bob.manager().syncMailboxes();
  const messages = bob.manager().listApplicationMessages(id);
  expect(messages).toHaveLength(MAX_APPLICATION_HANDOFFS_V2);
  expect((await client.fetchRelationshipMailbox(peer.localKeys)).envelopes).toHaveLength(1);
  const sample = await ciphertextSample(bob.database(), 'encrypted');
  expect(bob.manager().removeApplicationMessage(id, messages[0].messageId)).toBe(true);
  expect(bob.database().includes(sample)).toBe(false);
  await bob.manager().syncMailboxes();
  expect(bob.manager().listApplicationMessages(id).at(-1)?.sequence).toBe(MAX_APPLICATION_HANDOFFS_V2);
  const remaining = await ciphertextSample(bob.database(), 'encrypted');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(deadline);
  try { expect(bob.manager().listApplicationMessages(id)).toHaveLength(0); }
  finally { clock.mockRestore(); }
  expect(bob.database().includes(remaining)).toBe(false);
  await bob.reopen();
  expect(bob.manager().listApplicationMessages(id)).toHaveLength(0);
}, 20000);

it('withholds direct ACK after a failed snapshot, including replay until recovery', async () => {
  const { alice, bob, id, deadline, client, peer } = await connected(false);
  alice.manager().setApplicationPolicy(id, policy);
  bob.manager().setApplicationPolicy(id, policy);
  await alice.manager().sendApplication(id, content, deadline);
  const [envelope] = (await client.fetchRelationshipMailbox(peer.localKeys)).envelopes;
  const operation = decryptChannelOperationV2(envelope, peer.localKeys);
  const before = bob.database();
  const receiver = bob.direct();
  const snapshots = await import('../store-snapshot.js');
  const fault = vi.spyOn(snapshots, 'publishStoreSnapshot').mockImplementationOnce(() => { throw new Error('disk full'); });
  try {
    expect(() => receiver.receiveDirect(id, operation)).toThrow('disk full');
    expect(() => receiver.receiveDirect(id, operation)).toThrow();
    expect(bob.database().equals(before)).toBe(true);
  } finally { fault.mockRestore(); }
  await bob.reopen();
  expect(bob.direct().receiveDirect(id, operation)).toBe(true);
  await bob.reopen();
  expect(bob.manager().listApplicationMessages(id)).toHaveLength(1);
}, 15000);

it.each([false, true])('cancels or expires pending bytes before retry and still closes (hybrid=%s)', async hybrid => {
  for (const action of ['cancel', 'expire', 'lost-receipt']) {
    const { alice, bob, id, deadline, client, peer } = await connected(hybrid);
    alice.manager().setApplicationPolicy(id, { ...policy, retention: 'history' });
    bob.manager().setApplicationPolicy(id, policy);
    const denied = createRelayClient({
      relayUrl: 'ws://127.0.0.1:9090',
      assertDirectExchangeAllowed() { throw new Error('offline'); },
    });
    const sender = alice.manager({
      depositRelationshipMailboxEnvelope: action === 'lost-receipt'
        ? async (...args) => { await client.depositRelationshipMailboxEnvelope(...args); throw new Error('lost receipt'); }
        : denied.depositRelationshipMailboxEnvelope,
    });
    try { await expect(sender.sendApplication(id, content, deadline)).rejects.toThrow(/offline|lost receipt/); }
    finally { denied.disconnect(); }
    const pending = sender.getByChannelId(id)!.pendingOutbound!;
    expect(pending.expiresAt).toBe(deadline);
    expect(sender.listApplicationMessages(id)).toHaveLength(0);
    expect(() => sender.setApplicationPolicy(id, null)).toThrow('pending');
    const sample = await ciphertextSample(alice.database(), 'state_encrypted');
    await alice.reopen();
    const clock = action === 'expire' ? vi.spyOn(Date, 'now').mockReturnValue(deadline) : undefined;
    try {
      if (!clock) {
        expect(alice.manager().cancelAndClose(id)).toBe(action === 'cancel' ? 'not-sent' : 'unknown');
        await alice.reopen();
      }
      await alice.manager().syncMailboxes();
      await alice.manager().close(id);
      expect(alice.database().includes(sample)).toBe(false);
      const inbox = await client.fetchRelationshipMailbox(peer.localKeys);
      expect(inbox.envelopes.map(e => decryptChannelOperationV2(e, peer.localKeys).kind)
        .filter(kind => kind === 'channel-message')).toHaveLength(action === 'lost-receipt' ? 1 : 0);
      await bob.manager().syncMailboxes();
      await bob.reopen();
      expect(bob.direct().receiveDirect(id, pending)).toBe(false);
      expect(bob.manager().listMessages(id).map(m => m.kind)).toEqual(['close']);
      expect(bob.manager().listApplicationMessages(id)).toHaveLength(0);
      expect(alice.manager().listApplicationMessages(id)).toHaveLength(0);
    } finally { clock?.mockRestore(); }
  }
}, 30000);

it.each([false, true])('retries the same opaque operation once after a lost deposit receipt (hybrid=%s)', async hybrid => {
  const { alice, bob, id, deadline, client, peer } = await connected(hybrid);
  alice.manager().setApplicationPolicy(id, policy);
  bob.manager().setApplicationPolicy(id, policy);
  const sender = alice.manager({
    async depositRelationshipMailboxEnvelope(...args) {
      await client.depositRelationshipMailboxEnvelope(...args);
      throw new Error('lost receipt');
    },
  });
  const payload = Object.assign(Object.create({
    toJSON: () => ({ kind: 'disclosure', text: 'synthetic', level: 'general', createdAt: Date.now() }),
  }), content);
  await expect(sender.sendApplication(id, payload, deadline)).rejects.toThrow('lost receipt');
  const pending = sender.getByChannelId(id)!.pendingOutbound!;
  await alice.reopen();
  const retried: string[] = [];
  await alice.manager({
    async depositRelationshipMailboxEnvelope(...args) {
      expect(args[2].expiresAt).toBe(deadline);
      retried.push(decryptChannelOperationV2(args[2], peer.localKeys).messageId);
      return client.depositRelationshipMailboxEnvelope(...args);
    },
  }).syncMailboxes();
  expect(retried).toEqual([pending.messageId]);
  expect(alice.manager().getByChannelId(id)?.pendingOutbound).toBeNull();
  expect(alice.manager().listApplicationMessages(id)).toHaveLength(0);
  await bob.manager().syncMailboxes();
  expect(bob.manager().listMessages(id)).toHaveLength(0);
  expect(bob.manager().listApplicationMessages(id)).toMatchObject([{ ...content, messageId: pending.messageId }]);
  expect(bob.manager().removeApplicationMessage(id, pending.messageId)).toBe(true);
  await bob.reopen();
  expect(bob.direct().receiveDirect(id, pending)).toBe(true);
  expect(bob.manager().listApplicationMessages(id)).toHaveLength(0);
}, 20000);

it('carries a synthetic challenge and hybrid proof as opaque control bytes without a chat entry', async () => {
  const { generateSigningKeyPair } = await import('@resonance/core');
  const { attest } = await import('./fixtures/verified-first-contact.js');
  const { alice, bob, id, deadline } = await connected(true);
  const control = { ...policy, protocol: 'example.control' };
  const frame = (bytes: Buffer) => ({ ...content, protocol: control.protocol, payload: bytes.toString('base64') });
  alice.manager().setApplicationPolicy(id, control);
  bob.manager().setApplicationPolicy(id, control);
  const challenge = Buffer.alloc(32, 42);
  await alice.manager().sendApplication(id, frame(challenge), deadline);
  await bob.reopen();
  await bob.manager().syncMailboxes();
  const [request] = bob.manager().listApplicationMessages(id);
  expect(request.payload).toBe(frame(challenge).payload);
  // Only test code selects the relationship and prepares the response.
  const proof = attest(bob.manager(), id, generateSigningKeyPair(), challenge.toString('hex'));
  const response = frame(Buffer.from(JSON.stringify(proof)));
  bob.manager().removeApplicationMessage(id, request.messageId);
  await bob.manager().sendApplication(id, response, deadline);
  await alice.manager().syncMailboxes();
  const [received] = alice.manager().listApplicationMessages(id);
  expect(received.payload === response.payload).toBe(true);
  alice.manager().removeApplicationMessage(id, received.messageId);
  for (const owner of [alice, bob]) {
    expect(owner.manager().listApplicationMessages(id)).toHaveLength(0);
    expect(owner.manager().listMessages(id)).toHaveLength(0);
  }
}, 15000);

it('keeps application opt-in separate from explicit invitation acceptance', async () => {
  const { alice, bob, match } = await pair();
  const publicationId = bob.record.publicationId;
  bob.manager().setInvitationPolicy(publicationId, 'review');
  const offer = await alice.manager().initiate(match);
  await bob.manager().syncMailboxes();
  await bob.reopen();
  const accepted = await bob.manager().acceptInvitation(match, offer.offer.messageId);
  const id = accepted.channelId!;
  await alice.manager().syncMailboxes();
  alice.manager().setApplicationPolicy(id, policy);
  await alice.manager().sendApplication(id, content, Date.now() + 60_000);
  await bob.manager().syncMailboxes();
  expect(bob.manager().listApplicationMessages(id)).toHaveLength(0);
  expect(bob.manager().listMessages(id)).toHaveLength(0);
  bob.manager().setApplicationPolicy(id, policy);
  await alice.manager().sendApplication(id, content, Date.now() + 60_000);
  await bob.manager().syncMailboxes();
  expect(bob.manager().listApplicationMessages(id).map(m => m.sequence)).toEqual([1]);
  expect(bob.manager().getInvitationPolicy(publicationId)).toBe('review');
}, 15000);

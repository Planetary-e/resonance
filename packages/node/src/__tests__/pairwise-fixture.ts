import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import {
  createPublicationRecord,
  createPublicationTombstone,
  hybridPublicKey,
  generatePublicationKeyMaterial,
} from '@resonance/core';
import { createRelayServer, loadOrCreateRelayIdentity } from '@resonance/relay';
import { createPairwiseChannelManagerV2 } from '../pairwise-channel-v2.js';
import { createRelayClient, type RelayClient } from '../relay-client.js';
import { openStoreAsync } from '../store.js';
import type { PairwiseDirectTransportV2 } from '../pairwise-transport-v2.js';

export async function pair(hybridResponses = false) {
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
      direct: (send: PairwiseDirectTransportV2['send'] = async () => {}) =>
        createPairwiseChannelManagerV2(store, { ...client, allowsDirectChannels: true }, () => ({ send, stop() {} })),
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

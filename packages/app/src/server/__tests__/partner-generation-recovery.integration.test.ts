import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import {
  EmbeddingEngine, createLeasedIndexV1, createLeasedIndexGenerationIdV1, createLeasedIndexWithdrawalV1, createOriginalCommitmentV1,
  createPairwiseChannelId, deriveSharedSecret, encodeBase64, generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1, generateRelationshipKeyMaterial,
} from '@resonance/core';
import { ClientHeldRuntime } from '@resonance/node';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from '../../../../node/src/__tests__/fixtures/client-held-runtime-transport.js';
import { closeSession, getSession, initSession, requestClientHeldContent, unlockSession } from '../session.js';

const NOW = 1_800_000_000_000, DAY = 86_400_000;
let root: string | undefined;
afterEach(async () => { await closeSession(); vi.restoreAllMocks(); vi.unstubAllEnvs(); if (root) rmSync(root, { recursive: true, force: true }); });

it.each(['need', 'offer'] as const)('ordinary content request recovers an expired %s partner through complementary search', async partnerType => {
  const fixture = await setup(partnerType, 'fresh');
  const result = await requestClientHeldContent(fixture.channelId);
  expect(result.requestId).toBeTruthy();
  expect(fixture.queryTypes).toEqual(Array(5).fill(partnerType === 'need' ? 'offer' : 'need'));
  const request = getSession()!.clientHeldRuntime.listContentRequests().find(request => request.requestId === result.requestId)!;
  expect(request.publicationId).toBe(fixture.fresh.publicationId);
  expect(request.generationId).toBe(createLeasedIndexGenerationIdV1(fixture.fresh));
  expect(getSession()!.clientHeldSearchIndexes.get(fixture.fresh.publicationId)).toEqual(fixture.fresh);
});

it.each(['absent', 'withdrawn', 'wrong-type', 'expired-only'] as const)('ordinary recovery refuses %s target and creates no content request', async disposition => {
  const fixture = await setup('offer', disposition);
  await expect(requestClientHeldContent(fixture.channelId)).rejects.toThrow('Active client-held publication generation is unavailable');
  expect(getSession()!.clientHeldRuntime.listContentRequests()).toHaveLength(0);
  expect(fixture.queryTypes).toEqual(Array(5).fill('need'));
});

it('uses an already active retained successor without an unnecessary relay search', async () => {
  const fixture = await setup('offer', 'fresh');
  getSession()!.clientHeldSearchIndexes.set(fixture.fresh.publicationId, fixture.fresh);
  expect((await requestClientHeldContent(fixture.channelId)).requestId).toBeTruthy();
  expect(fixture.queryTypes).toEqual([]);
});

it('keeps an active channel partner lease on its existing fast path', async () => {
  const fixture = await setup('offer', 'fresh');
  const s = getSession()!, channel = s.clientHeldState.channelById(fixture.channelId)!;
  s.clientHeldState.saveChannel({ ...channel, partnerIndex: fixture.fresh });
  expect((await requestClientHeldContent(fixture.channelId)).requestId).toBeTruthy();
  expect(fixture.queryTypes).toEqual([]);
});

async function setup(partnerType: 'need' | 'offer', disposition: 'fresh' | 'absent' | 'withdrawn' | 'wrong-type' | 'expired-only') {
  root = mkdtempSync(join(tmpdir(), 'partner-generation-'));
  vi.stubEnv('RESONANCE_DATA_DIR', root);
  vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS', undefined);
  vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS', undefined);
  vi.spyOn(EmbeddingEngine.prototype, 'initialize').mockResolvedValue();
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  await initSession('bounded-partner-generation-control');
  await unlockSession('bounded-partner-generation-control', 'ws://127.0.0.1:1/');
  const s = getSession()!;
  await s.clientHeldRuntime.stop();
  const network = new MemoryClientHeldNetwork(join(root, 'independent-stores'), () => NOW, 5);
  const queryTypes: string[] = [];
  s.clientHeldRuntime = await ClientHeldRuntime.start({ directory: join(root, 'controlled-runtime'), identity: s.identity,
    now: () => NOW, autoSchedule: false,
    admissionWallet: { provider: () => Object.assign(() => structuredClone(TEST_ADMISSION), { assertMaintenanceDestination: () => undefined }) },
    transportFactory: (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return { ...client, searchLeasedIndexes: async request => { queryTypes.push(request.itemType); return client.searchLeasedIndexes(request); } };
    } });
  s.remoteRelayUrls = network.destinations.map(destination => destination.relayUrl);
  s.clientHeldState.setDestinations(network.destinations);
  s.clientHeldDiscovery = { refreshRequired: false, failures: 0, nextAttemptAt: 0 };
  const local = await s.clientHeldRuntime.publish({ originalBytes: new TextEncoder().encode('ordinary channel local content'),
    groupId: 'public', itemType: partnerType === 'need' ? 'offer' : 'need', derivationId: 'partner-recovery-control',
    fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(3), selectedRelays: network.destinations,
    createdAt: NOW, expiresAt: NOW + 7 * DAY });
  const keys = generateLeasedIndexKeyMaterialV1();
  const body = { groupId: 'public', itemType: partnerType, derivationId: 'partner-recovery-control', fingerprintEpoch: 'pilot-static-v1',
    fingerprint: new Uint8Array(64).fill(3), originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()) };
  const expired = createLeasedIndexV1({ ...body, createdAt: NOW - 2 * DAY, expiresAt: NOW - 1 }, keys);
  const fresh = createLeasedIndexV1({ ...body, itemType: disposition === 'wrong-type' ? partnerType === 'need' ? 'offer' : 'need' : partnerType,
    leaseSequence: 1, semanticRevision: disposition === 'wrong-type' ? 1 : 0, createdAt: NOW - 1000, expiresAt: NOW + DAY }, keys);
  for (const store of network.leased) {
    if (disposition === 'absent') continue;
    expect(store.apply(JSON.stringify(expired), expired.createdAt).status).toBe('accepted');
    if (disposition === 'expired-only') continue;
    expect(store.apply(JSON.stringify(fresh), fresh.createdAt).status).toBe('accepted');
    if (disposition === 'withdrawn') expect(store.apply(JSON.stringify(createLeasedIndexWithdrawalV1(fresh, keys, NOW)), NOW).status).toBe('accepted');
  }
  const ours = generateRelationshipKeyMaterial(), peer = generateRelationshipKeyMaterial(), matchId = `match_${'M'.repeat(43)}`;
  const channelId = createPairwiseChannelId(matchId, ours.relationshipId, peer.relationshipId);
  await s.clientHeldRuntime.registerContentChannel({ channelId, localPublicationId: local.publicationId, partnerPublicationId: expired.publicationId,
    localRelationshipKeys: ours, partnerRelationshipId: peer.relationshipId, partnerRelationshipKey: encodeBase64(peer.signingKeyPair.publicKey),
    sharedKey: deriveSharedSecret(ours.channelKeyPair.secretKey, peer.channelKeyPair.publicKey) });
  s.clientHeldState.saveChannel({ matchId, channelId, localPublicationId: local.publicationId, partnerPublicationId: expired.publicationId,
    partnerIndex: expired, similarity: 1, replyPayload: null, replyIndex: null, replySent: true, active: true, createdAt: NOW - 2 * DAY });
  return { channelId, fresh, queryTypes };
}

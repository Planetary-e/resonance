import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import {
  createContentDeliveryAckV1,
  createContentPollRequestV1,
  createLeasedIndexLookupRequestV1,
  createLeasedIndexV1,
  createOfflineFetchRequestV1,
  createOriginalCommitmentV1,
  createPairwiseChannelId,
  deriveSharedSecret,
  generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1,
  generateRelationshipKeyMaterial,
  generateSigningKeyPair,
  verifyAdmissionCapabilityV2,
  type AdmissionCapabilityV2,
  type LeasedIndexKeyMaterialV1,
} from '@resonance/core';
import {
  ContentGrantStore,
  OfflineRequestStore,
  createRelayClient,
  type AdmissionCapabilityProviderV2,
  type AdmissionCapabilityRequestContextV2,
} from '@resonance/node';
import { createRelayServer } from '../server.js';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function digest(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

function index(keys: LeasedIndexKeyMaterialV1) {
  return createLeasedIndexV1({
    groupId: 'public',
    itemType: 'need',
    derivationId: 'owner-pause-client-held-v1',
    fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(1),
    originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
    createdAt: Date.now() - 1_000,
    expiresAt: Date.now() + 86_400_000,
  }, keys);
}

it('refuses new client-held effects during owner pause while preserving replay and maintenance', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resonance-client-held-owner-pause-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  let accept = true;
  let admissionCalls = 0;
  const server = createRelayServer({
    port: 0,
    host: '127.0.0.1',
    persistDir: join(directory, 'relay'),
    acceptNewWork: () => accept,
    admissionVerifier: {
      verifyAndSpend(capability: AdmissionCapabilityV2, context: { requestBinding: string }) {
        admissionCalls++;
        if (!verifyAdmissionCapabilityV2(capability)
          || capability.requestProof !== digest(context.requestBinding)
          || capability.token !== digest(`token:${context.requestBinding}`)) {
          return { status: 'rejected' as const };
        }
        return { status: 'accepted' as const };
      },
    },
    privateEntryMix: false,
    privateReplyMix: false,
    relayDiscovery: {
      endpoints: ['ws://127.0.0.1:0/'],
      reachability: 'direct',
      supportedGroups: ['public'],
      storage: { capacityBytes: 32 * 1024 * 1024, availableBytes: 16 * 1024 * 1024 },
    },
  });
  cleanup.push(() => server.stop({ graceful: false }));
  await server.start();
  const relayId = server.getRelayDescriptor()!.relayId;
  const provider: AdmissionCapabilityProviderV2 = Object.assign((context: AdmissionCapabilityRequestContextV2): AdmissionCapabilityV2 => ({
    version: 2,
    kind: 'admission-capability',
    scheme: 'live-test-v1',
    issuer: 'community:test',
    token: digest(`token:${context.requestBinding}`),
    requestProof: digest(context.requestBinding),
  }), { assertMaintenanceDestination: () => {} });
  const network = createRelayClient({
    relayUrl: `ws://127.0.0.1:${server.getListeningPort()!}/`,
    admissionCapabilityProvider: provider,
  });
  cleanup.push(() => network.disconnect());

  const keys = generateLeasedIndexKeyMaterialV1();
  const firstIndex = index(keys);
  expect((await network.submitLeasedIndexOperation(JSON.stringify(firstIndex))).status).toBe('ok');
  const sender = OfflineRequestStore.open({
    path: join(directory, 'sender.json'),
    encryptionKey: randomBytes(32),
  });
  cleanup.push(() => sender.close());
  const recipient = OfflineRequestStore.open({
    path: join(directory, 'recipient.json'),
    encryptionKey: randomBytes(32),
  });
  cleanup.push(() => recipient.close());
  recipient.retainGeneration(firstIndex, keys);
  const admission: AdmissionCapabilityV2 = {
    version: 2,
    kind: 'admission-capability',
    scheme: 'live-test-v1',
    issuer: 'community:test',
    token: 'A'.repeat(43),
    requestProof: 'B'.repeat(43),
  };
  const firstDeposit = sender.createDeposit({
    index: firstIndex,
    requestNonce: new Uint8Array(16).fill(41),
    payload: 'accepted before pause',
    replyCapability: 'reply-capability',
    createdAt: Date.now() - 1_000,
    expiresAt: Date.now() + 60_000,
    admission,
    selectedRelayIds: [relayId],
  });
  expect((await network.depositOfflineDiscovery(firstDeposit.depositBytes)).status).toBe('stored');

  const contentOwner = ContentGrantStore.open({
    path: join(directory, 'content-owner.json'),
    encryptionKey: randomBytes(32),
  });
  cleanup.push(() => contentOwner.close());
  const contentRequester = ContentGrantStore.open({
    path: join(directory, 'content-requester.json'),
    encryptionKey: randomBytes(32),
  });
  cleanup.push(() => contentRequester.close());
  const ownerRelationship = generateRelationshipKeyMaterial();
  const requesterRelationship = generateRelationshipKeyMaterial();
  const channelId = createPairwiseChannelId(
    `match_${'M'.repeat(43)}`,
    ownerRelationship.relationshipId,
    requesterRelationship.relationshipId,
  );
  const ownerShared = deriveSharedSecret(
    ownerRelationship.channelKeyPair.secretKey,
    requesterRelationship.channelKeyPair.publicKey,
  );
  const requesterShared = deriveSharedSecret(
    requesterRelationship.channelKeyPair.secretKey,
    ownerRelationship.channelKeyPair.publicKey,
  );
  const requesterKeys = generateLeasedIndexKeyMaterialV1();
  contentOwner.registerChannel({
    channelId,
    localPublicationId: keys.publicationId,
    partnerPublicationId: requesterKeys.publicationId,
    localRelationshipKeys: ownerRelationship,
    publicationKeys: keys,
    partnerRelationshipId: requesterRelationship.relationshipId,
    partnerRelationshipKey: Buffer.from(requesterRelationship.signingKeyPair.publicKey).toString('base64'),
    sharedKey: ownerShared,
  });
  contentRequester.registerChannel({
    channelId,
    localPublicationId: requesterKeys.publicationId,
    partnerPublicationId: keys.publicationId,
    localRelationshipKeys: requesterRelationship,
    publicationKeys: requesterKeys,
    partnerRelationshipId: ownerRelationship.relationshipId,
    partnerRelationshipKey: Buffer.from(ownerRelationship.signingKeyPair.publicKey).toString('base64'),
    sharedKey: requesterShared,
  });
  const requestId = contentRequester.createRequest({
    channelId,
    index: firstIndex,
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  });
  const contentOperation = contentRequester.prepareRequest(requestId).operationBytes;
  const ownerPoll = network.pollContent(createContentPollRequestV1({
    channelId,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
  }, ownerRelationship));
  await new Promise(resolve => setTimeout(resolve, 30));
  const contentSend = network.sendContentOperation(contentOperation);
  const rawContent = await ownerPoll;
  expect(contentOwner.receiveRequest(rawContent, Date.now()).status).toBe('received');
  const contentAck = createContentDeliveryAckV1({
    operationBytes: rawContent,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
  }, ownerRelationship);
  expect((await network.acknowledgeContentOperation(contentAck)).status).toBe('ok');
  expect((await contentSend).status).toBe('ok');

  const secondDeposit = sender.createDeposit({
    index: firstIndex,
    requestNonce: new Uint8Array(16).fill(42),
    payload: 'new during pause',
    replyCapability: 'reply-capability',
    createdAt: Date.now() - 1_000,
    expiresAt: Date.now() + 60_000,
    admission,
    selectedRelayIds: [relayId],
  });
  const secondRequestId = contentRequester.createRequest({
    channelId,
    index: firstIndex,
    createdAt: Date.now() + 1,
    expiresAt: Date.now() + 60_000,
  });
  const secondContentOperation = contentRequester.prepareRequest(secondRequestId).operationBytes;
  accept = false;
  const pausedAdmissionCalls = admissionCalls;
  await expect(network.submitLeasedIndexOperation(JSON.stringify(index(generateLeasedIndexKeyMaterialV1()))))
    .rejects.toThrow('owner_limited');
  expect((await network.submitLeasedIndexOperation(JSON.stringify(firstIndex))).status).toBe('ok');
  expect((await network.depositOfflineDiscovery(firstDeposit.depositBytes)).status).toBe('duplicate');
  expect((await network.depositOfflineDiscovery(secondDeposit.depositBytes)).status).toBe('owner_limited');
  expect((await network.sendContentOperation(contentOperation)).status).toBe('ok');
  expect((await network.acknowledgeContentOperation(contentAck)).status).toBe('ok');
  await expect(network.sendContentOperation(secondContentOperation)).rejects.toThrow('owner_limited');
  expect(admissionCalls).toBe(pausedAdmissionCalls);

  expect(await network.lookupLeasedIndex(createLeasedIndexLookupRequestV1({
    publicationId: keys.publicationId,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
  }, generateSigningKeyPair()))).toBe(JSON.stringify(firstIndex));
  const deposits = await network.fetchOfflineDiscovery(createOfflineFetchRequestV1({
    index: firstIndex,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
  }, keys));
  const received = recipient.receive(deposits[0], Date.now());
  expect((await network.acknowledgeOfflineDiscovery(received.ackBytes)).status).toBe('ok');
  expect((await network.acknowledgeOfflineDiscovery(received.ackBytes)).status).toBe('ok');
  expect(await network.fetchOfflineDiscovery(createOfflineFetchRequestV1({
    index: firstIndex,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
  }, keys))).toEqual([]);

  accept = true;
  expect((await network.depositOfflineDiscovery(secondDeposit.depositBytes)).status).toBe('stored');
}, 30_000);

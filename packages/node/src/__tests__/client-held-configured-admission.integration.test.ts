import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { publicVerif } from '@cloudflare/privacypass-ts';
import {
  createBlindAdmissionRequestV2,
  createLeasedIndexV1,
  createOriginalCommitmentV1,
  generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1,
  generateSigningKeyPair,
  issueBlindAdmissionRequestV2,
} from '@resonance/core';
import {
  admissionKeyFingerprint,
  signAdmissionPolicy,
} from '@resonance/core/admission-policy';
import {
  createConfiguredAdmissionVerifier,
  createRelayServer,
} from '@resonance/relay';
import { createRelayTestEndpoints } from '../../../relay/src/__tests__/fixtures/relay-test-endpoint.js';
import { openManagedAdmissionWallet } from '../managed-admission-wallet.js';
import {
  OfflineRequestStore,
  type OfflineRequestAdmissionReservationInputV1,
} from '../offline-request-store.js';
import {
  createRelayClient,
  type AdmissionCapabilityRequestContextV2,
} from '../relay-client.js';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('reserves and replays exact per-destination managed-wallet capabilities', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resonance-client-held-configured-admission-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const endpoints = await createRelayTestEndpoints(2);
  cleanup.push(() => Promise.all(endpoints.map(endpoint => endpoint.close())).then(() => {}));
  const relayUrls = endpoints.map(endpoint => `ws://127.0.0.1:${endpoint.port}/`);
  const rsa = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  });
  const scope = { issuer: 'client-held-configured', community: 'public', epoch: '2026-12' };
  const issuer = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, rsa.privateKey, rsa.publicKey);
  const der = Buffer.from(await crypto.subtle.exportKey('spki', rsa.publicKey)).toString('base64');
  const pem = `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----\n`;
  const profile = { version: 1 as const, scope, issuerPublicKey: pem, relayUrls };
  const authorityKey = generateSigningKeyPair();
  const authority = Buffer.from(authorityKey.publicKey).toString('base64url');
  const now = Date.now();
  const policy = await signAdmissionPolicy({
    version: 1,
    kind: 'admission-policy',
    revision: 1,
    issuedAt: now - 1_000,
    expiresAt: now + 86_400_000,
    activeKey: admissionKeyFingerprint(pem),
    keys: [{
      profile,
      notBefore: now - 1_000,
      issueUntil: now + 3_600_000,
      spendUntil: now + 7_200_000,
      retryUntil: now + 10_800_000,
    }],
  }, authority, authorityKey.secretKey);

  const wallet = await openManagedAdmissionWallet({
    directory: join(directory, 'wallet'),
    encryptionKey: randomBytes(32),
  });
  cleanup.push(() => wallet.close());
  await wallet.installPolicy(policy, authority);
  const tokens: string[] = [];
  for (let index = 0; index < 6; index++) {
    const blinded = await createBlindAdmissionRequestV2(scope, rsa.publicKey);
    tokens.push(await blinded.finalize(await issueBlindAdmissionRequestV2(issuer, blinded.request)));
  }
  expect(await wallet.importTokens(tokens)).toBe(6);
  const provider = wallet.provider();

  async function startRelay(index: number) {
    const persistDir = join(directory, `relay-${index}`);
    const verifier = await createConfiguredAdmissionVerifier({
      directory: persistDir,
      authority,
      policy,
      encryptionKey: randomBytes(32),
      initialize: true,
    });
    cleanup.push(() => verifier.close());
    const server = createRelayServer({
      port: 0,
      host: '127.0.0.1',
      persistDir,
      admissionVerifier: verifier,
      privateEntryMix: false,
      privateReplyMix: false,
      relayDiscovery: {
        endpoints: [relayUrls[index]],
        reachability: 'direct',
        supportedGroups: ['public'],
        storage: { capacityBytes: 32 * 1024 * 1024, availableBytes: 16 * 1024 * 1024 },
      },
    });
    cleanup.push(() => server.stop({ graceful: false }));
    await server.start();
    endpoints[index].forwardTo(server.getListeningPort()!);
    return { server, verifier };
  }
  const relayA = await startRelay(0);
  const relayB = await startRelay(1);
  const relayIds = [relayA, relayB].map(({ server }) => server.getRelayDescriptor()!.relayId);
  let freshDepositRequests = 0;
  const guardedProvider = Object.assign((context: AdmissionCapabilityRequestContextV2) => {
    if (context.action === 'mailbox-deposit') {
      freshDepositRequests++;
      throw new Error('Retained replay requested a fresh deposit token');
    }
    return provider(context);
  }, {
    preparePolicyObservation: provider.preparePolicyObservation,
    policyObservers: provider.policyObservers,
    assertCurrent: provider.assertCurrent,
    assertMaintenanceDestination: provider.assertMaintenanceDestination,
  });
  const clients = relayUrls.map((relayUrl, index) => createRelayClient({
    relayUrl,
    fallbackUrls: [relayUrls[1 - index]],
    admissionCapabilityProvider: guardedProvider,
  }));
  cleanup.push(() => clients.forEach(client => client.disconnect()));

  const keys = generateLeasedIndexKeyMaterialV1();
  const index = createLeasedIndexV1({
    groupId: 'public',
    itemType: 'need',
    derivationId: 'configured-offline-reservation-v1',
    fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(1),
    originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
    createdAt: Date.now() - 1_000,
    expiresAt: Date.now() + 86_400_000,
  }, keys);
  for (const client of clients) {
    expect((await client.submitLeasedIndexOperation(JSON.stringify(index))).status).toBe('ok');
  }
  const sender = OfflineRequestStore.open({
    path: join(directory, 'sender.json'),
    encryptionKey: randomBytes(32),
  });
  cleanup.push(() => sender.close());
  const reservationAttempts: string[] = [];
  let failDestinationB = true;
  let failedBCapability: ReturnType<typeof provider>;
  const reserveAdmission = (input: OfflineRequestAdmissionReservationInputV1) => {
    reservationAttempts.push(input.relayUrl);
    const capability = provider({
      relayUrl: input.relayUrl,
      action: 'mailbox-deposit',
      requestBinding: input.requestBinding,
    });
    if (failDestinationB && input.relayUrl === relayUrls[1]) {
      failDestinationB = false;
      failedBCapability = capability;
      throw new Error('injected destination B failure after wallet commit');
    }
    return capability;
  };
  expect(() => sender.createDeposit({
    index,
    requestNonce: new Uint8Array(16).fill(31),
    payload: 'configured exact reservation',
    replyCapability: 'reply-capability',
    createdAt: Date.now() - 1_000,
    expiresAt: Date.now() + 60_000,
    destinations: relayIds.map((relayId, destinationIndex) => ({
      relayId,
      relayUrl: relayUrls[destinationIndex],
    })),
    reserveAdmission,
  })).toThrow('destination B failure');
  const interrupted = sender.listOutbox()[0];
  expect(interrupted.generations[0].reservations).toHaveLength(1);
  const availableBeforeResume = wallet.status().available;
  const created = sender.resumeReservations(
    interrupted.requestId,
    interrupted.generations[0].generationId,
    reserveAdmission,
  );
  expect(reservationAttempts).toEqual([relayUrls[0], relayUrls[1], relayUrls[1]]);
  expect(created.reservations[1].admission).toEqual(failedBCapability);
  expect(created.admission).toBeNull();
  expect(created.reservations).toHaveLength(2);
  const availableAfterReservation = wallet.status().available;
  expect(availableAfterReservation).toBe(availableBeforeResume);
  const reservations = created.reservations;

  for (const [destinationIndex, client] of clients.entries()) {
    const reservation = sender.reservationFor(
      created.requestId,
      created.generationId,
      relayIds[destinationIndex],
      relayUrls[destinationIndex],
    );
    expect(reservation).toEqual(reservations[destinationIndex]);
    const stored = await client.depositOfflineDiscoveryReserved(created.depositBytes, reservation);
    expect(stored.status).toBe('stored');
    expect(stored.receipt?.relayId).toBe(relayIds[destinationIndex]);
    const replay = await client.depositOfflineDiscoveryReserved(created.depositBytes, reservation);
    expect(replay.status).toBe('duplicate');
  }
  expect(freshDepositRequests).toBe(0);
  expect(wallet.status().available).toBe(availableAfterReservation);
  expect(await relayA.verifier.verifyAndSpend(reservations[0].admission, {
    action: 'mailbox-deposit',
    requestBinding: reservations[0].requestBinding,
    now: Date.now(),
  })).toEqual({ status: 'replay' });

  await expect(clients[0].depositOfflineDiscoveryReserved(
    ` ${created.depositBytes}`,
    reservations[0],
  )).rejects.toThrow('exact destination');
  await expect(clients[1].depositOfflineDiscoveryReserved(
    created.depositBytes,
    reservations[0],
  )).rejects.toThrow('exact destination');
  await expect(clients[0].depositOfflineDiscoveryReserved(created.depositBytes, {
    ...reservations[0],
    admission: reservations[1].admission,
  })).rejects.toThrow('exact destination');
  await expect(clients[0].depositOfflineDiscoveryReserved(
    created.depositBytes,
    undefined as any,
  )).rejects.toThrow('reservation required');
  expect(() => sender.reservationFor(
    created.requestId,
    created.generationId,
    relayIds[1],
    relayUrls[0],
  )).toThrow('not found');
  expect(() => sender.reservationFor(
    created.requestId,
    created.generationId,
    relayIds[0],
    relayUrls[1],
  )).toThrow('not found');
  expect(freshDepositRequests).toBe(0);
}, 45_000);

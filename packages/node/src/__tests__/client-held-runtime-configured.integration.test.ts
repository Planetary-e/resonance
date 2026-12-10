import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { publicVerif } from '@cloudflare/privacypass-ts';
import {
  createBlindAdmissionRequestV2,
  generateIdentity,
  generateSigningKeyPair,
  issueBlindAdmissionRequestV2,
} from '@resonance/core';
import { admissionKeyFingerprint, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { createConfiguredAdmissionVerifier, createRelayServer } from '@resonance/relay';
import { afterEach, expect, it } from 'vitest';
import { createRelayTestEndpoints } from '../../../relay/src/__tests__/fixtures/relay-test-endpoint.js';
import { ClientHeldRuntime } from '../client-held-runtime.js';
import { openManagedAdmissionWallet } from '../managed-admission-wallet.js';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

it('composes the runtime with real transport and configured managed admission', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resonance-client-held-runtime-live-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const endpoints = await createRelayTestEndpoints(1);
  cleanup.push(() => Promise.all(endpoints.map(endpoint => endpoint.close())).then(() => {}));
  const relayUrls = endpoints.map(endpoint => `ws://127.0.0.1:${endpoint.port}/`);
  const rsa = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  });
  const scope = { issuer: 'client-held-runtime-configured', community: 'public', epoch: '2026-12' };
  const issuer = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, rsa.privateKey, rsa.publicKey);
  const der = Buffer.from(await crypto.subtle.exportKey('spki', rsa.publicKey)).toString('base64');
  const issuerPublicKey = `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----\n`;
  const profile = { version: 1 as const, scope, issuerPublicKey, relayUrls };
  const authorityKey = generateSigningKeyPair();
  const authority = Buffer.from(authorityKey.publicKey).toString('base64url');
  const now = Date.now();
  const policy = await signAdmissionPolicy({
    version: 1,
    kind: 'admission-policy',
    revision: 1,
    issuedAt: now - 1_000,
    expiresAt: now + 86_400_000,
    activeKey: admissionKeyFingerprint(issuerPublicKey),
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
  for (let index = 0; index < 16; index++) {
    const blinded = await createBlindAdmissionRequestV2(scope, rsa.publicKey);
    tokens.push(await blinded.finalize(await issueBlindAdmissionRequestV2(issuer, blinded.request)));
  }
  expect(await wallet.importTokens(tokens)).toBe(16);

  const persistDir = join(directory, 'relay');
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
      endpoints: relayUrls,
      reachability: 'direct',
      supportedGroups: ['public'],
      storage: { capacityBytes: 32 * 1024 * 1024, availableBytes: 16 * 1024 * 1024 },
    },
  });
  cleanup.push(() => server.stop({ graceful: false }));
  await server.start();
  endpoints[0].forwardTo(server.getListeningPort()!);
  const destination = { relayId: server.getRelayDescriptor()!.relayId, relayUrl: relayUrls[0] };

  const owner = await ClientHeldRuntime.start({
    directory: join(directory, 'owner'),
    identity: generateIdentity(),
    admissionWallet: wallet,
    autoSchedule: false,
  });
  cleanup.push(() => owner.stop());
  const createdAt = Date.now();
  const publication = await owner.publish({
    originalBytes: new TextEncoder().encode('configured runtime original'),
    groupId: 'public',
    itemType: 'need',
    derivationId: 'configured-runtime-live-v1',
    fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(9),
    selectedRelays: [destination],
    createdAt,
    expiresAt: createdAt + 7 * 86_400_000,
  });
  expect(publication.state).toBe('ready');
  const results = await owner.search({
    groupId: 'public',
    itemType: 'offer',
    fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(9),
    destinations: [destination],
  });
  expect(results.map(result => result.publicationId)).toEqual([publication.publicationId]);

  const sender = await ClientHeldRuntime.start({
    directory: join(directory, 'sender'),
    identity: generateIdentity(),
    admissionWallet: wallet,
    autoSchedule: false,
  });
  cleanup.push(() => sender.stop());
  const request = await sender.requestOfflineDiscovery({
    index: results[0],
    destinations: [destination],
    payload: 'configured runtime request',
    replyCapability: 'reply-capability',
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  });
  expect(request.generations[0].receiptCount).toBe(1);
  expect(request.state).toBe('stored');
  await owner.runOnce();
  expect(owner.listOfflineInbox().map(item => item.requestId)).toEqual([request.requestId]);
  const drained = await sender.runOnce();
  expect(drained.offlineRequests[0].state).toBe('acknowledged');
  expect(drained.offlineRequests[0].generations[0].acknowledged).toBe(true);
}, 60_000);

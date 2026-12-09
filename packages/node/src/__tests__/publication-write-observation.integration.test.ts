import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as core from '@resonance/core';
import { createRelayServer, LeasedIndexStore } from '@resonance/relay';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.js';
import { RateLimiter } from '../../../relay/src/rate-limiter.js';
import { createRelayClient, type AdmissionCapabilityProviderV2 } from '../relay-client.js';

afterEach(() => vi.restoreAllMocks());

it.each(['current', 'legacy', 'tampered', 'wrong-ref', 'historical', 'save-failed', 'replay', 'wrong-signature', 'selected-identity-changed', 'current-read-miss', 'refused', 'open-relay', 'old-client'] as const)(
  'authenticates private write observation and preserves fallback (%s)', async mode => {
    const root = mkdtempSync(join(tmpdir(), 'write-observation-'));
    const relays: ReturnType<typeof createRelayServer>[] = [];
    let client: ReturnType<typeof createRelayClient> | undefined;
    const digest = (s: string) => createHash('sha256').update(s).digest('base64url');
    let admissions = 0, discoveryCharges = 0, writeCharges = 0;
    const charge = RateLimiter.prototype.checkMany;
    vi.spyOn(RateLimiter.prototype, 'checkMany').mockImplementation(function(this: RateLimiter, key, action, count) {
      const accepted = charge.call(this, key, action, count);
      if (accepted && action === 'discovery') discoveryCharges += count;
      if (accepted && action === 'publish') writeCharges += count;
      return accepted;
    });
    const provider: AdmissionCapabilityProviderV2 = context => ({ version: 2, kind: 'admission-capability',
      scheme: 'test-v1', issuer: 'community:test', token: digest(context.requestBinding), requestProof: digest(context.requestBinding) });
    try {
      for (const [i, host] of ['127.0.0.1', '::1'].entries()) {
        const relay = createRelayServer({ port: 0, host, persistDir: join(root, String(i)),
          acceptNewWork: () => mode !== 'refused',
          identityPassphrase: 'write-observation fixture', privateEntryMix: false, privateReplyMix: false,
          tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
            key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
          admissionVerifier: mode === 'open-relay' ? undefined : { verifyAndSpend(capability, context) {
            admissions++; return { status: capability.requestProof === digest(context.requestBinding) ? 'accepted' : 'rejected' };
          } },
          relayDiscovery: { endpoints: [i ? 'wss://[::1]:0/' : 'wss://127.0.0.1:0/'], reachability: 'direct',
            supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
        });
        relays.push(relay); await relay.start();
      }
      relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!);
      client = createRelayClient({ relayUrl: `wss://[::1]:${relays[1].getListeningPort()}/`,
        privateEntryUrls: [`wss://127.0.0.1:${relays[0].getListeningPort()}/`], admissionCapabilityProvider: provider,
        privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
      const now = Date.now(), keys = core.generateLeasedIndexKeyMaterialV1();
      const index = core.createLeasedIndexV1({ groupId: 'public', itemType: 'need', derivationId: 'observation',
        fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
        originalCommitment: core.createOriginalCommitmentV1(new Uint8Array(8), core.generateOriginalCommitmentKeyV1()),
        createdAt: now, expiresAt: now + 86_400_000 }, keys);
      const bytes = core.serializeLeasedIndexOperationV1(index);
      const expectedRelayId = mode === 'selected-identity-changed' ? core.generateIdentity().did : relays[1].getRelayDescriptor()!.relayId;
      if (['legacy', 'tampered', 'wrong-ref', 'wrong-signature', 'replay'].includes(mode)) {
        const identity = mode === 'wrong-signature' ? core.generateIdentity() : loadOrCreateRelayIdentity(join(root, '1'), 'write-observation fixture');
        let captured: Awaited<ReturnType<typeof core.createPrivateResponseV1>> | undefined;
        const encrypt = core.createPrivateResponseV1;
        vi.spyOn(core, 'createPrivateResponseV1').mockImplementation(async (plaintext, ...args) => {
          if (mode === 'replay' && captured) return captured;
          const message = core.parseMessage(Buffer.from(plaintext).toString());
          if (message.type === core.MessageTypes.ACK) {
            const payload = { ...(message.payload as core.AckPayload) };
            if (mode === 'legacy') payload.message = 'accepted';
            if (mode === 'tampered') payload.message = core.createLeasedWriteObservationV1(bytes + ' ');
            if (mode === 'wrong-ref') payload.ref = 'other-publication';
            plaintext = Buffer.from(core.serializeMessage(core.createMessage(core.MessageTypes.ACK, payload, identity)));
          }
          const encrypted = await encrypt(plaintext, ...args);
          if (mode === 'replay') captured = encrypted;
          return encrypted;
        });
      }
      if (mode === 'current-read-miss') {
        const read = LeasedIndexStore.prototype.getExactBytes;
        vi.spyOn(LeasedIndexStore.prototype, 'getExactBytes').mockImplementation(function(this: LeasedIndexStore, publicationId, generationId) {
          return generationId === undefined ? undefined : read.call(this, publicationId, generationId);
        });
      }
      if (mode === 'old-client') {
        const ack = await client.submitLeasedIndexOperation(bytes);
        expect(ack.status).toBe('ok'); expect(ack.ref).toBe(index.publicationId);
        expect(admissions).toBe(1); expect(discoveryCharges).toBe(5); expect(writeCharges).toBe(1);
        return;
      }
      if (mode === 'refused') {
        await expect(client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId)).rejects.toMatchObject({ message: 'owner_limited', relayId: expectedRelayId });
        expect(admissions).toBe(0); expect(discoveryCharges).toBe(5); expect(writeCharges).toBe(0);
        return;
      }
      if (mode === 'save-failed') {
        vi.spyOn(LeasedIndexStore.prototype, 'save').mockImplementationOnce(() => { throw Error('simulated persistence failure'); });
        await expect(client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId)).rejects.toThrow();
        // The first apply may remain in memory. Its admission-free duplicate
        // must never claim a fresh persisted-current observation.
        const second = await client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId);
        expect(second.currentOperationBytes).toBeNull();
        return;
      }
      if (mode === 'tampered' || mode === 'wrong-ref' || mode === 'wrong-signature' || mode === 'selected-identity-changed') {
        await expect(client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId)).rejects.toThrow();
      } else {
        const result = await client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId);
        expect(result.ack.status).toBe('ok');
        expect(result.currentOperationBytes).toBe(mode === 'legacy' || mode === 'current-read-miss' || mode === 'open-relay' ? null : bytes);
      }
      expect(admissions).toBe(mode === 'open-relay' ? 0 : 1); expect(discoveryCharges).toBe(5); expect(writeCharges).toBe(1);
      if (mode === 'current') {
        const restored = new LeasedIndexStore();
        restored.load(join(root, '1', 'client-held'));
        expect(restored.getExactBytes(index.publicationId)).toBe(bytes);
        const duplicate = await client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId);
        expect(duplicate.currentOperationBytes).toBeNull();
        expect(admissions).toBe(1); // The existing free exact replay gains no read authority.
      }
      if (mode === 'replay') await expect(client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId)).rejects.toThrow();
      if (mode === 'historical') {
        const withdrawn = core.serializeLeasedIndexOperationV1(core.createLeasedIndexWithdrawalV1(index, keys, Date.now()));
        await client.submitLeasedIndexOperation(withdrawn);
        const replay = await client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId);
        expect(replay.ack.status).toBe('ok'); expect(replay.currentOperationBytes).toBeNull();
      }
    } finally {
      client?.disconnect();
      await Promise.allSettled(relays.reverse().map(relay => relay.stop()));
      rmSync(root, { recursive: true, force: true });
    }
  }, 20_000,
);

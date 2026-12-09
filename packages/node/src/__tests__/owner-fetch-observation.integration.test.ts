import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as core from '@resonance/core';
import { createRelayServer, LeasedIndexStore, MailboxGenerationStore } from '@resonance/relay';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.js';
import { RateLimiter } from '../../../relay/src/rate-limiter.js';
import { createRelayClient, type AdmissionCapabilityProviderV2 } from '../relay-client.js';

afterEach(() => vi.restoreAllMocks());

it.each(['current', 'ordinary', 'legacy', 'open', 'wrong-did', 'wrong-mailbox', 'tampered', 'replay', 'withdraw-during-admission', 'quarantine-during-admission', 'deadline', 'ordinary-wrong-mailbox', 'ordinary-wrong-lease', 'ordinary-withdraw-during-admission', 'ordinary-quarantine-during-admission', 'ordinary-expiry-during-admission'] as const)(
  'bounds a fresh private owner fetch observation (%s)', async mode => {
    const root = mkdtempSync(join(tmpdir(), 'owner-fetch-observation-'));
    const relays: ReturnType<typeof createRelayServer>[] = [];
    const clients: ReturnType<typeof createRelayClient>[] = [];
    const digest = (s: string) => createHash('sha256').update(s).digest('base64url');
    let providerCalls = 0, admissions = 0, discoveryCharges = 0, mailboxReads = 0, mutate = false, quarantined = false;
    const nativeFetch = MailboxGenerationStore.prototype.fetch;
    vi.spyOn(MailboxGenerationStore.prototype, 'fetch').mockImplementation(function(this: MailboxGenerationStore, ...args) {
      mailboxReads++; return nativeFetch.apply(this, args);
    });
    let publicationStore: LeasedIndexStore | undefined, withdrawal = '';
    const apply = LeasedIndexStore.prototype.apply;
    vi.spyOn(LeasedIndexStore.prototype, 'apply').mockImplementation(function(this: LeasedIndexStore, ...args) {
      publicationStore = this; return apply.apply(this, args);
    });
    const nativeQuarantine = MailboxGenerationStore.prototype.isGenerationQuarantined;
    vi.spyOn(MailboxGenerationStore.prototype, 'isGenerationQuarantined').mockImplementation(function(this: MailboxGenerationStore, ...args) {
      return quarantined || nativeQuarantine.apply(this, args);
    });
    const charge = RateLimiter.prototype.checkMany;
    vi.spyOn(RateLimiter.prototype, 'checkMany').mockImplementation(function(this: RateLimiter, key, action, count) {
      const accepted = charge.call(this, key, action, count);
      if (accepted && action === 'discovery') discoveryCharges += count;
      return accepted;
    });
    const provider: AdmissionCapabilityProviderV2 = context => {
      providerCalls++;
      return { version: 2, kind: 'admission-capability', scheme: 'test-v1', issuer: 'community:test',
        token: digest(`${providerCalls}:${context.requestBinding}`), requestProof: digest(context.requestBinding) };
    };
    try {
      for (const [i, host] of ['127.0.0.1', '::1'].entries()) {
        const relay = createRelayServer({ port: 0, host, persistDir: join(root, String(i)),
          identityPassphrase: 'owner-fetch observation fixture', privateEntryMix: false, privateReplyMix: false,
          tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
            key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
          admissionVerifier: mode === 'open' ? undefined : { async verifyAndSpend(capability, context) {
            admissions++;
            if (mutate && context.action === 'mailbox-fetch') {
              if (mode.endsWith('withdraw-during-admission')) publicationStore!.apply(withdrawal);
              if (mode.endsWith('quarantine-during-admission')) quarantined = true;
              if (mode === 'ordinary-expiry-during-admission') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000);
            }
            return { status: capability.requestProof === digest(context.requestBinding) ? 'accepted' : 'rejected' };
          } },
          relayDiscovery: { endpoints: [i ? 'wss://[::1]:0/' : 'wss://127.0.0.1:0/'], reachability: 'direct',
            supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
        });
        relays.push(relay); await relay.start();
      }
      relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!);
      const config = { relayUrl: `wss://[::1]:${relays[1].getListeningPort()}/`,
        privateEntryUrls: [`wss://127.0.0.1:${relays[0].getListeningPort()}/`], admissionCapabilityProvider: provider,
        privateTraffic: { batchWindowMs: 10, jitterMs: 0 } };
      const client = createRelayClient(config); clients.push(client);
      const now = Date.now(), keys = core.generateLeasedIndexKeyMaterialV1();
      const index = core.createLeasedIndexV1({ groupId: 'public', itemType: 'need', derivationId: 'fetch-observation',
        fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
        originalCommitment: core.createOriginalCommitmentV1(new Uint8Array(8), core.generateOriginalCommitmentKeyV1()),
        createdAt: now, expiresAt: now + 86_400_000 }, keys);
      const bytes = core.serializeLeasedIndexOperationV1(index);
      await client.submitLeasedIndexOperation(bytes);
      withdrawal = core.serializeLeasedIndexOperationV1(core.createLeasedIndexWithdrawalV1(index, keys, Date.now()));
      providerCalls = admissions = discoveryCharges = 0; mutate = true;
      const frames: Array<{ request: core.OfflineFetchRequestV1; admission?: core.AdmissionCapabilityV2; observeCurrent?: true }> = [];
      const parse = core.parseClientHeldFrameV1;
      const monotonic = performance.now.bind(performance);
      let elapsed = 0;
      if (mode === 'deadline') vi.spyOn(performance, 'now').mockImplementation(() => monotonic() + elapsed);
      vi.spyOn(core, 'parseClientHeldFrameV1').mockImplementation(raw => {
        const candidate = JSON.parse(raw);
        if (candidate.type === core.OFFLINE_FETCH_FRAME_TYPE) {
          frames.push(candidate);
          if ((mode === 'legacy' || mode === 'deadline') && candidate.observeCurrent) {
            if (mode === 'deadline') elapsed = 11_000;
            throw new Error('Legacy strict parser');
          }
        }
        return parse(raw);
      });
      const privateIds: string[] = [], peerIds: string[] = [];
      const open = core.openPrivateDestinationRequestV1;
      vi.spyOn(core, 'openPrivateDestinationRequestV1').mockImplementation((layer, ...args) => {
        privateIds.push(layer.requestId); return open(layer, ...args);
      });
      const peer = core.createRelayPeerRequestV1;
      vi.spyOn(core, 'createRelayPeerRequestV1').mockImplementation((...args) => {
        const request = peer(...args); peerIds.push(request.requestId); return request;
      });
      if (mode === 'tampered' || mode === 'replay') {
        const identity = loadOrCreateRelayIdentity(join(root, '1'), 'owner-fetch observation fixture');
        const encrypt = core.createPrivateResponseV1;
        let captured: Awaited<ReturnType<typeof encrypt>> | undefined;
        vi.spyOn(core, 'createPrivateResponseV1').mockImplementation(async (plaintext, ...args) => {
          if (mode === 'replay' && captured) return captured;
          if (mode === 'tampered') {
            const message = core.parseMessage(Buffer.from(plaintext).toString());
            const payload = structuredClone(message.payload) as { currentObservation?: core.OfflineFetchCurrentObservationV1 };
            if (payload.currentObservation) payload.currentObservation.mailboxId = core.generateLeasedIndexKeyMaterialV1().mailboxId;
            plaintext = Buffer.from(core.serializeMessage(core.createMessage(message.type, payload, identity)));
          }
          const encrypted = await encrypt(plaintext, ...args); captured = encrypted; return encrypted;
        });
      }
      const makeRequest = () => core.createOfflineFetchRequestV1({ index, createdAt: Date.now(), expiresAt: Date.now() + 10_000 }, keys);
      let request = makeRequest();
      if (mode === 'wrong-mailbox' || mode === 'ordinary-wrong-mailbox' || mode === 'ordinary-wrong-lease') {
        const { signature: _, ...body } = request;
        if (mode === 'ordinary-wrong-lease') body.clientLeaseId = core.generateLeasedIndexKeyMaterialV1().clientLeaseId;
        else body.mailboxId = core.generateLeasedIndexKeyMaterialV1().mailboxId;
        request = { ...body, signature: core.encodeBase64(core.sign(Buffer.from(`resonance:offline-discovery-fetch:v1\n${JSON.stringify(body, Object.keys(body).sort())}`), keys.signingKeyPair.secretKey)) };
        expect(core.verifyOfflineFetchRequestV1(request)).toBe(true);
      }
      const expected = mode === 'wrong-did' ? core.generateIdentity().did : relays[1].getRelayDescriptor()!.relayId;
      if (mode.startsWith('ordinary-')) {
        await expect(client.fetchOfflineDiscovery(request)).rejects.toThrow();
        expect(mailboxReads).toBe(0);
        expect(frames).toHaveLength(1); expect(frames[0].observeCurrent).toBeUndefined();
        expect(admissions).toBe(mode.startsWith('ordinary-wrong-') ? 0 : 1);
        return;
      }
      if (mode === 'deadline') {
        await expect(client.fetchOfflineDiscoveryObserved!(request, expected)).rejects.toThrow();
        expect(frames).toHaveLength(1); expect(providerCalls).toBe(1); expect(admissions).toBe(0);
        return;
      }
      if (['wrong-did', 'wrong-mailbox', 'tampered', 'withdraw-during-admission', 'quarantine-during-admission'].includes(mode)) {
        await expect(client.fetchOfflineDiscoveryObserved!(request, expected)).rejects.toThrow();
        expect(frames.filter(frame => frame.observeCurrent)).toHaveLength(mode === 'wrong-did' ? 0 : 1);
        if (mode === 'wrong-mailbox') expect(admissions).toBe(0);
        if (mode !== 'tampered') expect(mailboxReads).toBe(0);
        if (mode === 'wrong-mailbox') {
          const retry = makeRequest();
          const result = await client.fetchOfflineDiscoveryObserved!(retry, expected);
          expect(result.currentObservation?.requestId).toBe(retry.requestId);
          expect(frames.map(frame => frame.observeCurrent)).toEqual([true, true]);
        }
        return;
      }
      if (mode === 'ordinary') {
        expect(await client.fetchOfflineDiscovery(request)).toEqual([]);
        expect(mailboxReads).toBe(1);
        expect(frames).toHaveLength(1); expect(frames[0].observeCurrent).toBeUndefined();
        expect(providerCalls).toBe(1); expect(admissions).toBe(1); expect(discoveryCharges).toBe(5);
        return;
      }
      const first = await client.fetchOfflineDiscoveryObserved!(request, expected);
      expect(first.depositBytes).toEqual([]);
      if (mode === 'legacy' || mode === 'open') expect(first.currentObservation).toBeUndefined();
      else expect(first.currentObservation).toMatchObject({ relayId: expected, requestId: request.requestId,
        publicationId: index.publicationId, generationId: request.generationId, mailboxId: request.mailboxId,
        operationDigest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` });
      if (mode === 'replay') {
        await expect(client.fetchOfflineDiscoveryObserved!(makeRequest(), expected)).rejects.toThrow();
        return;
      }
      const later = makeRequest();
      await client.fetchOfflineDiscoveryObserved!(later, expected);
      expect(later.requestId).not.toBe(request.requestId);
      expect(new Set(privateIds).size).toBe(privateIds.length);
      expect(new Set(peerIds).size).toBe(peerIds.length);
      expect(peerIds.length).toBeGreaterThanOrEqual(2);
      expect(providerCalls).toBe(2); expect(admissions).toBe(mode === 'open' ? 0 : 2);
      expect(discoveryCharges).toBe(mode === 'legacy' ? 12 : 10);
      if (mode === 'legacy') {
        expect(frames.map(frame => Boolean(frame.observeCurrent))).toEqual([true, false, false]);
        expect(frames[0].request).toEqual(frames[1].request);
        expect(frames[0].admission).toEqual(frames[1].admission);
        const independent = createRelayClient(config); clients.push(independent);
        await independent.fetchOfflineDiscoveryObserved!(makeRequest(), expected);
        expect(frames.filter(frame => frame.observeCurrent)).toHaveLength(2);
      }
    } finally {
      for (const client of clients) client.disconnect();
      await Promise.allSettled(relays.reverse().map(relay => relay.stop()));
      rmSync(root, { recursive: true, force: true });
    }
  }, 20_000,
);

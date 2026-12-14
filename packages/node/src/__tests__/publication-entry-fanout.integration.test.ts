import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as core from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { RateLimiter } from '../../../relay/src/rate-limiter.js';
import { createRelayClient, type AdmissionCapabilityProviderV2 } from '../relay-client.js';

import { channel } from 'node:diagnostics_channel';
import type { Socket } from 'node:net';
import * as contactClient from '../relay-discovery-client.js';
import { PublicationEntryFanout } from '../publication-entry-fanout.js';

afterEach(() => vi.restoreAllMocks());

it.each(['ordinary', 'shared', 'lookup', 'lookup-expiry', 'attributed', 'late', 'expired', 'changed-address',
  'search-ordinary', 'search-shared', 'search-late', 'search-cancel', 'search-expiry',
  'deposit-ordinary', 'deposit-shared', 'deposit-late', 'deposit-invalid-reservation', 'deposit-expiry',
  'mailbox-baseline', 'mailbox-shared', 'mailbox-observed', 'mailbox-cancel', 'mailbox-expiry', 'mailbox-queued-expiry', 'mailbox-wall-jump', 'mailbox-probe-launch', 'mailbox-tls-upgrade', 'mailbox-probe-recovery', 'mailbox-mixed'] as const)('charges every physical WSS frame in a three-front publication (%s)', async mode => {
    const root = mkdtempSync(join(tmpdir(), 'entry-fanout-'));
    const relays: ReturnType<typeof createRelayServer>[] = [];
    const clients: ReturnType<typeof createRelayClient>[] = [];
    // IPv4 and IPv6 loopback listeners can be assigned the same ephemeral port.
    const connects: { address: string; port: number }[] = [];
    const observe = ({ socket }: { socket: Socket }) => socket.once('connect', () => {
      connects.push({ address: socket.remoteAddress!, port: socket.remotePort! });
    });
    const observeSocket = (message: unknown) => observe(message as { socket: Socket });
    channel('net.client.socket').subscribe(observeSocket);
    const physicalEntryObservers = new Set<string>();
    const diagnosticErrors: unknown[] = [];
    if (mode === 'attributed') core.setClientHeldDiagnosticObserver(event => {
      if (event.observerRole === 'desktop-client' && event.phase === 'contact-discovery' && event.frameKind === 'raw') {
        physicalEntryObservers.add(event.observerId);
      }
    }, { digestKey: new Uint8Array(32).fill(1), onError: error => diagnosticErrors.push(error) });
    const digest = (s: string) => createHash('sha256').update(s).digest('base64url');
    let admissions = 0, discoveryCharges = 0, writeCharges = 0;
    const fetchTokens = new Set<string>();
    const charge = RateLimiter.prototype.checkMany;
    vi.spyOn(RateLimiter.prototype, 'checkMany').mockImplementation(function(this: RateLimiter, key, action, count) {
      const accepted = charge.call(this, key, action, count);
      if (accepted && action === 'discovery') discoveryCharges += count;
      if (accepted && action === 'publish') writeCharges += count;
      return accepted;
    });
    const provider: AdmissionCapabilityProviderV2 = context => ({ version: 2, kind: 'admission-capability',
      scheme: 'test-v1', issuer: 'community:test', token: digest(context.relayUrl + context.requestBinding), requestProof: digest(context.requestBinding) });
    try {
      for (const [i, host] of ['127.0.0.1', '::1', '::1', '::1'].entries()) {
        const relay = createRelayServer({ port: 0, host, persistDir: join(root, String(i)),

          identityPassphrase: 'write-observation fixture', privateEntryMix: false, privateReplyMix: false,
          tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
            key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
          admissionVerifier: { verifyAndSpend(capability, context) {
            admissions++;
            if (context.action === 'mailbox-fetch') fetchTokens.add(capability.token);
            return { status: capability.requestProof === digest(context.requestBinding) ? 'accepted' : 'rejected' };
          } },
          relayDiscovery: { endpoints: [i ? 'wss://[::1]:0/' : 'wss://127.0.0.1:0/'], reachability: 'direct',
            supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
        });
        relays.push(relay); await relay.start();
      }

      const identity = core.generateIdentity();
      const entry = relays[0];
      const entryPort = entry.getListeningPort()!;
      const connectionsTo = (relay: typeof entry) => {
        const address = relay === entry ? '127.0.0.1' : '::1';
        const port = relay.getListeningPort();
        return connects.filter(peer => peer.address === address && peer.port === port);
      };
      const fronts = relays.slice(1).map(relay => ({ relayId: relay.getRelayDescriptor()!.relayId, relayUrl: `wss://[::1]:${relay.getListeningPort()}/` }));
      for (const [i, front] of fronts.entries()) {
        entry.observeRelayDescriptor(relays[i + 1].getRelayDescriptor()!);
        clients.push(createRelayClient({ identity, relayUrl: front.relayUrl, privateDestinationRelayId: front.relayId,
          privateEntryUrls: [`wss://127.0.0.1:${entryPort}/`], admissionCapabilityProvider: provider }));
      }
      const now = Date.now(), keys = core.generateLeasedIndexKeyMaterialV1();
      const index = core.createLeasedIndexV1({ groupId: 'public', itemType: 'need', derivationId: 'observation',
        fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
        originalCommitment: core.createOriginalCommitmentV1(new Uint8Array(8), core.generateOriginalCommitmentKeyV1()),
        createdAt: now, expiresAt: now + 86_400_000 }, keys);
      const bytes = core.serializeLeasedIndexOperationV1(index);

      if (mode === 'lookup-expiry') {
        const began = Date.now();
        const request = core.createLeasedIndexLookupRequestV1({ publicationId: index.publicationId, createdAt: began,
          expiresAt: began + 25 }, core.generateSigningKeyPair());
        const fanout = new PublicationEntryFanout(identity.did, request.requestId, fronts);
        connects.length = 0; admissions = discoveryCharges = writeCharges = 0;
        const jobs = clients.map(client => client.lookupLeasedIndex(request, undefined, fanout));
        vi.spyOn(Date, 'now').mockReturnValue(request.expiresAt);
        expect((await Promise.allSettled(jobs)).every(reply => reply.status === 'rejected')).toBe(true);
        expect(connects).toEqual([]); expect(discoveryCharges).toBe(0); expect(admissions).toBe(0);
        return;
      }
      if (mode.startsWith('search-') || mode.startsWith('deposit-')) {
        const depositing = mode.startsWith('deposit-');
        if (depositing) await Promise.all(clients.map(client => client.submitLeasedIndexOperation(bytes)));
        const began = Date.now();
        const request = core.createLeasedIndexSearchRequestV1({ groupId: 'public', itemType: 'offer', fingerprintEpoch: 'epoch-1',
          fingerprint: new Uint8Array(64), limit: 10, createdAt: began, expiresAt: began + 10000 }, core.generateSigningKeyPair());
        const sender = core.generateSigningKeyPair();
        const original = core.createOfflineDiscoveryRequestV1({ requestNonce: new Uint8Array(16).fill(1),
          payload: 'exact reserved deposit cohort', replyCapability: 'one', createdAt: began, expiresAt: began + 10000 }, index, sender);
        const depositBytes = core.serializeOfflineDiscoveryDepositV1(core.createOfflineDiscoveryDepositV1(
          core.encryptOfflineDiscoveryRequestV1(original), original, sender));
        const deposit = core.parseOfflineDiscoveryDepositV1(depositBytes);
        const requestBinding = core.offlineDiscoveryAdmissionBindingV1(deposit);
        const binding = depositing ? depositBytes : request.requestId;
        const reservations = fronts.map(front => {
          const admission = provider({ relayUrl: front.relayUrl, action: 'mailbox-deposit', requestBinding }) as core.AdmissionCapabilityV2;
          return { ...front, admission, requestBinding,
            depositDigest: 'sha256:' + createHash('sha256').update(depositBytes).digest('hex'),
            admissionDigest: 'sha256:' + createHash('sha256').update(JSON.stringify(admission)).digest('hex') };
        });
        if (mode === 'deposit-invalid-reservation') reservations[2].admissionDigest = 'invalid';
        const fanout = mode.endsWith('ordinary') ? undefined : new PublicationEntryFanout(identity.did, binding, fronts);
        if (mode.endsWith('late')) await Promise.resolve();
        connects.length = 0; admissions = discoveryCharges = writeCharges = 0;
        const jobs = clients.map((client, i) => depositing
          ? client.depositOfflineDiscoveryReserved(depositBytes, reservations[i], undefined, fanout)
          : client.searchLeasedIndexes(request, fanout));
        if (mode === 'search-cancel') clients[2].disconnect();
        if (mode.endsWith('expiry')) vi.spyOn(Date, 'now').mockReturnValue(request.expiresAt);
        const replies = await Promise.allSettled(jobs);
        if (mode.endsWith('expiry')) {
          expect(replies.every(reply => reply.status === 'rejected')).toBe(true);
          expect(connects).toEqual([]); expect(discoveryCharges).toBe(0); expect(admissions).toBe(0);
          return;
        }
        const count = mode === 'search-cancel' || mode === 'deposit-invalid-reservation' ? 2 : 3;
        expect(replies.slice(0, count).every(reply => reply.status === 'fulfilled')).toBe(true);
        if (count === 2) expect(replies[2].status).toBe('rejected');
        if (depositing) {
          for (let i = 0; i < count; i++) expect(replies[i]).toMatchObject({ status: 'fulfilled', value: {
            status: 'stored', receipt: { relayId: fronts[i].relayId, requestId: deposit.requestId, generationId: deposit.generationId },
          } });
        } else for (let i = 0; i < count; i++) expect(replies[i]).toEqual({ status: 'fulfilled', value: [] });
        const shared = !mode.endsWith('ordinary') && !mode.endsWith('late');
        const entryConnections = shared ? 2 * count + 1 : 3 * count;
        expect(connectionsTo(entry)).toHaveLength(entryConnections);
        expect(discoveryCharges).toBe(entryConnections + 2 * count);
        expect(admissions).toBe(count); expect(writeCharges).toBe(0);
        for (let i = 0; i < fronts.length; i++) expect(connectionsTo(relays[i + 1])).toHaveLength(i < count ? 2 : 0);
        return;
      }
      if (mode.startsWith('mailbox-')) {
        await Promise.all(clients.map(client => client.submitLeasedIndexOperation(bytes)));
        const sender = core.generateSigningKeyPair();
        const original = core.createOfflineDiscoveryRequestV1({ requestNonce: new Uint8Array(16).fill(1),
          payload: 'owner-scope control', replyCapability: 'one', createdAt: now, expiresAt: now + 60_000 }, index, sender);
        const deposit = core.serializeOfflineDiscoveryDepositV1(core.createOfflineDiscoveryDepositV1(
          core.encryptOfflineDiscoveryRequestV1(original), original, sender));
        expect((await clients[0].depositOfflineDiscovery(deposit)).status).toBe('stored');
        const started = Date.now();
        const request = core.createOfflineFetchRequestV1({ index, createdAt: started, expiresAt: started + (mode === 'mailbox-queued-expiry' ? 100 : 10_000) }, keys);
        connects.length = 0;
        admissions = discoveryCharges = writeCharges = 0;
        if (mode === 'mailbox-probe-recovery') {
          const stale = core.createOfflineFetchRequestV1({ index, createdAt: started - 100, expiresAt: started - 1 }, keys);
          const staleFanout = new PublicationEntryFanout(identity.did, stale.signature, fronts);
          await Promise.all(clients.map((client, i) => expect(client.fetchOfflineDiscoveryObserved!(stale, fronts[i].relayId, staleFanout)).rejects.toThrow('expired')));
          for (const [i, client] of clients.entries()) {
            await expect(client.fetchOfflineDiscoveryObserved!(stale, fronts[i].relayId)).rejects.toMatchObject({
              code: 'PRIVATE_OPERATION_FAILED', outcome: 'not-sent',
            });
          }
          expect(connects).toHaveLength(0);
          expect(discoveryCharges).toBe(0);
        }
        if (mode === 'mailbox-tls-upgrade') {
          const discover = contactClient.discoverRelayContactV1;
          vi.spyOn(contactClient, 'discoverRelayContactV1').mockImplementation((hint, options) => discover(hint, {
            ...options, onTransportSocket(socket) {
              options?.onTransportSocket?.(socket);
              vi.spyOn(Date, 'now').mockReturnValue(request.expiresAt);
            },
          }));
        }
        if (mode === 'mailbox-expiry') {
          const discover = contactClient.discoverRelayContactV1;
          vi.spyOn(contactClient, 'discoverRelayContactV1').mockImplementation(async (...args) => {
            const result = await discover(...args);
            vi.spyOn(Date, 'now').mockReturnValue(request.expiresAt);
            return result;
          });
        }
        if (mode === 'mailbox-mixed') {
          const parse = core.parseClientHeldFrameV1;
          const legacyCoupon = digest(fronts[1].relayUrl + core.createAdmissionRequestBindingV2('mailbox-fetch', request));
          vi.spyOn(core, 'parseClientHeldFrameV1').mockImplementation(raw => {
            const frame = JSON.parse(raw);
            if (frame.type === core.OFFLINE_FETCH_FRAME_TYPE && frame.observeCurrent && frame.admission?.token === legacyCoupon) {
              throw new Error('Legacy strict parser');
            }
            return parse(raw);
          });
        }
        const fanout = mode === 'mailbox-baseline' ? undefined : new PublicationEntryFanout(identity.did, request.signature, fronts);
        if (mode === 'mailbox-probe-launch') {
          const register = fanout!.register.bind(fanout);
          vi.spyOn(fanout!, 'register').mockImplementation((...args) => {
            const ticket = register(...args);
            if (!ticket) throw new Error('Expected a member of this exact signed cohort');
            return { ...ticket, read: (probe, signal) => ticket.read((endpoint, sharedSignal) => {
              vi.spyOn(Date, 'now').mockReturnValue(request.expiresAt);
              return probe(endpoint, sharedSignal);
            }, signal) };
          });
        }
        const jobs = clients.map((client, i) => mode === 'mailbox-observed' || mode === 'mailbox-mixed' || mode === 'mailbox-probe-recovery'
          ? client.fetchOfflineDiscoveryObserved!(request, fronts[i].relayId, fanout).then(result => {
              if (mode === 'mailbox-mixed' && i === 1) expect(result.currentObservation).toBeUndefined();
              else expect(result.currentObservation).toMatchObject({ relayId: fronts[i].relayId, requestId: request.requestId,
                publicationId: index.publicationId, generationId: request.generationId, mailboxId: request.mailboxId });
              return result.depositBytes;
            })
          : client.fetchOfflineDiscovery(request, fanout));
        if (mode === 'mailbox-wall-jump') vi.spyOn(Date, 'now').mockReturnValue(request.expiresAt);
        if (mode === 'mailbox-cancel') clients[2].disconnect();
        const settled = await Promise.allSettled(jobs);
        if (mode === 'mailbox-expiry' || mode === 'mailbox-queued-expiry' || mode === 'mailbox-wall-jump' || mode === 'mailbox-probe-launch' || mode === 'mailbox-tls-upgrade') {
          if (mode === 'mailbox-queued-expiry' || mode === 'mailbox-wall-jump' || mode === 'mailbox-probe-launch') {
            expect(connects).toHaveLength(0);
            expect(discoveryCharges).toBe(0);
          } else {
            expect(connects).toEqual([{ address: '127.0.0.1', port: entryPort }]);
            expect(discoveryCharges).toBe(mode === 'mailbox-tls-upgrade' ? 0 : 1);
          }
          expect(settled.every(result => result.status === 'rejected')).toBe(true);
          expect(fetchTokens.size).toBe(0);
          expect(admissions).toBe(0);
          return;
        }
        const expected = mode === 'mailbox-cancel' ? 2 : 3;
        for (let i = 0; i < expected; i++) expect(settled[i]).toEqual({ status: 'fulfilled', value: i ? [] : [deposit] });
        if (expected === 2) expect(settled[2].status).toBe('rejected');
        expect(admissions).toBe(expected);
        expect(fetchTokens.size).toBe(expected);
        expect(writeCharges).toBe(0);
        const entryConnections = mode === 'mailbox-baseline' ? 3 * expected : 2 * expected + 1;
        const retries = mode === 'mailbox-mixed' ? 1 : 0;
        expect(connectionsTo(entry)).toHaveLength(entryConnections + retries);
        expect(discoveryCharges).toBe(entryConnections + 2 * expected + 2 * retries);
        for (let i = 0; i < fronts.length; i++) {
          expect(connectionsTo(relays[i + 1])).toHaveLength(i < expected ? 2 + (i === 1 ? retries : 0) : 0);
        }
        return;
      }
      if (mode === 'expired' || mode === 'changed-address') {
        // Keep the original signed WSS exchange. Inject a changed local clock or
        // independently observed peer address after the entry proof, before disclosure.
        const discover = contactClient.discoverRelayContactV1;
        const wall = Date.now;
        vi.spyOn(contactClient, 'discoverRelayContactV1').mockImplementation(async (hint, options) => {
          const result = await discover(hint, mode === 'changed-address' ? { ...options, onTransportSocket() {
            options?.onTransportSocket?.({ remoteAddress: '127.0.0.2' } as Socket);
          } } : options);
          if (mode === 'expired') vi.spyOn(Date, 'now').mockImplementation(() => Math.max(wall(), result.response.expiresAt));
          return result;
        });
        const fanout = new PublicationEntryFanout(identity.did, bytes, fronts);
        const results = await Promise.allSettled(clients.map((client, i) => client.submitLeasedIndexOperationObserved!(bytes, fronts[i].relayId, fanout)));
        expect(results.every(result => result.status === 'rejected' &&
          String(result.reason).includes(mode === 'expired' ? 'contact expired' : 'entry address changed'))).toBe(true);
        expect(admissions).toBe(0);
        expect(writeCharges).toBe(0);
        expect(discoveryCharges).toBe(1);
        for (const relay of relays.slice(1)) expect(connectionsTo(relay)).toHaveLength(0);
        return;
      }
      if (mode === 'lookup') {
        const request = core.createLeasedIndexLookupRequestV1({ publicationId: index.publicationId, createdAt: now,
          expiresAt: now + 10_000 }, core.generateSigningKeyPair());
        const fanout = new PublicationEntryFanout(identity.did, request.requestId, fronts);
        expect(await Promise.all(clients.map(client => client.lookupLeasedIndex(request, undefined, fanout)))).toEqual([null, null, null]);
        expect(writeCharges).toBe(0);
      } else {
        const fanout = mode === 'ordinary' ? undefined : new PublicationEntryFanout(identity.did, bytes, fronts);
        if (mode === 'late') await Promise.resolve();
        const replies = await Promise.all(clients.map((client, i) => client.submitLeasedIndexOperationObserved!(bytes, fronts[i].relayId, fanout)));
        expect(replies.map(r => [r.currentOperationBytes, r.relayId])).toEqual(fronts.map(f => [bytes, f.relayId]));
        expect(writeCharges).toBe(3);
      }
      const shared = mode === 'shared' || mode === 'lookup' || mode === 'attributed';
      if (mode === 'attributed') {
        expect(physicalEntryObservers.size).toBe(1);
        expect(diagnosticErrors).toEqual([]);
      }
      expect(admissions).toBe(3);
      expect(discoveryCharges).toBe(shared ? 13 : 15);
      expect(connectionsTo(entry)).toHaveLength(shared ? 7 : 9);
      for (const relay of relays.slice(1)) expect(connectionsTo(relay)).toHaveLength(2);
    } finally {
      if (mode === 'attributed') core.setClientHeldDiagnosticObserver(undefined);
      channel('net.client.socket').unsubscribe(observeSocket);
      for (const client of clients) client.disconnect();
      await Promise.allSettled(relays.reverse().map(relay => relay.stop()));
      rmSync(root, { recursive: true, force: true });
    }
}, 20_000);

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

it.each(['ordinary', 'shared', 'lookup', 'attributed', 'late', 'expired', 'changed-address'] as const)('charges every physical WSS frame in a three-front publication (%s)', async mode => {
    const root = mkdtempSync(join(tmpdir(), 'entry-fanout-'));
    const relays: ReturnType<typeof createRelayServer>[] = [];
    const clients: ReturnType<typeof createRelayClient>[] = [];
    const connects: number[] = [];
    const observe = ({ socket }: { socket: Socket }) => socket.once('connect', () => connects.push(socket.remotePort!));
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
      for (const [i, host] of ['127.0.0.1', '::1', '::1', '::1'].entries()) {
        const relay = createRelayServer({ port: 0, host, persistDir: join(root, String(i)),

          identityPassphrase: 'write-observation fixture', privateEntryMix: false, privateReplyMix: false,
          tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
            key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
          admissionVerifier: { verifyAndSpend(capability, context) {
            admissions++; return { status: capability.requestProof === digest(context.requestBinding) ? 'accepted' : 'rejected' };
          } },
          relayDiscovery: { endpoints: [i ? 'wss://[::1]:0/' : 'wss://127.0.0.1:0/'], reachability: 'direct',
            supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
        });
        relays.push(relay); await relay.start();
      }

      const identity = core.generateIdentity();
      const entry = relays[0];
      const entryPort = entry.getListeningPort()!;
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
        for (const relay of relays.slice(1)) expect(connects.filter(port => port === relay.getListeningPort())).toHaveLength(0);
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
      expect(connects.filter(port => port === entryPort)).toHaveLength(shared ? 7 : 9);
      for (const relay of relays.slice(1)) expect(connects.filter(port => port === relay.getListeningPort())).toHaveLength(2);
    } finally {
      if (mode === 'attributed') core.setClientHeldDiagnosticObserver(undefined);
      channel('net.client.socket').unsubscribe(observeSocket);
      for (const client of clients) client.disconnect();
      await Promise.allSettled(relays.reverse().map(relay => relay.stop()));
      rmSync(root, { recursive: true, force: true });
    }
}, 20_000);

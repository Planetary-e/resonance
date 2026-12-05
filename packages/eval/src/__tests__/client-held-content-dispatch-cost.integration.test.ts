import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import { expect, it, vi } from 'vitest';
import { createLeasedIndexLookupRequestV1, generateSigningKeyPair } from '@resonance/core';
import { createRelayServer, RateLimiter } from '@resonance/relay';
import { createRelayClient } from '@resonance/node';
import { createHandoffAdmission } from '../../../node/src/__tests__/fixtures/dec026-configured-admission.js';

it('independently counts all ordinary cold discovery gates and exact token replay on real private WSS', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dec026-dispatch-cost-'));
  const certs = join(import.meta.dirname, '../../../relay/src/__tests__/fixtures/tls');
  setDefaultCACertificates([...rootCertificates, readFileSync(join(certs, 'test-ca.crt'))]);
  const relays: ReturnType<typeof createRelayServer>[] = [];
  let credentials: Awaited<ReturnType<typeof createHandoffAdmission>> | undefined;
  let client: ReturnType<typeof createRelayClient> | undefined;
  const charges = { entry: 0, destination: 0, refused: 0 };
  const original = RateLimiter.prototype.checkMany;
  const spy = vi.spyOn(RateLimiter.prototype, 'checkMany').mockImplementation(function(this: RateLimiter, key, action, count) {
    const result = original.call(this, key, action, count);
    if (action === 'discovery') {
      if (!result) charges.refused++;
      else if (key === 'transport:127.0.0.1') charges.entry += count;
      else if (key === 'transport:::1') charges.destination += count;
      else throw new Error('Unaccounted real discovery source');
    }
    return result;
  });
  try {
    for (const role of ['entry', 'destination'] as const) {
      const relay = createRelayServer({ port: 0, host: role === 'entry' ? '127.0.0.1' : '::1',
        persistDir: join(directory, role), identityPassphrase: 'synthetic local dispatch control',
        tls: { cert: readFileSync(join(certs, 'localhost.crt')), key: readFileSync(join(certs, 'localhost.key')) },
        privateEntryMix: false, privateReplyMix: false,
        admissionVerifier: role === 'destination' ? { verifyAndSpend: (capability, context) => {
          if (!credentials) throw new Error('Configured credentials unavailable');
          return credentials.destinationVerifier.verifyAndSpend(capability, context);
        } } : undefined,
        relayDiscovery: { endpoints: [role === 'entry' ? 'wss://127.0.0.1:0/' : 'wss://[::1]:0/'],
          reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
      });
      relays.push(relay); await relay.start();
    }
    expect(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
    const destination = relays[1].getRelayDescriptor()!.endpoints[0];
    credentials = await createHandoffAdmission(join(directory, 'credentials'), destination);
    client = createRelayClient({ relayUrl: destination, privateEntryUrls: [relays[0].getRelayDescriptor()!.endpoints[0]],
      admissionCapabilityProvider: credentials.receiverProvider, privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    const now = Date.now();
    const request = createLeasedIndexLookupRequestV1({ publicationId: `pub_${'P'.repeat(43)}`,
      createdAt: now, expiresAt: now + 10_000 }, generateSigningKeyPair());
    expect(await client.lookupLeasedIndex(request)).toBeNull();
    expect(charges).toEqual({ entry: 3, destination: 2, refused: 0 });
    expect(credentials.stats()).toEqual({ 'search:accepted': 1 });
    // Exact already-bound request is genuine token replay, but discovery remains paid.
    expect(await client.lookupLeasedIndex(request)).toBeNull();
    expect(charges).toEqual({ entry: 6, destination: 4, refused: 0 });
    expect(credentials.stats()).toEqual({ 'search:accepted': 1, 'search:replay': 1 });
    // The local controlled owner wallet contains twelve genuine issued tokens.
    // Source scheduling must not replenish its distinct-operation budget.
    for (let i = 0; i < 11; i++) {
      const createdAt = Date.now();
      const fresh = createLeasedIndexLookupRequestV1({ publicationId: request.publicationId,
        createdAt, expiresAt: createdAt + 10_000 }, generateSigningKeyPair());
      expect(await client.lookupLeasedIndex(fresh)).toBeNull();
    }
    expect(credentials.stats()).toEqual({ 'search:accepted': 12, 'search:replay': 1 });
    expect(charges).toEqual({ entry: 39, destination: 26, refused: 0 });
    const createdAt = Date.now();
    const unfunded = createLeasedIndexLookupRequestV1({ publicationId: request.publicationId,
      createdAt, expiresAt: createdAt + 10_000 }, generateSigningKeyPair());
    await expect(client.lookupLeasedIndex(unfunded)).rejects.toThrow('no unreserved tokens');
    expect(credentials.stats()).toEqual({ 'search:accepted': 12, 'search:replay': 1 });
    // Even the unfunded attempt paid cold discovery before capability allocation.
    expect(charges).toEqual({ entry: 41, destination: 27, refused: 0 });
  } finally {
    client?.disconnect();
    for (const relay of relays.reverse()) await relay.stop({ graceful: false });
    await credentials?.close(); spy.mockRestore(); setDefaultCACertificates(rootCertificates);
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);

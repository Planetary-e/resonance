import * as crypto from 'node:crypto';
import WebSocket from 'ws';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelayServer, RateLimiter } from '@resonance/relay';
import { createLeasedIndexV1, generateLeasedIndexKeyMaterialV1, createOriginalCommitmentV1,
  generateOriginalCommitmentKeyV1, createLeasedIndexLookupRequestV1, generateSigningKeyPair,
  serializeLeasedIndexOperationV1, setClientHeldDiagnosticObserver, type ClientHeldSemanticEvent,
  type AdmissionCapabilityV2 } from '@resonance/core';
import { createRelayClient, type AdmissionCapabilityProviderV2 } from '../relay-client.js';
import { ExperimentalPublicationContactScope } from '../experimental-publication-contact-scope.js';
import * as dns from '../private-destination-dns.js';

vi.mock('node:crypto', async importOriginal => ({ ...await importOriginal<typeof import('node:crypto')>() }));

const digest = (s: string) => createHash('sha256').update(s).digest('base64url');
const receipts: unknown[] = [];
afterEach(() => { vi.restoreAllMocks(); setClientHeldDiagnosticObserver(undefined); });

async function control(mode: 'baseline' | 'reuse' | 'stop' | 'expired' | 'dns-invalid' | 'binding' | 'ambiguous' | 'redraw' | 'contact-expired' | 'restart' | 'entry-changed' | 'provisional' | 'sibling' | 'owner-reuse' | 'per-publication' | 'owner-permission' | 'remote-after-discovery' | 'local-at-send' | 'replaced-destination') {
  expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).not.toBe('0');
  const root = mkdtempSync(join(tmpdir(), 'dec026-contact-'));
  const relays: ReturnType<typeof createRelayServer>[] = [];
  const configurations: Parameters<typeof createRelayServer>[0][] = [];
  const data = { entry: { sockets: 0, socketBytes: 0, dataBytes: 0, phases: {} as Record<string, number>, phaseBytes: {} as Record<string, number> },
    destination: { sockets: 0, socketBytes: 0, dataBytes: 0, phases: {} as Record<string, number>, phaseBytes: {} as Record<string, number> } };
  const errors: string[] = [], charges: Record<string, number> = {};
  const discoveryByHop = { entry: 0, destination: 0, unknown: 0 };
  let capabilities = 0, active = true, remoteAllowed = true, localAllowed = true;
  const raceOrder: string[] = []; let admissionChecks = 0;
  const provider: AdmissionCapabilityProviderV2 = context => {
    capabilities++;
    if (mode === 'remote-after-discovery') {
      expect(data.entry.phases['contact-discovery']).toBe(2); expect(data.entry.phases['indirect-discovery']).toBe(2); expect(data.destination.phases['contact-discovery']).toBe(2);
      remoteAllowed = false; raceOrder.push('remote-revoke-after-fresh-route');
    }
    return { version: 2, kind: 'admission-capability', scheme: 'live-test-v1', issuer: 'community:test',
      token: digest(`token:${context.requestBinding}`), requestProof: digest(context.requestBinding) } as AdmissionCapabilityV2;
  };
  provider.assertCurrent = () => { if (!localAllowed) { raceOrder.push('local-current-guard-refused'); throw Error('Local permission withdrawn'); } };
  const nativeCharge = RateLimiter.prototype.checkMany;
  vi.spyOn(RateLimiter.prototype, 'checkMany').mockImplementation(function(this: RateLimiter, key, action, count) {
    const result = nativeCharge.call(this, key, action, count);
    if (result) {
      charges[action] = (charges[action] ?? 0) + count;
      if (action === 'discovery') discoveryByHop[key === 'transport:::1' ? 'destination' : key === 'transport:127.0.0.1' ? 'entry' : 'unknown'] += count;
    }
    return result;
  });
  setClientHeldDiagnosticObserver(() => {}, { digestKey: randomBytes(32), onError: e => errors.push(String(e)) });
  const observe = (role: keyof typeof data) => (event: ClientHeldSemanticEvent) => {
    if (event.observerRole !== 'relay-inbound') return;
    const row = data[role];
    if (event.frameKind === 'raw' && ['private-entry-request','destination-forward'].includes(event.phase)) raceOrder.push(`${role}-application-DATA`);
    if (event.frameKind === 'raw') { row.dataBytes += event.frameBytes; row.phases[event.phase] = (row.phases[event.phase] ?? 0) + 1; row.phaseBytes[event.phase] = (row.phaseBytes[event.phase] ?? 0) + event.frameBytes; }
    if (event.frameKind === 'lifecycle' && event.transportLifecycle) { row.sockets++; row.socketBytes += event.transportLifecycle.closeBytes; }
  };
  let client: ReturnType<typeof createRelayClient> | undefined;
  let scope: ExperimentalPublicationContactScope | undefined;
  let sibling: ReturnType<typeof createRelayClient> | undefined;
  let releaseHeld = () => {};
  try {
    for (const [i, role] of (['redraw', 'owner-reuse', 'per-publication', 'owner-permission'].includes(mode) ? ['entry', 'destination', 'entry'] as const : mode === 'sibling' ? ['entry', 'destination', 'destination'] as const : ['entry', 'destination'] as const).entries()) {
      const configuration: Parameters<typeof createRelayServer>[0] = { port: 0, host: role === 'destination' ? '::1' : '127.0.0.1', persistDir: join(root, `${role}${i}`),
        identityPassphrase: 'synthetic control fixture', privateEntryMix: false, privateReplyMix: false,
        tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
          key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
        admissionVerifier: { verifyAndSpend(capability, context) {
          admissionChecks++;
          if (!remoteAllowed) { raceOrder.push('destination-admission-refused'); return { status: 'rejected' as const }; }
          if (mode === 'sibling' && i === 2) return { status: 'rejected' as const };
          return { status: capability.requestProof === digest(context.requestBinding) ? 'accepted' as const : 'rejected' as const };
        } },
        diagnosticObserver: observe(role), diagnosticObserverError: e => errors.push(String(e)),
        relayDiscovery: { endpoints: [role === 'destination' ? 'wss://[::1]:0/' : 'wss://127.0.0.1:0/'], reachability: 'direct', supportedGroups: ['public'],
          storage: { capacityBytes: 1000000, availableBytes: 900000 } },
      };
      configurations.push(configuration);
      const server = createRelayServer(configuration);
      relays.push(server); await server.start();
    }
    expect(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
    if (['redraw', 'owner-reuse', 'per-publication', 'owner-permission'].includes(mode)) expect(relays[2].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
    if (mode === 'sibling') expect(relays[0].observeRelayDescriptor(relays[2].getRelayDescriptor()!)).toBe('accepted');
    let draws = 0;
    if (['redraw', 'owner-reuse', 'per-publication', 'owner-permission'].includes(mode)) {
      const original = crypto.randomInt;
      vi.spyOn(crypto, 'randomInt').mockImplementation(((max: number) => max === 2 && new Error().stack?.includes('discoverRoute') && !new Error().stack?.includes('selectPrivateRouteV1') ? [0, 1, 0, 0, 1, 0][draws++] : original(max)) as typeof crypto.randomInt);
    }
    client = createRelayClient({ relayUrl: `wss://[::1]:${relays[1].getListeningPort()}/`,
      privateEntryUrls: [relays[0], ...(['redraw', 'owner-reuse', 'per-publication', 'owner-permission'].includes(mode) ? [relays[2]] : [])].map(relay => `wss://127.0.0.1:${relay.getListeningPort()}/`), admissionCapabilityProvider: provider,
      privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    const now = Date.now(), keys = generateLeasedIndexKeyMaterialV1();
    const index = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'need',
      derivationId: 'contact-control', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
      originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
      createdAt: now, expiresAt: now + 86400000 }, keys);
    const exact = serializeLeasedIndexOperationV1(index);
    const lookup = () => createLeasedIndexLookupRequestV1({ publicationId: index.publicationId, createdAt: Date.now(), expiresAt: Date.now() + 10000 }, generateSigningKeyPair());
    if (mode === 'replaced-destination') {
      // The new endpoint operator holds the identical, public, signed index.
      await client.submitLeasedIndexOperation(exact);
      const before = { capabilities, data: data.entry.phases['private-entry-request'] };
      const pinned = createRelayClient({ relayUrl: `wss://[::1]:${relays[1].getListeningPort()}/`,
        privateEntryUrls: [`wss://127.0.0.1:${relays[0].getListeningPort()}/`],
        privateDestinationRelayId: relays[0].getRelayDescriptor()!.relayId, admissionCapabilityProvider: provider });
      try {
        await expect(pinned.submitLeasedIndexOperation(exact)).rejects.toThrow('Selected relay identity changed');
        await expect(pinned.lookupLeasedIndex(lookup())).rejects.toThrow('Selected relay identity changed');
        expect(capabilities).toBe(before.capabilities);
        expect(data.entry.phases['private-entry-request']).toBe(before.data);
      } finally { pinned.disconnect(); }
      return { mode, data, charges, discoveryByHop, capabilities, observerErrors: errors.length };
    }
    if (!['baseline','remote-after-discovery','local-at-send'].includes(mode)) scope = new ExperimentalPublicationContactScope(index.publicationId, () => { if (!active) throw new Error('Stopped'); });
    if (mode === 'remote-after-discovery' || mode === 'local-at-send') {
      let opened = 0;
      if (mode === 'local-at-send') {
        const emit = WebSocket.prototype.emit;
        vi.spyOn(WebSocket.prototype, 'emit').mockImplementation(function(this: WebSocket, event: string | symbol, ...args: unknown[]) {
          if (event === 'open' && !(this as any)._isServer && (this as any)._socket?.remotePort === relays[0].getListeningPort() && ++opened === 3) {
            localAllowed = false; raceOrder.push('local-revoke-at-actual-open');
          }
          return Reflect.apply(emit, this, [event, ...args]);
        });
      }
      await expect(client.submitLeasedIndexOperation(exact)).rejects.toThrow();
      expect(capabilities).toBe(1); expect(relays[1].getStats().leased_active_publications).toBe(0);
      client.disconnect();
      await expect.poll(() => data.entry.sockets).toBe(3);
      await expect.poll(() => data.destination.sockets).toBe(mode === 'remote-after-discovery' ? 2 : 1);
      if (mode === 'remote-after-discovery') {
        expect(data.entry.phases['private-entry-request']).toBe(1); expect(data.destination.phases['destination-forward']).toBe(1); expect(admissionChecks).toBe(1);
        expect(raceOrder.indexOf('remote-revoke-after-fresh-route')).toBeLessThan(raceOrder.indexOf('entry-application-DATA'));
        expect(raceOrder.indexOf('destination-application-DATA')).toBeLessThan(raceOrder.indexOf('destination-admission-refused'));
      } else {
        expect(opened).toBe(3); expect(data.entry.phases['private-entry-request'] ?? 0).toBe(0); expect(data.destination.phases['destination-forward'] ?? 0).toBe(0); expect(admissionChecks).toBe(0);
        expect(raceOrder).toEqual(['local-revoke-at-actual-open','local-current-guard-refused']);
      }
      expect(errors).toEqual([]);
      const result = { mode, data, charges, discoveryByHop, capabilities, admissionChecks, raceOrder, committedPublications: 0, observerErrors: errors.length,
        boundary: 'Original private client; fresh route; trusted WSS, decrypted relay socket counters. No packet/no-disclosure qualification.',
        admission: 'Synthetic request-bound verifier; remote refusal is changed after fresh metadata validation and before application socket send.' };
      receipts.push(result); return result;
    }
    if (mode === 'provisional' || mode === 'sibling') {
      let held!: () => void;
      const holding = new Promise<void>(resolve => { held = resolve; });
      const nativeSend = WebSocket.prototype.send;
      let intercept = true;
      vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function(this: WebSocket, value: unknown, ...args: unknown[]) {
        let frame: any; try { frame = JSON.parse(String(value)); } catch {}
        if (intercept && (this as any)._isServer && (this as any)._socket.localPort === relays[0].getListeningPort() && frame?.type === 'private_response') {
          intercept = false;
          releaseHeld = () => { Reflect.apply(nativeSend, this, [value, ...args]); };
          held(); return;
        }
        return Reflect.apply(nativeSend, this, [value, ...args]);
      });
      const healthy = client.lookupLeasedIndex(lookup(), scope);
      void healthy.catch(() => {});
      await holding;
      if (mode === 'provisional') {
        expect(await client.lookupLeasedIndex(lookup(), scope)).toBeNull();
      } else {
        sibling = createRelayClient({ relayUrl: `wss://[::1]:${relays[2].getListeningPort()}/`,
          privateEntryUrls: [`wss://127.0.0.1:${relays[0].getListeningPort()}/`], admissionCapabilityProvider: provider,
          privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
        await expect(sibling.lookupLeasedIndex(lookup(), scope)).rejects.toThrow();
        expect(scope!.signal.aborted).toBe(false);
        await expect(sibling.lookupLeasedIndex(lookup(), scope)).rejects.toThrow();
      }
      releaseHeld(); releaseHeld = () => {};
      expect(await healthy).toBeNull();
    } else expect(await client.lookupLeasedIndex(lookup(), scope)).toBeNull();
    if (mode === 'restart') {
      const port = relays[1].getListeningPort()!;
      await relays[1].stop({ graceful: false });
      relays[1] = createRelayServer({ ...configurations[1], port });
      await relays[1].start();
    }
    if (mode === 'entry-changed') {
      const original = WebSocket.prototype.emit;
      vi.spyOn(WebSocket.prototype, 'emit').mockImplementation(function(this: WebSocket, event: string | symbol, ...args: unknown[]) {
        const socket = (this as any)._socket;
        if (event === 'open' && socket?.remotePort === relays[0].getListeningPort()) Object.defineProperty(socket, 'remoteAddress', { value: '127.1.0.1' });
        return Reflect.apply(original, this, [event, ...args]);
      });
    }
    if (mode === 'stop') active = false;
    if (mode === 'expired') vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 10001);
    if (mode === 'dns-invalid') vi.spyOn(dns, 'verifyPrivateDestinationAddressV1').mockRejectedValue(new Error('Invalid DNS'));
    if (mode === 'contact-expired') vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 86400000);
    if (mode === 'ambiguous') {
      const original = WebSocket.prototype.send;
      vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function(this: WebSocket, value: unknown, ...args: unknown[]) {
        let frame: any; try { frame = JSON.parse(String(value)); } catch {}
        if ((this as any)._isServer && (this as any)._socket.localPort === relays[0].getListeningPort() && frame?.type === 'private_response') { this.terminate(); return; }
        return Reflect.apply(original, this, [value, ...args]);
      });
    }
    if (mode === 'binding') {
      await expect(client.lookupLeasedIndex({ ...lookup(), publicationId: 'wrong' }, scope)).rejects.toThrow('binding mismatch');
    } else if (['stop', 'expired', 'dns-invalid', 'contact-expired', 'ambiguous', 'restart', 'entry-changed'].includes(mode)) {
      await expect(client.submitLeasedIndexOperation(exact, scope)).rejects.toThrow();
      expect(scope!.signal.aborted).toBe(['stop', 'expired'].includes(mode));
      await expect(client.lookupLeasedIndex(lookup(), scope)).rejects.toThrow();
    } else {
      expect((await client.submitLeasedIndexOperation(exact, scope)).status).toBe('ok');
      expect(await client.lookupLeasedIndex(lookup(), scope)).toBe(exact);
    }
    if (mode === 'owner-reuse' || mode === 'per-publication' || mode === 'owner-permission') {
      const second = createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'need',
        derivationId: 'second-contact-control', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
        originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
        createdAt: now, expiresAt: now + 86400000 }, generateLeasedIndexKeyMaterialV1());
      const secondExact = serializeLeasedIndexOperationV1(second);
      const allowed = new Set([index.publicationId, second.publicationId]);
      if (mode === 'per-publication') { scope!.close(); scope = new ExperimentalPublicationContactScope(second.publicationId, () => { if (!active) throw Error('Stopped'); }); }
      else {
        // TEST ONLY: widen publication identity to a finite already-authorized set.
        // No production path accepts this cross-publication scope.
        const check = scope!.check.bind(scope);
        scope!.check = (publicationId = index.publicationId) => {
          if (!allowed.has(publicationId)) { const error = Error('Owner permission mismatch'); scope!.close(error); throw error; }
          check(index.publicationId);
        };
      }
      const secondLookup = () => createLeasedIndexLookupRequestV1({ publicationId: second.publicationId, createdAt: Date.now(), expiresAt: Date.now() + 10000 }, generateSigningKeyPair());
      if (mode === 'owner-permission') {
        allowed.delete(second.publicationId);
        await expect(client.lookupLeasedIndex(secondLookup(), scope)).rejects.toThrow('Owner permission mismatch');
        expect(draws).toBe(3); expect(capabilities).toBe(3); expect(scope!.signal.aborted).toBe(true);
      } else {
        expect(await client.lookupLeasedIndex(secondLookup(), scope)).toBeNull();
        expect((await client.submitLeasedIndexOperation(secondExact, scope)).status).toBe('ok');
        expect(await client.lookupLeasedIndex(secondLookup(), scope)).toBe(secondExact);
        expect(draws).toBe(6); expect(capabilities).toBe(6);
      }
    }
    scope?.close(); client.disconnect(); sibling?.disconnect();
    await expect.poll(() => data.entry.sockets).toBe(mode === 'per-publication' ? 14 : mode === 'owner-reuse' ? 10 : mode === 'baseline' ? 9 : mode === 'reuse' ? 5 : ['provisional', 'sibling'].includes(mode) ? 8 : ['redraw', 'owner-permission'].includes(mode) ? 7 : ['dns-invalid', 'ambiguous', 'restart', 'entry-changed'].includes(mode) ? 4 : 3);
    await expect.poll(() => data.destination.sockets).toBe(mode === 'per-publication' ? 10 : mode === 'owner-reuse' ? 8 : mode === 'baseline' || ['provisional', 'sibling'].includes(mode) ? 6 : mode === 'reuse' ? 4 : ['redraw', 'owner-permission'].includes(mode) ? 5 : ['ambiguous', 'restart'].includes(mode) ? 3 : 2);
    expect(errors).toEqual([]);
    if (mode === 'redraw') { expect(draws).toBe(3); expect(data.destination.sockets).toBe(5); }
    if (mode === 'ambiguous') expect(capabilities).toBe(2);
    if (mode === 'baseline' || mode === 'reuse') {
      expect(capabilities).toBe(3);
      expect(data.destination.sockets).toBe(mode === 'baseline' ? 6 : 4);
      expect(data.entry.phases['private-entry-request']).toBe(3);
    }
    const result = { mode, data, charges, discoveryByHop, capabilities, observerErrors: errors.length,
      boundary: 'Relay-inbound decrypted socket API bytes; each hop counted once. Not encrypted TCP or packet bytes.',
      admission: 'Synthetic deterministic request-bound verifier; capability calls measured, not production wallet or blind spend evidence.' };
    receipts.push(result);
    return result;
  } finally {
    releaseHeld(); scope?.close(); client?.disconnect(); sibling?.disconnect();
    for (const relay of relays.reverse()) await relay.stop({ graceful: false });
    rmSync(root, { recursive: true, force: true });
  }
}

it('compares trusted two-hop WSS three-wave lookup/write/verification with fresh authorization', async () => {
  const before = await control('baseline'); vi.restoreAllMocks();
  const after = await control('reuse');
  expect(after.data.entry.sockets).toBe(5); expect(before.data.entry.sockets).toBe(9);
  for (const [hop, phase] of [['entry', 'private-entry-request'], ['entry', 'application-response'], ['destination', 'destination-forward'], ['destination', 'application-response']] as const) {
    expect(after.data[hop].phases[phase]).toBe(3);
    expect(after.data[hop].phaseBytes[phase]).toBe(before.data[hop].phaseBytes[phase]);
  }

});
it.each(['stop', 'expired', 'dns-invalid', 'binding', 'contact-expired', 'ambiguous', 'restart', 'entry-changed'] as const)('fails closed before further application DATA on %s', async mode => { await control(mode); });

it('draws an independent entry for every RPC and hits only an already authenticated pair', async () => { await control('redraw'); });

afterAll(() => {
  const source = ['packages/node/src/private-relay-client.ts', 'packages/node/src/client-held-runtime.ts', 'packages/node/src/relay-client.ts', 'packages/node/src/index.ts', 'scripts/dec026-publication-contact.config.ts', 'packages/node/src/experimental-publication-contact-scope.ts', 'packages/node/src/__tests__/publication-contact-reuse.integration.test.ts'].map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }));
  if (process.env.DEC026_CONTACT_OUTPUT) writeFileSync(process.env.DEC026_CONTACT_OUTPUT, JSON.stringify({ receipts, source, qualified: false }, null, 2) + '\n', { flag: 'wx' });
});

it('keeps new public contacts provisional until the final application response validates', async () => { await control('provisional'); });
it('preserves a held healthy destination while a separate replica refuses and fences only that replica', async () => { await control('sibling'); });


it('bounds a test-only owner metadata counterfactual across two authorized publications without socket or admission reuse', async () => {
  const before = await control('per-publication'); vi.restoreAllMocks();
  const after = await control('owner-reuse');
  for (const [hop, phase] of [['entry', 'private-entry-request'], ['entry', 'application-response'], ['destination', 'destination-forward'], ['destination', 'application-response']] as const) {
    expect(after.data[hop].phases[phase]).toBe(6);
    expect(after.data[hop].phaseBytes[phase]).toBe(before.data[hop].phaseBytes[phase]);
  }
});

it('removes widened metadata authority before any new socket or capability on later publication consent withdrawal', async () => { await control('owner-permission'); });

it.each(['remote-after-discovery','local-at-send'] as const)('compares original fresh route actual-send/admission boundary on %s', async mode => { await control(mode); });

it('rejects a replacement replica before sending write or fallback read data', async () => { await control('replaced-destination'); });

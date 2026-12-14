import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { EmbeddingEngine, createLeasedIndexSearchRequestV1, generateIdentity, generateSigningKeyPair,
  createLeasedIndexV1, generateLeasedIndexKeyMaterialV1, parseLeasedIndexOperationV1, type AdmissionCapabilityV2 } from '@resonance/core';
import { createRelayServer, type RelayServer } from '@resonance/relay';
import { ClientHeldRuntime, createRelayClient } from '@resonance/node';
import { createAppServer, type AppServer } from '../server.js';
import { closeSession, getSession } from '../session.js';

it('keeps partial withdrawal local, reports pending propagation and repairs the last real front after restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'partial-withdrawal-'));
  const relays: RelayServer[] = [], peers: ReturnType<typeof createRelayClient>[] = [];
  let app: AppServer | undefined, runtime: ClientHeldRuntime | undefined, allowLast = true;
  const digest = (s: string) => createHash('sha256').update(s).digest('base64url');
  const provider = Object.assign((context: { requestBinding: string }): AdmissionCapabilityV2 => ({
    version: 2, kind: 'admission-capability', scheme: 'test-v1', issuer: 'community:test',
    token: digest(context.requestBinding), requestProof: digest(context.requestBinding),
  }), { assertMaintenanceDestination() {} });
  try {
    vi.stubEnv('RESONANCE_DATA_DIR', join(root, 'personal'));
    vi.stubEnv('RESONANCE_CLIENT_HELD', undefined);
    vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS', undefined);
    vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS', undefined);
    vi.spyOn(EmbeddingEngine.prototype, 'initialize').mockResolvedValue();
    vi.spyOn(EmbeddingEngine.prototype, 'embedForMatching').mockResolvedValue(new Float32Array(768).fill(1 / Math.sqrt(768)));
    for (let i = 0; i < 4; i++) {
      const host = i === 0 ? '127.0.0.1' : '::1';
      const relay = createRelayServer({ port: 0, host, persistDir: join(root, `relay-${i}`),
        identityPassphrase: 'partial withdrawal fixture', privateEntryMix: false, privateReplyMix: false,
        acceptNewWork: () => i !== 3 || allowLast,
        tls: { cert: readFileSync(join(__dirname, '../../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
          key: readFileSync(join(__dirname, '../../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
        admissionVerifier: { verifyAndSpend(capability, context) {
          return { status: capability.requestProof === digest(context.requestBinding) ? 'accepted' : 'rejected' };
        } },
        relayDiscovery: { endpoints: [`wss://${i === 0 ? host : `[${host}]`}:0/`], reachability: 'direct',
          supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
      });
      relays.push(relay); await relay.start();
    }
    const fronts = relays.slice(1).map(relay => ({ relayId: relay.getRelayDescriptor()!.relayId, relayUrl: `wss://[::1]:${relay.getListeningPort()}/` }));
    for (const relay of relays.slice(1)) relays[0].observeRelayDescriptor(relay.getRelayDescriptor()!);
    app = createAppServer({ port: 0, relayUrl: fronts[0].relayUrl });
    const base = `http://127.0.0.1:${await app.start()}`;
    let token = '';
    const request = async (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
      const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() as any };
    };
    expect((await request('/api/init', { password: 'partial-withdrawal-password' })).status).toBe(200);
    const unlocked = await request('/api/unlock', { password: 'partial-withdrawal-password' });
    expect(unlocked.status).toBe(200); token = unlocked.body.token;
    const s = getSession()!; await s.clientHeldRuntime.stop();
    const events: string[] = [], writes: string[] = [];
    const start = () => ClientHeldRuntime.start({ directory: join(root, 'runtime'), identity: s.identity, autoSchedule: false,
      admissionWallet: { provider: () => provider }, transportFactory(destination, admission) {
        const client = createRelayClient({ relayUrl: destination.relayUrl, privateEntryUrls: [`wss://127.0.0.1:${relays[0].getListeningPort()}/`],
          admissionCapabilityProvider: admission, privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
        return { ...client, async lookupLeasedIndex(...args) { const result = await client.lookupLeasedIndex(...args); events.push(`read:${destination.relayId}`); return result; },
          async submitLeasedIndexOperationObserved(bytes, expectedRelayId, fanout) {
            events.push(`write:${destination.relayId}`);
            const result = await client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId, fanout);
            if (parseLeasedIndexOperationV1(bytes).kind === 'leased-discovery-withdrawal') writes.push(destination.relayId);
            return result;
          } };
      } });
    runtime = s.clientHeldRuntime = await start();
    s.remoteRelayUrls = fronts.map(front => front.relayUrl); s.clientHeldState.setDestinations(fronts);
    s.clientHeldDiscovery = { refreshRequired: false, failures: 0, nextAttemptAt: 0 };
    const published = await request('/api/items', { text: 'Owner locally withdrawn original', type: 'offer', privacy: 'medium', delivery: 'send' });
    expect(published.status).toBe(200); expect(published.body.status).toBe('published');
    const id = published.body.id;
    const index = runtime.currentIndex(id)!;
    // A previous result may still be retained when withdrawal starts.
    s.clientHeldSearchIndexes.set(id, index);
    for (const front of fronts) {
      const client = createRelayClient({ relayUrl: front.relayUrl, identity: generateIdentity(), admissionCapabilityProvider: provider });
      peers.push(client);
    }
    const other = createLeasedIndexV1({ groupId: index.groupId, itemType: index.itemType, derivationId: 'independent-owner',
      fingerprintEpoch: index.fingerprint.epoch, fingerprint: Buffer.from(index.fingerprint.value, 'base64'),
      originalCommitment: index.original.commitment, createdAt: index.createdAt, expiresAt: index.expiresAt }, generateLeasedIndexKeyMaterialV1());
    expect((await peers[0].submitLeasedIndexOperation(JSON.stringify(other))).status).toBe('ok');
    const peerSearch = async () => {
      const now = Date.now();
      const query = createLeasedIndexSearchRequestV1({ groupId: 'public', itemType: 'need', fingerprintEpoch: index.fingerprint.epoch,
        fingerprint: Buffer.from(index.fingerprint.value, 'base64'), limit: 10, createdAt: now, expiresAt: now + 10000 }, generateSigningKeyPair());
      return Promise.all(peers.map(async client => (await client.searchLeasedIndexes(query)).filter(bytes => parseLeasedIndexOperationV1(bytes).publicationId === id)));
    };
    allowLast = false; events.length = 0;
    const withdrawn = await request(`/api/items/${id}`, undefined, 'DELETE');
    expect(withdrawn).toEqual({ status: 200, body: { withdrawn: true, propagationPending: true } });
    // All fronts had a fresh conflict read before any terminal write.
    const firstWrite = events.findIndex(event => event.startsWith('write:'));
    expect(events.slice(0, firstWrite).sort()).toEqual(fronts.map(front => `read:${front.relayId}`).sort());
    expect(writes.sort()).toEqual(fronts.slice(0, 2).map(front => front.relayId).sort());
    expect(runtime.listPublications()[0]).toMatchObject({ state: 'waiting', locallyWithdrawn: true, propagationPending: true, pending: true });
    expect(runtime.currentIndex(id)).toBeNull(); expect(s.clientHeldSearchIndexes.has(id)).toBe(false);
    expect((await request('/api/items')).body[0]).toMatchObject({ status: 'withdrawn', propagationPending: true });
    expect((await request('/api/search', { text: 'Owner locally withdrawn original', type: 'need' })).body.results.map((row: any) => row.publicationId)).toEqual([other.publicationId]);
    expect(s.clientHeldSearchIndexes.has(id)).toBe(false);
    expect((await peerSearch()).map(rows => rows.length)).toEqual([0, 0, 1]);
    await runtime.stop(); const before = writes.length; allowLast = true;
    runtime = s.clientHeldRuntime = await start();
    expect(writes.slice(before)).toEqual([fronts[2].relayId]);
    expect(runtime.listPublications()[0]).toMatchObject({ state: 'withdrawn', locallyWithdrawn: true, propagationPending: false, pending: false, errors: [] });
    expect((await peerSearch()).map(rows => rows.length)).toEqual([0, 0, 0]);
    expect((await request('/api/items')).body[0]).toMatchObject({ status: 'withdrawn', propagationPending: false });
  } finally {
    await closeSession(); await runtime?.stop(); await app?.stop();
    for (const client of peers) client.disconnect();
    for (const relay of relays.reverse()) await relay.stop({ graceful: false });
    vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true });
  }
}, 30000);

it('acknowledges durable local withdrawal during outage, distinguishes conflict and surfaces unrelated errors', async () => {
  const { MemoryClientHeldNetwork, TEST_ADMISSION } = await import('../../../../node/src/__tests__/fixtures/client-held-runtime-transport.js');
  const root = mkdtempSync(join(tmpdir(), 'withdrawal-api-preflight-'));
  let app: AppServer | undefined;
  try {
    vi.stubEnv('RESONANCE_DATA_DIR', join(root, 'personal'));
    vi.stubEnv('RESONANCE_CLIENT_HELD', undefined);
    vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS', undefined);
    vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS', undefined);
    vi.spyOn(EmbeddingEngine.prototype, 'initialize').mockResolvedValue();
    vi.spyOn(EmbeddingEngine.prototype, 'embedForMatching').mockResolvedValue(new Float32Array(768).fill(1 / Math.sqrt(768)));
    app = createAppServer({ port: 0, relayUrl: 'ws://127.0.0.1:1/' });
    const base = `http://127.0.0.1:${await app.start()}`; let token = '';
    const request = async (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
      const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() as any };
    };
    await request('/api/init', { password: 'withdrawal-preflight-password' });
    token = (await request('/api/unlock', { password: 'withdrawal-preflight-password' })).body.token;
    const s = getSession()!; await s.clientHeldRuntime.stop();
    const network = new MemoryClientHeldNetwork(join(root, 'network'), () => Date.now(), 3);
    const runtime = s.clientHeldRuntime = await ClientHeldRuntime.start({ directory: join(root, 'runtime'), identity: s.identity,
      autoSchedule: false, admissionWallet: { provider: () => Object.assign(() => structuredClone(TEST_ADMISSION), { assertMaintenanceDestination() {} }) },
      transportFactory: network.transportFactory });
    s.remoteRelayUrls = network.destinations.map(front => front.relayUrl); s.clientHeldState.setDestinations(network.destinations);
    s.clientHeldDiscovery = { refreshRequired: false, failures: 0, nextAttemptAt: 0 };
    const published = await request('/api/items', { text: 'Locally revoked despite outage', type: 'offer', privacy: 'medium', delivery: 'send' });
    expect(published.body.status).toBe('published'); const id = published.body.id, index = runtime.currentIndex(id)!;
    const recent = await request('/api/search', { text: 'Recent result', localRefinement: true });
    expect(recent.body.results.map((hit: any) => hit.publicationId)).toEqual([id]);
    network.failLookups = true;
    expect(await request(`/api/items/${id}`, undefined, 'DELETE')).toEqual({ status: 200, body: { withdrawn: true, propagationPending: true } });
    expect((await request('/api/items')).body[0]).toMatchObject({ status: 'withdrawn', propagationPending: true });
    expect(runtime.currentIndex(id)).toBeNull();
    const refined = await request('/api/search/refine', { handle: recent.body.refinement.handle, clarification: 'Private constraint' });
    expect(refined.status).toBe(200);
    expect(refined.body.publicationIds).toEqual([]);
    const state = (runtime as any).publication(id).store.read();
    const decode = (value: string) => Buffer.from(value, 'base64url');
    const fork = createLeasedIndexV1({ groupId: index.groupId, itemType: index.itemType, derivationId: index.derivationId,
      fingerprintEpoch: index.fingerprint.epoch, fingerprint: Buffer.from(index.fingerprint.value, 'base64'),
      originalCommitment: index.original.commitment, leaseSequence: index.leaseSequence, semanticRevision: index.semanticRevision,
      createdAt: index.createdAt + 1, expiresAt: index.expiresAt }, {
      publicationId: state.publicationId, clientLeaseId: state.clientLeaseId, mailboxId: state.mailboxId,
      signingKeyPair: { publicKey: decode(state.signingPublicKey), secretKey: decode(state.signingSecretKey) },
      mailboxKeyPair: { publicKey: decode(state.mailboxPublicKey), secretKey: decode(state.mailboxSecretKey) },
    });
    const { LeasedIndexStore } = await import('@resonance/relay');
    network.leased[2] = new LeasedIndexStore(); network.failLookups = false;
    expect(network.leased[2].apply(JSON.stringify(fork), Date.now()).status).toBe('accepted');
    expect(await request(`/api/items/${id}`, undefined, 'DELETE')).toEqual({ status: 200, body: { withdrawn: true, propagationPending: true, conflict: true } });
    vi.spyOn(runtime, 'withdraw').mockRejectedValueOnce(new Error('disk write failed'));
    expect((await request(`/api/items/${id}`, undefined, 'DELETE')).status).toBe(503);
  } finally { await closeSession(); await app?.stop(); vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); }
}, 15000);

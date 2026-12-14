import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { createLeasedIndexV1, createOriginalCommitmentV1, EmbeddingEngine, generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1, getSharedProjectionMatrix, hashEmbedding, type AdmissionCapabilityV2 } from '@resonance/core';
import { ClientHeldRuntime, createRelayClient } from '@resonance/node';
import { createRelayServer, type RelayServer } from '@resonance/relay';
import { createAppServer, type AppServer } from '../server.js';
import { closeSession, getSession } from '../session.js';

const root = mkdtempSync(join(tmpdir(), 'desktop-refine-'));
const password = 'desktop-refinement-fixture';
const query = { text: 'gardening help', type: 'need' };
const clarification = 'gardening help with a private constraint';
const original = new Float32Array(768), refined = new Float32Array(768);
original[0] = 1; refined[0] = 0.8; refined[1] = 0.6;
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const provider = Object.assign((context: { requestBinding: string }): AdmissionCapabilityV2 => ({
  version: 2, kind: 'admission-capability', scheme: 'test-v1', issuer: 'community:test',
  token: digest(context.requestBinding), requestProof: digest(context.requestBinding),
}), { assertMaintenanceDestination() {} });
let app: AppServer, relay: RelayServer, runtime: ClientHeldRuntime;
let base: string, token = '', online = true, first: string, second: string;

async function post(path: string, body: unknown, bearer = token) {
  const response = await fetch(base + '/api/' + path, { method: 'POST',
    headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() as any };
}
async function search() {
  const result = await post('search', { ...query, localRefinement: true });
  expect(result.status).toBe(200);
  expect(result.body.refinement.handle).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  return result.body;
}
const refine = (handle: string) => post('search/refine', { handle, clarification });

function signedOffer(vector: Float32Array, expiresAt = Date.now() + 600_000, keys = generateLeasedIndexKeyMaterialV1(), leaseSequence = 0) {
  return createLeasedIndexV1({ groupId: 'public', itemType: 'offer', derivationId: 'desktop-refinement',
    fingerprintEpoch: 'pilot-static-v1', fingerprint: hashEmbedding(vector, getSharedProjectionMatrix()),
    originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
    createdAt: Date.now(), expiresAt, leaseSequence, semanticRevision: leaseSequence }, keys);
}

beforeAll(async () => {
  vi.stubEnv('RESONANCE_DATA_DIR', join(root, 'personal'));
  vi.stubEnv('RESONANCE_CLIENT_HELD', undefined);
  vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS', undefined);
  vi.stubEnv('RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS', undefined);
  vi.spyOn(EmbeddingEngine.prototype, 'initialize').mockResolvedValue();
  vi.spyOn(EmbeddingEngine.prototype, 'embedForMatching').mockImplementation(async text => text === clarification ? refined : original);
  relay = createRelayServer({ host: '127.0.0.1', port: 0, persistDir: join(root, 'relay'),
    admissionVerifier: { verifyAndSpend(capability, context) {
      return { status: capability.requestProof === digest(context.requestBinding) ? 'accepted' : 'rejected' };
    } },
    relayDiscovery: { endpoints: ['ws://127.0.0.1:0/'], reachability: 'direct', supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 900_000 } },
  });
  await relay.start();
  const relayUrl = 'ws://127.0.0.1:' + relay.getListeningPort() + '/';
  const publisher = createRelayClient({ relayUrl, admissionCapabilityProvider: provider });
  async function offer(vector: Float32Array) {
    const index = signedOffer(vector);
    expect((await publisher.submitLeasedIndexOperation(JSON.stringify(index))).status).toBe('ok');
    return index.publicationId;
  }
  try { first = await offer(original); second = await offer(refined); } finally { publisher.disconnect(); }

  app = createAppServer({ port: 0, relayUrl });
  base = 'http://127.0.0.1:' + await app.start();
  expect((await post('init', { password })).status).toBe(200);
  token = (await post('unlock', { password })).body.token;
  const s = getSession()!;
  await s.clientHeldRuntime.stop();
  runtime = s.clientHeldRuntime = await ClientHeldRuntime.start({ directory: join(root, 'runtime'), identity: s.identity,
    autoSchedule: false, networkEnabled: () => online, admissionWallet: { provider: () => provider },
    transportFactory: (destination, admission) => createRelayClient({ relayUrl: destination.relayUrl, admissionCapabilityProvider: admission }),
  });
  s.remoteRelayUrls = [relayUrl];
  s.clientHeldState.setDestinations([{ relayUrl, relayId: relay.getRelayDescriptor()!.relayId }]);
  s.clientHeldDiscovery = { refreshRequired: false, failures: 0, nextAttemptAt: 0 };
}, 15_000);

afterAll(async () => {
  await closeSession(); await app?.stop(); await relay?.stop({ graceful: false });
  vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true });
});

it('reorders only returned hits offline, with no wire traffic, queue or interaction on reconnect', async () => {
  const s = getSession()!;
  const wire = vi.spyOn(WebSocket.prototype, 'send');
  const searches = vi.spyOn(runtime, 'searchDetailed');
  const legacy = vi.spyOn(s.relayClient, 'searchV2');
  try {
    const ordinary = await post('search', query);
    expect(Object.keys(ordinary.body).sort()).toEqual(['rejectedRoutes', 'results']);
    const { refinement, ...result } = await search();
    expect(result).toEqual(ordinary.body);
    expect(result.results.map((hit: any) => hit.publicationId)).toEqual([first, second]);
    expect(Object.keys(result.results[0]).sort()).toEqual(['itemType', 'publicationId', 'similarity']);
    expect(s.clientHeldSearchIndexes.size).toBe(0);
    expect(wire).toHaveBeenCalled();
    online = false; runtime.networkConfigurationChanged();
    wire.mockClear(); searches.mockClear();
    expect(await refine(refinement.handle)).toEqual({ status: 200, body: {
      publicationIds: [second, first], remoteFreshness: 'unknown', requiresAuthorizedCheck: true,
    } });
    expect((await refine(refinement.handle)).status).toBe(410);
    expect(wire).not.toHaveBeenCalled();
    online = true; runtime.networkConfigurationChanged();
    await runtime.runOnce({ manual: true });
    expect(wire).not.toHaveBeenCalled();
    expect(searches).not.toHaveBeenCalled(); expect(legacy).not.toHaveBeenCalled();
    expect(s.requestOutbox.list()).toEqual([]); expect(s.publicationOutbox.list()).toEqual([]);
    expect(runtime.listOfflineRequests()).toEqual([]); expect(runtime.listContentRequests()).toEqual([]);
    expect(s.store.listItems()).toEqual([]); expect(s.clientHeldSearchIndexes.size).toBe(0);
    expect((await post('search', query)).body).toEqual(result);
    expect(wire).toHaveBeenCalled();
  } finally {
    online = true; runtime.networkConfigurationChanged();
    wire.mockRestore(); searches.mockRestore(); legacy.mockRestore();
  }
});

it('pins the exact top ten, excluding an expired hit even when another generation is cached', async () => {
  const expiry = Date.now() + 30_000;
  const keys = generateLeasedIndexKeyMaterialV1();
  const expiring = signedOffer(original, expiry, keys);
  const hits = Array.from({ length: 9 }, () => signedOffer(original));
  // The eleventh offer would become the best match for the private description.
  const excluded = signedOffer(refined);
  const detailed = vi.spyOn(runtime, 'searchDetailed').mockResolvedValueOnce({
    operations: [excluded, expiring, ...hits], rejectedRoutes: [],
  });
  const cache = getSession()!.clientHeldSearchIndexes;
  try {
    const { results, refinement } = await search();
    expect(results).toHaveLength(10);
    expect(results.map((hit: any) => hit.publicationId)).toContain(expiring.publicationId);
    cache.set(expiring.publicationId, signedOffer(refined, expiry + 60_000, keys, 1));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(expiry);
    try {
      const result = await refine(refinement.handle);
      expect(result.body.publicationIds).toEqual(hits.map(hit => hit.publicationId).sort((a, b) => a.localeCompare(b)));
    } finally { clock.mockRestore(); }
  } finally { detailed.mockRestore(); cache.clear(); }
});

it('does not turn a selected ID into permission to contact an unavailable publication', async () => {
  const source = await post('items', { text: query.text, type: 'need', privacy: 'medium', delivery: 'send' });
  expect(source.status).toBe(200);
  const recent = await search();
  const result = await refine(recent.refinement.handle);
  expect(result.body.publicationIds).toContain(first);
  const check = vi.spyOn(runtime, 'search').mockResolvedValueOnce([signedOffer(refined)]);
  try {
    const contact = await post('client-held/requests', { sourcePublicationId: source.body.id, targetPublicationId: first });
    expect(check).toHaveBeenCalledOnce();
    expect(contact).toEqual({ status: 503, body: { error: 'Active client-held publication generation is unavailable for ' + first } });
    expect(runtime.listOfflineRequests()).toEqual([]);
  } finally { check.mockRestore(); }
});

it('can return no suggestions and never falls back to legacy search for an opt-in request', async () => {
  const { handle } = (await search()).refinement;
  vi.mocked(EmbeddingEngine.prototype.embedForMatching).mockResolvedValueOnce(original.map(value => -value));
  expect((await refine(handle)).body.publicationIds).toEqual([]);
  const legacy = vi.spyOn(getSession()!.relayClient, 'searchV2');
  vi.stubEnv('RESONANCE_CLIENT_HELD', 'legacy');
  try {
    expect((await post('search', { ...query, localRefinement: true })).status).toBe(503);
    expect(legacy).not.toHaveBeenCalled();
  } finally { legacy.mockRestore(); vi.stubEnv('RESONANCE_CLIENT_HELD', undefined); }
});

it('fails closed on unknown handles, extra fields, incompatible delivery and private inference errors', async () => {
  const { handle } = (await search()).refinement;
  const embed = vi.mocked(EmbeddingEngine.prototype.embedForMatching);
  embed.mockClear();
  expect((await refine('a'.repeat(43))).status).toBe(410);
  expect((await post('search/refine', { handle, clarification }, 'wrong')).status).toBe(401);
  expect((await post('search/refine', { handle, clarification, delivery: 'send' })).status).toBe(400);
  expect((await post('search', { ...query, localRefinement: true, delivery: 'hold' })).status).toBe(400);
  expect((await post('search', { ...query, handle, clarification })).status).toBe(400);
  expect(embed).not.toHaveBeenCalled();
  embed.mockRejectedValueOnce(new Error(clarification));
  expect(await refine(handle)).toEqual({ status: 503, body: { error: 'Local refinement failed' } });
  expect((await refine(handle)).status).toBe(410);
  const next = (await search()).refinement;
  expect((await post('search/refine', { handle: next.handle, clarification: 'X'.repeat(8193) })).status).toBe(400);
});

it('reserves one probe before awaiting inference and fences late completion on cancellation', async () => {
  const { handle } = (await search()).refinement;
  let start!: () => void, finish!: (value: Float32Array) => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const inference = new Promise<Float32Array>(resolve => { finish = resolve; });
  vi.mocked(EmbeddingEngine.prototype.embedForMatching).mockImplementationOnce(async () => {
    start(); return inference;
  });
  const pending = refine(handle);
  try {
    await started;
    expect((await refine(handle)).status).toBe(410);
    expect(await post('search/refine/cancel', { handle })).toEqual({ status: 200, body: { cancelled: true } });
  } finally { finish(refined); }
  expect((await pending).status).toBe(410);
  expect((await refine(handle)).status).toBe(410);
});

it('expires on replacement, deadline, bearer rotation and lock', async () => {
  const replaced = (await search()).refinement;
  const expired = (await search()).refinement;
  expect((await refine(replaced.handle)).status).toBe(410);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(expired.expiresAt);
  try { expect((await refine(expired.handle)).status).toBe(410); } finally { clock.mockRestore(); }
  const rotated = (await search()).refinement;
  token = (await post('unlock', { password })).body.token;
  expect((await refine(rotated.handle)).status).toBe(410);
  const locked = (await search()).refinement;
  expect((await post('lock', {})).status).toBe(200);
  expect((await refine(locked.handle)).status).toBe(401);
  token = (await post('unlock', { password })).body.token;
  expect((await refine(locked.handle)).status).toBe(410);
}, 15_000);

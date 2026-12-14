import { afterEach, expect, it, vi } from 'vitest';
import nacl from 'tweetnacl';
import {
  BRIDGE_CATALOG, BRIDGE_GROUP, BRIDGE_LIST, createMessage, createPrivateResponseV1,
  createRelayDescriptorV1, generateRelayTransportKeyV1, openPrivateDestinationRequestV1,
  openPrivateEntryRequestV1, parsePrivateRequestLayerV1, PrivateRequestReplayCacheV1,
  publicKeyToDid, serializePrivateResponseV1, verifyMailboxRequest, verifyPublicationOperation,
} from '@resonance/core';
import { makePost, recover, stopMatching } from '../exchange';

// Only the selection seeds are fixed. Leave HPKE, nonces and post keys alone.
vi.mock('../bridge-rotation', async importOriginal => {
  const rotation = await importOriginal<typeof import('../bridge-rotation')>();
  let next = 0;
  return { ...rotation, newBridgeSeed: () => new Uint8Array(32).fill(++next) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function relay(number: number) {
  const keys = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(100 + number));
  const identity = { ...keys, did: publicKeyToDid(keys.publicKey) };
  const endpoint = 'wss://relay' + number + '.example/';
  const descriptor = createRelayDescriptorV1({
    sequence: 1, endpoints: [endpoint], reachability: 'direct', supportedGroups: [BRIDGE_GROUP],
    storage: { capacityBytes: 1000000, availableBytes: 800000 },
    capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true,
      forwardsQueries: false, replicaExchange: true },
  }, identity);
  return { identity, descriptor, endpoint, transport: await generateRelayTransportKeyV1(identity) };
}

it('measures cross-post visibility and same-post continuity at a UTC boundary', async () => {
  let now = Date.parse('2026-12-14T23:59:36Z');
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const storage = await relay(0);
  const bridges = await Promise.all([1, 2, 3].map(relay));
  const replay = new PrivateRequestReplayCacheV1();
  const routes = new Map<string, string[]>();
  const owners = new Map<string, string>();
  const mailboxes = new Set<string>();
  const outerIds = new Set<string>();
  const innerIds = new Set<string>();
  let directories = 0, bytes = 0;
  const cache = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => cache.get(k), setItem: (k: string, v: string) => cache.set(k, v) });

  async function respond(endpoint: string, raw: string) {
    const bridge = bridges.find(b => b.endpoint === endpoint)!;
    const frame = JSON.parse(raw);
    if (frame.type === BRIDGE_LIST) {
      directories++;
      expect(Object.keys(frame).sort()).toEqual(['nonce', 'type']);
      return JSON.stringify(createMessage(BRIDGE_CATALOG, {
        nonce: frame.nonce, peers: bridges.map(b => b.descriptor),
        entry: bridge.transport.attestation, targets: [storage.transport.attestation],
      }, bridge.identity));
    }
    const outer = parsePrivateRequestLayerV1(raw);
    outerIds.add(outer.requestId);
    const inner = await openPrivateEntryRequestV1(outer, bridge.transport, replay);
    innerIds.add(inner.requestId);
    const payload = await openPrivateDestinationRequestV1(inner, storage.transport, replay);
    const { operation, request } = JSON.parse(new TextDecoder().decode(payload.data));
    expect(operation ? verifyPublicationOperation(operation) : verifyMailboxRequest(request)).toBe(true);
    const { publicationId, publicationKey } = operation ?? request;
    if (operation?.kind === 'publication') {
      owners.set(publicationId, publicationKey);
      mailboxes.add(operation.mailbox.id);
      routes.set(publicationId, []);
    }
    expect(owners.get(publicationId)).toBe(publicationKey);
    routes.get(publicationId)!.push(endpoint);
    const reply = operation
      ? createMessage('ack', { ref: publicationId, status: 'ok' }, storage.identity)
      : createMessage('mailbox_response', { requestId: request.requestId, mailboxId: request.mailboxId, envelopes: [] }, storage.identity);
    return serializePrivateResponseV1(await createPrivateResponseV1(
      new TextEncoder().encode(JSON.stringify(reply)), payload.responseKey, inner.requestId, storage.identity.did));
  }

  let failure: unknown;
  vi.stubGlobal('WebSocket', class {
    onopen?: () => void;
    onerror?: () => void;
    onmessage?: (event: {data: string}) => void;
    constructor(readonly url: string) { queueMicrotask(() => this.onopen?.()); }
    close() {}
    async send(raw: string) {
      try {
        const data = await respond(this.url, raw);
        bytes += Buffer.byteLength(raw) + Buffer.byteLength(data);
        this.onmessage?.({data});
      } catch (error) {
        failure = error;
        this.onerror?.();
      }
    }
  });

  const posts = Array.from({length: 12}, (_, i) =>
    makePost('synthetic ' + i, 'need', new Uint8Array(64).fill(i), bridges[0].endpoint + '#bridges'));
  const times: number[] = [];
  for (const action of [recover, recover, recover, stopMatching]) {
    for (const post of posts) {
      const start = performance.now();
      try { await action(post, () => {}); } finally { if (failure) throw failure; }
      times.push(performance.now() - start);
      now += 1000;
      expect(post.bridgeTarget).toBe(storage.identity.did);
    }
  }
  const paths = [...routes.values()];
  const counts = bridges.map(b => paths.filter(path => path[0] === b.endpoint).length);
  const pairs = counts.reduce((sum, n) => sum + n * (n - 1) / 2, 0);
  times.sort((a, b) => a - b);
  const percentile = (q: number) => Number(times[Math.ceil(q * times.length) - 1].toFixed(2));
  console.log({ counts, pairs, directories, privateRequests: outerIds.size, bytes, medianMs: percentile(.5), p95Ms: percentile(.95) });
  expect(paths).toHaveLength(12);
  for (const path of paths) {
    expect(path).toHaveLength(5);
    expect(path.slice(0, 3)).toEqual([path[0], path[0], path[0]]);
    expect(path[3]).not.toBe(path[0]);
    expect(path[4]).toBe(path[3]);
  }
  expect(posts.every(post => post.withdrawn)).toBe(true);
  expect(new Set(owners.values()).size).toBe(12);
  expect(mailboxes.size).toBe(12);
  expect(outerIds.size).toBe(60);
  expect(innerIds).toEqual(outerIds);
  expect([...cache.values()].join('')).not.toMatch(/seed|proof|publicKey|bridgeRotation/);
  expect(pairs).toBe(66);
}, 30000);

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
const seeds = vi.hoisted(() => ({ next: 0 }));
vi.mock('../bridge-rotation', async importOriginal => {
  const rotation = await importOriginal<typeof import('../bridge-rotation')>();
  return { ...rotation, newBridgeSeed: () => new Uint8Array(32).fill(++seeds.next) };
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

async function controlledRelays() {
  seeds.next = 0;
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
  const catalogs = bridges.map(b => ({
    peers: bridges.map(peer => peer.descriptor), entry: b.transport.attestation,
    targets: [storage.transport.attestation],
  }));
  const directories: string[] = [];
  let bytes = 0;
  const cache = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => cache.get(k), setItem: (k: string, v: string) => cache.set(k, v) });

  async function respond(endpoint: string, raw: string) {
    const bridge = bridges.find(b => b.endpoint === endpoint)!;
    const frame = JSON.parse(raw);
    if (frame.type === BRIDGE_LIST) {
      directories.push(endpoint);
      expect(Object.keys(frame).sort()).toEqual(['nonce', 'type']);
      return JSON.stringify(createMessage(BRIDGE_CATALOG, {
        nonce: frame.nonce, ...catalogs[bridges.indexOf(bridge)],
      }, bridge.identity));
    }
    const outer = parsePrivateRequestLayerV1(raw);
    outerIds.add(outer.requestId);
    const inner = await openPrivateEntryRequestV1(outer, bridge.transport, replay);
    innerIds.add(inner.requestId);
    const payload = await openPrivateDestinationRequestV1(inner, storage.transport, replay);
    const body = JSON.parse(new TextDecoder().decode(payload.data));
    const { operation, request } = body;
    expect(Object.keys(body).sort()).toEqual([operation ? 'operation' : 'request', 'type']);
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

  return {
    bridges, catalogs, routes, owners, mailboxes, cache, outerIds, innerIds, directories,
    bytes: () => bytes, advance: () => { now += 1000; },
    check: () => { if (failure) throw failure; },
    target: storage.identity.did,
  };
}

it('measures cross-post visibility and same-post continuity at a UTC boundary', async () => {
  const fixture = await controlledRelays();
  const { bridges, routes, owners, mailboxes, cache, outerIds, innerIds } = fixture;
  const posts = Array.from({length: 12}, (_, i) =>
    makePost('synthetic ' + i, 'need', new Uint8Array(64).fill(i), bridges[0].endpoint + '#bridges'));
  const times: number[] = [];
  for (const action of [recover, recover, recover, stopMatching]) {
    for (const post of posts) {
      const start = performance.now();
      try { await action(post, () => {}); } finally { fixture.check(); }
      times.push(performance.now() - start);
      fixture.advance();
      expect(post.bridgeTarget).toBe(fixture.target);
    }
  }
  const paths = [...routes.values()];
  const counts = bridges.map(b => paths.filter(path => path[0] === b.endpoint).length);
  const pairs = counts.reduce((sum, n) => sum + n * (n - 1) / 2, 0);
  // The evaluator knows the post labels. A transit-only bridge does not.
  const acrossDays = paths.reduce((total, path, i) => total + paths.slice(0, i)
    .filter(other => path.some(endpoint => other.includes(endpoint))).length, 0);
  times.sort((a, b) => a - b);
  const percentile = (q: number) => Number(times[Math.ceil(q * times.length) - 1].toFixed(2));
  console.log({ counts, pairs, acrossDays, directories: fixture.directories.length, privateRequests: outerIds.size,
    bytes: fixture.bytes(), medianMs: percentile(.5), p95Ms: percentile(.95) });
  expect(paths).toHaveLength(12);
  expect(acrossDays).toBe(66);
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
  expect(counts).toEqual([4, 5, 3]);
  expect(pairs).toBe(19);
}, 30000);

it('falls back when the elected bridge lacks the target and honors a reduced signed roster', async () => {
  const { bridges, catalogs, target, directories, check } = await controlledRelays();
  const [a, b] = bridges;
  const invitation = a.endpoint + '#bridges=' + a.identity.did;
  const unrelated = (await relay(4)).transport.attestation;
  const [origin] = catalogs[0].targets;
  async function publish() {
    const post = makePost('synthetic', 'need', new Uint8Array(64), invitation);
    try { await recover(post, () => {}); } finally { check(); }
    expect(post.bridgeTarget).toBe(target);
    return post.bridgeRotation?.relayId;
  }
  expect(await publish()).toBe(a.identity.did);
  expect(await publish()).toBe(a.identity.did);
  // Seeds 3 and 4 select B on the full roster. The first challenge
  // finds no route to the origin and must fall back without a write to B.
  catalogs[1].targets = [unrelated];
  expect(await publish()).toBe(a.identity.did);
  expect(directories).toEqual([a.endpoint, b.endpoint]);
  catalogs[1].targets = [unrelated, origin];
  catalogs[1].peers = [b.descriptor];
  expect(await publish()).toBe(b.identity.did);
  // Seed 5 would choose C from the old contacts. Only B is now advertised.
  expect(await publish()).toBe(b.identity.did);
  expect(directories).toEqual([a.endpoint, b.endpoint, b.endpoint]);
});

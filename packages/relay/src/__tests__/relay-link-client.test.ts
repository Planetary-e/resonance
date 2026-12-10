import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'node:fs';
import WebSocket from 'ws';
import {
  createPublicationOperationFrame,
  createPublicationRecord,
  createPublicationTombstone,
  createRelayContactHintV1,
  createRelayDescriptorV1,
  createRelayLinkOpenFrameV1,
  createRelayLinkOpenV1,
  decodeRelayReplicaInventoryBatchPresenceV1,
  generateIdentity,
  generatePublicationKeyMaterial,
  serializePublicationOperationFrame,
  serializeRelayLinkChallengeRequestV1,
  serializeRelayLinkOpenFrameV1,
  parseRelayLinkChallengeV1,
  parseRelayLinkAcceptFrameV1,
  RELAY_LINK_ACCEPT_FRAME_TYPE,
  verifyRelayReplicaInventoryBatchResponseV1,
  verifyRelayReplicaInventoryResponseV1,
  verifyRelayReplicaReconciliationResponseV1,
  verifyRelayReplicaReceiptV1,
  type PublicationOperation,
} from '@resonance/core';
import { ReplicaPeerBackoff } from '../replica-peer-backoff.js';
import { RelayLinkManager, connectRelayLinkV1 } from '../relay-link-client.js';
import { createRelayServer, type RelayServer } from '../server.js';

const HUB_PORT = 24_500 + Math.floor(Math.random() * 500);
const SPOKE_PORT = HUB_PORT + 600;
const HUB_DIR = `/tmp/resonance-link-hub-${Date.now()}`;
const SPOKE_DIR = `/tmp/resonance-link-spoke-${Date.now()}`;
const HUB_ENDPOINT = `ws://127.0.0.1:${HUB_PORT}/`;

let hub: RelayServer;
let spoke: RelayServer;

function createHub(): RelayServer {
  return createRelayServer({
    port: HUB_PORT,
    host: '127.0.0.1',
    persistDir: HUB_DIR,
    relayDiscovery: {
      endpoints: [HUB_ENDPOINT],
      reachability: 'direct',
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      descriptorLifetimeMs: 5_000,
    },
    relayLinkHeartbeatIntervalMs: 500,
    relayLinkHeartbeatTimeoutMs: 5_000,
  });
}

function submitToSpoke(operation: PublicationOperation): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${SPOKE_PORT}/`);
    const timeout = setTimeout(() => reject(new Error('publication submission timed out')), 3_000);
    ws.on('open', () => {
      ws.send(serializePublicationOperationFrame(createPublicationOperationFrame(operation)));
    });
    ws.on('message', () => {
      clearTimeout(timeout);
      ws.close();
      resolve();
    });
    ws.on('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

beforeAll(async () => {
  hub = createHub();
  spoke = createRelayServer({
    port: SPOKE_PORT,
    host: '127.0.0.1',
    persistDir: SPOKE_DIR,
    relayDiscovery: {
      endpoints: [],
      reachability: 'outbound-only',
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      descriptorLifetimeMs: 5_000,
    },
    relayLinks: {
      targets: [createRelayContactHintV1('configured', HUB_ENDPOINT)],
      maxConnections: 2,
      handshakeTimeoutMs: 5_000,
      heartbeatIntervalMs: 500,
      heartbeatTimeoutMs: 5_000,
      reconnectBaseMs: 50,
      reconnectMaxMs: 200,
    },
    relayLinkHeartbeatIntervalMs: 500,
    relayLinkHeartbeatTimeoutMs: 5_000,
  });
  await hub.start();
  await spoke.start();
});

afterAll(async () => {
  await spoke.stop();
  await hub.stop();
  rmSync(HUB_DIR, { recursive: true, force: true });
  rmSync(SPOKE_DIR, { recursive: true, force: true });
});

describe('authenticated outbound relay links', () => {
  it('ignores an acceptance delivered after the handshake has failed', async () => {
    const identity = generateIdentity();
    const now = Date.now();
    const descriptor = createRelayDescriptorV1({
      sequence: 1, endpoints: [], reachability: 'outbound-only',
      capabilities: {
        storesPublications: true, storesMailboxes: true, answersQueries: true,
        forwardsQueries: false, replicaExchange: false,
      },
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      issuedAt: now, expiresAt: now + 30_000,
    }, identity);
    const originalEmit = WebSocket.prototype.emit;
    let held: { socket: WebSocket; args: unknown[] } | undefined;
    const emit = vi.spyOn(WebSocket.prototype, 'emit').mockImplementation(function (this: WebSocket, event, ...args) {
      if (event === 'message' && this.url === HUB_ENDPOINT) {
        const frame = JSON.parse(String(args[0]));
        if (frame.type === RELAY_LINK_ACCEPT_FRAME_TYPE && frame.response.initiatorRelayId === identity.did) {
          held = { socket: this, args };
          return true;
        }
      }
      return Reflect.apply(originalEmit, this, [event, ...args]);
    });
    try {
      await expect(connectRelayLinkV1(
        createRelayContactHintV1('configured', HUB_ENDPOINT), descriptor, identity,
        { handshakeTimeoutMs: 3_000 },
      )).rejects.toThrow('handshake timed out');
      expect(held).toBeDefined();
      const intervals = vi.spyOn(globalThis, 'setInterval');
      const timeouts = vi.spyOn(globalThis, 'setTimeout');
      try {
        // A buffered callback must not turn a rejected dial into an unowned link
        // or install heartbeat/descriptor timers that nobody can close.
        Reflect.apply(originalEmit, held!.socket, ['message', ...held!.args]);
        expect(intervals).not.toHaveBeenCalled();
        expect(timeouts).not.toHaveBeenCalled();
      } finally {
        intervals.mockRestore(); timeouts.mockRestore();
      }
    } finally {
      emit.mockRestore();
      held?.socket.terminate();
    }
    await waitFor(() => !hub.getRelayLinkStatus().inboundRelayIds.includes(identity.did));
  }, 10_000);

  it('rejects a signed opening replayed on a different receiving socket', async () => {
    const identity = generateIdentity();
    const now = Date.now();
    const descriptor = createRelayDescriptorV1({
      sequence: 1, endpoints: [], reachability: 'outbound-only',
      capabilities: {
        storesPublications: true, storesMailboxes: true, answersQueries: true,
        forwardsQueries: false, replicaExchange: false,
      },
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      issuedAt: now, expiresAt: now + 30_000,
    }, identity);
    const first = new WebSocket(HUB_ENDPOINT);
    await new Promise<void>((resolve, reject) => {
      first.once('open', resolve); first.once('error', reject);
    });
    first.send(serializeRelayLinkChallengeRequestV1());
    const firstChallenge = parseRelayLinkChallengeV1(await new Promise<string>((resolve, reject) => {
      first.once('message', data => resolve(data.toString())); first.once('error', reject);
    }));
    const opening = createRelayLinkOpenV1(
      descriptor, identity, firstChallenge.nonce, Date.now(), firstChallenge.expiresAt,
      HUB_ENDPOINT,
    );
    const raw = serializeRelayLinkOpenFrameV1(createRelayLinkOpenFrameV1(opening));
    first.send(raw);
    const acceptance = await new Promise<string>((resolve, reject) => {
      first.once('message', data => resolve(data.toString())); first.once('error', reject);
    });
    expect(parseRelayLinkAcceptFrameV1(acceptance).response.linkId).toBe(opening.linkId);
    first.close();
    await new Promise<void>(resolve => first.once('close', resolve));

    const second = new WebSocket(HUB_ENDPOINT);
    await new Promise<void>((resolve, reject) => {
      second.once('open', resolve); second.once('error', reject);
    });
    second.send(serializeRelayLinkChallengeRequestV1());
    const secondChallenge = parseRelayLinkChallengeV1(await new Promise<string>((resolve, reject) => {
      second.once('message', data => resolve(data.toString())); second.once('error', reject);
    }));
    expect(secondChallenge.nonce).not.toBe(firstChallenge.nonce);
    second.send(raw);
    expect(await new Promise<number>((resolve, reject) => {
      second.once('close', code => resolve(code)); second.once('error', reject);
    })).toBe(4003);
  });

  it('rejects a public cleartext link before dialing', async () => {
    const identity = generateIdentity();
    const descriptor = spoke.getRelayDescriptor();
    expect(descriptor).not.toBeNull();
    await expect(connectRelayLinkV1(
      createRelayContactHintV1('configured', 'ws://relay.example.org/'),
      descriptor!, identity,
    )).rejects.toThrow('Internet-facing relay endpoints require wss://');
  });

  it('rejects a reachable relay that does not match an invitation pin', async () => {
    const initiator = generateIdentity();
    const wrongRelay = generateIdentity();
    const now = Date.now();
    const descriptor = createRelayDescriptorV1({
      sequence: 1,
      endpoints: [],
      reachability: 'outbound-only',
      capabilities: {
        storesPublications: true,
        storesMailboxes: true,
        answersQueries: true,
        forwardsQueries: false,
        replicaExchange: false,
      },
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      issuedAt: now,
      expiresAt: now + 30_000,
    }, initiator);
    const hint = createRelayContactHintV1('invitation', HUB_ENDPOINT, wrongRelay.did);

    await expect(connectRelayLinkV1(hint, descriptor, initiator, {
      handshakeTimeoutMs: 1_000,
      heartbeatIntervalMs: 50,
      heartbeatTimeoutMs: 250,
    })).rejects.toThrow('does not match the pinned relay identity');
    await waitFor(() => !hub.getRelayLinkStatus().inboundRelayIds.includes(initiator.did));
  });

  it('returns a signed rejection for a replica outside its advertised groups', async () => {
    const storedBefore = hub.getStats().stored_publications;
    const identity = generateIdentity();
    const now = Date.now();
    const descriptor = createRelayDescriptorV1({
      sequence: 1,
      endpoints: [],
      reachability: 'outbound-only',
      capabilities: {
        storesPublications: true,
        storesMailboxes: true,
        answersQueries: true,
        forwardsQueries: false,
        replicaExchange: true,
      },
      supportedGroups: ['private'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      issuedAt: now,
      expiresAt: now + 30_000,
    }, identity);
    const connection = await connectRelayLinkV1(
      createRelayContactHintV1('configured', HUB_ENDPOINT),
      descriptor,
      identity,
      {
        handshakeTimeoutMs: 1_000,
        heartbeatIntervalMs: 100,
        heartbeatTimeoutMs: 1_500,
        replicaRequestTimeoutMs: 1_000,
      },
    );
    const operation = createPublicationRecord({
      groupId: 'private',
      fingerprintEpoch: '2026-09',
      fingerprint: new Uint8Array(64).fill(0x3c),
      itemType: 'need',
      createdAt: now,
      expiresAt: now + 60_000,
    }, generatePublicationKeyMaterial());

    const receipt = await connection.placeReplica(operation);
    expect(verifyRelayReplicaReceiptV1(receipt)).toBe(true);
    expect(receipt.status).toBe('rejected');
    expect(receipt.reason).toBe('unsupported-group');
    expect(hub.getStats().stored_publications).toBe(storedBefore);
    connection.close();
    await connection.closed;
    await waitFor(() => !hub.getRelayLinkStatus().inboundRelayIds.includes(identity.did));
  });

  it('keeps an outbound-only relay reachable through a direct relay', async () => {
    const spokeId = spoke.getRelayDescriptor()!.relayId;
    const hubId = hub.getRelayDescriptor()!.relayId;
    // Capture the same current descriptor that satisfied the wait. Synchronous
    // crypto inside later stats calls can cross its expiry even before yielding.
    let observed: ReturnType<RelayServer['getKnownRelayDescriptors']>[number] | undefined;
    await waitFor(() => {
      if (!spoke.getRelayLinkStatus().connectedRelayIds.includes(hubId)
        || !hub.getRelayLinkStatus().inboundRelayIds.includes(spokeId)) return false;
      observed = hub.getKnownRelayDescriptors().find(value => value.relayId === spokeId);
      return observed?.reachability === 'outbound-only';
    });
    expect(spoke.getRelayLinkStatus().connectedRelayIds).toEqual([hubId]);
    expect(hub.getRelayLinkStatus().inboundRelayIds).toEqual([spokeId]);
    expect(spoke.getStats().connected_relays).toBe(1);
    expect(hub.getStats().connected_relays).toBe(1);
    expect(hub.getStats().peer_confirmed_direct_endpoints).toBe(0);
    expect(spoke.getStats()).toMatchObject({
      inbound_authenticated_relays: 0,
      outbound_authenticated_relays: 1,
      connected_query_peers: 1,
    });
    expect(hub.getStats()).toMatchObject({
      inbound_authenticated_relays: 1,
      outbound_authenticated_relays: 0,
      connected_query_peers: 1,
    });
    expect(observed?.reachability).toBe('outbound-only');

    await new Promise(resolve => setTimeout(resolve, 300));
    await waitFor(() => spoke.getRelayLinkStatus().connectedRelayIds.includes(hubId)
      && hub.getRelayLinkStatus().inboundRelayIds.includes(spokeId));
    expect(spoke.getRelayLinkStatus().connectedRelayIds).toEqual([hubId]);
    expect(hub.getRelayLinkStatus().inboundRelayIds).toEqual([spokeId]);
  });

  it('places publications and tombstones durably, collects receipts and replays them after restart', async () => {
    await waitFor(() => spoke.getRelayLinkStatus().connectedRelayIds.length === 1);
    const keys = generatePublicationKeyMaterial();
    const now = Date.now();
    const publication = createPublicationRecord({
      groupId: 'public',
      fingerprintEpoch: '2026-09',
      fingerprint: new Uint8Array(64).fill(0x5a),
      itemType: 'offer',
      createdAt: now,
      expiresAt: now + 60_000,
    }, keys);

    await submitToSpoke(publication);
    await waitFor(() => hub.getStats().active_publications === 1
      && spoke.getReplicaReceipts(publication.publicationId).length === 1);
    const publicationReceipt = spoke.getReplicaReceipts(publication.publicationId)[0];
    expect(publicationReceipt.status).toBe('stored');
    expect(publicationReceipt.operationSignature).toBe(publication.signature);
    expect(publicationReceipt.responderRelayId).toBe(hub.getRelayDescriptor()!.relayId);
    expect(spoke.getStats().durability_receipts).toBe(1);

    // Deterministically reproduce a retry landing during descriptor renewal:
    // a disconnected target must not consume the pending explicit refresh.
    await hub.stop({ graceful: false });
    await waitFor(() => spoke.getRelayLinkStatus().connectedRelayIds.length === 0);
    const attempts = vi.spyOn(RelayLinkManager.prototype, 'replicateTo');
    const repairPass = vi.spyOn(ReplicaPeerBackoff.prototype, 'prune');
    try {
      await submitToSpoke(publication);
      await waitFor(() => repairPass.mock.calls.some(([connected]) => connected.size === 0));
      expect(attempts.mock.calls.some(([operation]) => operation.signature === publication.signature)).toBe(false);
    } finally {
      repairPass.mockRestore();
      attempts.mockRestore();
      hub = createHub();
      await hub.start();
    }
    await waitFor(() => spoke.getReplicaReceipts(publication.publicationId)[0]?.status === 'already-stored');

    const tombstone = createPublicationTombstone(
      publication,
      'withdrawn',
      keys.signingKeyPair,
      Date.now(),
    );
    await submitToSpoke(tombstone);
    await waitFor(() => hub.getStats().retained_tombstones === 1
      && spoke.getReplicaReceipts(publication.publicationId)[0]?.operationSequence
        === tombstone.sequence);

    const tombstoneReceipt = spoke.getReplicaReceipts(publication.publicationId)[0];
    expect(tombstoneReceipt.status).toBe('stored');
    expect(tombstoneReceipt.operationKind).toBe('publication-tombstone');
    expect(tombstoneReceipt.operationSignature).toBe(tombstone.signature);
    expect(hub.getStats().active_publications).toBe(0);
    // Restart belongs to this scenario: it must never consume fixtures left
    // incomplete by a separate timed-out placement test.
    const hubId = hub.getRelayDescriptor()!.relayId;
    const spokeId = spoke.getRelayDescriptor()!.relayId;
    await hub.stop();
    await waitFor(() => spoke.getRelayLinkStatus().connectedRelayIds.length === 0);
    expect(spoke.getStats().connected_query_peers).toBe(0);

    hub = createHub();
    await hub.start();
    await waitFor(() => spoke.getRelayLinkStatus().connectedRelayIds.includes(hubId));
    expect(spoke.getStats().connected_query_peers).toBe(1);

    expect(hub.getRelayDescriptor()!.relayId).toBe(hubId);
    expect(hub.getRelayLinkStatus().inboundRelayIds).toEqual([spokeId]);
    expect(hub.getStats().retained_tombstones).toBe(1);
  }, 30_000);

  it('checks an exact replica with its prior target-signed receipt', async () => {
    const identity = generateIdentity();
    const now = Date.now();
    const descriptor = createRelayDescriptorV1({
      sequence: 1,
      endpoints: [],
      reachability: 'outbound-only',
      capabilities: {
        storesPublications: true,
        storesMailboxes: true,
        answersQueries: true,
        forwardsQueries: false,
        replicaExchange: true,
      },
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      issuedAt: now,
      expiresAt: now + 30_000,
    }, identity);
    const connection = await connectRelayLinkV1(
      createRelayContactHintV1('configured', HUB_ENDPOINT),
      descriptor,
      identity,
      {
        handshakeTimeoutMs: 1_000,
        heartbeatIntervalMs: 100,
        heartbeatTimeoutMs: 1_500,
        replicaRequestTimeoutMs: 1_000,
      },
    );
    const keys = generatePublicationKeyMaterial();
    const operation = createPublicationRecord({
      groupId: 'public',
      fingerprintEpoch: '2026-09',
      fingerprint: new Uint8Array(64).fill(0x69),
      itemType: 'offer',
      createdAt: now,
      expiresAt: now + 60_000,
    }, keys);

    const receipt = await connection.placeReplica(operation);
    expect(receipt.status).toBe('stored');
    const present = await connection.checkReplica(receipt);
    expect(verifyRelayReplicaInventoryResponseV1(present)).toBe(true);
    expect(present.status).toBe('present');
    const presentBatch = await connection.checkReplicaBatch([receipt]);
    expect(verifyRelayReplicaInventoryBatchResponseV1(presentBatch)).toBe(true);
    expect(decodeRelayReplicaInventoryBatchPresenceV1(presentBatch)).toEqual([true]);

    const tombstone = createPublicationTombstone(
      operation,
      'withdrawn',
      keys.signingKeyPair,
      Date.now(),
    );
    expect((await connection.placeReplica(tombstone)).status).toBe('stored');
    const missing = await connection.checkReplica(receipt);
    expect(missing.status).toBe('missing');
    const missingBatch = await connection.checkReplicaBatch([receipt]);
    expect(decodeRelayReplicaInventoryBatchPresenceV1(missingBatch)).toEqual([false]);

    const stale = await connection.placeReplica(operation);
    expect(stale.status).toBe('rejected');
    expect(['stale', 'terminal']).toContain(stale.reason);
    const reconciled = await connection.reconcileReplica(stale);
    expect(verifyRelayReplicaReconciliationResponseV1(reconciled)).toBe(true);
    expect(reconciled).toMatchObject({
      status: 'operation',
      publicationId: operation.publicationId,
      operation: tombstone,
      rejectionSignature: stale.signature,
    });
    connection.close();
    await connection.closed;
    await waitFor(() => !hub.getRelayLinkStatus().inboundRelayIds.includes(identity.did));
  });

  it('checks multiple receipt-holders on one target without dropping any request', async () => {
    const identity = generateIdentity();
    const now = Date.now();
    const descriptor = createRelayDescriptorV1({
      sequence: 1,
      endpoints: [],
      reachability: 'outbound-only',
      capabilities: {
        storesPublications: true,
        storesMailboxes: true,
        answersQueries: true,
        forwardsQueries: false,
        replicaExchange: true,
      },
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      issuedAt: now,
      expiresAt: now + 30_000,
    }, identity);
    const manager = new RelayLinkManager(identity, () => descriptor, {
      targets: [createRelayContactHintV1('configured', HUB_ENDPOINT)],
      maxConnections: 1,
      handshakeTimeoutMs: 5_000,
      heartbeatIntervalMs: 500,
      heartbeatTimeoutMs: 5_000,
      replicaRequestTimeoutMs: 5_000,
      reconnectBaseMs: 50,
      reconnectMaxMs: 200,
    });
    manager.start();
    try {
      await waitFor(() => manager.status().connectedRelayIds.length === 1);
      const targetId = manager.status().connectedRelayIds[0];
      const operations = [0x70, 0x71].map(byte => createPublicationRecord({
        groupId: 'public',
        fingerprintEpoch: '2026-09',
        fingerprint: new Uint8Array(64).fill(byte),
        itemType: 'offer',
        createdAt: now,
        expiresAt: now + 60_000,
      }, generatePublicationKeyMaterial()));
      const receipts = (await Promise.all(operations.map(operation => (
        manager.replicateTo(operation, [targetId])
      )))).flat();
      expect(receipts).toHaveLength(2);

      let responses: Awaited<ReturnType<typeof manager.checkReplicaReceipts>> = [];
      await waitFor(async () => {
        responses = await manager.checkReplicaReceipts(receipts);
        return responses.length === 2;
      }, 30_000);
      expect(responses).toHaveLength(2);
      expect(responses.map(response => response.status)).toEqual(['present', 'present']);
      let batches: Awaited<ReturnType<typeof manager.checkReplicaReceiptBatches>> = [];
      await waitFor(async () => {
        batches = await manager.checkReplicaReceiptBatches(receipts);
        return batches.length === 1;
      }, 30_000);
      expect(batches).toHaveLength(1);
      expect(decodeRelayReplicaInventoryBatchPresenceV1(batches[0])).toEqual([true, true]);
    } finally {
      manager.stop();
    }
    await waitFor(() => !hub.getRelayLinkStatus().inboundRelayIds.includes(identity.did));
  }, 90_000);

  it('renews the link before continuing with expired descriptors', async () => {
    const spokeId = spoke.getRelayDescriptor()!.relayId;
    let initialSequence = -1;
    await waitFor(() => {
      // Capture the observed value in the same read that satisfies the wait.
      // A second read may legitimately prune it at the descriptor's expiry.
      const observed = hub.getKnownRelayDescriptors().find(value => value.relayId === spokeId);
      if (!observed) return false;
      initialSequence = observed.sequence; return true;
    });

    await waitFor(() => {
      const observed = hub.getKnownRelayDescriptors().find(value => value.relayId === spokeId);
      return observed !== undefined
        && observed.sequence > initialSequence
        && spoke.getRelayLinkStatus().connectedRelayIds.length === 1
        && hub.getRelayLinkStatus().inboundRelayIds.includes(spokeId);
    }, 30_000);

    expect(spoke.getRelayLinkStatus().connectedRelayIds).toHaveLength(1);
    expect(hub.getRelayLinkStatus().inboundRelayIds).toEqual([spokeId]);
  }, 45_000);

  it('re-authenticates an active link on its descriptor refresh interval', async () => {
    const identity = generateIdentity();
    const now = Date.now();
    const descriptor = createRelayDescriptorV1({
      sequence: 1,
      endpoints: [],
      reachability: 'outbound-only',
      capabilities: {
        storesPublications: true,
        storesMailboxes: true,
        answersQueries: true,
        forwardsQueries: false,
        replicaExchange: true,
      },
      supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 800_000 },
      issuedAt: now,
      expiresAt: now + 30_000,
    }, identity);
    const connection = await connectRelayLinkV1(
      createRelayContactHintV1('configured', HUB_ENDPOINT),
      descriptor,
      identity,
      {
        handshakeTimeoutMs: 1_000,
        heartbeatIntervalMs: 100,
        heartbeatTimeoutMs: 1_500,
        descriptorRefreshIntervalMs: 100,
      },
    );

    await expect(connection.closed).resolves.toEqual({
      code: 1000,
      reason: 'relay_descriptor_refresh',
    });
    await waitFor(() => !hub.getRelayLinkStatus().inboundRelayIds.includes(identity.did));
  });
});

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for relay link state');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

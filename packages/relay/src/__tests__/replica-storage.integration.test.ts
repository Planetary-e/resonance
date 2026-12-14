import { afterEach, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import {
  createPublicationRecord,
  createPublicationOperationFrame,
  createPublicationTombstone,
  createRelayContactHintV1,
  createRelayDescriptorV1,
  generateIdentity,
  generatePublicationKeyMaterial,
  hybridPublicKey,
  serializePublicationOperationFrame,
  verifyRelayDescriptorV1,
  verifyRelayReplicaReceiptV1,
  type Identity,
  type PublicationOperation,
} from '@resonance/core';
import { ReplicaReceiptPolicy } from '../replica-receipt-policy.js';
import { connectRelayLinkV1, RelayLinkManager } from '../relay-link-client.js';
import {
  RelayOperationLog,
  type RelayPublicationOperationLogEntry,
} from '../operation-log.js';
import { loadOrCreateRelayIdentity, RELAY_IDENTITY_FILENAME } from '../relay-identity-store.js';
import {
  FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
  publicationStorageAllocatableBytes,
  publicationStorageReservationBytes,
} from '../replica-storage-ledger.js';
import { createRelayServer, type RelayServer } from '../server.js';

const temporaryDirectories: string[] = [];

function publicationWithKeys(marker: number) {
  const keys = generatePublicationKeyMaterial();
  const operation = createPublicationRecord({
    groupId: 'public',
    fingerprintEpoch: '2026-09',
    fingerprint: new Uint8Array(64).fill(marker),
    itemType: 'offer',
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  }, keys);
  return { keys, operation };
}

function publication(marker: number): PublicationOperation {
  return publicationWithKeys(marker).operation;
}

function createTarget(
  port: number,
  directory: string,
  quotaBytes: number,
  maxReplicaBytesPerRelay = quotaBytes,
): RelayServer {
  return createRelayServer({
    port,
    host: '127.0.0.1',
    persistDir: directory,
    publicationStorageQuotaBytes: quotaBytes,
    maxReplicaStorageBytesPerRelay: maxReplicaBytesPerRelay,
    relayDiscovery: {
      endpoints: [`ws://127.0.0.1:${port}/`],
      reachability: 'direct',
      supportedGroups: ['public'],
      storage: { capacityBytes: quotaBytes, availableBytes: quotaBytes },
      descriptorLifetimeMs: 60_000,
    },
    relayLinkHeartbeatIntervalMs: 100,
    relayLinkHeartbeatTimeoutMs: 1_500,
  });
}

function sourceDescriptor(identity: Identity) {
  const now = Date.now();
  return createRelayDescriptorV1({
    sequence: now,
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
    storage: { capacityBytes: 1_000_000, availableBytes: 1_000_000 },
    issuedAt: now,
    expiresAt: now + 60_000,
  }, identity);
}

async function connectSource(port: number, identity: Identity, replicaReceiptPolicy?: ReplicaReceiptPolicy) {
  return connectRelayLinkV1(
    createRelayContactHintV1('configured', `ws://127.0.0.1:${port}/`),
    sourceDescriptor(identity),
    identity,
    {
      replicaReceiptPolicy,
      handshakeTimeoutMs: 1_000,
      heartbeatIntervalMs: 100,
      heartbeatTimeoutMs: 1_500,
      replicaRequestTimeoutMs: 1_000,
    },
  );
}

function submitLocalPublication(
  port: number,
  operation: PublicationOperation,
): Promise<{ status: string; message?: string }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/`);
    const timeout = setTimeout(() => {
      socket.terminate();
      reject(new Error('Timed out waiting for publication acknowledgement'));
    }, 2_000);
    socket.once('open', () => {
      socket.send(serializePublicationOperationFrame(createPublicationOperationFrame(operation)));
    });
    socket.once('message', (data: Buffer) => {
      clearTimeout(timeout);
      socket.close();
      const parsed = JSON.parse(data.toString()) as {
        payload: { status: string; message?: string };
      };
      resolve(parsed.payload);
    });
    socket.once('error', (error: Error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('hybrid receipt policy', () => {
  it.each(['require-hybrid', 'pinned'])('replaces classical confirmations after a %s restart', async mode => {
    const sourceDir = `/tmp/resonance-upgrade-${mode}-${Date.now()}`;
    const targetDir = sourceDir + '-target';
    temporaryDirectories.push(sourceDir, targetDir);
    const operation = publication(0x72);
    const id = operation.publicationId;
    const targetKey = loadOrCreateRelayIdentity(targetDir);
    const pins = new Map([[targetKey.did, hybridPublicKey(targetKey)]]);
    targetKey.secretKey.fill(0);
    vi.stubEnv('RESONANCE_REPLICA_PQ', 'legacy');
    let target = createTarget(0, targetDir, 1_000_000);
    const controller = (upgrade: boolean) => createRelayServer({
      host: '127.0.0.1', port: 0, persistDir: sourceDir,
      desiredReplicaCount: 1, minimumHealthyReplicaCount: 1, replicaRepairIntervalMs: 200,
      replicaPqPins: upgrade && mode === 'pinned' ? pins : undefined,
      relayDiscovery: {
        endpoints: [], reachability: 'outbound-only', supportedGroups: ['public'],
        storage: { capacityBytes: 1_000_000, availableBytes: 800_000 }, descriptorLifetimeMs: 60_000,
      },
      relayLinks: { targets: [createRelayContactHintV1('configured', `ws://127.0.0.1:${target.getListeningPort()}/`)] },
    });
    await target.start();
    let source = controller(false);
    const inventory = vi.spyOn(RelayLinkManager.prototype, 'checkReplicaReceiptBatches');
    const repairs = vi.spyOn(RelayLinkManager.prototype, 'replicateTo');
    try {
      await source.start();
      await vi.waitFor(() => expect(source.getRelayLinkStatus().connectedRelayIds).toContain(targetKey.did));
      await submitLocalPublication(source.getListeningPort()!, operation);
      await vi.waitFor(() => expect(source.getReplicaPlacementStatus(id)?.minimumConfirmed).toBe(true));
      expect(source.getReplicaReceipts(id)[0].hybridProof).toBeUndefined();
      await source.stop({ graceful: false });
      inventory.mockClear();
      repairs.mockClear();

      if (mode === 'require-hybrid') vi.stubEnv('RESONANCE_REPLICA_PQ', mode);
      source = controller(true);
      await source.start();
      await vi.waitFor(() => expect(repairs.mock.calls.some(([, ids]) => [...ids].includes(targetKey.did))).toBe(true));
      expect(source.getReplicaPlacementStatus(id)).toMatchObject({
        minimumConfirmed: false, confirmedReplicaCount: 0, pendingRelayIds: [targetKey.did],
      });
      expect(source.getReplicaReceipts(id)).toEqual([]);
      expect(inventory.mock.calls.flatMap(([receipts]) => [...receipts])).toEqual([]);
      await source.stop({ graceful: false });
      await target.stop({ graceful: false });

      vi.stubEnv('RESONANCE_REPLICA_PQ', 'require-hybrid');
      target = createTarget(0, targetDir, 1_000_000);
      await target.start();
      if (mode === 'pinned') vi.stubEnv('RESONANCE_REPLICA_PQ', 'legacy');
      source = controller(true);
      await source.start();
      await vi.waitFor(() => expect(source.getReplicaPlacementStatus(id)?.minimumConfirmed).toBe(true));
      expect(source.getReplicaReceipts(id)[0]).toMatchObject({
        status: 'already-stored', hybridProof: { publicKey: pins.get(targetKey.did) },
      });
    } finally {
      inventory.mockRestore();
      repairs.mockRestore();
      await source.stop({ graceful: false });
      await target.stop({ graceful: false });
    }
  }, 20_000);

  it('rejects unknown modes before serving traffic', () => {
    vi.stubEnv('RESONANCE_REPLICA_PQ', 'require-hybird');
    expect(() => createRelayServer()).toThrow('Invalid RESONANCE_REPLICA_PQ');
  });

  it('preserves the signing key on restart and rejects a different configured pin or classical downgrade', async () => {
    const directory = `/tmp/resonance-replica-hybrid-${Date.now()}`;
    temporaryDirectories.push(directory);
    const source = generateIdentity(), operation = publication(0x71);
    const strict = 'require-hybrid';
    vi.stubEnv('RESONANCE_REPLICA_PQ', strict);
    const policy = new ReplicaReceiptPolicy();
    let firstKey: string | undefined;
    for (const mode of [strict, strict, 'legacy']) {
      vi.stubEnv('RESONANCE_REPLICA_PQ', mode);
      const target = createTarget(0, directory, 1_000_000);
      await target.start();
      const port = target.getListeningPort()!;
      try {
        const link = await connectSource(port, source, policy);
        try {
          if (mode === 'legacy') {
            await expect(link.placeReplica(operation)).rejects.toThrow();
            continue;
          }
          const receipt = await link.placeReplica(operation);
          expect(receipt.status).toBe(firstKey ? 'already-stored' : 'stored');
          expect(receipt.hybridProof?.suite).toBe('ML-DSA-65');
          if (firstKey) expect(receipt.hybridProof?.publicKey).toBe(firstKey);
          firstKey = receipt.hybridProof!.publicKey;
          expect((await link.checkReplica(receipt)).status).toBe('present');
          const mismatch = new ReplicaReceiptPolicy(new Map([[receipt.responderRelayId, Buffer.alloc(1952).toString('base64')]]));
          expect(mismatch.acceptsVerified(receipt)).toBe(false);
        } finally {
          link.close();
          await link.closed;
        }
      } finally { await target.stop({ graceful: false }); }
    }
  }, 20_000);
});

describe('replica storage quotas', () => {
  it('returns a signed capacity rejection without journaling an over-quota replica', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-one`;
    temporaryDirectories.push(directory);
    const { keys, operation: first } = publicationWithKeys(0x31);
    const quotaBytes = publicationStorageReservationBytes(first)
      + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const allocatableQuotaBytes = publicationStorageAllocatableBytes(quotaBytes);
    let target = createTarget(port, directory, quotaBytes);
    let tombstoneBytes = 0;
    const source = generateIdentity();
    await target.start(); port = target.getListeningPort()!;
    const link = await connectSource(port, source);
    try {
      const stored = await link.placeReplica(first);
      expect(stored.status).toBe('stored');
      expect(target.getStats()).toMatchObject({
        journal_entries: 1,
        publication_storage_quota_bytes: quotaBytes,
        publication_storage_withdrawal_reserve_bytes: FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
        publication_storage_reserved_bytes: allocatableQuotaBytes,
        publication_storage_available_bytes: 0,
        replica_storage_reserved_bytes: allocatableQuotaBytes,
        replica_storage_relays: 1,
      });
      expect(target.getRelayDescriptor()?.storage.availableBytes).toBe(0);

      const duplicate = await link.placeReplica(first);
      expect(duplicate.status).toBe('already-stored');

      const rejected = await link.placeReplica(publication(0x32));
      expect(verifyRelayReplicaReceiptV1(rejected)).toBe(true);
      expect(rejected).toMatchObject({ status: 'rejected', reason: 'capacity-exhausted' });
      expect(target.getStats().journal_entries).toBe(1);

      const tombstone = createPublicationTombstone(first, 'withdrawn', keys.signingKeyPair, Date.now());
      tombstoneBytes = publicationStorageReservationBytes(tombstone, first);
      expect((await link.placeReplica(tombstone)).status).toBe('stored');
      expect(target.getStats()).toMatchObject({
        journal_entries: 2,
        retained_tombstones: 1,
        publication_storage_reserved_bytes: tombstoneBytes,
        publication_storage_available_bytes: allocatableQuotaBytes - tombstoneBytes,
      });
    } finally {
      link.close();
      await link.closed;
      await target.stop();
    }

    target = createTarget(port, directory, quotaBytes);
    await target.start(); port = target.getListeningPort()!;
    try {
      expect(target.getStats()).toMatchObject({
        journal_entries: 2,
        retained_tombstones: 1,
        publication_storage_reserved_bytes: tombstoneBytes,
        publication_storage_available_bytes: allocatableQuotaBytes - tombstoneBytes,
        replica_storage_reserved_bytes: tombstoneBytes,
      });
      // Public descriptors round capacity to coarse 64 KiB buckets.
      expect(target.getRelayDescriptor()?.storage.availableBytes).toBe(0);
    } finally {
      await target.stop();
    }
  });

  it('caps each replica relay independently while allowing another volunteer allocation', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-two`;
    temporaryDirectories.push(directory);
    const first = publication(0x41);
    const second = publication(0x42);
    const firstBytes = publicationStorageReservationBytes(first);
    const secondBytes = publicationStorageReservationBytes(second);
    const target = createTarget(
      port,
      directory,
      firstBytes + secondBytes + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
      Math.max(firstBytes, secondBytes) + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
    );
    const firstSource = generateIdentity();
    const secondSource = generateIdentity();
    await target.start(); port = target.getListeningPort()!;
    const firstLink = await connectSource(port, firstSource);
    const secondLink = await connectSource(port, secondSource);
    try {
      expect((await firstLink.placeReplica(first)).status).toBe('stored');
      expect(await firstLink.placeReplica(second)).toMatchObject({
        status: 'rejected',
        reason: 'capacity-exhausted',
      });
      expect((await secondLink.placeReplica(second)).status).toBe('stored');
      expect(target.getStats()).toMatchObject({
        publication_storage_available_bytes: 0,
        replica_storage_relays: 2,
      });
    } finally {
      firstLink.close();
      secondLink.close();
      await Promise.all([firstLink.closed, secondLink.closed]);
      await target.stop();
    }
  });

  it('keeps bounded room for a first-seen tombstone when ordinary capacity is full', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-withdrawal`;
    temporaryDirectories.push(directory);
    const { operation: live } = publicationWithKeys(0x43);
    const { keys: absentKeys, operation: absentLive } = publicationWithKeys(0x44);
    const absentTombstone = createPublicationTombstone(
      absentLive,
      'withdrawn',
      absentKeys.signingKeyPair,
      Date.now(),
    );
    const liveBytes = publicationStorageReservationBytes(live);
    const absentTombstoneBytes = publicationStorageReservationBytes(absentTombstone);
    expect(absentTombstoneBytes).toBeLessThanOrEqual(FIRST_SEEN_TOMBSTONE_RESERVE_BYTES);
    const quotaBytes = liveBytes + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const target = createTarget(port, directory, quotaBytes);
    const source = generateIdentity();
    await target.start(); port = target.getListeningPort()!;
    const link = await connectSource(port, source);
    try {
      expect((await link.placeReplica(live)).status).toBe('stored');
      expect(target.getStats().publication_storage_available_bytes).toBe(0);

      // The relay has no record for this publication. It must still retain
      // the signed terminal operation, otherwise a later stale live replica
      // could survive a withdrawal merely because the relay was full.
      expect((await link.placeReplica(absentTombstone)).status).toBe('stored');
      expect(target.getStats()).toMatchObject({
        journal_entries: 2,
        retained_tombstones: 1,
        publication_storage_reserved_bytes: liveBytes + absentTombstoneBytes,
        publication_storage_available_bytes: 0,
        replica_storage_reserved_bytes: liveBytes + absentTombstoneBytes,
      });
      expect(await link.placeReplica(publication(0x45))).toMatchObject({
        status: 'rejected',
        reason: 'capacity-exhausted',
      });
    } finally {
      link.close();
      await link.closed;
      await target.stop();
    }
  });

  it('persists the first replica relay as the allocation owner across a forwarded update', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-owner`;
    const compactedDirectory = `${directory}-compacted`;
    temporaryDirectories.push(directory, compactedDirectory);
    const { keys, operation: first } = publicationWithKeys(0x46);
    const forwardedUpdate = createPublicationRecord({
      groupId: first.groupId,
      fingerprintEpoch: first.fingerprint.epoch,
      fingerprint: new Uint8Array(64).fill(0x47),
      itemType: first.itemType,
      createdAt: first.createdAt + 1,
      expiresAt: first.expiresAt,
      sequence: first.sequence + 1,
    }, keys);
    const another = publication(0x48);
    const forwardedBytes = publicationStorageReservationBytes(forwardedUpdate);
    const anotherBytes = publicationStorageReservationBytes(another);
    const quotaBytes = forwardedBytes + anotherBytes + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const perRelayQuotaBytes = Math.max(forwardedBytes, anotherBytes)
      + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const sourceA = generateIdentity();
    const sourceB = generateIdentity();
    const target = createTarget(port, directory, quotaBytes, perRelayQuotaBytes);
    await target.start(); port = target.getListeningPort()!;
    const firstLink = await connectSource(port, sourceA);
    const forwardingLink = await connectSource(port, sourceB);
    try {
      expect((await firstLink.placeReplica(first)).status).toBe('stored');
      expect((await forwardingLink.placeReplica(forwardedUpdate)).status).toBe('stored');
    } finally {
      firstLink.close();
      forwardingLink.close();
      await Promise.all([firstLink.closed, forwardingLink.closed]);
      await target.stop();
    }

    const publicationEntries = new RelayOperationLog(directory).load()
      .map(record => record.entry)
      .filter((entry): entry is Extract<typeof entry, { kind: 'publication' }> => (
        entry.kind === 'publication'
      ));
    const latest = publicationEntries.at(-1);
    expect(latest).toMatchObject({
      kind: 'publication',
      operation: forwardedUpdate,
      allocationOrigin: 'replica',
      allocationRelayId: sourceA.did,
    });
    if (!latest) throw new Error('Expected compactable publication entry');

    // Startup rewrites the superseded row while retaining A as the durable
    // allocation owner. The compacted journal must replay identically again.
    const restarted = createTarget(port, directory, quotaBytes, perRelayQuotaBytes);
    await restarted.start(); port = restarted.getListeningPort()!;
    try {
      expect(new RelayOperationLog(directory).load().map(record => record.entry)).toEqual([latest]);
      expect(restarted.getStats()).toMatchObject({
        journal_entries: 1,
        replica_storage_reserved_bytes: forwardedBytes,
        replica_storage_relays: 1,
      });
    } finally {
      await restarted.stop();
    }

    // A compactor may retain only the current operation. Its durable owner
    // must still be A, leaving B's per-relay budget available after restart.
    const compactedLog = new RelayOperationLog(compactedDirectory);
    compactedLog.load();
    compactedLog.append(latest);
    const compacted = createTarget(0, compactedDirectory, quotaBytes, perRelayQuotaBytes);
    await compacted.start(); port = compacted.getListeningPort()!;
    const retriedForwardingLink = await connectSource(port, sourceB);
    try {
      expect((await retriedForwardingLink.placeReplica(another)).status).toBe('stored');
      expect(compacted.getStats()).toMatchObject({
        replica_storage_relays: 2,
        replica_storage_reserved_bytes: forwardedBytes + anotherBytes,
      });
    } finally {
      retriedForwardingLink.close();
      await retriedForwardingLink.closed;
      await compacted.stop();
    }
  });

  it('refuses a quota that would overstate the configured available capacity', () => {
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-config`;
    temporaryDirectories.push(directory);
    expect(() => createRelayServer({
      port: 0,
      host: '127.0.0.1',
      persistDir: directory,
      publicationStorageQuotaBytes: 900_000,
      relayDiscovery: {
        endpoints: [`ws://127.0.0.1:0/`],
        reachability: 'direct',
        supportedGroups: ['public'],
        storage: { capacityBytes: 1_000_000, availableBytes: 100_000 },
      },
    })).toThrow('availability');
  });

  it('coarsens and rate-limits public capacity updates', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-descriptor`;
    temporaryDirectories.push(directory);
    const live = publication(0x49);
    const liveBytes = publicationStorageReservationBytes(live);
    expect(liveBytes).toBeLessThan(64 * 1024);
    // A nonzero bucket change waits for the one-minute refresh interval.
    const quotaBytes = liveBytes + (128 * 1024) - 1 + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const target = createTarget(port, directory, quotaBytes);
    const source = generateIdentity();
    await target.start(); port = target.getListeningPort()!;
    const before = target.getRelayDescriptor();
    const link = await connectSource(port, source);
    try {
      expect(before?.storage.availableBytes).toBe(128 * 1024);
      expect((await link.placeReplica(live)).status).toBe('stored');
      expect(target.getStats().publication_storage_available_bytes).toBe((128 * 1024) - 1);
      expect(target.getRelayDescriptor()).toEqual(before);
      expect(target.getRelayDescriptor((before?.issuedAt ?? 0) + 60_001)?.storage.availableBytes)
        .toBe(64 * 1024);
    } finally {
      link.close();
      await link.closed;
      await target.stop();
    }
  });

  it('immediately signs zero available capacity when the last public bucket is exhausted', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-full-descriptor`;
    temporaryDirectories.push(directory);
    const live = publication(0x4a);
    const liveBytes = publicationStorageReservationBytes(live);
    const quotaBytes = liveBytes + (64 * 1024) - 1 + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const target = createTarget(port, directory, quotaBytes);
    const source = generateIdentity();
    await target.start(); port = target.getListeningPort()!;
    const before = target.getRelayDescriptor()!;
    const link = await connectSource(port, source);
    try {
      expect(before.storage.availableBytes).toBe(64 * 1024);
      expect((await link.placeReplica(live)).status).toBe('stored');
      const full = target.getRelayDescriptor()!;
      expect(full.storage.availableBytes).toBe(0);
      expect(full.sequence).toBeGreaterThan(before.sequence);
      expect(verifyRelayDescriptorV1(full)).toBe(true);
      expect(target.getRelayDescriptor()).toEqual(full);
    } finally {
      link.close();
      await link.closed;
      await target.stop();
    }
  });

  it('rejects a full local write before it can journal an orphan placement intent', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-local`;
    temporaryDirectories.push(directory);
    const target = createRelayServer({
      port,
      host: '127.0.0.1',
      persistDir: directory,
      publicationStorageQuotaBytes: 1,
      relayDiscovery: {
        endpoints: [`ws://127.0.0.1:${port}/`],
        reachability: 'direct',
        supportedGroups: ['public'],
        storage: { capacityBytes: 1, availableBytes: 1 },
      },
      relayLinks: {
        targets: [createRelayContactHintV1('configured', `ws://127.0.0.1:${port + 100}/`)],
        maxConnections: 1,
        reconnectBaseMs: 50,
        reconnectMaxMs: 100,
      },
      relayLinkHeartbeatIntervalMs: 100,
      relayLinkHeartbeatTimeoutMs: 1_500,
    });
    await target.start(); port = target.getListeningPort()!;
    try {
      await expect(submitLocalPublication(port, publication(0x51))).resolves.toMatchObject({
        status: 'error',
        message: 'capacity-exhausted',
      });
      expect(target.getStats()).toMatchObject({
        journal_entries: 0,
        placement_intents: 0,
        publication_storage_reserved_bytes: 0,
      });
    } finally {
      await target.stop();
    }
  });

  it('rejects a publication before acknowledgement when the journal disk budget is full', async () => {
    let port = 0;
    const directory = `/tmp/resonance-journal-budget-${Date.now()}`;
    temporaryDirectories.push(directory);
    const target = createRelayServer({
      port, host: '127.0.0.1', persistDir: directory,
      maxJournalStorageBytes: 2_048,
    });
    await target.start(); port = target.getListeningPort()!;
    try {
      await expect(submitLocalPublication(port, publication(0x5a))).resolves.toMatchObject({
        status: 'error', message: 'capacity-exhausted',
      });
      expect(target.getStats()).toMatchObject({
        journal_entries: 0,
        journal_bytes: 0,
        journal_storage_quota_bytes: 2_048,
      });
    } finally {
      await target.stop();
    }
  });

  it('keeps journal headroom for a previously accepted publication withdrawal', async () => {
    let port = 0;
    const directory = `/tmp/resonance-journal-withdrawal-${Date.now()}`;
    temporaryDirectories.push(directory);
    const { keys, operation: first } = publicationWithKeys(0x5b);
    let target = createRelayServer({ port, host: '127.0.0.1', persistDir: directory });
    await target.start(); port = target.getListeningPort()!;
    expect((await submitLocalPublication(port, first)).status).toBe('ok');
    const firstJournalBytes = target.getStats().journal_bytes;
    await target.stop();

    target = createRelayServer({
      port, host: '127.0.0.1', persistDir: directory,
      maxJournalStorageBytes: 2 * (firstJournalBytes + 2_048),
    });
    await target.start(); port = target.getListeningPort()!;
    try {
      expect((await submitLocalPublication(port, publication(0x5c)))).toMatchObject({
        status: 'error', message: 'capacity-exhausted',
      });
      const tombstone = createPublicationTombstone(
        first, 'withdrawn', keys.signingKeyPair, Date.now(),
      );
      expect((await submitLocalPublication(port, tombstone)).status).toBe('ok');
      expect(target.getStats().retained_tombstones).toBe(1);
    } finally {
      await target.stop();
    }
  });

  it('records new local allocations without consuming an inbound relay budget', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-local-owner`;
    temporaryDirectories.push(directory);
    const local = publication(0x52);
    const quotaBytes = publicationStorageReservationBytes(local)
      + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    let target = createTarget(port, directory, quotaBytes, 1);
    await target.start(); port = target.getListeningPort()!;
    const relayId = target.getRelayDescriptor()?.relayId;
    expect(relayId).toBeDefined();
    try {
      await expect(submitLocalPublication(port, local)).resolves.toMatchObject({ status: 'ok' });
      expect(target.getStats()).toMatchObject({
        publication_storage_reserved_bytes: publicationStorageAllocatableBytes(quotaBytes),
        replica_storage_reserved_bytes: 0,
        replica_storage_relays: 0,
        legacy_unattributed_storage_reserved_bytes: 0,
      });
      expect(new RelayOperationLog(directory).load()[0]?.entry).toMatchObject({
        kind: 'publication',
        operation: local,
        allocationOrigin: 'local',
        allocationRelayId: relayId,
      });
    } finally {
      await target.stop();
    }

    // A recovered relay can lose and recreate its infrastructure identity.
    // The durable local tag must keep its existing state out of the inbound
    // per-relay budget even after that identity changes.
    rmSync(join(directory, RELAY_IDENTITY_FILENAME), { force: true });
    target = createTarget(port, directory, quotaBytes, 1);
    await target.start(); port = target.getListeningPort()!;
    try {
      expect(target.getRelayDescriptor()?.relayId).not.toBe(relayId);
      expect(target.getStats()).toMatchObject({
        replica_storage_reserved_bytes: 0,
        replica_storage_relays: 0,
        legacy_unattributed_storage_reserved_bytes: 0,
      });
    } finally {
      await target.stop();
    }
  });

  it('conservatively caps and preserves unmarked legacy allocations', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-legacy`;
    const compactedDirectory = `${directory}-compacted`;
    temporaryDirectories.push(directory, compactedDirectory);
    const { keys, operation: first } = publicationWithKeys(0x53);
    const forwardedUpdate = createPublicationRecord({
      groupId: first.groupId,
      fingerprintEpoch: first.fingerprint.epoch,
      fingerprint: new Uint8Array(64).fill(0x54),
      itemType: first.itemType,
      createdAt: first.createdAt + 1,
      expiresAt: first.expiresAt,
      sequence: 1_000_000_000,
    }, keys);
    const compatibleUpdate = createPublicationRecord({
      groupId: first.groupId,
      fingerprintEpoch: first.fingerprint.epoch,
      fingerprint: new Uint8Array(64).fill(0x55),
      itemType: first.itemType,
      createdAt: first.createdAt + 1,
      expiresAt: first.expiresAt,
      sequence: first.sequence + 1,
    }, keys);
    const firstBytes = publicationStorageReservationBytes(first);
    const forwardedBytes = publicationStorageReservationBytes(forwardedUpdate);
    const compatibleBytes = publicationStorageReservationBytes(compatibleUpdate);
    const tombstone = createPublicationTombstone(
      compatibleUpdate,
      'withdrawn',
      keys.signingKeyPair,
      Date.now(),
    );
    const tombstoneBytes = publicationStorageReservationBytes(tombstone, compatibleUpdate);
    expect(forwardedBytes).toBeGreaterThan(firstBytes);
    expect(compatibleBytes).toBeLessThanOrEqual(firstBytes);

    // This is a valid pre-v0.3 journal row: its source was never persisted.
    const legacyLog = new RelayOperationLog(directory);
    legacyLog.load();
    legacyLog.append({ kind: 'publication', operation: first });

    const quotaBytes = forwardedBytes + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const perRelayQuotaBytes = firstBytes + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES;
    const source = generateIdentity();
    let target = createTarget(port, directory, quotaBytes, perRelayQuotaBytes);
    await target.start(); port = target.getListeningPort()!;
    const link = await connectSource(port, source);
    let compactableUpdate: RelayPublicationOperationLogEntry | undefined;
    try {
      expect(target.getStats()).toMatchObject({
        legacy_unattributed_storage_reserved_bytes: firstBytes,
        replica_storage_reserved_bytes: 0,
        replica_storage_relays: 0,
      });

      // A later carrier cannot grow the historical allocation past the
      // conservative legacy bucket's cap.
      expect(await link.placeReplica(forwardedUpdate)).toMatchObject({
        status: 'rejected',
        reason: 'capacity-exhausted',
      });
      expect((await link.placeReplica(compatibleUpdate)).status).toBe('stored');
      const afterUpdate = new RelayOperationLog(directory).load()
        .map(record => record.entry)
        .filter((entry): entry is Extract<typeof entry, { kind: 'publication' }> => (
          entry.kind === 'publication'
        ));
      compactableUpdate = afterUpdate.at(-1);
      expect(compactableUpdate).toEqual({
        kind: 'publication',
        operation: compatibleUpdate,
        allocationOrigin: 'legacy',
      });

      // New journal rows explicitly preserve legacy provenance. A compacted
      // tombstone must still retain this last live state for accounting.
      expect((await link.placeReplica(tombstone)).status).toBe('stored');
      const publications = new RelayOperationLog(directory).load()
        .map(record => record.entry)
        .filter((entry): entry is Extract<typeof entry, { kind: 'publication' }> => (
          entry.kind === 'publication'
        ));
      expect(publications.at(-1)).toEqual({
        kind: 'publication',
        operation: tombstone,
        allocationOrigin: 'legacy',
      });
      expect(target.getStats()).toMatchObject({
        legacy_unattributed_storage_reserved_bytes: tombstoneBytes,
        replica_storage_reserved_bytes: 0,
        replica_storage_relays: 0,
      });
    } finally {
      link.close();
      await link.closed;
      await target.stop();
    }

    target = createTarget(port, directory, quotaBytes, perRelayQuotaBytes);
    await target.start(); port = target.getListeningPort()!;
    try {
      expect(new RelayOperationLog(directory).load().map(record => record.entry)).toEqual([
        { kind: 'publication', operation: compatibleUpdate, allocationOrigin: 'legacy' },
        { kind: 'publication', operation: tombstone, allocationOrigin: 'legacy' },
      ]);
      expect(target.getStats()).toMatchObject({
        journal_entries: 2,
        retained_tombstones: 1,
        legacy_unattributed_storage_reserved_bytes: tombstoneBytes,
        replica_storage_reserved_bytes: 0,
        replica_storage_relays: 0,
      });
    } finally {
      await target.stop();
    }

    // Replay the rewritten file itself, then verify a stale live copy cannot
    // revive the withdrawal after both the first row and its history are gone.
    target = createTarget(port, directory, quotaBytes, perRelayQuotaBytes);
    await target.start(); port = target.getListeningPort()!;
    const staleLink = await connectSource(port, source);
    try {
      expect(target.getStats()).toMatchObject({
        journal_entries: 2,
        retained_tombstones: 1,
        legacy_unattributed_storage_reserved_bytes: tombstoneBytes,
      });
      expect(await staleLink.placeReplica(first)).toMatchObject({
        status: 'rejected', reason: 'terminal',
      });
    } finally {
      staleLink.close();
      await staleLink.closed;
      await target.stop();
    }

    if (!compactableUpdate) throw new Error('Expected compactable legacy update');
    const compactedLog = new RelayOperationLog(compactedDirectory);
    compactedLog.load();
    compactedLog.append(compactableUpdate);
    const compacted = createTarget(0, compactedDirectory, quotaBytes, perRelayQuotaBytes);
    await compacted.start(); port = compacted.getListeningPort()!;
    try {
      expect(compacted.getStats()).toMatchObject({
        legacy_unattributed_storage_reserved_bytes: compatibleBytes,
        replica_storage_reserved_bytes: 0,
        replica_storage_relays: 0,
      });
    } finally {
      await compacted.stop();
    }
  });

  it('does not expose exact allocation statistics without an administrator key', async () => {
    let port = 0;
    const directory = `/tmp/resonance-replica-storage-${Date.now()}-private-stats`;
    temporaryDirectories.push(directory);
    const target = createTarget(port, directory, 1_000_000);
    await target.start(); port = target.getListeningPort()!;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/stats`);
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual({ error: 'stats_disabled' });
    } finally {
      await target.stop();
    }
  });
});

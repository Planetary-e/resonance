import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import {
  createPublicationOperationFrame, createPublicationRecord, createPublicationTombstone,
  createRelayContactHintV1, createRelayDescriptorV1, generateIdentity, generatePublicationKeyMaterial,
  RELAY_REPLICA_PUT_FRAME_TYPE, serializePublicationOperationFrame, type PublicationOperation,
} from '@resonance/core';
import { loadOrCreateRelayIdentity } from '../relay-identity-store.js';
import { connectRelayLinkV1 } from '../relay-link-client.js';
import { createRelayServer, type RelayConfig, type RelayServer } from '../server.js';

const servers: RelayServer[] = [];
const directories: string[] = [];
const storage = { capacityBytes: 1_000_000, availableBytes: 800_000 };

function directory() {
  const path = mkdtempSync(join(tmpdir(), 'replica-group-'));
  directories.push(path);
  return path;
}

async function start(supportedGroups: string[], options: Partial<RelayConfig> = {}) {
  const server = createRelayServer({
    port: 0, host: '127.0.0.1', persistDir: options.persistDir ?? directory(),
    replicaRepairIntervalMs: 200,
    relayDiscovery: {
      endpoints: ['ws://127.0.0.1:0/'], reachability: 'direct',
      supportedGroups, storage, descriptorLifetimeMs: 60_000,
    },
    ...options,
  });
  await server.start();
  servers.push(server);
  return server;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map(server => server.stop({ graceful: false })));
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function contact(server: RelayServer) {
  const { endpoints, relayId } = server.getRelayDescriptor()!;
  return createRelayContactHintV1('configured', endpoints[0], relayId);
}

async function submit(controller: RelayServer, operation: PublicationOperation) {
  const socket = new WebSocket(contact(controller).endpoint);
  try {
    await once(socket, 'open');
    socket.send(serializePublicationOperationFrame(createPublicationOperationFrame(operation)));
    const [data] = await once(socket, 'message');
    expect(JSON.parse(data.toString()).payload.status).toBe('ok');
  } finally {
    socket.close();
  }
}

function revisions() {
  const keys = generatePublicationKeyMaterial();
  const createdAt = Date.now();
  const record = (groupId: string, sequence: number) => createPublicationRecord({
    groupId, sequence, createdAt, expiresAt: createdAt + 120_000, itemType: 'offer',
    fingerprintEpoch: 'test', fingerprint: new Uint8Array(64).fill(42 + sequence),
  }, keys);
  return { initial: record('public', 0), update: record('team', 1), keys };
}

it('keeps an updated fingerprint off public-only direct and reverse links while preserving withdrawal', async () => {
  const direct = await start(['public']);
  const both = await start(['public', 'team']);
  const persistDir = directory();
  const reverseId = loadOrCreateRelayIdentity(persistDir).did;
  const controller = await start(['public', 'team'], {
    relayLinks: { targets: [contact(direct), contact(both)] },
    inboundReplicaTargetIds: [reverseId],
  });
  await start(['public'], { persistDir, relayLinks: { targets: [contact(controller)] } });
  const { initial, update, keys } = revisions();
  const status = () => controller.getReplicaPlacementStatus(initial.publicationId);
  await submit(controller, initial);
  await vi.waitFor(() => expect(status()?.confirmedReplicaCount).toBe(3), { timeout: 10_000 });

  // Count actual outgoing puts, including ones a recipient would reject before journaling.
  const sent = vi.spyOn(WebSocket.prototype, 'send');
  await submit(controller, update);
  await vi.waitFor(() => expect(status()?.confirmedRelayIds).toEqual([both.getRelayDescriptor()!.relayId]), { timeout: 10_000 });
  const puts = sent.mock.calls.filter(([raw]) => typeof raw === 'string'
    && raw.includes(RELAY_REPLICA_PUT_FRAME_TYPE) && JSON.parse(raw).request.operation.signature === update.signature);
  expect(puts).toHaveLength(1);
  expect(status()?.reconciliationRequired).toBe(false);
  expect(status()?.pendingRelayIds).toEqual([direct.getRelayDescriptor()!.relayId, reverseId].sort());

  await submit(controller, createPublicationTombstone(update, 'withdrawn', keys.signingKeyPair, Date.now()));
  await vi.waitFor(() => expect(status()?.confirmedReplicaCount).toBe(3), { timeout: 10_000 });
}, 35_000);

it('does not disclose a newer group through a signed stale rejection', async () => {
  const target = await start(['public', 'team']);
  const { initial, update } = revisions();
  await submit(target, update);
  const identity = generateIdentity();
  const issuedAt = Date.now();
  const descriptor = createRelayDescriptorV1({
    sequence: 1, endpoints: [], reachability: 'outbound-only', storage, supportedGroups: ['public'],
    capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true,
      forwardsQueries: false, replicaExchange: true },
    issuedAt, expiresAt: issuedAt + 60_000,
  }, identity);
  const link = await connectRelayLinkV1(contact(target), descriptor, identity);
  try {
    const rejection = await link.placeReplica(initial);
    expect(rejection.reason).toBe('stale');
    const result = await link.reconcileReplica(rejection);
    expect(result.status).toBe('missing');
    expect(result.operation).toBeNull();
  } finally {
    link.close();
    await link.closed;
  }
}, 15_000);

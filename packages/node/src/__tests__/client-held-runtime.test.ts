import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLeasedIndexV1,
  createPairwiseChannelId,
  deriveSharedSecret,
  generateIdentity,
  generateRelationshipKeyMaterial,
  type Identity,
  type LeasedIndexKeyMaterialV1,
  type LeasedIndexV1,
} from '@resonance/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeasedIndexStore } from '@resonance/relay';
import {
  ClientHeldRuntime,
  CLIENT_HELD_MIN_REFRESH_INTERVAL_MS,
  type ClientHeldRuntimeOptions,
  type ClientHeldScheduler,
} from '../client-held-runtime.js';
import { deriveClientHeldRegistryKey } from '../config.js';
import { LeasedIndexLocalStore } from '../leased-index-store.js';
import type { AdmissionCapabilityRequestContextV2 } from '../relay-client.js';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';

const NOW = 1_800_000_000_000;
const DAY = CLIENT_HELD_MIN_REFRESH_INTERVAL_MS;
const directories: string[] = [];
const runtimes: ClientHeldRuntime[] = [];

afterEach(async () => {
  await Promise.allSettled(runtimes.splice(0).map(runtime => runtime.stop()));
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function directory(name: string): string {
  const value = mkdtempSync(join(tmpdir(), `resonance-client-held-runtime-${name}-`));
  directories.push(value);
  return value;
}

function wallet() {
  return {
    provider: () => Object.assign((_context: AdmissionCapabilityRequestContextV2) => structuredClone(TEST_ADMISSION), {
      assertMaintenanceDestination: () => undefined,
    }),
  };
}

async function start(
  root: string,
  identity: Identity,
  network: MemoryClientHeldNetwork,
  options: Partial<ClientHeldRuntimeOptions> = {},
): Promise<ClientHeldRuntime> {
  const runtime = await ClientHeldRuntime.start({
    directory: root,
    identity,
    admissionWallet: wallet(),
    now: network.now,
    transportFactory: network.transportFactory,
    autoSchedule: false,
    ...options,
  });
  runtimes.push(runtime);
  return runtime;
}

function publicationInput(network: MemoryClientHeldNetwork, createdAt = NOW) {
  return {
    originalBytes: new TextEncoder().encode('runtime exact original'),
    groupId: 'public',
    itemType: 'need' as const,
    derivationId: 'runtime-test-derivation-v1',
    fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(7),
    selectedRelays: network.destinations,
    createdAt,
    expiresAt: createdAt + 7 * DAY,
  };
}

function currentIndex(network: MemoryClientHeldNetwork, publicationId: string): LeasedIndexV1 {
  const index = network.leased[0].currentByPublication(publicationId);
  if (!index) throw new Error('Expected live index');
  return index;
}

function localKeys(identity: Identity, root: string, publicationId: string): {
  store: LeasedIndexLocalStore;
  keys: LeasedIndexKeyMaterialV1;
} {
  const rootKey = deriveClientHeldRegistryKey(identity);
  const domain = new TextEncoder().encode(`resonance:client-held-publication:v1\0${publicationId}`);
  const input = new Uint8Array(rootKey.length + domain.length);
  input.set(rootKey);
  input.set(domain, rootKey.length);
  const encryptionKey = createHash('sha512').update(input).digest().subarray(0, 32);
  const store = LeasedIndexLocalStore.open({
    path: join(root, 'publications', `${publicationId}.json`),
    encryptionKey,
  });
  const state = store.read();
  return {
    store,
    keys: {
      publicationId: state.publicationId,
      clientLeaseId: state.clientLeaseId,
      mailboxId: state.mailboxId,
      signingKeyPair: {
        publicKey: decode(state.signingPublicKey),
        secretKey: decode(state.signingSecretKey),
      },
      mailboxKeyPair: {
        publicKey: decode(state.mailboxPublicKey),
        secretKey: decode(state.mailboxSecretKey),
      },
    },
  };
}

function decode(value: string): Uint8Array {
  return Uint8Array.from(Buffer.from(value, 'base64url'));
}

class ManualScheduler implements ClientHeldScheduler {
  readonly delays: number[] = [];
  private callback?: () => void;
  setTimeout(callback: () => void, delayMs: number): unknown {
    this.delays.push(delayMs);
    this.callback = callback;
    return callback;
  }
  clearTimeout(): void { this.callback = undefined; }
  fire(): void {
    const callback = this.callback;
    this.callback = undefined;
    callback?.();
  }
}

describe('ClientHeldRuntime durable lease orchestration', () => {
  it('recovers ready, waiting, conflict, and withdrawn writer states without caller-held IDs', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-states'), () => now);
    const identity = generateIdentity();
    const root = directory('states');
    const runtime = await start(root, identity, network);
    const ready = await runtime.publish(publicationInput(network));
    expect(ready.state).toBe('ready');
    await runtime.stop();
    runtimes.splice(runtimes.indexOf(runtime), 1);

    const restarted = await start(root, identity, network);
    expect(restarted.listPublications()).toHaveLength(1);
    expect(restarted.listPublications()[0].state).toBe('ready');
    await restarted.stop();
    runtimes.splice(runtimes.indexOf(restarted), 1);

    const local = localKeys(identity, root, ready.publicationId);
    const initial = currentIndex(network, ready.publicationId);
    const conflicting = createLeasedIndexV1({
      groupId: initial.groupId,
      itemType: initial.itemType,
      derivationId: initial.derivationId,
      fingerprintEpoch: initial.fingerprint.epoch,
      fingerprint: decode(initial.fingerprint.value),
      originalCommitment: initial.original.commitment,
      leaseSequence: initial.leaseSequence,
      semanticRevision: initial.semanticRevision,
      createdAt: initial.createdAt + 1,
      expiresAt: initial.expiresAt,
    }, local.keys);
    local.store.close();
    now += 1;
    network.leased[0] = new LeasedIndexStore();
    expect(network.leased[0].apply(JSON.stringify(conflicting), now).status).toBe('accepted');
    const conflictRuntime = await start(root, identity, network);
    expect(conflictRuntime.listPublications()[0].state).toBe('conflict');
    await conflictRuntime.stop();
    runtimes.splice(runtimes.indexOf(conflictRuntime), 1);

    const conflictRestart = await start(root, identity, network);
    expect(conflictRestart.listPublications()[0].state).toBe('conflict');
    await conflictRestart.stop();
    runtimes.splice(runtimes.indexOf(conflictRestart), 1);

    const waitingIdentity = generateIdentity();
    const waitingRoot = directory('waiting');
    network.failSubmits = true;
    const waitingRuntime = await start(waitingRoot, waitingIdentity, network);
    const waiting = await waitingRuntime.publish(publicationInput(network));
    expect(waiting.state).toBe('waiting');
    await waitingRuntime.stop();
    runtimes.splice(runtimes.indexOf(waitingRuntime), 1);
    const waitingRestart = await start(waitingRoot, waitingIdentity, network);
    expect(waitingRestart.listPublications()[0].state).toBe('waiting');
    network.failSubmits = false;
    expect((await waitingRestart.runOnce()).publications[0].state).toBe('ready');

    const withdrawn = await waitingRestart.withdraw(waiting.publicationId);
    expect(withdrawn.state).toBe('withdrawn');
    await waitingRestart.stop();
    runtimes.splice(runtimes.indexOf(waitingRestart), 1);
    const withdrawnRestart = await start(waitingRoot, waitingIdentity, network);
    expect(withdrawnRestart.listPublications()[0].state).toBe('withdrawn');
  });

  it('renews only after 24 hours, schedules the next run, and preserves the seven-day bound', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-renewal'), () => now);
    const scheduler = new ManualScheduler();
    const runtime = await start(directory('renewal'), generateIdentity(), network, {
      autoSchedule: true,
      scheduler,
      random: () => 0,
    });
    const published = await runtime.publish(publicationInput(network));
    expect(currentIndex(network, published.publicationId).leaseSequence).toBe(0);
    expect(scheduler.delays.at(-1)).toBe(DAY);

    now += DAY - 1;
    await runtime.runOnce();
    expect(currentIndex(network, published.publicationId).leaseSequence).toBe(0);
    now += 1;
    scheduler.fire();
    await vi.waitFor(() => expect(currentIndex(network, published.publicationId).leaseSequence).toBe(1));
    const renewed = currentIndex(network, published.publicationId);
    expect(renewed.leaseSequence).toBe(1);
    expect(renewed.createdAt).toBe(now);
    expect(renewed.expiresAt).toBe(now + 7 * DAY);
    expect(scheduler.delays.at(-1)).toBe(DAY);
  });

  it('rearms automatic retries after a failed timer run and recovers when discovery lifts', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-retry-timer'), () => now);
    const scheduler = new ManualScheduler();
    network.failSubmits = true;
    const runtime = await start(directory('retry-timer'), generateIdentity(), network, {
      autoSchedule: true,
      scheduler,
      random: () => 0,
    });
    await runtime.publish(publicationInput(network));
    const initialCalls = network.lookupCalls;
    now += scheduler.delays.at(-1)!;
    scheduler.fire();
    await vi.waitFor(() => expect(network.lookupCalls).toBeGreaterThan(initialCalls));
    expect(scheduler.delays.length).toBeGreaterThan(1);
    const failedCalls = network.lookupCalls;
    const schedules = scheduler.delays.length;
    scheduler.fire();
    await vi.waitFor(() => expect(scheduler.delays.length).toBeGreaterThan(schedules));
    expect(network.lookupCalls).toBe(failedCalls);
    network.failSubmits = false;
    now += scheduler.delays.at(-1)!;
    scheduler.fire();
    await vi.waitFor(() => expect(currentIndex(network, runtime.listPublications()[0].publicationId).leaseSequence).toBe(0));
    await vi.waitFor(() => expect(runtime.listPublications()[0].state).toBe('ready'));
  });

  it('persists a pending original before destination discovery and recovers after rebind', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-durable-publish'), () => now);
    const runtime = await start(directory('durable-publish'), generateIdentity(), network);
    const published = await runtime.publish({ ...publicationInput(network), selectedRelays: [] });
    expect(published.state).toBe('waiting');
    expect(network.submitCalls).toBe(0);
    expect(new TextDecoder().decode(runtime.original(published.publicationId, 0))).toBe('runtime exact original');
    await runtime.rebind(network.destinations);
    expect((await runtime.runOnce()).publications[0].state).toBe('ready');
  });

  it('keeps runOnce single-flight', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-flight'), () => now);
    const runtime = await start(directory('flight'), generateIdentity(), network);
    await runtime.publish(publicationInput(network));
    const before = network.lookupCalls;
    const first = runtime.runOnce();
    const second = runtime.runOnce();
    expect(second).toBe(first);
    await first;
    expect(network.lookupCalls - before).toBe(network.destinations.length);
  });

  it('preserves a ready writer through total lookup outage and skips healthy timer reconciliation', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-lookup-outage'), () => now);
    const scheduler = new ManualScheduler();
    const runtime = await start(directory('lookup-outage'), generateIdentity(), network, {
      autoSchedule: true,
      scheduler,
      random: () => 0,
    });
    const published = await runtime.publish(publicationInput(network));
    const submissions = network.submitCalls;
    network.failLookups = true;
    const outage = await runtime.runOnce();
    expect(outage.publications[0].state).toBe('ready');
    expect(outage.publications[0].errors).toHaveLength(network.destinations.length);
    expect(network.submitCalls).toBe(submissions);

    network.failLookups = false;
    expect((await runtime.runOnce()).publications[0].errors).toEqual([]);
    const lookups = network.lookupCalls;
    const schedules = scheduler.delays.length;
    scheduler.fire();
    await vi.waitFor(() => expect(scheduler.delays.length).toBeGreaterThan(schedules));
    expect(network.lookupCalls).toBe(lookups);
    expect(runtime.listPublications()[0].publicationId).toBe(published.publicationId);
  });

  it('defers an exact pending write until lookup evidence is available', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-pending-lookup-outage'), () => now);
    const runtime = await start(directory('pending-lookup-outage'), generateIdentity(), network);
    network.failLookups = true;
    const pending = await runtime.publish(publicationInput(network));
    expect(pending.state).toBe('waiting');
    expect(pending.pending).toBe(true);
    expect(network.submitCalls).toBe(0);

    network.failLookups = false;
    const recovered = await runtime.runOnce();
    expect(recovered.publications[0].state).toBe('ready');
    expect(recovered.publications[0].pending).toBe(false);
    expect(network.submitCalls).toBe(network.destinations.length);
  });

  it('preserves the bounded multi-relay union beyond ten serialized operations for local ranking', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-search-union'), () => now, 5);
    const runtime = await start(directory('search-union'), generateIdentity(), network);
    const publicationIds: string[] = [];
    for (let index = 0; index < 15; index++) {
      const published = await runtime.publish({
        ...publicationInput(network),
        selectedRelays: [network.destinations[index % network.destinations.length]],
        originalBytes: new TextEncoder().encode(`candidate ${index}`),
        derivationId: `candidate-${index}`,
      });
      publicationIds.push(published.publicationId);
    }
    const results = await runtime.search({
      groupId: 'public', itemType: 'offer', fingerprintEpoch: 'epoch-1',
      fingerprint: new Uint8Array(64).fill(7), limit: 10, destinations: network.destinations,
    });
    expect(results).toHaveLength(15);
    expect(new Set(results.map(operation => operation.publicationId))).toEqual(new Set(publicationIds));
  });
});

describe('ClientHeldRuntime offline orchestration', () => {
  it('records three distinct selected receipts, receives before ACK, and drains sender ACKs', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-offline'), () => now);
    const owner = await start(directory('owner-offline'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    const senderRoot = directory('sender-offline');
    const senderIdentity = generateIdentity();
    const sender = await start(senderRoot, senderIdentity, network);
    const request = await sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations,
      payload: 'offline private payload',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + 6 * DAY,
    });
    expect(request.state).toBe('queued');
    expect(request.generations[0].receiptCount).toBe(3);

    await owner.runOnce();
    expect(owner.listOfflineInbox().map(item => item.requestId)).toEqual([request.requestId]);
    expect(owner.listOfflineRequests()).toEqual([]);
    const drained = await sender.runOnce();
    expect(drained.offlineRequests[0].state).toBe('acknowledged');
    expect(drained.offlineRequests[0].generations[0].acknowledged).toBe(true);

    await sender.stop();
    runtimes.splice(runtimes.indexOf(sender), 1);
    const restarted = await start(senderRoot, senderIdentity, network);
    expect(restarted.listOfflineRequests()).toHaveLength(1);
    expect(restarted.listOfflineRequests()[0].requestId).toBe(request.requestId);
    expect(restarted.listOfflineRequests()[0].state).toBe('acknowledged');
  });

  it('retries identical deposit bytes and reservations after an unknown outcome without another reservation', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-retry'), () => now, 1);
    const owner = await start(directory('owner-retry'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    let reservations = 0;
    const sender = await start(directory('sender-retry'), generateIdentity(), network, {
      admissionWallet: {
        provider: () => (context: AdmissionCapabilityRequestContextV2) => {
          if (context.action === 'mailbox-deposit') reservations++;
          return structuredClone(TEST_ADMISSION);
        },
      },
    });
    network.failNextDepositAfterCommit = true;
    const attempting = sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations,
      payload: 'exact retry payload',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + DAY,
    });
    await expect(attempting).rejects.toThrow('outcome-unknown');
    expect(sender.listOfflineRequests()[0].state).toBe('outcome-unknown');
    await sender.runOnce();
    expect(network.deposits).toHaveLength(2);
    expect(network.deposits[1].bytes).toBe(network.deposits[0].bytes);
    expect(network.deposits[1].reservation).toEqual(network.deposits[0].reservation);
    expect(reservations).toBe(1);
    expect(sender.listOfflineRequests()[0].state).toBe('stored');
  });

  it('fetches and records old-generation ACKs before redeposit and enforces drain backpressure', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-generations'), () => now);
    const owner = await start(directory('owner-generations'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    const sender = await start(directory('sender-generations'), generateIdentity(), network);
    const request = await sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations,
      payload: 'generation drain payload',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + 6 * DAY,
    });
    await owner.runOnce();
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);

    now += DAY;
    await owner.runOnce();
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].generations).toHaveLength(2);
    network.failFetches = true;
    network.failAckFetches = true;
    now += DAY;
    await owner.runOnce();
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].generations).toHaveLength(3);
    now += DAY;
    await owner.runOnce();
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].generations.map(generation => generation.acknowledged)).toEqual([true, false, false]);
    expect(sender.listOfflineRequests()[0].state).toBe('drain_required');
    expect(sender.listOfflineRequests()[0].generations).toHaveLength(3);

    network.failFetches = false;
    network.failAckFetches = false;
    await owner.runOnce();
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].generations.some(generation => generation.acknowledged)).toBe(true);
    expect(sender.listOfflineRequests()[0].generations.length).toBeGreaterThanOrEqual(3);
    expect(request.requestId).toBe(sender.listOfflineRequests()[0].requestId);
  });

  it('submits recipient ACKs to the original deposit relay after rebind and permits redeposit', async () => {
    let now = NOW;
    const first = new MemoryClientHeldNetwork(directory('network-ack-rebind-a'), () => now, 1);
    const second = new MemoryClientHeldNetwork(directory('network-ack-rebind-b'), () => now, 1);
    const factory = (destination: import('../client-held-runtime.js').ClientHeldRelayDestination) => (
      first.destinations.some(candidate => candidate.relayId === destination.relayId)
        ? first.transportFactory(destination, wallet().provider())
        : second.transportFactory(destination, wallet().provider())
    );
    const owner = await start(directory('owner-ack-rebind'), generateIdentity(), first, { transportFactory: factory });
    const published = await owner.publish(publicationInput(first));
    const sender = await start(directory('sender-ack-rebind'), generateIdentity(), first);
    await sender.requestOfflineDiscovery({
      index: currentIndex(first, published.publicationId),
      destinations: first.destinations,
      payload: 'rebind ACK route',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + 6 * DAY,
    });
    first.failAcks = true;
    await owner.runOnce();
    await owner.rebind(second.destinations);
    first.failAcks = false;
    await owner.runOnce();
    const drained = await sender.runOnce();
    expect(drained.offlineRequests[0].state).toBe('acknowledged');
    await owner.rebind(first.destinations);
    now += DAY;
    await owner.runOnce();
    expect(currentIndex(first, published.publicationId).leaseSequence).toBe(1);
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].generations).toHaveLength(2);
  });

  it('fails over a pending recipient ACK from relay A to relay B after rebind', async () => {
    const now = NOW;
    const first = new MemoryClientHeldNetwork(directory('network-ack-failover-a'), () => now, 1);
    const second = new MemoryClientHeldNetwork(directory('network-ack-failover-b'), () => now, 1);
    second.destinations[0].relayUrl = 'ws://127.0.0.1:20001/';
    const destinations = [...first.destinations, ...second.destinations];
    const factory = (destination: import('../client-held-runtime.js').ClientHeldRelayDestination) => (
      first.destinations.some(candidate => candidate.relayId === destination.relayId)
        ? first.transportFactory(destination, wallet().provider())
        : second.transportFactory(destination, wallet().provider())
    );
    const owner = await start(directory('owner-ack-failover'), generateIdentity(), first, { transportFactory: factory });
    const published = await owner.publish({ ...publicationInput(first), selectedRelays: destinations });
    const sender = await start(directory('sender-ack-failover'), generateIdentity(), first, { transportFactory: factory });
    await sender.requestOfflineDiscovery({
      index: currentIndex(first, published.publicationId),
      destinations,
      payload: 'two-relay ACK failover',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + 6 * DAY,
    });
    first.failAcks = true;
    second.failAcks = true;
    await owner.runOnce();
    await owner.rebind(second.destinations);
    second.failAcks = false;
    await owner.runOnce();

    const drained = await sender.runOnce();
    expect(drained.offlineRequests[0].state).toBe('acknowledged');
    expect(second.mailboxes[0].fetch(currentIndex(first, published.publicationId).mailbox.id, now)).toEqual([]);
    expect(first.mailboxes[0].fetch(currentIndex(first, published.publicationId).mailbox.id, now)).toHaveLength(1);
  });

  it('retains every original ACK source across process restart', async () => {
    const now = NOW;
    const first = new MemoryClientHeldNetwork(directory('network-ack-restart-a'), () => now, 1);
    const second = new MemoryClientHeldNetwork(directory('network-ack-restart-b'), () => now, 1);
    second.destinations[0].relayUrl = 'ws://127.0.0.1:20001/';
    const destinations = [...first.destinations, ...second.destinations];
    const factory = (destination: import('../client-held-runtime.js').ClientHeldRelayDestination) => (
      first.destinations.some(candidate => candidate.relayId === destination.relayId)
        ? first.transportFactory(destination, wallet().provider())
        : second.transportFactory(destination, wallet().provider())
    );
    const ownerIdentity = generateIdentity();
    const ownerRoot = directory('owner-ack-restart');
    const owner = await start(ownerRoot, ownerIdentity, first, { transportFactory: factory });
    const published = await owner.publish({ ...publicationInput(first), selectedRelays: destinations });
    const sender = await start(directory('sender-ack-restart'), generateIdentity(), first, { transportFactory: factory });
    await sender.requestOfflineDiscovery({
      index: currentIndex(first, published.publicationId),
      destinations,
      payload: 'restart ACK routes',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + 6 * DAY,
    });
    first.failAcks = true;
    second.failAcks = true;
    await owner.runOnce();
    await owner.stop();
    runtimes.splice(runtimes.indexOf(owner), 1);

    second.failAcks = false;
    await start(ownerRoot, ownerIdentity, second, { transportFactory: factory });
    const drained = await sender.runOnce();
    expect(drained.offlineRequests[0].state).toBe('acknowledged');
    expect(second.mailboxes[0].fetch(currentIndex(first, published.publicationId).mailbox.id, now)).toEqual([]);
    expect(first.mailboxes[0].fetch(currentIndex(first, published.publicationId).mailbox.id, now)).toHaveLength(1);
  });
});

describe('ClientHeldRuntime content and lifecycle', () => {
  it('requires explicit grant or denial and acknowledges content only after local commit', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-content'), () => now);
    const owner = await start(directory('owner-content'), generateIdentity(), network);
    const requesterRoot = directory('requester-content');
    const requesterIdentity = generateIdentity();
    const requester = await start(requesterRoot, requesterIdentity, network);
    const ownerPublication = await owner.publish(publicationInput(network));
    const requesterPublication = await requester.publish({
      ...publicationInput(network),
      originalBytes: new TextEncoder().encode('requester original'),
      itemType: 'offer',
    });
    const ownerRelationship = generateRelationshipKeyMaterial();
    const requesterRelationship = generateRelationshipKeyMaterial();
    const channelId = createPairwiseChannelId(
      `match_${'M'.repeat(43)}`,
      ownerRelationship.relationshipId,
      requesterRelationship.relationshipId,
    );
    const sharedOwner = deriveSharedSecret(ownerRelationship.channelKeyPair.secretKey, requesterRelationship.channelKeyPair.publicKey);
    const sharedRequester = deriveSharedSecret(requesterRelationship.channelKeyPair.secretKey, ownerRelationship.channelKeyPair.publicKey);
    await owner.registerContentChannel({
      channelId,
      localPublicationId: ownerPublication.publicationId,
      partnerPublicationId: requesterPublication.publicationId,
      localRelationshipKeys: ownerRelationship,
      partnerRelationshipId: requesterRelationship.relationshipId,
      partnerRelationshipKey: Buffer.from(requesterRelationship.signingKeyPair.publicKey).toString('base64'),
      sharedKey: sharedOwner,
    });
    await requester.registerContentChannel({
      channelId,
      localPublicationId: requesterPublication.publicationId,
      partnerPublicationId: ownerPublication.publicationId,
      localRelationshipKeys: requesterRelationship,
      partnerRelationshipId: ownerRelationship.relationshipId,
      partnerRelationshipKey: Buffer.from(ownerRelationship.signingKeyPair.publicKey).toString('base64'),
      sharedKey: sharedRequester,
    });
    const deniedId = await requester.requestContent({
      channelId,
      index: currentIndex(network, ownerPublication.publicationId),
      createdAt: now,
      expiresAt: now + 60_000,
    });
    await owner.runOnce();
    expect(requester.receivedContent(deniedId)).toBeUndefined();
    await owner.denyContent(deniedId);
    expect(owner.listContentRequests().find(request => request.requestId === deniedId)?.state).toBe('denied');
    expect(owner.listContentGrants()).toEqual([]);

    now += 1;
    network.failNextContentSend = true;
    await expect(requester.requestContent({
      channelId,
      index: currentIndex(network, ownerPublication.publicationId),
      createdAt: now,
      expiresAt: now + 60_000,
    })).rejects.toThrow('injected content send failure');
    const grantedId = requester.listContentRequests().find(request => request.direction === 'outbound'
      && request.state === 'outcome-unknown')!.requestId;
    network.contentSendWhilePollWaiting.length = 0;
    const contentPoll = network.gateNextContentPoll();
    const retrying = requester.runOnce();
    await contentPoll.entered;
    try {
      await vi.waitFor(() => expect(network.contentSendWhilePollWaiting).toEqual([true]));
    } finally {
      contentPoll.release();
    }
    await retrying;
    await owner.runOnce();
    const statesAtAck: string[] = [];
    network.contentAckHook = () => {
      statesAtAck.push(requester.listContentRequests().find(request => request.requestId === grantedId)?.state ?? 'missing');
    };
    const grant = await owner.grantContent({ requestId: grantedId, createdAt: now, expiresAt: now + 60_000 });
    expect(grant.status).toBe('granted');
    await requester.runOnce();
    expect(statesAtAck).toEqual(['completed']);
    expect(new TextDecoder().decode(requester.receivedContent(grantedId))).toBe('runtime exact original');

    now += DAY;
    await owner.runOnce();
    const renewedId = await requester.requestContent({
      channelId,
      index: currentIndex(network, ownerPublication.publicationId),
      createdAt: now,
      expiresAt: now + 60_000,
    });
    await owner.runOnce();
    const renewedGrant = await owner.grantContent({ requestId: renewedId, createdAt: now, expiresAt: now + 60_000 });
    expect(renewedGrant.status).toBe('granted');
    await requester.runOnce();
    expect(new TextDecoder().decode(requester.receivedContent(renewedId))).toBe('runtime exact original');

    await requester.stop();
    runtimes.splice(runtimes.indexOf(requester), 1);
    const restarted = await start(requesterRoot, requesterIdentity, network);
    expect(restarted.listContentChannels()).toHaveLength(1);
    expect(restarted.listContentRequests().some(request => request.requestId === grantedId)).toBe(true);
    expect(new TextDecoder().decode(restarted.receivedContent(grantedId))).toBe('runtime exact original');
  });

  it('fences rebind and stop, replays on the new relay set, and makes stop idempotent', async () => {
    let now = NOW;
    const firstNetwork = new MemoryClientHeldNetwork(directory('network-rebind-a'), () => now);
    const secondNetwork = new MemoryClientHeldNetwork(directory('network-rebind-b'), () => now);
    const identity = generateIdentity();
    const root = directory('rebind');
    const factory = (destination: import('../client-held-runtime.js').ClientHeldRelayDestination) => (
      firstNetwork.destinations.some(candidate => candidate.relayId === destination.relayId)
        ? firstNetwork.transportFactory(destination, wallet().provider())
        : secondNetwork.transportFactory(destination, wallet().provider())
    );
    const runtime = await start(root, identity, firstNetwork, { transportFactory: factory });
    const published = await runtime.publish(publicationInput(firstNetwork));
    now += 1;
    const gate = firstNetwork.gateNextSubmit();
    const revising = runtime.revise(published.publicationId, {
      originalBytes: new TextEncoder().encode('revised exact original'),
      createdAt: now,
    });
    await gate.entered;
    const rebinding = runtime.rebind(secondNetwork.destinations);
    gate.release();
    await expect(revising).rejects.toThrow();
    await rebinding;
    const rebound = await runtime.runOnce();
    expect(rebound.publications[0].state, JSON.stringify(rebound)).toBe('ready');
    expect(secondNetwork.leased[0].currentByPublication(published.publicationId)?.semanticRevision).toBe(1);

    now += 1;
    const stopGate = secondNetwork.gateNextSubmit();
    const stoppingRevision = runtime.revise(published.publicationId, {
      originalBytes: new TextEncoder().encode('stop exact original'),
      createdAt: now,
    });
    await stopGate.entered;
    const stopping = runtime.stop();
    expect(runtime.stop()).toBe(stopping);
    stopGate.release();
    await expect(stoppingRevision).rejects.toThrow();
    await stopping;
    expect(() => runtime.listPublications()).toThrow('not open');
  });
});

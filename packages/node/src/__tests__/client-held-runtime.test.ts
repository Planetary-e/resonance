import { EventEmitter } from 'node:events';
import { ClientSocketDiagnostics, runWithDiagnosticTrafficClass } from '../client-held-diagnostic-socket.js';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLeasedIndexV1,
  createLeasedIndexGenerationIdV1,
  OFFLINE_FETCH_PAGE_LIMIT,
  createLeasedIndexWithdrawalV1,
  setClientHeldDiagnosticObserver,
  type ClientHeldSemanticEvent,
  createOfflineDiscoveryAckV1,
  createPairwiseChannelId,
  deriveSharedSecret,
  generateIdentity,
  generateRelationshipKeyMaterial,
  parseOfflineDiscoveryAckV1,
  parseOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryAckV1,
  verifyOfflineDiscoveryAckForDepositV1,
  type Identity,
  type ContentDeliveryAckV1,
  type ContentPollRequestV1,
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
import { OfflineRequestStore } from '../offline-request-store.js';
import { deriveClientHeldOfflineStoreKey, deriveClientHeldRegistryKey } from '../config.js';
import { LeasedIndexLocalStore } from '../leased-index-store.js';
import type { AdmissionCapabilityRequestContextV2 } from '../relay-client.js';
import { PublicationOwnerRefusal, RelayOperationError } from '../relay-response.js';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';

const NOW = 1_800_000_000_000;
const DAY = CLIENT_HELD_MIN_REFRESH_INTERVAL_MS;
const directories: string[] = [];
const runtimes: ClientHeldRuntime[] = [];

afterEach(async () => {
  setClientHeldDiagnosticObserver(undefined);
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
  hasPending(): boolean { return this.callback !== undefined; }
  fire(): void {
    const callback = this.callback;
    this.callback = undefined;
    callback?.();
  }
}

describe('ClientHeldRuntime durable lease orchestration', () => {
  it('retires inbox retry only after every front completes, retaining partial and unreachable scans', async () => {
    const network = new MemoryClientHeldNetwork(directory('inbox-retirement-network'), () => NOW, 5);
    const scheduler = new ManualScheduler();
    let mode: 'invalid' | 'unreachable' | 'partial' | 'healthy' = 'healthy';
    let retained = '';
    const runtime = await start(directory('inbox-retirement'), generateIdentity(), network, {
      scheduler, autoSchedule: true, random: () => 0,
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          const bytes = await client.fetchOfflineDiscovery(request);
          retained ||= bytes[0] ?? '';
          if (destination.relayId === network.destinations[0].relayId) {
            if (mode === 'invalid') return ['invalid deposit'];
            if (mode === 'unreachable') throw new Error('front unavailable');
            if (mode === 'partial') return Array(OFFLINE_FETCH_PAGE_LIMIT).fill(retained);
          }
          return bytes;
        } };
      },
    });
    const publication = await runtime.publish(publicationInput(network));
    const sender = await start(directory('inbox-retirement-sender'), generateIdentity(), network);
    await sender.requestOfflineDiscovery({ index: currentIndex(network, publication.publicationId),
      destinations: network.destinations, payload: 'retry evidence', replyCapability: 'reply',
      createdAt: NOW, expiresAt: NOW + DAY });
    mode = 'invalid';
    expect((await runtime.runOnce()).errors.length).toBeGreaterThan(0);
    expect(scheduler.delays.at(-1)).toBe(1000);
    mode = 'unreachable'; await runtime.runOnce();
    expect(scheduler.delays.at(-1)).toBe(1000);
    mode = 'partial'; await runtime.runOnce();
    expect(scheduler.delays.at(-1)).toBe(1000);
    mode = 'healthy'; await runtime.runOnce();
    expect(scheduler.delays.at(-1)).toBe(DAY);
    expect(runtime.listOfflineInbox()).toHaveLength(1);
  });

  it('rejects a valid deposit from a different owned mailbox before learning an ACK source', async () => {
    const network = new MemoryClientHeldNetwork(directory('fetch-scope-network'), () => NOW, 1);
    let misplaced = '', target = '';
    const owner = await start(directory('fetch-scope-owner'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          if (!misplaced) return client.fetchOfflineDiscovery(request);
          return request.publicationId === target ? [misplaced] : [];
        } };
      },
    });
    const first = await owner.publish(publicationInput(network));
    target = (await owner.publish(publicationInput(network))).publicationId;
    const sender = await start(directory('fetch-scope-sender'), generateIdentity(), network);
    await sender.requestOfflineDiscovery({ index: currentIndex(network, first.publicationId),
      destinations: network.destinations, payload: 'first only', replyCapability: 'reply', createdAt: NOW, expiresAt: NOW + DAY });
    misplaced = network.deposits[0].bytes;
    expect((await owner.refreshMailboxes()).errors.join(' ')).toContain('Invalid deposit');
    expect(owner.listOfflineInbox()).toHaveLength(0);
    misplaced = '';
    await owner.refreshMailboxes();
    expect(owner.listOfflineInbox()).toHaveLength(1);
  });

  it('retires a recovered content-poll retry without clearing another channel failure', async () => {
    const network = new MemoryClientHeldNetwork(directory('poll-retirement-network'), () => NOW, 1);
    const scheduler = new ManualScheduler();
    const owner = await start(directory('poll-retirement-owner'), generateIdentity(), network,
      { scheduler, autoSchedule: true, random: () => 0 });
    const sender = await start(directory('poll-retirement-sender'), generateIdentity(), network);
    const publication = await owner.publish(publicationInput(network));
    const senderPublication = await sender.publish({ ...publicationInput(network), itemType: 'offer' });
    const channels: string[] = [];
    for (const letter of ['A', 'B']) {
      const a = generateRelationshipKeyMaterial(), b = generateRelationshipKeyMaterial();
      const channelId = createPairwiseChannelId(`match_${letter.repeat(43)}`, a.relationshipId, b.relationshipId);
      channels.push(channelId);
      await owner.registerContentChannel({ channelId, localPublicationId: publication.publicationId,
        partnerPublicationId: senderPublication.publicationId, localRelationshipKeys: a,
        partnerRelationshipId: b.relationshipId, partnerRelationshipKey: Buffer.from(b.signingKeyPair.publicKey).toString('base64'),
        sharedKey: deriveSharedSecret(a.channelKeyPair.secretKey, b.channelKeyPair.publicKey) });
      await sender.registerContentChannel({ channelId, localPublicationId: senderPublication.publicationId,
        partnerPublicationId: publication.publicationId, localRelationshipKeys: b,
        partnerRelationshipId: a.relationshipId, partnerRelationshipKey: Buffer.from(a.signingKeyPair.publicKey).toString('base64'),
        sharedKey: deriveSharedSecret(b.channelKeyPair.secretKey, a.channelKeyPair.publicKey) });
    }
    await owner.runOnce(); // Both authenticated channel polls currently have no message.
    expect(scheduler.delays.at(-1)).toBe(1000);
    await sender.requestContent({ channelId: channels[0], index: currentIndex(network, publication.publicationId),
      createdAt: NOW, expiresAt: NOW + 60000 });
    await owner.runOnce();
    expect(scheduler.delays.at(-1)).toBe(2000); // Other channel still fails.
    await owner.setContentConsent(channels[0], false);
    await sender.requestContent({ channelId: channels[1], index: currentIndex(network, publication.publicationId),
      createdAt: NOW, expiresAt: NOW + 60000 });
    await owner.runOnce();
    expect(scheduler.delays.at(-1)).toBe(5000); // Ordinary active-channel cadence, not a stale retry.
    await owner.setContentConsent(channels[1], false);
    await owner.runOnce();
    expect(scheduler.delays.at(-1)).toBe(DAY);
  });

  it('retires replay retry only after all generation ACKs and complete recovered target observations', async () => {
    const network = new MemoryClientHeldNetwork(directory('target-retirement-network'), () => NOW, 5);
    const scheduler = new ManualScheduler();
    const owner = await start(directory('target-retirement-owner'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    let failDeposit = true;
    let targetMode: 'healthy' | 'unreachable' | 'absent' = 'healthy';
    let targetReads = 0;
    const sender = await start(directory('target-retirement-sender'), generateIdentity(), network, {
      scheduler, autoSchedule: true, random: () => 0,
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client,
          async depositOfflineDiscoveryReserved(...args) {
            if (failDeposit) throw new Error('transient deposit transport failure');
            return client.depositOfflineDiscoveryReserved(...args);
          },
          async lookupLeasedIndex(request) {
            if (request.publicationId === published.publicationId) {
              targetReads++;
              if (destination.relayId === network.destinations[0].relayId) {
                if (targetMode === 'unreachable') throw new Error('transient target lookup failure');
                if (targetMode === 'absent') return null;
              }
            }
            return client.lookupLeasedIndex(request);
          },
        };
      },
    });
    await sender.publish({ ...publicationInput(network), itemType: 'offer' });
    await expect(sender.requestOfflineDiscovery({ index: currentIndex(network, published.publicationId),
      destinations: network.destinations, payload: 'exact recovered payload', replyCapability: 'reply',
      createdAt: NOW, expiresAt: NOW + DAY })).rejects.toThrow('transient deposit');
    expect((await sender.runOnce()).errors.some(error => error.includes('transient deposit'))).toBe(true);
    expect(scheduler.delays.at(-1)).toBe(1000);
    failDeposit = false;
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].state).toBe('queued');
    expect(scheduler.delays.at(-1)).toBe(1000); // Full target reads alone do not retire unresolved generation work.
    await owner.runOnce();
    targetMode = 'unreachable';
    const reads = targetReads;
    await sender.runOnce();
    expect(targetReads - reads).toBe(5);
    expect(sender.listOfflineRequests()[0].state).toBe('acknowledged');
    expect(scheduler.delays.at(-1)).toBe(1000); // One failed front cannot prove recovery.
    targetMode = 'healthy';
    const beforeStatus = targetReads;
    await sender.refreshMailboxes();
    expect(targetReads).toBe(beforeStatus); // Status exemption is not fresh target evidence.
    targetMode = 'absent'; await sender.runOnce();
    expect(scheduler.delays.at(-1)).toBe(1000);
    targetMode = 'healthy';
    const beforeRecovery = targetReads;
    await sender.runOnce();
    expect(targetReads - beforeRecovery).toBe(5);
    expect(scheduler.delays.at(-1)).toBe(DAY);
    expect(sender.listOfflineRequests()[0].generations).toHaveLength(1);
    expect(network.deposits).toHaveLength(5);
  });

  it.each(['healthy', 'expired', 'withdrawn', 'consent-revoked', 'stopped'] as const)(
    'checks retained response authorization after asynchronous preparation (%s)', async mode => {
      let now = NOW;
      const network = new MemoryClientHeldNetwork(directory('response-dispatch-network'), () => now, 1);
      const entered = testGate<void>(), release = testGate<void>();
      let hold = false, delivered = 0;
      const attempted: string[] = [];
      const owner = await start(directory('response-dispatch-owner'), generateIdentity(), network, {
        transportFactory(destination, provider) {
          const client = network.transportFactory(destination, provider);
          return { ...client, async sendContentOperation(bytes, valid) {
            attempted.push(bytes);
            if (hold) { entered.resolve(); await release.promise; }
            // Same final validity convention as the private/direct transport.
            valid?.();
            const result = await client.sendContentOperation(bytes, valid);
            delivered++;
            return result;
          } };
        },
      });
      const requester = await start(directory('response-dispatch-requester'), generateIdentity(), network);
      const pub = await owner.publish(publicationInput(network));
      const peerPub = await requester.publish({ ...publicationInput(network), itemType: 'offer' });
      const a = generateRelationshipKeyMaterial(), b = generateRelationshipKeyMaterial();
      const channelId = createPairwiseChannelId(`match_${'D'.repeat(43)}`, a.relationshipId, b.relationshipId);
      await owner.registerContentChannel({ channelId, localPublicationId: pub.publicationId,
        partnerPublicationId: peerPub.publicationId, localRelationshipKeys: a,
        partnerRelationshipId: b.relationshipId, partnerRelationshipKey: Buffer.from(b.signingKeyPair.publicKey).toString('base64'),
        sharedKey: deriveSharedSecret(a.channelKeyPair.secretKey, b.channelKeyPair.publicKey) });
      await requester.registerContentChannel({ channelId, localPublicationId: peerPub.publicationId,
        partnerPublicationId: pub.publicationId, localRelationshipKeys: b,
        partnerRelationshipId: a.relationshipId, partnerRelationshipKey: Buffer.from(a.signingKeyPair.publicKey).toString('base64'),
        sharedKey: deriveSharedSecret(b.channelKeyPair.secretKey, a.channelKeyPair.publicKey) });
      const requestId = await requester.requestContent({ channelId, index: currentIndex(network, pub.publicationId),
        createdAt: now, expiresAt: now + 60000 });
      await owner.runOnce();
      hold = true;
      const granting = owner.grantContent({ requestId, createdAt: now, expiresAt: now + 60000 });
      const result = granting.then(value => ({ value, error: undefined }), error => ({ value: undefined, error }));
      let stopping: Promise<void> | undefined;
      try {
        await entered.promise;
        expect(owner.listContentGrants()).toHaveLength(1);
        expect(owner.listContentPendingOperations()[0].operationBytes).toBe(attempted[0]);
        if (mode === 'expired') now += 60000;
        // Unit-level durable authorization change; the public consent method
        // itself retains its existing channel-lock ordering with active sends.
        if (mode === 'consent-revoked') (owner as unknown as {
          contentStore(): { setConsent(channelId: string, active: boolean): void };
        }).contentStore().setConsent(channelId, false);
        if (mode === 'withdrawn') await owner.withdraw(pub.publicationId);
        if (mode === 'stopped') stopping = owner.stop();
      } finally { release.resolve(); }
      const settled = await result; await stopping;
      expect(attempted).toHaveLength(1);
      expect(delivered).toBe(mode === 'healthy' ? 1 : 0);
      if (mode === 'healthy') {
        expect(settled.error).toBeUndefined();
        await requester.runOnce();
        expect(new TextDecoder().decode(requester.receivedContent(requestId))).toBe('runtime exact original');
      } else expect(settled.error).toBeInstanceOf(Error);
      if (mode !== 'stopped') expect(owner.listContentGrants()).toHaveLength(1);
      if (mode === 'withdrawn') expect(owner.listContentGrants()[0].state).toBe('denied');
    });

  it.each(['expired', 'stopped'] as const)('fences retained request dispatch after preparation (%s)', async mode => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('request-dispatch-network'), () => now, 1);
    const entered = testGate<void>(), release = testGate<void>();
    let delivered = 0;
    const runtime = await start(directory('request-dispatch'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async sendContentOperation(bytes, valid) {
          entered.resolve(); await release.promise; valid?.();
          const result = await client.sendContentOperation(bytes, valid); delivered++; return result;
        } };
      },
    });
    const pub = await runtime.publish(publicationInput(network));
    const a = generateRelationshipKeyMaterial(), b = generateRelationshipKeyMaterial();
    const channelId = createPairwiseChannelId(`match_${'E'.repeat(43)}`, a.relationshipId, b.relationshipId);
    await runtime.registerContentChannel({ channelId, localPublicationId: pub.publicationId,
      partnerPublicationId: pub.publicationId, localRelationshipKeys: a,
      partnerRelationshipId: b.relationshipId, partnerRelationshipKey: Buffer.from(b.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(a.channelKeyPair.secretKey, b.channelKeyPair.publicKey) });
    const sending = runtime.requestContent({ channelId, index: currentIndex(network, pub.publicationId),
      createdAt: now, expiresAt: now + 60000 });
    const result = expect(sending).rejects.toThrow();
    let stopping: Promise<void> | undefined;
    try {
      await entered.promise;
      if (mode === 'expired') now += 60000;
      else stopping = runtime.stop();
    } finally { release.resolve(); }
    await result; await stopping;
    expect(delivered).toBe(0);
  });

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
    const lookups = network.lookupCalls;
    scheduler.fire();
    await vi.waitFor(() => expect(currentIndex(network, published.publicationId).leaseSequence).toBe(1));
    const renewed = currentIndex(network, published.publicationId);
    expect(renewed.leaseSequence).toBe(1);
    expect(network.lookupCalls - lookups).toBe(network.destinations.length * 2);
    expect(renewed.createdAt).toBe(now);
    expect(renewed.expiresAt).toBe(now + 7 * DAY);
    expect(scheduler.delays.at(-1)).toBe(DAY);
  });

  it.each(['outage', 'conflict', 'withdrawal'])('verifies a newly submitted renewal after a concurrent %s', async fault => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-refresh-race'), () => now, 1);
    const identity = generateIdentity();
    const root = directory('refresh-race');
    const initial = await start(root, identity, network);
    const publication = await initial.publish(publicationInput(network));
    const predecessor = currentIndex(network, publication.publicationId);
    await initial.stop();
    const local = localKeys(identity, root, publication.publicationId);
    local.store.close();
    let interrupt: (() => void) | undefined;
    const runtime = await start(root, identity, network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, submitLeasedIndexOperation(bytes) {
          interrupt?.();
          return client.submitLeasedIndexOperation(bytes);
        } };
      },
    });
    now += DAY;
    interrupt = () => {
      if (fault === 'outage') {
        network.failLookups = true;
        return;
      }
      const other = fault === 'withdrawal' ? createLeasedIndexWithdrawalV1(predecessor, local.keys, now)
        : createLeasedIndexV1({
          groupId: predecessor.groupId, itemType: predecessor.itemType, derivationId: predecessor.derivationId,
          fingerprintEpoch: predecessor.fingerprint.epoch, fingerprint: decode(predecessor.fingerprint.value),
          originalCommitment: predecessor.original.commitment, leaseSequence: predecessor.leaseSequence + 1,
          semanticRevision: predecessor.semanticRevision, createdAt: now, expiresAt: now + 7 * DAY - 1,
        }, local.keys);
      expect(network.leased[0].apply(JSON.stringify(other), now).status).toBe('accepted');
    };
    const report = await runtime.runOnce();
    expect(report.publications[0].state).toBe(fault === 'outage' ? 'waiting' : fault === 'withdrawal' ? 'withdrawn' : 'conflict');
    if (fault === 'outage') {
      expect(report.publications[0].pending).toBe(true);
      network.failLookups = false;
      interrupt = undefined;
      expect((await runtime.runOnce()).publications[0].state).toBe('ready');
    }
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

  it.each(['unanimous', 'unknown', 'rotated'])('defers readback only for unanimous pre-apply genesis refusals (%s)', async mode => {
    const network = new MemoryClientHeldNetwork(directory('refused-genesis'), () => NOW, 3);
    let refuse = true;
    const runtime = await start(directory('genesis-owner'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async submitLeasedIndexOperation(bytes) {
          if (!refuse) return client.submitLeasedIndexOperation(bytes);
          if (mode === 'unknown' && destination.relayId === network.destinations[0].relayId) throw new Error('owner_limited');
          throw new PublicationOwnerRefusal(JSON.parse(bytes).publicationId, mode === 'rotated' ? 'other-relay' : destination.relayId);
        } };
      },
    });
    const publication = await runtime.publish({ ...publicationInput(network), selectedRelays: [] });
    await runtime.bindInitialPublication(publication.publicationId, network.destinations);
    expect((await runtime.resumePublication(publication.publicationId)).state).toBe('waiting');
    expect(network.lookupCalls).toBe(mode === 'unanimous' ? 0 : 3);
    refuse = false;
    const before = network.lookupCalls;
    expect((await runtime.resumePublication(publication.publicationId)).state).toBe('ready');
    expect(network.lookupCalls - before).toBe(6);
  });

  it.each(['legacy', 'local-only', 'started'] as const)('recovers an unbound send on the first startup pass (%s)', async mode => {
    const network = new MemoryClientHeldNetwork(directory('reopen-roster-network'), () => NOW, 3);
    const root = directory('reopen-roster-client'), identity = generateIdentity();
    const runtime = await start(root, identity, network, { networkEnabled: mode === 'legacy' });
    const pending = await runtime.publish({ ...publicationInput(network), selectedRelays: [] });
    await runtime.stop();
    if (mode === 'started') {
      const { store } = localKeys(identity, root, pending.publicationId);
      store.beginInitialDispatch(store.read().currentBytes);
      store.close();
    }
    const restored = await start(root, identity, network, { restoredPrivateDestinations: network.destinations });
    expect(restored.listPublications()[0]).toMatchObject({ publicationId: pending.publicationId, state: 'ready' });
    // Legacy and uncertain writes retain all three pre-write reads and readbacks.
    // Only explicit policy-offline provenance permits omitting the first wave.
    expect(network.lookupCalls).toBe(mode === 'local-only' ? 3 : 6);
    expect(network.submitCalls).toBe(3);
  });

  it.each([true, false])('uses only fresh verified owner fetches for renewal and retains the returned mail (%s)', async completeEvidence => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('owner-fetch-renewal'), () => now, 3);
    let observedFetches = 0, ordinaryFetches = 0;
    let onRenewal: (() => Promise<void>) | undefined;
    let successorWrites = 0;
    const owner = await start(directory('owner-fetch-client'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client,
          async submitLeasedIndexOperation(bytes) {
            const response = await client.submitLeasedIndexOperation(bytes);
            if (JSON.parse(bytes).leaseSequence === 1 && ++successorWrites === 3) await onRenewal?.();
            return response;
          },
          async fetchOfflineDiscovery(request) {
            ordinaryFetches++;
            return client.fetchOfflineDiscovery(request);
          },
          async fetchOfflineDiscoveryObserved(request, expectedRelayId) {
            observedFetches++;
            const ordinal = network.destinations.findIndex(row => row.relayId === expectedRelayId);
            const bytes = network.leased[ordinal].getExactBytes(request.publicationId)!;
            const depositBytes = await client.fetchOfflineDiscovery(request);
            const operationDigest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
            return { depositBytes, currentObservation: completeEvidence || ordinal !== 0 ? {
              version: 1, clientLeaseId: request.clientLeaseId, relayId: expectedRelayId, publicationId: request.publicationId, mailboxId: request.mailboxId,
              requestId: request.requestId, generationId: request.generationId, operationDigest,
            } : undefined };
          },
        };
      },
    });
    const publication = await owner.publish(publicationInput(network));
    const sender = await start(directory('owner-fetch-sender'), generateIdentity(), network);
    const sent = await sender.requestOfflineDiscovery({ index: currentIndex(network, publication.publicationId),
      destinations: network.destinations, payload: 'before renewal', replyCapability: 'reply', createdAt: now, expiresAt: now + 5 * DAY });
    let duringRenewal = '';
    onRenewal = async () => {
      const next = await sender.requestOfflineDiscovery({ index: currentIndex(network, publication.publicationId),
        destinations: network.destinations, payload: 'after successor commit', replyCapability: 'reply',
        createdAt: now, expiresAt: now + DAY });
      duringRenewal = next.requestId;
    };
    const before = network.lookupCalls;
    now += DAY;
    await owner.refreshMailboxes();
    expect(duringRenewal).toBeTruthy();
    expect(new Set(owner.listOfflineInbox().map(entry => entry.requestId))).toEqual(new Set([sent.requestId, duringRenewal]));
    expect(currentIndex(network, publication.publicationId).leaseSequence).toBe(1);
    expect(observedFetches).toBe(3);
    // The test transport still requires all three independent post-write readbacks.
    expect(network.lookupCalls - before).toBe(completeEvidence ? 3 : 4);
    expect(ordinaryFetches).toBe(3);
    await owner.refreshMailboxes();
    expect(ordinaryFetches).toBe(6);
  });

  it.each(['status', 'maintenance'] as const)('shares one post-renewal inbox wave when %s starts first', async firstKind => {
    let now = NOW, observed = 0, fetched = 0, writes = 0;
    const network = new MemoryClientHeldNetwork(directory('shared-renewal-network'), () => now, 3);
    const entered = testGate<void>(), release = testGate<void>();
    let hold = false, onRenewal: (() => Promise<void>) | undefined;
    const owner = await start(directory('shared-renewal-owner'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client,
          async submitLeasedIndexOperation(bytes) {
            const result = await client.submitLeasedIndexOperation(bytes);
            if (JSON.parse(bytes).leaseSequence === 1 && ++writes === 3) await onRenewal?.();
            return result;
          },
          async fetchOfflineDiscovery(request) { fetched++; return client.fetchOfflineDiscovery(request); },
          async fetchOfflineDiscoveryObserved(request, expectedRelayId) {
            const ordinal = network.destinations.findIndex(row => row.relayId === expectedRelayId);
            const bytes = network.leased[ordinal].getExactBytes(request.publicationId)!;
            const depositBytes = await client.fetchOfflineDiscovery(request);
            if (hold) { if (++observed === 3) entered.resolve(); await release.promise; }
            return { depositBytes, currentObservation: {
              version: 1, clientLeaseId: request.clientLeaseId, relayId: expectedRelayId,
              publicationId: request.publicationId, mailboxId: request.mailboxId,
              requestId: request.requestId, generationId: request.generationId,
              operationDigest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
            } };
          },
        };
      },
    });
    const publication = await owner.publish(publicationInput(network));
    const sender = await start(directory('shared-renewal-sender'), generateIdentity(), network);
    const send = (payload: string) => sender.requestOfflineDiscovery({ index: currentIndex(network, publication.publicationId),
      destinations: network.destinations, payload, replyCapability: 'reply', createdAt: now, expiresAt: now + 5 * DAY });
    const before = await send('before renewal');
    let afterId = '';
    onRenewal = async () => { afterId = (await send('after successor commit')).requestId; };
    now += DAY; hold = true;
    const first = firstKind === 'status' ? owner.refreshMailboxes() : owner.runOnce({ scheduled: true });
    try {
      await entered.promise;
      const second = firstKind === 'status' ? owner.runOnce({ scheduled: true }) : owner.refreshMailboxes();
      await new Promise(resolve => setImmediate(resolve));
      release.resolve();
      await Promise.all([first, second]);
      expect(observed).toBe(3);
      expect(writes).toBe(3);
      expect(fetched).toBe(3);
      expect(new Set(owner.listOfflineInbox().map(entry => entry.requestId))).toEqual(new Set([before.requestId, afterId]));
    } finally { release.resolve(); }
  });

  it.each(['unchanged', 'successor', 'withdrawal'] as const)('reconciles %s publication state before reusing a joined inbox observation', async change => {
    let now = NOW, fetched = 0, held = 0;
    const fetchedGenerations: string[] = [];
    const network = new MemoryClientHeldNetwork(directory('joined-inbox-state-network'), () => now, 3);
    const root = directory('joined-inbox-state-owner'), identity = generateIdentity();
    const initial = await start(root, identity, network);
    const publication = await initial.publish(publicationInput(network));
    const predecessor = currentIndex(network, publication.publicationId);
    await initial.stop();
    const local = localKeys(identity, root, publication.publicationId);
    local.store.close();
    const entered = testGate<void>(), release = testGate<void>();
    let hold = false;
    const owner = await start(root, identity, network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          const result = await client.fetchOfflineDiscovery(request);
          if (hold) {
            fetched++;
            fetchedGenerations.push(request.generationId);
            if (++held <= 3) { if (held === 3) entered.resolve(); await release.promise; }
          }
          return result;
        } };
      },
    });
    const lookups = network.lookupCalls;
    hold = true;
    const status = owner.refreshMailboxes();
    try {
      await entered.promise;
      const maintenance = owner.runOnce();
      await new Promise(resolve => setImmediate(resolve));
      let expected = JSON.stringify(predecessor);
      if (change !== 'unchanged') {
        now++;
        const operation = change === 'withdrawal' ? createLeasedIndexWithdrawalV1(predecessor, local.keys, now)
          : createLeasedIndexV1({ groupId: predecessor.groupId, itemType: predecessor.itemType,
            derivationId: predecessor.derivationId, fingerprintEpoch: predecessor.fingerprint.epoch,
            fingerprint: decode(predecessor.fingerprint.value), originalCommitment: predecessor.original.commitment,
            leaseSequence: predecessor.leaseSequence + 1, semanticRevision: predecessor.semanticRevision + 1,
            createdAt: now, expiresAt: now + 7 * DAY }, local.keys);
        expected = JSON.stringify(operation);
        for (const relay of change === 'withdrawal' ? network.leased.slice(0, 1) : network.leased) {
          expect(relay.apply(expected, now).status).toBe('accepted');
        }
      }
      release.resolve();
      await Promise.all([status, maintenance]);
      expect(network.lookupCalls - lookups).toBeGreaterThanOrEqual(3);
      expect(fetched).toBe(change === 'withdrawal' ? 3 : 6);
      for (const relay of network.leased) expect(relay.getExactBytes(publication.publicationId)).toBe(expected);
      expect(owner.listPublications()[0].state).toBe(change === 'withdrawal' ? 'withdrawn' : 'ready');
      if (change === 'successor') expect(fetchedGenerations.slice(-3))
        .toEqual(Array(3).fill(createLeasedIndexGenerationIdV1(JSON.parse(expected))));
    } finally { release.resolve(); }
  });

  it('invalidates transferred inbox coverage for a later reader during maintenance reconciliation', async () => {
    const network = new MemoryClientHeldNetwork(directory('late-transfer-network'), () => NOW, 1);
    const readEntered = testGate<void>(), readRelease = testGate<void>();
    const lookupEntered = testGate<void>(), lookupRelease = testGate<void>();
    let holdRead = false, holdLookup = false, fetches = 0;
    const owner = await start(directory('late-transfer-owner'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client,
          async fetchOfflineDiscovery(request) {
            const result = await client.fetchOfflineDiscovery(request);
            fetches++;
            if (holdRead) { holdRead = false; readEntered.resolve(); await readRelease.promise; }
            return result;
          },
          async lookupLeasedIndex(request) {
            if (holdLookup) { lookupEntered.resolve(); await lookupRelease.promise; }
            return client.lookupLeasedIndex(request);
          },
        };
      },
    });
    const publication = await owner.publish(publicationInput(network));
    const sender = await start(directory('late-transfer-sender'), generateIdentity(), network);
    fetches = 0; holdRead = true;
    const status = owner.refreshMailboxes();
    // Both callers join before ordinary inbox dispatch, so its later evidence
    // is eligible for the full continuation until another foreground read joins.
    holdLookup = true;
    const maintenance = owner.runOnce();
    try {
      await readEntered.promise;
      readRelease.resolve();
      await lookupEntered.promise;
      const mail = await sender.requestOfflineDiscovery({ index: currentIndex(network, publication.publicationId),
        destinations: network.destinations, payload: 'after transferred observation', replyCapability: 'reply',
        createdAt: NOW, expiresAt: NOW + DAY });
      const later = owner.refreshMailboxes();
      lookupRelease.resolve();
      await Promise.all([status, maintenance, later]);
      expect(fetches).toBe(2);
      expect(owner.listOfflineInbox().some(entry => entry.requestId === mail.requestId)).toBe(true);
    } finally { readRelease.resolve(); lookupRelease.resolve(); }
  });

  it.each(['status', 'forced-maintenance', 'routine-maintenance'] as const)('handles a partially sampled inbox when %s joins', async kind => {
    const network = new MemoryClientHeldNetwork(directory('partial-cutoff-network'), () => NOW, 3);
    const sampled = testGate<void>(), release = testGate<void>();
    let hold = false, started = 0, fetches = 0;
    const owner = await start(directory('partial-cutoff-owner'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          const result = await client.fetchOfflineDiscovery(request);
          if (hold) {
            fetches++;
            if (++started <= 3) {
              if (started === 3) sampled.resolve();
              // Front A has actually returned its empty result. The other
              // fronts keep the aggregate read pending across the new caller.
              if (destination.relayId !== network.destinations[0].relayId) await release.promise;
            }
          }
          return result;
        } };
      },
    });
    const publication = await owner.publish(publicationInput(network));
    const sender = await start(directory('partial-cutoff-sender'), generateIdentity(), network);
    hold = true;
    const first = owner.refreshMailboxes();
    try {
      await sampled.promise;
      const mail = await sender.requestOfflineDiscovery({ index: currentIndex(network, publication.publicationId),
        destinations: [network.destinations[0]], payload: 'after front A sampled', replyCapability: 'reply',
        createdAt: NOW, expiresAt: NOW + DAY });
      const second = kind === 'status' ? owner.refreshMailboxes()
        : owner.runOnce({ scheduled: kind === 'routine-maintenance' });
      await new Promise(resolve => setImmediate(resolve));
      release.resolve();
      await Promise.all([first, second]);
      const forced = kind !== 'routine-maintenance';
      expect(fetches).toBe(forced ? 6 : 3);
      expect(owner.listOfflineInbox().some(entry => entry.requestId === mail.requestId)).toBe(forced);
    } finally { release.resolve(); }
  });

  it('joins a pending sparse publication before a fired timer scans its mailbox', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-sparse-timer'), () => now, 5);
    const scheduler = new ManualScheduler();
    let fetches = 0;
    const runtime = await start(directory('sparse-timer'), generateIdentity(), network, {
      autoSchedule: true, scheduler, random: () => 0,
      transportFactory: (destination, provider) => {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          fetches++;
          return client.fetchOfflineDiscovery(request);
        } };
      },
    });
    const pending = await runtime.publish({ ...publicationInput(network), selectedRelays: [] });
    expect(scheduler.delays.at(-1)).toBe(1_000);
    await runtime.bindInitialPublication(pending.publicationId, network.destinations);
    const gate = network.gateNextSubmit();
    const foreground = runtime.resumePublication(pending.publicationId);
    await gate.entered;
    now += 1_000;
    scheduler.fire();
    const timer = runtime.runOnce({ scheduled: true }); // joins the real timer's single flight
    await new Promise(resolve => setImmediate(resolve));
    expect(fetches).toBe(0);
    expect(network.lookupCalls).toBe(0);
    expect(network.submitCalls).toBe(5);
    gate.release();
    expect((await foreground).state).toBe('ready');
    await timer;
    expect(network.lookupCalls).toBe(5); // exact readback on every selected relay
    expect(network.submitCalls).toBe(5);
    expect(fetches).toBe(5); // ordinary independent maintenance remains chargeable
  });

  it('checks a newly published inbox without prematurely rescanning an older one', async () => {
    const network = new MemoryClientHeldNetwork(directory('new-inbox-network'), () => NOW, 3);
    const fetched: string[] = [];
    const runtime = await start(directory('new-inbox-owner'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          fetched.push(request.mailboxId);
          return client.fetchOfflineDiscovery(request);
        } };
      },
    });
    await runtime.publish(publicationInput(network));
    await runtime.refreshMailboxes();
    const older = fetched[0];
    fetched.length = 0;
    await runtime.publish({ ...publicationInput(network), derivationId: 'second' });
    await runtime.runOnce({ scheduled: true });
    expect(fetched).toHaveLength(3);
    expect(fetched).not.toContain(older);
    fetched.length = 0;
    await runtime.refreshMailboxes();
    expect(fetched).toHaveLength(6);
    expect(fetched).toContain(older);
  });

  it('retains independently started mailbox work while a new publication is pending', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-existing-mailbox'), () => NOW, 5);
    let entered!: () => void;
    let release!: () => void;
    const observed = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    let fetches = 0;
    const runtime = await start(directory('existing-mailbox'), generateIdentity(), network, {
      transportFactory: (destination, provider) => {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          fetches++; entered(); await gate;
          return client.fetchOfflineDiscovery(request);
        } };
      },
    });
    await runtime.publish(publicationInput(network));
    const maintenance = runtime.refreshMailboxes();
    await observed;
    const submit = network.gateNextSubmit();
    const foreground = runtime.publish({ ...publicationInput(network), derivationId: 'independent-second' });
    await submit.entered;
    expect(fetches).toBe(5);
    release();
    await maintenance;
    submit.release();
    expect((await foreground).state).toBe('ready');
    expect(network.submitCalls).toBe(10);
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
    now += DAY;
    network.failLookups = true;
    const outage = await runtime.runOnce();
    expect(outage.publications[0].state).toBe('ready');
    expect(outage.publications[0].errors).toHaveLength(network.destinations.length);
    expect(network.submitCalls).toBe(submissions);
    expect(outage.publications[0].pending).toBe(false);
    expect(runtime.currentIndex(published.publicationId)?.leaseSequence).toBe(0);
    expect(scheduler.delays.at(-1)).toBeGreaterThan(0);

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

  it('does not force exact replay of unchanged publications during a second publish', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-second-publish'), () => now);
    const runtime = await start(directory('second-publish'), generateIdentity(), network);
    const first = await runtime.publish(publicationInput(network));
    const before = network.submitCalls;
    const second = await runtime.publish({
      ...publicationInput(network),
      originalBytes: new TextEncoder().encode('second exact original'),
      derivationId: 'second-publication',
      selectedRelays: [],
    });
    expect(second.state).toBe('waiting');
    await runtime.rebind(network.destinations);
    const lookups = network.lookupCalls;
    expect((await runtime.resumePublication(second.publicationId)).state).toBe('ready');
    expect(runtime.listPublications().find(publication => publication.publicationId === first.publicationId)?.state).toBe('ready');
    expect(network.lookupCalls - lookups).toBe(network.destinations.length);
    expect(network.submitCalls - before).toBe(network.destinations.length);
    expect(network.submits.filter(submit => submit.bytes === JSON.stringify(currentIndex(network, first.publicationId)))).toHaveLength(network.destinations.length);
  });

  it.each(['complete', 'missing', 'withdrawn'])('repairs only the replicas missing exact signed bytes after restart (%s)', async mode => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-placement-recovery'), () => now, 3);
    const root = directory('placement-recovery'), identity = generateIdentity();
    const runtime = await start(root, identity, network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async submitLeasedIndexOperation(bytes) {
          const ack = await client.submitLeasedIndexOperation(bytes);
          network.failLookups = true;
          return ack;
        } };
      },
    });
    const publication = await runtime.publish(publicationInput(network));
    expect(publication.pending).toBe(true);
    expect(publication.state).toBe('waiting');
    await runtime.stop();
    const before = network.submits.length;
    expect(before).toBe(3);
    const index = currentIndex(network, publication.publicationId);
    let expected = JSON.stringify(index);
    if (mode === 'missing') network.leased[2] = new LeasedIndexStore();
    if (mode === 'withdrawn') {
      const local = localKeys(identity, root, publication.publicationId);
      expected = JSON.stringify(createLeasedIndexWithdrawalV1(index, local.keys, ++now));
      local.store.close();
      expect(network.leased[0].apply(expected, now).status).toBe('accepted');
    }
    const lookups = network.lookupCalls;
    network.failLookups = false;
    const recovered = await start(root, identity, network);
    expect(recovered.listPublications()[0].state).toBe(mode === 'withdrawn' ? 'withdrawn' : 'ready');
    const repairs = mode === 'withdrawn' ? network.destinations.slice(1)
      : mode === 'missing' ? network.destinations.slice(2) : [];
    expect(network.submits.slice(before)).toEqual(repairs.map(d => ({ relayId: d.relayId, bytes: expected })));
    // Fresh terminal observations remain valid within this repair pass.
    expect(network.lookupCalls - lookups).toBe(mode === 'complete' ? 3 : mode === 'withdrawn' ? 5 : 6);
    for (const relay of network.leased) expect(relay.getExactBytes(publication.publicationId)).toBe(expected);
  });

  it.each([false, true])('keeps an unplaced fifth replica pending and repairs only that replica (restart=%s)', async restart => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-partial-selected'), () => now, 5);
    const root = directory('partial-selected');
    const identity = generateIdentity();
    let unavailable = true;
    const options = { transportFactory(...args: Parameters<typeof network.transportFactory>) {
      const [destination, provider] = args;
      const client = network.transportFactory(destination, provider);
      return { ...client, async submitLeasedIndexOperation(bytes: string) {
        if (unavailable && destination.relayId === network.destinations[4].relayId) throw new Error('injected single-relay write outage');
        return client.submitLeasedIndexOperation(bytes);
      } };
    } };
    const runtime = await start(root, identity, network, options);
    const partial = await runtime.publish(publicationInput(network));
    expect(network.leased.filter(relay => relay.getExactBytes(partial.publicationId))).toHaveLength(4);
    expect(partial.state).toBe('waiting');
    expect(partial.errors.length).toBeGreaterThan(0);
    const bytes = network.leased[0].getExactBytes(partial.publicationId);
    const previous = network.submits.length;
    unavailable = false;
    now += 60_000;
    if (restart) await runtime.stop();
    const repaired = restart ? await start(root, identity, network, options) : runtime;
    if (!restart) await repaired.runOnce({ scheduled: true });
    expect(repaired.listPublications()[0]).toMatchObject({ state: 'ready', errors: [] });
    expect(network.submits.slice(previous)).toEqual([{ relayId: network.destinations[4].relayId, bytes }]);
    expect(network.leased.every(relay => relay.getExactBytes(partial.publicationId) === bytes)).toBe(true);
    const lookups = network.lookupCalls;
    now += 60_000;
    await repaired.runOnce({ scheduled: true });
    expect(network.lookupCalls).toBe(lookups);
  });

  it('reads fresh conflict evidence before withdrawing a previously ready writer', async () => {
    const network = new MemoryClientHeldNetwork(directory('withdraw-conflict-network'), () => NOW, 3);
    const root = directory('withdraw-conflict'), identity = generateIdentity();
    let hidden = false;
    const owner = await start(root, identity, network, { transportFactory(destination, provider) {
      const client = network.transportFactory(destination, provider);
      if (destination.relayId !== network.destinations[2].relayId) return client;
      return { ...client, async lookupLeasedIndex(...args) { if (hidden) throw new Error('third front unavailable'); return client.lookupLeasedIndex(...args); } };
    } });
    const publication = await owner.publish(publicationInput(network));
    const current = currentIndex(network, publication.publicationId);
    const state = (owner as any).publication(publication.publicationId).store.read();
    const keys: LeasedIndexKeyMaterialV1 = { publicationId: state.publicationId, clientLeaseId: state.clientLeaseId,
      signingKeyPair: { publicKey: decode(state.signingPublicKey), secretKey: decode(state.signingSecretKey) },
      mailboxKeyPair: { publicKey: decode(state.mailboxPublicKey), secretKey: decode(state.mailboxSecretKey) }, mailboxId: state.mailboxId };
    const competing = createLeasedIndexV1({ groupId: current.groupId, itemType: current.itemType,
      derivationId: current.derivationId, fingerprintEpoch: current.fingerprint.epoch,
      fingerprint: decode(current.fingerprint.value), originalCommitment: current.original.commitment,
      leaseSequence: current.leaseSequence, semanticRevision: current.semanticRevision,
      createdAt: current.createdAt - 1, expiresAt: current.expiresAt - 1 }, keys);
    network.leased[2] = new LeasedIndexStore();
    expect(network.leased[2].apply(JSON.stringify(competing), NOW).status).toBe('accepted');
    const writes = network.submitCalls;
    hidden = true;
    await expect(owner.withdraw(publication.publicationId)).rejects.toThrow('Publication must reconcile ready');
    expect((owner as any).publication(publication.publicationId).store.currentOperation().kind).toBe('leased-discovery-index');
    expect(owner.listPublications()[0]).toMatchObject({ locallyWithdrawn: true, propagationPending: true });
    expect(network.submitCalls).toBe(writes);
    hidden = false;
    await expect(owner.withdraw(publication.publicationId)).rejects.toThrow('Publication must reconcile ready');
    expect(owner.listPublications()[0]).toMatchObject({ state: 'conflict', locallyWithdrawn: true });
    expect(network.submitCalls).toBe(writes);
  });

  it.each([false, true])('converges a locally denied withdrawal after an identical front returns (restart=%s)', async restart => {
    const network = new MemoryClientHeldNetwork(directory('withdraw-return-network'), () => NOW, 3);
    const root = directory('withdraw-return'), identity = generateIdentity();
    let unavailable = false;
    const options: Partial<ClientHeldRuntimeOptions> = { transportFactory(destination, provider) {
      const client = network.transportFactory(destination, provider);
      return { ...client, async lookupLeasedIndex(...args) {
        if (unavailable && destination.relayId === network.destinations[2].relayId) throw new Error('temporarily unavailable');
        return client.lookupLeasedIndex(...args);
      } };
    } };
    let owner = await start(root, identity, network, options);
    const publication = await owner.publish(publicationInput(network));
    unavailable = true;
    await expect(owner.withdraw(publication.publicationId)).rejects.toThrow('Publication must reconcile ready');
    expect(owner.isLocallyWithdrawn(publication.publicationId)).toBe(true);
    if (restart) { await owner.stop(); unavailable = false; owner = await start(root, identity, network, options); }
    else { unavailable = false; await owner.runOnce(); }
    expect(owner.listPublications()[0]).toMatchObject({ state: 'withdrawn', propagationPending: false, pending: false });
    expect(network.leased.every(relay => JSON.parse(relay.getExactBytes(publication.publicationId)!).kind === 'leased-discovery-withdrawal')).toBe(true);
  });

  it('sends only terminal bytes for a never-dispatched locally cancelled publication', async () => {
    const network = new MemoryClientHeldNetwork(directory('withdraw-local-network'), () => NOW, 3);
    let enabled = false;
    const owner = await start(directory('withdraw-local'), generateIdentity(), network, { networkEnabled: () => enabled });
    const publication = await owner.publish(publicationInput(network));
    await expect(owner.withdraw(publication.publicationId)).rejects.toThrow('Publication must reconcile ready');
    expect(network.submits).toEqual([]);
    enabled = true; owner.networkConfigurationChanged(); await owner.runOnce();
    expect(owner.listPublications()[0]).toMatchObject({ state: 'withdrawn', propagationPending: false });
    expect(network.submits).toHaveLength(3);
    expect(network.submits.every(submission => JSON.parse(submission.bytes).kind === 'leased-discovery-withdrawal')).toBe(true);
  });

  it.each(['missing', 'older'] as const)('converges a pending local withdrawal when every front answers with a %s placement', async mode => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('withdraw-stale-network'), () => now, 3);
    const owner = await start(directory('withdraw-stale'), generateIdentity(), network);
    const publication = await owner.publish(publicationInput(network));
    const predecessor = network.leased[2].getExactBytes(publication.publicationId)!;
    now += DAY; await owner.runOnce();
    const successor = network.leased[0].getExactBytes(publication.publicationId)!;
    network.leased[2] = new LeasedIndexStore();
    if (mode === 'older') expect(network.leased[2].apply(predecessor, now).status).toBe('accepted');
    const before = network.submits.length;
    const result = await owner.withdraw(publication.publicationId);
    expect(result).toMatchObject({ state: 'withdrawn', locallyWithdrawn: true, propagationPending: false });
    expect(network.submits.slice(before)).toHaveLength(3);
    expect(network.submits.slice(before).every(submission => JSON.parse(submission.bytes).kind === 'leased-discovery-withdrawal')).toBe(true);
    expect(network.leased.every(relay => JSON.parse(relay.getExactBytes(publication.publicationId)!).kind === 'leased-discovery-withdrawal')).toBe(true);
  });

  it('does not reuse terminal placement after a same-identity endpoint change and offline restart', async () => {
    const network = new MemoryClientHeldNetwork(directory('withdraw-roster-network'), () => NOW, 3);
    const root = directory('withdraw-roster'), identity = generateIdentity();
    const owner = await start(root, identity, network);
    const publication = await owner.publish(publicationInput(network));
    expect((await owner.withdraw(publication.publicationId)).propagationPending).toBe(false);
    await owner.rebind(network.destinations.map(front => ({ ...front, relayUrl: front.relayUrl.replace('2000', '2100') })));
    await owner.stop();
    const reopened = await start(root, identity, network, { networkEnabled: false });
    expect(reopened.listPublications()[0]).toMatchObject({ locallyWithdrawn: true, propagationPending: true, pending: true });
  });

  it('treats a legacy cleared withdrawal as unverified when reopening offline', async () => {
    const network = new MemoryClientHeldNetwork(directory('legacy-withdraw-network'), () => NOW, 3);
    const root = directory('legacy-withdraw'), identity = generateIdentity(), owner = await start(root, identity, network);
    const publication = await owner.publish(publicationInput(network));
    await owner.withdraw(publication.publicationId); await owner.stop();
    const local = localKeys(identity, root, publication.publicationId);
    const { withdrawalPlacement, ...legacy } = local.store.read();
    (local.store as any).snapshot.write({ ...legacy, pendingBytes: null }); local.store.close();
    const lookups = network.lookupCalls;
    const reopened = await start(root, identity, network, { networkEnabled: false });
    expect(reopened.listPublications()[0]).toMatchObject({ locallyWithdrawn: true, propagationPending: true, pending: true });
    expect(network.lookupCalls).toBe(lookups);
  });

  it('clears a partial withdrawal error when its signed bytes are already on all selected relays', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-withdraw-repair'), () => now, 5);
    let failWithdrawal = false;
    const runtime = await start(directory('withdraw-repair'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async submitLeasedIndexOperation(bytes: string) {
          if (failWithdrawal && destination.relayId === network.destinations[4].relayId) {
            throw new Error('injected missing withdrawal');
          }
          return client.submitLeasedIndexOperation(bytes);
        } };
      },
    });
    const publication = await runtime.publish(publicationInput(network));
    failWithdrawal = true;
    const partial = await runtime.withdraw(publication.publicationId);
    expect(partial.errors.length).toBeGreaterThan(0);
    const withdrawal = network.leased[0].getExactBytes(publication.publicationId)!;
    network.leased[4].apply(withdrawal, now);
    const previous = network.submits.length;
    now += 60_000;
    await runtime.runOnce({ scheduled: true });
    expect(runtime.listPublications()[0]).toMatchObject({ state: 'withdrawn', errors: [] });
    expect(network.submits).toHaveLength(previous);
    const settledLookups = network.lookupCalls;
    now += 5_000;
    await runtime.runOnce({ scheduled: true });
    expect(network.lookupCalls).toBe(settledLookups);
    now += 55_000;
    await runtime.runOnce({ scheduled: true });
    expect(network.lookupCalls).toBe(settledLookups + 5);
    await runtime.runOnce();
    expect(network.lookupCalls).toBe(settledLookups + 10);
  });

  it.each([
    { refusal: 'rate_limited', elapsed: 60_000 },
    { refusal: 'private_destination_unavailable', elapsed: 0 },
  ])('recovers partial searches after $refusal', async ({ refusal, elapsed }) => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-search-diagnostics'), () => now);
    let reject = true;
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']> = (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return {
        ...client,
        async searchLeasedIndexes(request: Parameters<typeof client.searchLeasedIndexes>[0]) {
          if (reject && destination.relayId === network.destinations[0].relayId) throw new Error(refusal);
          return client.searchLeasedIndexes(request);
        },
      };
    };
    const runtime = await start(directory('search-diagnostics'), generateIdentity(), network, { transportFactory: factory });
    const published = await runtime.publish(publicationInput(network));
    const result = await runtime.searchDetailed({
      groupId: 'public', itemType: 'offer', fingerprintEpoch: 'epoch-1',
      fingerprint: new Uint8Array(64).fill(7), destinations: network.destinations,
    });
    expect(result.operations.map(operation => operation.publicationId)).toEqual([published.publicationId]);
    expect(result.rejectedRoutes).toEqual([{ relayId: network.destinations[0].relayId, error: refusal }]);
    reject = false;
    now += elapsed;
    expect(await runtime.search({
      groupId: 'public', itemType: 'offer', fingerprintEpoch: 'epoch-1',
      fingerprint: new Uint8Array(64).fill(7), destinations: network.destinations,
    })).toHaveLength(1);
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
    const senderCalls = { deposits: 0, ackFetches: 0, lookups: 0 };
    const sender = await start(senderRoot, senderIdentity, network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return {
          ...client,
          depositOfflineDiscoveryReserved(...args) {
            senderCalls.deposits++;
            return client.depositOfflineDiscoveryReserved(...args);
          },
          fetchOfflineDiscoveryAck(...args) {
            senderCalls.ackFetches++;
            return client.fetchOfflineDiscoveryAck(...args);
          },
          lookupLeasedIndex(...args) {
            senderCalls.lookups++;
            return client.lookupLeasedIndex(...args);
          },
        };
      },
    });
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
    expect(senderCalls).toEqual({ deposits: 3, ackFetches: 0, lookups: 0 });

    await sender.runOnce();
    expect(senderCalls).toEqual({ deposits: 3, ackFetches: 3, lookups: 3 });

    await owner.runOnce();
    expect(owner.listOfflineInbox().map(item => item.requestId)).toEqual([request.requestId]);
    expect(owner.listOfflineRequests()).toEqual([]);
    const drained = await sender.runOnce();
    expect(drained.offlineRequests[0].state).toBe('acknowledged');
    expect(drained.offlineRequests[0].generations[0].acknowledged).toBe(true);
    expect(senderCalls).toEqual({ deposits: 3, ackFetches: 6, lookups: 6 });

    await sender.stop();
    runtimes.splice(runtimes.indexOf(sender), 1);
    const restarted = await start(senderRoot, senderIdentity, network);
    expect(restarted.listOfflineRequests()).toHaveLength(1);
    expect(restarted.listOfflineRequests()[0].requestId).toBe(request.requestId);
    expect(restarted.listOfflineRequests()[0].state).toBe('acknowledged');
  });

  it('keeps one verified replica stored and polls for its ACK without redepositing', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-stored'), () => NOW, 1);
    const owner = await start(directory('owner-stored'), generateIdentity(), network);
    const sender = await start(directory('sender-stored'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    const request = await sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations, payload: 'single copy', replyCapability: 'reply',
      expiresAt: NOW + DAY,
    });
    expect(request.state).toBe('stored');
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].state).toBe('stored');
    expect(network.deposits).toHaveLength(1);
    await owner.runOnce();
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
    expect(network.deposits).toHaveLength(1);
  });

  it('refuses to infer a destination for a reopened legacy deposit', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-legacy'), () => NOW, 1);
    const owner = await start(directory('owner-legacy'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    const identity = generateIdentity();
    const root = directory('sender-legacy');
    const store = OfflineRequestStore.open({
      path: join(root, 'client-held-offline.json'), encryptionKey: deriveClientHeldOfflineStoreKey(identity), now: () => NOW,
    });
    const deposit = store.createDeposit({
      index: currentIndex(network, published.publicationId), requestNonce: new Uint8Array(16).fill(1),
      payload: 'legacy', replyCapability: 'reply', createdAt: NOW, expiresAt: NOW + DAY,
      admission: TEST_ADMISSION, selectedRelayIds: network.destinations.map(destination => destination.relayId),
    });
    store.close();
    const transportFactory = vi.fn(network.transportFactory);
    const sender = await start(root, identity, network, { transportFactory });
    const report = await sender.runOnce();
    expect(report.errors).toContain(`${deposit.requestId}: Exact destination reservations are required`);
    expect(report.offlineRequests[0].state).toBe('held');
    expect(transportFactory).not.toHaveBeenCalled();
  });

  it.each([1, 3])('retries only the missing receipt after reopening with %i selected destinations', async count => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-retry'), () => now, count);
    const owner = await start(directory('owner-retry'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    let reservations = 0;
    const senderRoot = directory('sender-retry');
    const senderIdentity = generateIdentity();
    const senderOptions: Partial<ClientHeldRuntimeOptions> = {
      admissionWallet: {
        provider: () => (context: AdmissionCapabilityRequestContextV2) => {
          if (context.action === 'mailbox-deposit') reservations++;
          return structuredClone(TEST_ADMISSION);
        },
      },
    };
    const sender = await start(senderRoot, senderIdentity, network, senderOptions);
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
    expect(sender.listOfflineRequests()[0].generations[0].receiptCount).toBe(count - 1);
    await sender.stop();
    const restarted = await start(senderRoot, senderIdentity, network, senderOptions);
    expect(network.deposits).toHaveLength(count + 1);
    expect(network.deposits[count].bytes).toBe(network.deposits[0].bytes);
    expect(network.deposits[count].reservation).toEqual(network.deposits[0].reservation);
    expect(reservations).toBe(count);
    expect(network.deposits[count].relayId).toBe(network.deposits[0].relayId);
    expect(restarted.listOfflineRequests()[0].generations[0].receiptCount).toBe(count);
    expect(restarted.listOfflineRequests()[0].state).toBe(count === 1 ? 'stored' : 'queued');
  });

  it('does not let maintenance overtake initial deposit and keeps the original reservation across rebind', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-initial-deposit-rebind'), () => NOW, 1);
    const replacement = new MemoryClientHeldNetwork(directory('network-initial-deposit-other'), () => NOW, 1);
    replacement.destinations[0].relayUrl = 'ws://127.0.0.1:20001/';
    const owner = await start(directory('owner-initial-deposit-rebind'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    let blocked = true;
    let ackProbes = 0;
    let entered!: () => void;
    let release!: () => void;
    const committed = new Promise<void>(resolve => { entered = resolve; });
    const pause = new Promise<void>(resolve => { release = resolve; });
    const sender = await start(directory('sender-initial-deposit-rebind'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const fixture = destination.relayId === network.destinations[0].relayId ? network : replacement;
        const client = fixture.transportFactory(destination, provider);
        return {
          ...client,
          async depositOfflineDiscoveryReserved(...args) {
            const result = await client.depositOfflineDiscoveryReserved(...args);
            if (blocked) {
              blocked = false;
              entered();
              await pause;
            }
            return result;
          },
          fetchOfflineDiscoveryAck(...args) {
            ackProbes++;
            return client.fetchOfflineDiscoveryAck(...args);
          },
        };
      },
    });
    const sending = sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations,
      payload: 'deposit fenced at rebind',
      replyCapability: 'reply-capability',
      expiresAt: NOW + DAY,
    });
    await committed;
    const maintenance = sender.runOnce();
    void maintenance.catch(() => undefined);
    const sendingRejected = expect(sending).rejects.toThrow();
    try {
      await new Promise(resolve => setImmediate(resolve));
      expect(ackProbes).toBe(0);
      expect(network.deposits).toHaveLength(1);
    } finally {
      const rebinding = sender.rebind(replacement.destinations);
      release();
      await Promise.allSettled([maintenance, sending]);
      await rebinding;
    }
    await sendingRejected;
    await sender.runOnce();
    expect(replacement.deposits).toEqual([]);
    expect(network.deposits).toHaveLength(2);
    expect(network.deposits[1]).toEqual(network.deposits[0]);
    expect(sender.listOfflineRequests()[0].state).toBe('stored');
  });

  it('stops waking an acknowledged sender after its ACK lookup recovers', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-ack-retry-timer'), () => NOW, 5);
    const owner = await start(directory('owner-ack-retry-timer'), generateIdentity(), network);
    const publication = await owner.publish(publicationInput(network));
    const scheduler = new ManualScheduler();
    const sender = await start(directory('sender-ack-retry-timer'), generateIdentity(), network, {
      autoSchedule: true, scheduler, random: () => 0,
    });
    const request = await sender.requestOfflineDiscovery({
      index: currentIndex(network, publication.publicationId), destinations: network.destinations,
      payload: 'retry timer control', replyCapability: 'reply-capability', expiresAt: NOW + DAY,
    });
    network.failAckFetches = true;
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0].state).toBe('queued');
    expect(scheduler.hasPending()).toBe(true);
    await owner.refreshMailboxes();
    network.failAckFetches = false;
    await sender.runOnce();
    expect(sender.listOfflineRequests()[0]).toMatchObject({ requestId: request.requestId, state: 'acknowledged' });
    expect(scheduler.hasPending()).toBe(false);
    const lookups = network.lookupCalls;
    await sender.runOnce();
    expect(network.lookupCalls - lookups).toBe(5);
  });

  it.each([false, true])('reads each complete relay mailbox once and keeps older generation fallback (full page %s)', async fullPage => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-mailbox-scan'), () => now, 3);
    const calls: number[] = [];
    const owner = await start(directory('owner-mailbox-scan'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        const replica = network.destinations.findIndex(d => d.relayId === destination.relayId);
        return { ...client,
          async submitLeasedIndexOperation(bytes) {
            if (replica === 2 && now > NOW) throw new Error('injected replica lag');
            return client.submitLeasedIndexOperation(bytes);
          },
          async fetchOfflineDiscovery(request) {
            calls.push(replica);
            const current = network.leased[replica].currentByPublication(request.publicationId);
            if (!current || createLeasedIndexGenerationIdV1(current) !== request.generationId) throw new Error('stale_or_quarantined');
            const result = await client.fetchOfflineDiscovery(request);
            return fullPage && replica === 0 && result.length ? Array<string>(OFFLINE_FETCH_PAGE_LIMIT).fill(result[0]) : result;
          },
        };
      },
    });
    const publication = await owner.publish(publicationInput(network));
    const sender = await start(directory('sender-mailbox-scan'), generateIdentity(), network);
    const request = await sender.requestOfflineDiscovery({
      index: currentIndex(network, publication.publicationId), destinations: network.destinations,
      payload: 'persist before renewal', replyCapability: 'reply-capability', expiresAt: NOW + 6 * DAY,
    });
    now += DAY;
    await owner.runOnce();
    expect(calls).toEqual(fullPage ? [0, 1, 2, 0, 2] : [0, 1, 2, 2]);
    expect(owner.listOfflineInbox().map(entry => entry.requestId)).toEqual([request.requestId]);
    expect((await sender.refreshMailboxes()).errors).toEqual([]);
    expect(sender.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
  });

  it.each([2, 3, 4])('reports queued only after three matching receipts when %i of five replicas can verify the index', async count => {
    const network = new MemoryClientHeldNetwork(directory('five-replica-placement'), () => NOW, 5);
    const owner = await start(directory('owner'), generateIdentity(), network);
    const publication = await owner.publish({ ...publicationInput(network), selectedRelays: network.destinations.slice(0, count) });
    const sender = await start(directory('sender'), generateIdentity(), network);
    const sending = sender.requestOfflineDiscovery({
      index: currentIndex(network, publication.publicationId), destinations: network.destinations,
      expiresAt: NOW + DAY, payload: 'different authenticated placements', replyCapability: 'reply',
    });
    if (count < 3) await expect(sending).rejects.toThrow('verification_unavailable');
    else expect((await sending).state).toBe('queued');
    const [durable] = sender.listOfflineRequests();
    expect(durable.generations[0]).toMatchObject({ receiptCount: count, acknowledged: false });
    expect(durable.state).toBe(count < 3 ? 'stored' : 'queued');
    if (count >= 3) {
      await owner.refreshMailboxes();
      await sender.refreshMailboxes();
      expect(sender.listOfflineRequests()[0].state).toBe('acknowledged');
    }
  });

  it('preserves an explicit withdrawn result even when other replicas have a receipt quorum', async () => {
    const network = new MemoryClientHeldNetwork(directory('withdrawal-placement'), () => NOW, 5);
    const owner = await start(directory('owner'), generateIdentity(), network);
    const publication = await owner.publish(publicationInput(network));
    const sender = await start(directory('sender'), generateIdentity(), network, {
      transportFactory: (destination, provider) => {
        const client = network.transportFactory(destination, provider);
        return destination.relayId === network.destinations[4].relayId
          ? { ...client, depositOfflineDiscoveryReserved: async () => ({ status: 'withdrawn' }) } : client;
      },
    });
    await expect(sender.requestOfflineDiscovery({
      index: currentIndex(network, publication.publicationId), destinations: network.destinations,
      expiresAt: NOW + DAY, payload: 'withdrawal cannot be hidden', replyCapability: 'reply',
    })).rejects.toThrow('withdrawn');
    expect(sender.listOfflineRequests()[0].generations[0]).toMatchObject({ receiptCount: 4, acknowledged: false });
  });

  it('redeposits an initially accepted request after the target refreshes before scheduled maintenance', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-deposit-delayed-refresh'), () => now);
    const owner = await start(directory('owner-deposit-delayed-refresh'), generateIdentity(), network);
    const publication = await owner.publish(publicationInput(network));
    const scheduler = new ManualScheduler();
    const sender = await start(directory('sender-deposit-delayed-refresh'), generateIdentity(), network, {
      scheduler, autoSchedule: true,
    });
    const original = currentIndex(network, publication.publicationId);
    const request = await sender.requestOfflineDiscovery({
      index: original,
      destinations: network.destinations,
      payload: 'refresh during maintenance',
      replyCapability: 'reply-capability',
      expiresAt: NOW + 6 * DAY,
    });
    expect(request.state).toBe('queued');
    expect(request.generations).toHaveLength(1);
    expect(scheduler.delays.at(-1)).toBe(1_000);

    now += DAY;
    await owner.runOnce();
    scheduler.fire();
    expect((await sender.runOnce()).offlineRequests[0].generations).toHaveLength(2);
    expect(network.deposits).toHaveLength(6);

    await expect(sender.requestOfflineDiscovery({
      index: original,
      destinations: network.destinations,
      payload: 'already stale before first deposit',
      replyCapability: 'reply-capability',
      expiresAt: NOW + 6 * DAY,
    })).rejects.toThrow('Selected relay did not return its exact deposit receipt');
    expect(sender.listOfflineRequests().find(entry => entry.requestId !== request.requestId)?.state).toBe('outcome-unknown');
  });

  it('recovers partial reservations after restart without sending or reallocating before recovery', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-initial-partial-reservation'), () => NOW);
    const owner = await start(directory('owner-initial-partial-reservation'), generateIdentity(), network);
    const published = await owner.publish(publicationInput(network));
    const identity = generateIdentity();
    const root = directory('sender-initial-partial-reservation');
    const attempts: AdmissionCapabilityRequestContextV2[] = [];
    let interrupt = true;
    const options: Partial<ClientHeldRuntimeOptions> = {
      admissionWallet: {
        provider: () => (context: AdmissionCapabilityRequestContextV2) => {
          if (context.action === 'mailbox-deposit') {
            attempts.push(context);
            if (interrupt && attempts.length === 2) throw new Error('injected partial reservation');
          }
          return structuredClone(TEST_ADMISSION);
        },
      },
    };
    const sender = await start(root, identity, network, options);
    await expect(sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations,
      payload: 'must have every exact reservation',
      replyCapability: 'reply-capability',
      expiresAt: NOW + DAY,
    })).rejects.toThrow('injected partial reservation');
    expect(network.deposits).toEqual([]);

    await sender.stop();
    interrupt = false;
    const recovered = await start(root, identity, network, options);
    expect(recovered.listOfflineRequests()[0].state).toBe('queued');
    expect(network.deposits).toHaveLength(3);
    const first = network.deposits.find(deposit => deposit.reservation.relayUrl === attempts[0].relayUrl);
    expect(first?.reservation.requestBinding).toBe(attempts[0].requestBinding);
    expect(attempts.map(attempt => attempt.relayUrl)).toEqual([
      network.destinations[0].relayUrl, network.destinations[1].relayUrl,
      network.destinations[1].relayUrl, network.destinations[2].relayUrl,
    ]);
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

  it('replays one exact recipient ACK across five independent replica deliveries and a restart', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('repeated-inbox'), () => now, 5);
    const acknowledgements: string[] = [];
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']> = (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return {
        ...client,
        async acknowledgeOfflineDiscovery(bytes) {
          acknowledgements.push(bytes);
          return client.acknowledgeOfflineDiscovery(bytes);
        },
      };
    };
    const ownerRoot = directory('repeat-receiver');
    const ownerIdentity = generateIdentity();
    let owner = await start(ownerRoot, ownerIdentity, network, { transportFactory: factory });
    const publication = await owner.publish(publicationInput(network));
    const index = currentIndex(network, publication.publicationId);
    const sender = await start(directory('delayed-sender-status'), generateIdentity(), network);
    await sender.requestOfflineDiscovery({
      index, destinations: network.destinations, payload: 'repeat delivery',
      replyCapability: 'reply', createdAt: now, expiresAt: now + DAY,
    });
    await owner.refreshMailboxes();
    await owner.stop();
    now += 1_000;
    owner = await start(ownerRoot, ownerIdentity, network, { transportFactory: factory });
    for (let pass = 0; pass < 3; pass++) {
      now += 1_000;
      await owner.refreshMailboxes();
    }
    await sender.refreshMailboxes();
    expect(sender.listOfflineRequests()[0].state).toBe('acknowledged');
    expect(owner.listOfflineInbox()).toHaveLength(1);
    expect(new Set(acknowledgements).size).toBe(1);
    expect(acknowledgements).toHaveLength(5);
    for (const mailbox of network.mailboxes) expect(mailbox.fetch(index.mailbox.id, now)).toEqual([]);
  });

  it('fetches five independent sender ACK routes concurrently and persists their identical generation ACK', async () => {
    const now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-ack-parallel'), () => now, 5);
    let gated = false;
    let active = 0;
    let maximumActive = 0;
    let calls = 0;
    let ackBytes = '';
    let notifyArrived!: () => void;
    let release!: () => void;
    const arrived = new Promise<void>(resolve => { notifyArrived = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']> = (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return {
        ...client,
        async acknowledgeOfflineDiscovery(bytes: string) {
          const result = await client.acknowledgeOfflineDiscovery(bytes);
          if (result.status === 'ok') ackBytes = bytes;
          return result;
        },
        async fetchOfflineDiscoveryAck(request: Parameters<typeof client.fetchOfflineDiscoveryAck>[0]) {
          if (!gated) return client.fetchOfflineDiscoveryAck(request);
          calls++;
          active++;
          maximumActive = Math.max(maximumActive, active);
          if (calls === 5) notifyArrived();
          await gate;
          active--;
          return { status: 'acknowledged' as const, ackBytes };
        },
      };
    };
    const owner = await start(directory('owner-ack-parallel'), generateIdentity(), network, { transportFactory: factory });
    const published = await owner.publish(publicationInput(network));
    const senderRoot = directory('sender-ack-parallel');
    const senderIdentity = generateIdentity();
    const sender = await start(senderRoot, senderIdentity, network, { transportFactory: factory });
    const request = await sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations,
      payload: 'parallel ACK fetch',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + 6 * DAY,
    });
    await owner.runOnce();
    expect(ackBytes).not.toBe('');
    for (const mailbox of network.mailboxes) expect(mailbox.acknowledge(ackBytes, now).status).toMatch(/^(acknowledged|duplicate)$/);
    gated = true;
    const draining = sender.runOnce();
    await arrived;
    expect(maximumActive).toBe(5);
    release();
    await draining;
    expect(calls).toBe(5);
    expect(sender.listOfflineRequests()).toHaveLength(1);
    expect(sender.listOfflineRequests()[0].state).toBe('acknowledged');
    expect(sender.listOfflineRequests()[0].requestId).toBe(request.requestId);
    expect(sender.listOfflineRequests()[0].generations).toEqual([
      { generationId: request.generations[0].generationId, receiptCount: 5, acknowledged: true },
    ]);
    for (const mailbox of network.mailboxes) expect(mailbox.fetch(currentIndex(network, published.publicationId).mailbox.id, now)).toEqual([]);
    await sender.stop();
    runtimes.splice(runtimes.indexOf(sender), 1);
    const restarted = await start(senderRoot, senderIdentity, network, { transportFactory: factory });
    expect(restarted.listOfflineRequests()[0].state).toBe('acknowledged');
    expect(restarted.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
    expect(calls).toBe(5);
  });

  it.each(['runOnce', 'refreshMailboxes'] as const)('fails closed on valid t1/t2 ACK conflicts without draining an old generation (%s)', async mode => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-ack-conflict'), () => now, 5);
    const ownerIdentity = generateIdentity();
    const ownerRoot = directory('owner-ack-conflict');
    let conflictingAcks: string[] = [];
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']> = (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return {
        ...client,
        async fetchOfflineDiscoveryAck(request: Parameters<typeof client.fetchOfflineDiscoveryAck>[0]) {
          const relayIndex = network.destinations.findIndex(candidate => candidate.relayId === destination.relayId);
          if (conflictingAcks.length && request.generationId === conflictingGenerationId) {
            if (relayIndex < 2) return { status: 'acknowledged' as const, ackBytes: conflictingAcks[relayIndex] };
            return { status: 'not_found' as const };
          }
          if (conflictingAcks.length) return { status: 'pending' as const };
          return client.fetchOfflineDiscoveryAck(request);
        },
      };
    };
    let owner = await start(ownerRoot, ownerIdentity, network);
    const published = await owner.publish(publicationInput(network));
    const sender = await start(directory('sender-ack-conflict'), generateIdentity(), network, { transportFactory: factory });
    const request = await sender.requestOfflineDiscovery({
      index: currentIndex(network, published.publicationId),
      destinations: network.destinations,
      payload: 'conflicting signed ACKs',
      replyCapability: 'reply-capability',
      createdAt: now,
      expiresAt: now + 6 * DAY,
    });
    await owner.runOnce();
    const originalRequest = owner.listOfflineInbox()[0];
    const originalIndex = currentIndex(network, published.publicationId);
    await owner.stop();
    runtimes.splice(runtimes.indexOf(owner), 1);
    const local = localKeys(ownerIdentity, ownerRoot, published.publicationId);
    const first = serializeOfflineDiscoveryAckV1(createOfflineDiscoveryAckV1(originalRequest, originalIndex, local.keys, now + 1));
    const second = serializeOfflineDiscoveryAckV1(createOfflineDiscoveryAckV1(originalRequest, originalIndex, local.keys, now + 2));
    local.store.close();
    owner = await start(ownerRoot, ownerIdentity, network);
    expect(first).not.toBe(second);
    const deposit = parseOfflineDiscoveryDepositV1(network.deposits[0].bytes);
    for (const bytes of [first, second]) {
      expect(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(bytes), deposit, originalIndex)).toBe(true);
    }
    const conflictingGenerationId = request.generations[0].generationId;
    conflictingAcks = [first, second];

    now += DAY;
    await owner.runOnce();
    await sender[mode]();
    expect(sender.listOfflineRequests()[0].generations).toHaveLength(2);
    expect(sender.listOfflineRequests()[0].generations.map(generation => generation.acknowledged)).toEqual([false, false]);

    now += DAY;
    await owner.runOnce();
    await sender[mode]();
    expect(sender.listOfflineRequests()[0].state).toBe('drain_required');
    expect(sender.listOfflineRequests()[0].generations).toHaveLength(2);
    expect(sender.listOfflineRequests()[0].generations.map(generation => generation.acknowledged)).toEqual([false, false]);
  });
});

function testGate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}

describe('ClientHeldRuntime content and lifecycle', () => {
  it('settles content waiters on an early failure and preserves a later full-run failure', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-content-status-failure'), () => NOW);
    const runtime = await start(directory('content-status-failure'), generateIdentity(), network);
    const internal = runtime as unknown as { contentStore(): unknown };
    vi.spyOn(internal, 'contentStore').mockImplementationOnce(() => { throw new Error('injected content-store read failure'); });
    const early = runtime.runThroughContentPolls();
    await Promise.all([
      expect(early.contentPolled).rejects.toThrow('injected content-store read failure'),
      expect(early.completion).rejects.toThrow('injected content-store read failure'),
    ]);

    vi.spyOn(runtime, 'listPublications').mockImplementationOnce(() => { throw new Error('injected report failure'); });
    const late = runtime.runThroughContentPolls();
    const completion = expect(late.completion).rejects.toThrow('injected report failure');
    await expect(late.contentPolled).resolves.toBeUndefined();
    await completion;
  });

  it('shares one new run between readers arriving after recovery admission closes', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-late-reads'), () => NOW);
    const runtime = await start(directory('late-reads'), generateIdentity(), network);
    const reads: ReturnType<typeof runtime.runThroughContentPolls>[] = [];
    vi.spyOn(runtime, 'listPublications').mockImplementationOnce(() => {
      reads.push(runtime.runThroughContentPolls(), runtime.runThroughContentPolls());
      return [];
    });
    const first = runtime.runOnce();
    await first;
    expect(reads).toHaveLength(2);
    expect(reads[0].completion).not.toBe(first);
    expect(reads[0].completion).toBe(reads[1].completion);
    await Promise.all(reads.flatMap(read => [read.contentPolled, read.completion]));
  });

  it.each([false, true])('keeps content status free of mailbox traffic and preserves explicit maintenance (legacy option %s)', async scoped => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-scoped-content-status'), () => now, 5);
    let fetches = 0, lookups = 0;
    const runtime = await start(directory('scoped-content-status'), generateIdentity(), network, {
      experimentalScopedContentStatus: scoped,
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          fetches++;
          return client.fetchOfflineDiscovery(request);
        }, async lookupLeasedIndex(request) {
          lookups++;
          return client.lookupLeasedIndex(request);
        } };
      },
    });
    await runtime.publish(publicationInput(network));
    await runtime.refreshMailboxes();
    expect(fetches).toBe(5);
    const lookupsBeforeStatus = lookups;
    now += 5_001;
    await runtime.runThroughContentPolls().completion;
    expect(fetches).toBe(5);
    await runtime.refreshMailboxes();
    expect(fetches).toBe(10);
    now += DAY;
    await runtime.runThroughContentPolls().completion;
    expect(fetches).toBe(10);
    expect(lookups).toBe(lookupsBeforeStatus);
    expect(runtime.listPublications()[0].createdAt).toBe(NOW);
    await runtime.runOnce({ scheduled: true });
    expect(fetches).toBe(15);
    expect(lookups).toBeGreaterThan(lookupsBeforeStatus);
    expect(runtime.listPublications()[0].createdAt).toBe(now);
  });

  it.each([false, true])('preserves a committed response when the original send acknowledgement settles late (lost: %s)', async lost => {
    const network = new MemoryClientHeldNetwork(directory('network-late-request-ack'), () => NOW, 1);
    const owner = await start(directory('late-request-ack-owner'), generateIdentity(), network);
    const entered = testGate<void>(), release = testGate<void>();
    const requester = await start(directory('late-request-ack-requester'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async sendContentOperation(...args) {
          const result = await client.sendContentOperation(...args);
          entered.resolve(); await release.promise;
          if (lost) throw new Error('injected late sender acknowledgement loss');
          return result;
        } };
      },
    });
    const own = await owner.publish(publicationInput(network));
    const peer = await requester.publish({ ...publicationInput(network), itemType: 'offer' });
    const a = generateRelationshipKeyMaterial(), b = generateRelationshipKeyMaterial();
    const channelId = createPairwiseChannelId(`match_${'L'.repeat(43)}`, a.relationshipId, b.relationshipId);
    await owner.registerContentChannel({ channelId, localPublicationId: own.publicationId,
      partnerPublicationId: peer.publicationId, localRelationshipKeys: a,
      partnerRelationshipId: b.relationshipId, partnerRelationshipKey: Buffer.from(b.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(a.channelKeyPair.secretKey, b.channelKeyPair.publicKey) });
    await requester.registerContentChannel({ channelId, localPublicationId: peer.publicationId,
      partnerPublicationId: own.publicationId, localRelationshipKeys: b,
      partnerRelationshipId: a.relationshipId, partnerRelationshipKey: Buffer.from(a.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(b.channelKeyPair.secretKey, a.channelKeyPair.publicKey) });
    const creating = requester.requestContent({ channelId, index: currentIndex(network, own.publicationId), createdAt: NOW, expiresAt: NOW + 60_000 });
    void creating.catch(() => undefined);
    let read: ReturnType<typeof requester.runThroughContentPolls> | undefined;
    try {
      await entered.promise;
      const requestId = requester.listContentRequests()[0].requestId;
      await owner.runOnce();
      await owner.grantContent({ requestId, createdAt: NOW, expiresAt: NOW + 60_000 });
      read = requester.runThroughContentPolls();
      await read.contentPolled;
      expect(requester.listContentRequests()[0].state).toBe('completed');
      release.resolve();
      await expect(creating).resolves.toBe(requestId);
      await read.completion;
      expect(requester.listContentPendingOperations()).toEqual([]);
      expect(new TextDecoder().decode(requester.receivedContent(requestId))).toBe('runtime exact original');
    } finally { release.resolve(); await creating.catch(() => undefined); await read?.completion.catch(() => undefined); }
  });

  async function startupContentPair(name: string) {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory(`network-${name}`), () => now, 1);
    const ownerRoot = directory(`${name}-owner`), requesterRoot = directory(`${name}-requester`);
    const ownerIdentity = generateIdentity(), requesterIdentity = generateIdentity();
    const owner = await start(ownerRoot, ownerIdentity, network), requester = await start(requesterRoot, requesterIdentity, network);
    const own = await owner.publish(publicationInput(network));
    const peer = await requester.publish({ ...publicationInput(network), itemType: 'offer' });
    const a = generateRelationshipKeyMaterial(), b = generateRelationshipKeyMaterial();
    const channelId = createPairwiseChannelId(`match_${'P'.repeat(43)}`, a.relationshipId, b.relationshipId);
    await owner.registerContentChannel({ channelId, localPublicationId: own.publicationId,
      partnerPublicationId: peer.publicationId, localRelationshipKeys: a,
      partnerRelationshipId: b.relationshipId, partnerRelationshipKey: Buffer.from(b.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(a.channelKeyPair.secretKey, b.channelKeyPair.publicKey) });
    await requester.registerContentChannel({ channelId, localPublicationId: peer.publicationId,
      partnerPublicationId: own.publicationId, localRelationshipKeys: b,
      partnerRelationshipId: a.relationshipId, partnerRelationshipKey: Buffer.from(a.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(b.channelKeyPair.secretKey, a.channelKeyPair.publicKey) });
    const requestId = await requester.requestContent({ channelId, index: currentIndex(network, own.publicationId), createdAt: now, expiresAt: now + 60_000 });
    await owner.runOnce();
    return { network, ownerRoot, requesterRoot, ownerIdentity, requesterIdentity, owner, requester, own, requestId, tick: () => { now++; return now; } };
  }

  it('commits restored incoming content before starting the single publication and inbox wave', async () => {
    const f = await startupContentPair('receive-first-startup');
    await f.owner.grantContent({ requestId: f.requestId, createdAt: NOW, expiresAt: NOW + 60_000 });
    await f.requester.stop(); runtimes.splice(runtimes.indexOf(f.requester), 1);
    const entered = testGate<void>(), release = testGate<void>(), events: string[] = [];
    const opening = start(f.requesterRoot, f.requesterIdentity, f.network, {
      transportFactory(destination, provider) {
        const client = f.network.transportFactory(destination, provider);
        return { ...client, async pollContent(request) {
          entered.resolve(); await release.promise; return client.pollContent(request);
        }, async acknowledgeContentOperation(request) {
          events.push('content-ack'); return client.acknowledgeContentOperation(request);
        }, async lookupLeasedIndex(request) {
          events.push('publication-read'); return client.lookupLeasedIndex(request);
        }, async fetchOfflineDiscovery(request) {
          events.push('inbox-read'); return client.fetchOfflineDiscovery(request);
        } };
      },
    });
    try {
      await entered.promise;
      await new Promise(resolve => setImmediate(resolve));
      expect(events).toEqual([]);
    } finally { release.resolve(); }
    const reopened = await opening;
    expect(events).toEqual(['content-ack', 'publication-read', 'inbox-read']);
    expect(reopened.listPublications()[0].state).toBe('ready');
    expect(new TextDecoder().decode(reopened.receivedContent(f.requestId))).toBe('runtime exact original');
  });

  it('durably revokes granted pending content when an outage refuses terminal signing', async () => {
    const f = await startupContentPair('refused-withdraw-consent');
    f.network.failNextContentSend = true;
    await expect(f.owner.grantContent({ requestId: f.requestId, createdAt: NOW, expiresAt: NOW + 60_000 })).rejects.toThrow('injected content send failure');
    expect(f.owner.listContentPendingOperations()).toHaveLength(1);
    f.network.failLookups = true;
    await expect(f.owner.withdraw(f.own.publicationId)).rejects.toThrow('Publication must reconcile ready');
    const lookups = f.network.lookupCalls, writes = f.network.submitCalls;
    await f.owner.revise(f.own.publicationId, { originalBytes: new TextEncoder().encode('must not republish') });
    expect(f.network.lookupCalls).toBe(lookups); expect(f.network.submitCalls).toBe(writes);
    expect(f.owner.listContentPendingOperations()).toEqual([]);
    expect(f.owner.listContentGrants()[0].state).toBe('denied');
    await f.owner.stop();
    const sends = f.network.contentSendWhilePollWaiting.length;
    const reopened = await start(f.ownerRoot, f.ownerIdentity, f.network);
    expect(reopened.listContentPendingOperations()).toEqual([]);
    expect(reopened.listContentGrants()[0].state).toBe('denied');
    expect(reopened.isLocallyWithdrawn(f.own.publicationId)).toBe(true);
    expect(f.network.contentSendWhilePollWaiting.length).toBe(sends);
  });

  it('still reconciles a remote withdrawal before retrying any restored content response', async () => {
    const f = await startupContentPair('withdrawal-before-response');
    f.network.failNextContentSend = true;
    await expect(f.owner.grantContent({ requestId: f.requestId, createdAt: NOW, expiresAt: NOW + 60_000 })).rejects.toThrow('injected content send failure');
    expect(f.owner.listContentPendingOperations()).toHaveLength(1);
    await f.owner.stop(); runtimes.splice(runtimes.indexOf(f.owner), 1);
    const local = localKeys(f.ownerIdentity, f.ownerRoot, f.own.publicationId);
    const withdrawal = createLeasedIndexWithdrawalV1(currentIndex(f.network, f.own.publicationId), local.keys, f.tick());
    local.store.close();
    expect(f.network.leased[0].apply(JSON.stringify(withdrawal), f.network.now()).status).toBe('accepted');
    let sends = 0;
    const reopened = await start(f.ownerRoot, f.ownerIdentity, f.network, {
      transportFactory(destination, provider) {
        const client = f.network.transportFactory(destination, provider);
        return { ...client, async sendContentOperation(...args) { sends++; return client.sendContentOperation(...args); } };
      },
    });
    expect(reopened.listPublications()[0].state).toBe('withdrawn');
    expect(reopened.listContentPendingOperations()).toEqual([]);
    expect(reopened.listContentGrants()[0].state).toBe('denied');
    expect(sends).toBe(0);
  });

  it('starts the next due content poll without adding another interval after a long empty poll', async () => {
    let now = NOW, polls = 0;
    const network = new MemoryClientHeldNetwork(directory('network-poll-start-interval'), () => now, 1);
    const scheduler = new ManualScheduler();
    const runtime = await start(directory('poll-start-interval'), generateIdentity(), network, {
      scheduler, autoSchedule: true, random: () => 0, contentPollMs: 8_000,
      transportFactory(destination, provider) {
        return { ...network.transportFactory(destination, provider), async pollContent() {
          polls++; now += 8_000; throw new Error('poll_expired');
        } };
      },
    });
    const publication = await runtime.publish(publicationInput(network));
    const local = generateRelationshipKeyMaterial(), peer = generateRelationshipKeyMaterial();
    await runtime.registerContentChannel({
      channelId: createPairwiseChannelId(`match_${'I'.repeat(43)}`, local.relationshipId, peer.relationshipId),
      localPublicationId: publication.publicationId, partnerPublicationId: publication.publicationId,
      localRelationshipKeys: local, partnerRelationshipId: peer.relationshipId,
      partnerRelationshipKey: Buffer.from(peer.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(local.channelKeyPair.secretKey, peer.channelKeyPair.publicKey),
    });
    await runtime.runThroughContentPolls().completion;
    expect(polls).toBe(1);
    expect(scheduler.delays.at(-1)).toBe(0);
    scheduler.fire();
    await vi.waitFor(() => expect(polls).toBe(2));
  });

  it('keeps an existing retry deadline under frequent content status reads', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-status-timer'), () => now, 1);
    const scheduler = new ManualScheduler();
    const runtime = await start(directory('status-timer'), generateIdentity(), network, {
      scheduler, autoSchedule: true, random: () => 0,
    });
    const publication = await runtime.publish(publicationInput(network));
    const local = generateRelationshipKeyMaterial(), peer = generateRelationshipKeyMaterial();
    await runtime.registerContentChannel({
      channelId: createPairwiseChannelId(`match_${'T'.repeat(43)}`, local.relationshipId, peer.relationshipId),
      localPublicationId: publication.publicationId, partnerPublicationId: publication.publicationId,
      localRelationshipKeys: local, partnerRelationshipId: peer.relationshipId,
      partnerRelationshipKey: Buffer.from(peer.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(local.channelKeyPair.secretKey, peer.channelKeyPair.publicKey),
    });
    await runtime.runThroughContentPolls().completion;
    expect(scheduler.delays.at(-1)).toBe(1_000);
    const armed = scheduler.delays.length;
    for (let read = 0; read < 5; read++) {
      now += 100;
      await runtime.runThroughContentPolls().completion;
    }
    expect(scheduler.hasPending()).toBe(true);
    expect(scheduler.delays).toHaveLength(armed);
  });

  it('performs due full maintenance after its timer fires during a held content status poll', async () => {
    let now = NOW, fetches = 0, polls = 0;
    const network = new MemoryClientHeldNetwork(directory('network-held-status-timer'), () => now, 1);
    const scheduler = new ManualScheduler(), entered = testGate<void>(), release = testGate<void>();
    const runtime = await start(directory('held-status-timer'), generateIdentity(), network, {
      scheduler, autoSchedule: true, random: () => 0,
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async pollContent(request) {
          polls++; entered.resolve(); await release.promise;
          return client.pollContent(request);
        }, async fetchOfflineDiscovery(request) {
          fetches++; return client.fetchOfflineDiscovery(request);
        } };
      },
    });
    const publication = await runtime.publish(publicationInput(network));
    const local = generateRelationshipKeyMaterial(), peer = generateRelationshipKeyMaterial();
    await runtime.registerContentChannel({
      channelId: createPairwiseChannelId(`match_${'S'.repeat(43)}`, local.relationshipId, peer.relationshipId),
      localPublicationId: publication.publicationId, partnerPublicationId: publication.publicationId,
      localRelationshipKeys: local, partnerRelationshipId: peer.relationshipId,
      partnerRelationshipKey: Buffer.from(peer.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(local.channelKeyPair.secretKey, peer.channelKeyPair.publicKey),
    });
    now += DAY;
    const status = runtime.runThroughContentPolls();
    try {
      await entered.promise;
      scheduler.fire();
      expect(runtime.listPublications()[0].createdAt).toBe(NOW);
      expect(fetches).toBe(0);
      release.resolve();
      await status.completion;
      await vi.waitFor(() => expect(runtime.listPublications()[0].createdAt).toBe(now));
      await vi.waitFor(() => expect(fetches).toBe(1));
      expect(polls).toBe(1);
      expect(currentIndex(network, publication.publicationId).leaseSequence).toBe(1);
    } finally { release.resolve(); await status.completion; }
  });

  it.each([8_000, 10_000])('signs the configured %ims receive window without bypassing consent or retrying expiry', async contentPollMs => {
    const network = new MemoryClientHeldNetwork(directory('network-poll-window'), () => NOW, 1);
    const polls: ContentPollRequestV1[] = [];
    const runtime = await start(directory('poll-window'), generateIdentity(), network, {
      contentPollMs,
      transportFactory(destination, provider) {
        return { ...network.transportFactory(destination, provider), async pollContent(request) {
          polls.push(request); throw new Error('poll_expired');
        } };
      },
    });
    const publication = await runtime.publish(publicationInput(network));
    const local = generateRelationshipKeyMaterial(), peer = generateRelationshipKeyMaterial();
    const channelId = createPairwiseChannelId(`match_${'W'.repeat(43)}`, local.relationshipId, peer.relationshipId);
    await runtime.registerContentChannel({ channelId,
      localPublicationId: publication.publicationId, partnerPublicationId: publication.publicationId,
      localRelationshipKeys: local, partnerRelationshipId: peer.relationshipId,
      partnerRelationshipKey: Buffer.from(peer.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(local.channelKeyPair.secretKey, peer.channelKeyPair.publicKey),
    });
    const report = await runtime.runOnce();
    expect(polls).toHaveLength(1);
    expect(polls[0].expiresAt - polls[0].createdAt).toBe(contentPollMs);
    expect(report.errors.some(error => error.includes('poll_expired'))).toBe(true);
    await runtime.setContentConsent(channelId, false);
    await runtime.runOnce();
    expect(polls).toHaveLength(1);
  });

  it('refreshes mailbox status during a content poll and starts another read after inbox dispatch', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-mailbox-read'), () => NOW, 1);
    const pollStarted = testGate<void>(), releasePoll = testGate<void>();
    const inboxStarted = testGate<void>(), releaseInbox = testGate<void>();
    let holdInbox = false, inboxReads = 0, polls = 0;
    const runtime = await start(directory('mailbox-read'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client,
          async pollContent(request) {
            polls++;
            pollStarted.resolve();
            await releasePoll.promise;
            return client.pollContent(request);
          },
          async fetchOfflineDiscovery(request) {
            inboxReads++;
            if (holdInbox) { inboxStarted.resolve(); await releaseInbox.promise; }
            return client.fetchOfflineDiscovery(request);
          },
        };
      },
    });
    const publication = await runtime.publish(publicationInput(network));
    const local = generateRelationshipKeyMaterial(), peer = generateRelationshipKeyMaterial();
    await runtime.registerContentChannel({
      channelId: createPairwiseChannelId(`match_${'M'.repeat(43)}`, local.relationshipId, peer.relationshipId),
      localPublicationId: publication.publicationId, partnerPublicationId: publication.publicationId,
      localRelationshipKeys: local, partnerRelationshipId: peer.relationshipId,
      partnerRelationshipKey: Buffer.from(peer.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(local.channelKeyPair.secretKey, peer.channelKeyPair.publicKey),
    });
    try {
      await runtime.refreshMailboxes();
      expect(polls).toBe(0);
      expect(inboxReads).toBe(1);
      const lookups = network.lookupCalls;
      const maintenance = runtime.runOnce({ scheduled: true });
      await pollStarted.promise;
      holdInbox = true;
      const first = runtime.refreshMailboxes();
      await inboxStarted.promise;
      const second = runtime.refreshMailboxes();
      releaseInbox.resolve();
      expect((await first).errors).toEqual([]);
      expect((await second).errors).toEqual([]);
      // Runtime cannot prove when a dispatched transport sampled its mailbox.
      expect(inboxReads).toBe(3);
      expect(polls).toBe(1);
      expect(network.lookupCalls).toBe(lookups);
      releasePoll.resolve();
      await maintenance;
    } finally { releaseInbox.resolve(); releasePoll.resolve(); }
  });

  it.each([false, true])('reads new mail after joining an ACK tail without unsolicited maintenance (%s)', async joinMaintenance => {
    const network = new MemoryClientHeldNetwork(directory('mailbox-ack-tail'), () => NOW, 1);
    const ackStarted = testGate<void>(), releaseAck = testGate<void>();
    let holdAck = false, inboxReads = 0, targetLookups = 0, targetPublication = '';
    const owner = await start(directory('ack-tail-owner'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client,
          async lookupLeasedIndex(request) {
            if (request.publicationId === targetPublication) targetLookups++;
            return client.lookupLeasedIndex(request);
          },
          async fetchOfflineDiscovery(request) {
            inboxReads++;
            return client.fetchOfflineDiscovery(request);
          },
          async acknowledgeOfflineDiscovery(bytes) {
            if (holdAck) { ackStarted.resolve(); await releaseAck.promise; }
            return client.acknowledgeOfflineDiscovery(bytes);
          },
        };
      },
    });
    const publication = await owner.publish(publicationInput(network));
    const peer = await start(directory('ack-tail-peer'), generateIdentity(), network);
    const target = await peer.publish({ ...publicationInput(network), derivationId: 'peer' });
    targetPublication = target.publicationId;
    await owner.requestOfflineDiscovery({ index: currentIndex(network, target.publicationId),
      destinations: network.destinations, payload: 'settled outgoing', replyCapability: 'reply',
      createdAt: NOW, expiresAt: NOW + DAY });
    await peer.refreshMailboxes();
    await owner.refreshMailboxes();
    expect(owner.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
    const send = (payload: string) => peer.requestOfflineDiscovery({ index: currentIndex(network, publication.publicationId),
      destinations: network.destinations, payload, replyCapability: 'reply', createdAt: NOW, expiresAt: NOW + DAY });
    const firstMail = await send('first inbox item');
    inboxReads = 0; targetLookups = 0; holdAck = true;
    const first = owner.refreshMailboxes();
    try {
      await ackStarted.promise;
      expect(inboxReads).toBe(1);
      const newMail = await send('arrived during ACK');
      const second = owner.refreshMailboxes();
      const third = owner.refreshMailboxes();
      const maintenance = joinMaintenance ? owner.runOnce() : undefined;
      releaseAck.resolve();
      await Promise.all([first, second, third, maintenance]);
      expect(new Set(owner.listOfflineInbox().map(entry => entry.requestId)))
        .toEqual(new Set([firstMail.requestId, newMail.requestId]));
      expect(inboxReads).toBe(2);
      expect(targetLookups).toBe(joinMaintenance ? 1 : 0);
    } finally { releaseAck.resolve(); }
  });

  it('renews a due publication during a mailbox read with no extra lookup for a healthy lease', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-mailbox-renew'), () => now, 1);
    const runtime = await start(directory('mailbox-renew'), generateIdentity(), network);
    const first = await runtime.publish(publicationInput(network));
    const lookups = network.lookupCalls;
    await runtime.refreshMailboxes();
    expect(network.lookupCalls).toBe(lookups);
    now += DAY + 1;
    await runtime.refreshMailboxes();
    expect(currentIndex(network, first.publicationId).leaseSequence).toBe(1);
    expect(network.lookupCalls - lookups).toBe(2);
  });

  it('fences a mailbox read when the runtime stops before the reply', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-mailbox-stop'), () => NOW, 1);
    const entered = testGate<void>(), resume = testGate<void>();
    const runtime = await start(directory('mailbox-stop'), generateIdentity(), network, {
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        return { ...client, async fetchOfflineDiscovery(request) {
          entered.resolve(); await resume.promise; return client.fetchOfflineDiscovery(request);
        } };
      },
    });
    await runtime.publish(publicationInput(network));
    const reading = runtime.refreshMailboxes();
    await entered.promise;
    const stopping = runtime.stop();
    resume.resolve();
    await expect(reading).rejects.toThrow(/fenced|stop/);
    await stopping;
  });

  it('honors routine maintenance intervals while still flushing pending content', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-routine-intervals'), () => now);
    let polls = 0;
    let inboxFetches = 0;
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']> = (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return {
        ...client,
        async fetchOfflineDiscovery(request: Parameters<typeof client.fetchOfflineDiscovery>[0]) {
          inboxFetches++;
          return client.fetchOfflineDiscovery(request);
        },
        async pollContent(request: Parameters<typeof client.pollContent>[0]) {
          polls++;
          return client.pollContent(request);
        },
      };
    };
    const runtime = await start(directory('routine-intervals'), generateIdentity(), network, {
      transportFactory: factory,
      contentPollIntervalMs: 1_000,
    });
    const published = await runtime.publish(publicationInput(network));
    const localRelationshipKeys = generateRelationshipKeyMaterial();
    const partner = generateRelationshipKeyMaterial();
    await runtime.registerContentChannel({
      channelId: createPairwiseChannelId(`match_${'M'.repeat(43)}`, localRelationshipKeys.relationshipId, partner.relationshipId),
      localPublicationId: published.publicationId,
      partnerPublicationId: published.publicationId,
      localRelationshipKeys,
      partnerRelationshipId: partner.relationshipId,
      partnerRelationshipKey: Buffer.from(partner.signingKeyPair.publicKey).toString('base64'),
      sharedKey: deriveSharedSecret(localRelationshipKeys.channelKeyPair.secretKey, partner.channelKeyPair.publicKey),
    });
    await runtime.runOnce({ scheduled: true, manual: true });
    expect(polls).toBe(1);
    expect(inboxFetches).toBe(network.destinations.length);
    await runtime.runOnce({ scheduled: true, manual: true });
    expect(polls).toBe(1);
    expect(inboxFetches).toBe(network.destinations.length);

    await runtime.requestContent({
      channelId: runtime.listContentChannels()[0].channelId,
      index: currentIndex(network, published.publicationId),
      createdAt: now,
      expiresAt: now + 60_000,
    });
    await runtime.runOnce({ scheduled: true, manual: true });
    expect(polls).toBe(1);
    expect(network.contentSendWhilePollWaiting).toEqual([false]);
    expect(runtime.listContentPendingOperations()).toEqual([]);
    now += 1_000;
    await runtime.runOnce({ scheduled: true, manual: true });
    expect(polls).toBe(2);
    expect(inboxFetches).toBe(network.destinations.length * 2);
    await runtime.runOnce();
    expect(inboxFetches).toBe(network.destinations.length * 3);
  });

  it('shares discovery cooldown across publications and channels without immediate route-open loops', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-discovery-cooldown'), () => now);
    const scheduler = new ManualScheduler();
    let routeCalls = 0;
    const lookedUp: string[] = [];
    let failDiscovery = true;
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']> = (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return {
        ...client,
        async pollContent(request: Parameters<typeof client.pollContent>[0]) {
          routeCalls++;
          if (failDiscovery) throw new RelayOperationError('Relay discovery connection closed without a response: 4008 rate_limited', 5_000);
          return client.pollContent(request);
        },
        async lookupLeasedIndex(request: Parameters<typeof client.lookupLeasedIndex>[0]) {
          routeCalls++;
          lookedUp.push(request.publicationId);
          return client.lookupLeasedIndex(request);
        },
        async submitLeasedIndexOperation(bytes: string) {
          routeCalls++;
          return client.submitLeasedIndexOperation(bytes);
        },
        async fetchOfflineDiscovery(request: Parameters<typeof client.fetchOfflineDiscovery>[0]) {
          routeCalls++;
          return client.fetchOfflineDiscovery(request);
        },
      };
    };
    const runtime = await start(directory('discovery-cooldown'), generateIdentity(), network, {
      autoSchedule: true,
      scheduler,
      random: () => 0,
      contentPollIntervalMs: 1_000,
      transportFactory: factory,
    });
    const publications = [
      await runtime.publish(publicationInput(network)),
      await runtime.publish({ ...publicationInput(network), derivationId: 'cooldown-second-publication' }),
    ];
    for (const [index, publication] of publications.entries()) {
      const localRelationshipKeys = generateRelationshipKeyMaterial();
      const partner = generateRelationshipKeyMaterial();
      await runtime.registerContentChannel({
        channelId: createPairwiseChannelId(`match_${String(index).padStart(2, '0')}${'M'.repeat(41)}`, localRelationshipKeys.relationshipId, partner.relationshipId),
        localPublicationId: publication.publicationId,
        partnerPublicationId: publication.publicationId,
        localRelationshipKeys,
        partnerRelationshipId: partner.relationshipId,
        partnerRelationshipKey: Buffer.from(partner.signingKeyPair.publicKey).toString('base64'),
        sharedKey: deriveSharedSecret(localRelationshipKeys.channelKeyPair.secretKey, partner.channelKeyPair.publicKey),
      });
    }
    routeCalls = 0;
    await runtime.runOnce({ scheduled: true, manual: true });
    const failedCalls = routeCalls;
    expect(failedCalls).toBe(2);
    expect(scheduler.delays.at(-1)).toBe(5_000);
    let schedules = scheduler.delays.length;
    scheduler.fire();
    await vi.waitFor(() => expect(scheduler.delays.length).toBeGreaterThan(schedules));
    expect(routeCalls).toBe(failedCalls);

    const pending = await runtime.publish({
      ...publicationInput(network), derivationId: 'cooldown-pending-publication', selectedRelays: [],
    });
    await runtime.rebind(network.destinations);
    expect((await runtime.resumePublication(pending.publicationId)).state).toBe('waiting');
    schedules = scheduler.delays.length;
    scheduler.fire();
    await vi.waitFor(() => expect(scheduler.delays.length).toBeGreaterThan(schedules));
    expect(routeCalls).toBe(failedCalls);
    expect(runtime.listPublications().find(publication => publication.publicationId === pending.publicationId)?.state).toBe('waiting');

    failDiscovery = false;
    now += 4_999;
    schedules = scheduler.delays.length;
    scheduler.fire();
    await vi.waitFor(() => expect(scheduler.delays.length).toBeGreaterThan(schedules));
    expect(routeCalls).toBe(failedCalls);
    expect(runtime.listPublications().find(publication => publication.publicationId === pending.publicationId)?.state).toBe('waiting');

    now += 1;
    scheduler.fire();
    await vi.waitFor(() => expect(runtime.listPublications().find(publication => publication.publicationId === pending.publicationId)?.state).toBe('ready'));
    expect(routeCalls).toBeGreaterThan(failedCalls);
    // Only the post-write readback ran after the capacity fence lifted.
    expect(lookedUp.filter(id => id === pending.publicationId)).toHaveLength(network.destinations.length);
  });

  it.each([
    { kind: 'malformed', retryAfterMs: '5000' },
    { kind: 'negative', retryAfterMs: -1 },
    { kind: 'oversized', retryAfterMs: 60_002 },
  ])('uses the 60-second fallback for $kind retry metadata', async ({ retryAfterMs }) => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory(`network-retry-fallback-${retryAfterMs}`), () => now, 1);
    let reject = true;
    let calls = 0;
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']> = (destination, provider) => {
      const client = network.transportFactory(destination, provider);
      return {
        ...client,
        async searchLeasedIndexes(request: Parameters<typeof client.searchLeasedIndexes>[0]) {
          calls++;
          if (reject) throw new RelayOperationError('rate_limited', retryAfterMs);
          return client.searchLeasedIndexes(request);
        },
      };
    };
    const runtime = await start(directory(`retry-fallback-${retryAfterMs}`), generateIdentity(), network, { transportFactory: factory });
    const input = {
      groupId: 'public', itemType: 'offer' as const, fingerprintEpoch: 'epoch-1',
      fingerprint: new Uint8Array(64).fill(7), destinations: network.destinations,
    };
    expect((await runtime.searchDetailed(input)).rejectedRoutes).toEqual([
      { relayId: network.destinations[0].relayId, error: 'rate_limited' },
    ]);
    expect(calls).toBe(1);
    reject = false;

    expect((await runtime.searchDetailed(input)).rejectedRoutes[0].error).toBe('Relay discovery capacity cooldown active');
    expect(calls).toBe(1);
    now += 59_999;
    expect((await runtime.searchDetailed(input)).rejectedRoutes[0].error).toBe('Relay discovery capacity cooldown active');
    expect(calls).toBe(1);
    now += 1;
    expect(await runtime.search(input)).toEqual([]);
    expect(calls).toBe(2);
  });

  it.each([
    { retryFails: false, handoff: false }, { retryFails: true, handoff: false },
    { retryFails: false, handoff: true },
  ])('requires explicit grant and drains joined recovery (retry fails: $retryFails, handoff: $handoff)', async ({ retryFails, handoff }) => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-content'), () => now);
    const owner = await start(directory('owner-content'), generateIdentity(), network);
    const requesterRoot = directory('requester-content');
    const requesterIdentity = generateIdentity();
    let pauses: {
      ack: ReturnType<typeof testGate<void>>;
      inbox: ReturnType<typeof testGate<void>>;
      ackEntered: ReturnType<typeof testGate<void>>;
      inboxEntered: ReturnType<typeof testGate<void>>;
    } | undefined;
    let controlledPolls = 0;
    const sends: string[] = [];
    let retryGate: ReturnType<typeof testGate<void>> | undefined;
    const requester = await start(requesterRoot, requesterIdentity, network, {
      experimentalContentHandoff: handoff,
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        const acknowledge = async (...args: Parameters<typeof client.acknowledgeContentOperation>) => {
          if (pauses) { pauses.ackEntered.resolve(); await pauses.ack.promise; }
          return client.acknowledgeContentOperation(...args);
        };
        return {
          ...client,
          async sendContentOperation(bytes) {
            sends.push(bytes);
            if (retryGate) await retryGate.promise;
            return client.sendContentOperation(bytes);
          },
          async pollContent(...args) {
            if (pauses) controlledPolls++;
            return client.pollContent(...args);
          },
          acknowledgeContentOperation: acknowledge,
          ...(handoff ? { async handoffContentOperation(ack: ContentDeliveryAckV1, poll: ContentPollRequestV1) {
            await acknowledge(ack);
            return { requestId: poll.pollId, ackId: ack.ackId, acknowledged: true as const, status: 'refused' as const };
          } } : {}),
          async fetchOfflineDiscovery(...args) {
            if (pauses) {
              pauses.inboxEntered.resolve();
              await pauses.inbox.promise;
            }
            return client.fetchOfflineDiscovery(...args);
          },
        };
      },
    });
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
    const contentPoll = network.gateNextContentPoll();
    const store = (requester as unknown as { contentStore(): { listPendingOperations(): readonly unknown[] } }).contentStore();
    const scanned = vi.spyOn(store, 'listPendingOperations');
    const running = requester.runOnce();
    await contentPoll.entered;
    let grantedId: string;
    try {
      await vi.waitFor(() => expect(scanned).toHaveBeenCalled());
      sends.length = 0;
      network.failNextContentSend = true;
      await expect(requester.requestContent({
        channelId,
        index: currentIndex(network, ownerPublication.publicationId),
        createdAt: now,
        expiresAt: now + 60_000,
      })).rejects.toThrow('injected content send failure');
      grantedId = requester.listContentPendingOperations()[0].requestId;
      const bytes = requester.listContentPendingOperations()[0].operationBytes;
      retryGate = testGate<void>();
      const reads = [requester.runThroughContentPolls(), requester.runThroughContentPolls()];
      expect(reads.every(read => read.completion === running)).toBe(true);
      await vi.waitFor(() => expect(sends).toEqual([bytes, bytes]));
      contentPoll.release();
      let finished = false;
      void running.then(() => { finished = true; });
      await new Promise(resolve => setImmediate(resolve));
      expect(finished).toBe(false);
      network.failNextContentSend = retryFails;
      retryGate.resolve();
      await Promise.all(reads.map(read => read.contentPolled));
      const report = await running;
      if (retryFails) {
        expect(report.errors).toContain(`content:channel:${channelId}: injected content send failure`);
        expect(requester.listContentPendingOperations()[0].operationBytes).toBe(bytes);
        await requester.runOnce({ scheduled: true });
      }
      await requester.runOnce({ scheduled: true });
      expect(sends).toEqual(retryFails ? [bytes, bytes, bytes] : [bytes, bytes]);
      expect(requester.listContentPendingOperations()).toEqual([]);
    } finally {
      retryGate?.resolve();
      retryGate = undefined;
      scanned.mockRestore();
      contentPoll.release();
      await running;
    }
    await owner.runOnce();
    const statesAtAck: string[] = [];
    network.contentAckHook = () => {
      statesAtAck.push(requester.listContentRequests().find(request => request.requestId === grantedId)?.state ?? 'missing');
    };
    const grant = await owner.grantContent({ requestId: grantedId, createdAt: now, expiresAt: now + 60_000 });
    expect(grant.status).toBe('granted');
    now += 5_000;
    const gates = {
      ack: testGate<void>(), inbox: testGate<void>(),
      ackEntered: testGate<void>(), inboxEntered: testGate<void>(),
    };
    pauses = gates;
    const first = requester.runThroughContentPolls();
    const second = requester.runThroughContentPolls();
    expect(second.completion).toBe(first.completion);
    void first.completion.catch(() => undefined);
    let statusReady = false, fullRunDone = false;
    const statuses = Promise.all([first.contentPolled, second.contentPolled]).then(() => { statusReady = true; });
    let maintenance: ReturnType<typeof requester.runOnce> | undefined;
    void statuses.catch(() => undefined);
    void first.completion.then(() => { fullRunDone = true; }, () => { fullRunDone = true; });
    try {
      await gates.ackEntered.promise;
      maintenance = requester.runOnce({ manual: true });
      const joinedMaintenance = requester.runOnce({ manual: true });
      expect(joinedMaintenance).toBe(maintenance);
      if (handoff) await vi.waitFor(() => expect(statusReady).toBe(true), { timeout: 500, interval: 10 });
      expect(statusReady).toBe(handoff);
      expect(fullRunDone).toBe(false);
      expect(controlledPolls).toBe(1);
      expect(requester.receivedContent(grantedId)).toBeDefined();
      gates.ack.resolve();
      await statuses;
      await gates.inboxEntered.promise;
      expect(fullRunDone).toBe(true);
      expect(controlledPolls).toBe(2); // The explicit full follow-up performs its own poll.
    } finally {
      gates.ack.resolve();
      gates.inbox.resolve();
      await first.completion;
      await maintenance;
      pauses = undefined;
    }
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
    // A grant can be durably prepared after an already-running maintenance
    // pass scanned its outbox. Concurrent status reads must recover that grant.
    const ownerStore = (owner as unknown as { contentStore(): { listPendingOperations(): readonly unknown[] } }).contentStore();
    const ownerScanned = vi.spyOn(ownerStore, 'listPendingOperations');
    const ownerPoll = network.gateNextContentPoll();
    const ownerRun = owner.runOnce();
    try {
      await ownerPoll.entered;
      await vi.waitFor(() => expect(ownerScanned).toHaveBeenCalled());
      network.failNextContentSend = true;
      await expect(owner.grantContent({ requestId: renewedId, createdAt: now, expiresAt: now + 60_000 }))
        .rejects.toThrow('injected content send failure');
      expect(owner.listContentPendingOperations()).toMatchObject([{ kind: 'response', requestId: renewedId }]);
      const firstRead = owner.runThroughContentPolls();
      const secondRead = owner.runThroughContentPolls();
      expect(secondRead.completion).toBe(firstRead.completion);
      await vi.waitFor(() => expect(owner.listContentPendingOperations()).toEqual([]));
      expect(owner.listContentGrants().filter(grant => grant.requestId === renewedId)).toHaveLength(1);
    } finally {
      ownerScanned.mockRestore();
      ownerPoll.release();
      await ownerRun;
    }
    await requester.runOnce();
    expect(new TextDecoder().decode(requester.receivedContent(renewedId))).toBe('runtime exact original');

    now += 5_000;
    const closingPoll = network.gateNextContentPoll();
    const closingRead = requester.runThroughContentPolls();
    await closingPoll.entered;
    const refused = expect(closingRead.contentPolled).rejects.toThrow('fenced');
    const stopping = requester.stop();
    closingPoll.release();
    await Promise.all([stopping, refused, closingRead.completion.catch(() => undefined)]);
    runtimes.splice(runtimes.indexOf(requester), 1);
    const restarted = await start(requesterRoot, requesterIdentity, network);
    expect(restarted.listContentChannels()).toHaveLength(1);
    expect(restarted.listContentRequests().some(request => request.requestId === grantedId)).toBe(true);
    expect(new TextDecoder().decode(restarted.receivedContent(grantedId))).toBe('runtime exact original');
  });

  it('binds a new local item without fencing an unrelated in-flight revision on unchanged routes', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-initial-binding'), () => now, 5);
    const identity = generateIdentity(), root = directory('initial-binding');
    const runtime = await start(root, identity, network);
    const first = await runtime.publish(publicationInput(network));
    const gate = network.gateNextSubmit();
    now++;
    const revision = runtime.revise(first.publicationId, { originalBytes: new TextEncoder().encode('held revision'), createdAt: now });
    const revisedState = revision.then(row => row.state, () => 'fenced');
    try {
      await gate.entered;
      const second = await runtime.publish({ ...publicationInput(network), selectedRelays: [] });
      expect(second.selectedRelays).toEqual([]);
      const binding = runtime.bindInitialPublication(second.publicationId, network.destinations);
      gate.release();
      await binding;
      expect(await revisedState).toBe('ready');
      const placed = await runtime.resumePublication(second.publicationId);
      expect(placed.state).toBe('ready');
      expect(placed.selectedRelays).toEqual(network.destinations);
      await runtime.stop();
      const reopened = await start(root, identity, network);
      expect(reopened.listPublications().find(p => p.publicationId === second.publicationId)?.selectedRelays).toEqual(network.destinations);
    } finally { gate.release(); await revision.catch(() => {}); }
  });

  it('propagates a real topology change when an unbound publication discovers the missing fifth relay', async () => {
    const network = new MemoryClientHeldNetwork(directory('network-initial-fifth'), () => NOW, 5);
    const runtime = await start(directory('initial-fifth'), generateIdentity(), network);
    const old = await runtime.publish({ ...publicationInput(network), selectedRelays: network.destinations.slice(0, 4) });
    const fresh = await runtime.publish({ ...publicationInput(network), selectedRelays: [] });
    await runtime.bindInitialPublication(fresh.publicationId, network.destinations);
    expect(runtime.listPublications().find(p => p.publicationId === old.publicationId)?.selectedRelays).toEqual(network.destinations);
    expect((await runtime.resumePublication(old.publicationId)).state).toBe('ready');
    expect((await runtime.resumePublication(fresh.publicationId)).state).toBe('ready');
  });

  it('applies a recovered fifth destination after an in-flight four-destination rebind', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-rebind-target'), () => now, 5);
    const identity = generateIdentity(), root = directory('rebind-target');
    const runtime = await start(root, identity, network);
    const firstFour = network.destinations.slice(0, 4);
    const published = await runtime.publish({ ...publicationInput(network), selectedRelays: firstFour });
    const gate = network.gateNextSubmit();
    now++;
    const revising = runtime.revise(published.publicationId, { originalBytes: new TextEncoder().encode('held revision'), createdAt: now });
    await gate.entered;
    const four = runtime.rebind(firstFour);
    const sameFour = runtime.rebind(firstFour);
    const five = runtime.rebind(network.destinations);
    const sameFive = runtime.rebind(network.destinations);
    gate.release();
    await expect(revising).rejects.toThrow();
    await Promise.all([four, five]);
    expect(sameFour).toBe(four);
    expect(sameFive).toBe(five);
    expect(five).not.toBe(four);
    expect(runtime.listPublications()[0].selectedRelays).toEqual(network.destinations);
    await runtime.stop();
    const reopened = await start(root, identity, network);
    expect(reopened.listPublications()[0].selectedRelays).toEqual(network.destinations);
    expect((await reopened.runOnce()).publications[0].state).toBe('ready');
  });

  it('does not apply a queued different rebind target after owner stop', async () => {
    let now = NOW;
    const network = new MemoryClientHeldNetwork(directory('network-rebind-stop-target'), () => now, 5);
    const identity = generateIdentity(), root = directory('rebind-stop-target');
    const runtime = await start(root, identity, network);
    const firstFour = network.destinations.slice(0, 4);
    const published = await runtime.publish({ ...publicationInput(network), selectedRelays: firstFour });
    const gate = network.gateNextSubmit();
    now++;
    const revising = runtime.revise(published.publicationId, { originalBytes: new TextEncoder().encode('held stop revision'), createdAt: now });
    await gate.entered;
    const four = runtime.rebind(firstFour), five = runtime.rebind(network.destinations);
    const cancelled = expect(five).rejects.toThrow();
    const stopped = runtime.stop();gate.release();
    await expect(revising).rejects.toThrow();await four;await cancelled;await stopped;
    const reopened = await start(root, identity, network);
    expect(reopened.listPublications()[0].selectedRelays).toEqual(firstFour);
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


describe('operation-local diagnostic retry classes', () => {
  it('isolates destination, publication, background and fresh work and snapshots async socket callbacks', async () => {
    const network = new MemoryClientHeldNetwork(directory('diagnostic-network'), () => NOW);
    const runtime = await start(directory('diagnostic-retry'), generateIdentity(), network);
    const events: ClientHeldSemanticEvent[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(22) });
    const selected = network.destinations;
    const request = (destination: typeof selected[number], operation: string, fails = false) => (runtime as any).request(destination, (runtime as any).epoch, async () => {
      const socket = new EventEmitter();
      const diagnostic = new ClientSocketDiagnostics(socket as any, 'application-request', 'publish', operation);
      socket.emit('upgrade', { socket: { localAddress: '127.0.0.1', localPort: 1, remoteAddress: '127.0.0.1', remotePort: 2, bytesRead: 0, bytesWritten: 0 } });
      // Deliberately emit terminal outside the originating AsyncLocalStorage context.
      callbacks.push(() => diagnostic.terminal(fails ? 'unknown' : 'accepted'));
      if (fails) throw new Error('one destination failed');
      return true;
    }, operation);
    const callbacks: Array<() => void> = [];
    await expect(request(selected[0], 'publication:a', true)).rejects.toThrow('one destination failed');
    await runWithDiagnosticTrafficClass('background', () => request(selected[0], 'publication:a'));
    await request(selected[1], 'publication:a');
    await request(selected[0], 'publication:b');
    await runWithDiagnosticTrafficClass('background', () => request(selected[0], 'content-poll:channel'));
    // Historical runtime backoff for another publication cannot classify this whole run as retry.
    (runtime as any).retryCounts.set('unrelated-publication', 1);
    const run = vi.spyOn(runtime as any, 'run').mockImplementation(() => request(selected[0], 'fresh-search'));
    await runtime.runOnce(); run.mockRestore();
    for (const callback of callbacks) callback();
    expect(events.map(event => event.trafficClass)).toEqual(['cold', 'retry', 'cold', 'cold', 'background', 'cold']);
  });
});

describe('settled-generation mailbox status routes', () => {
  it('measures settled ACK status and full-maintenance method counts on five replicas', async () => {
    let now=NOW;
    const network=new MemoryClientHeldNetwork(directory('settled-status'),()=>now,5);
    const methods: Record<string,number>={};
    const factory: NonNullable<ClientHeldRuntimeOptions['transportFactory']>=(destination,provider)=>{
      const client=network.transportFactory(destination,provider);
      const counted={...client};
      for(const name of ['lookupLeasedIndex','depositOfflineDiscoveryReserved','fetchOfflineDiscovery','fetchOfflineDiscoveryAck','acknowledgeOfflineDiscovery'] as const){
        (counted as any)[name]=(...args: any[])=>{methods[name]=(methods[name]??0)+1;return (client[name] as any)(...args);};
      }
      return counted;
    };
    const owner=await start(directory('settled-owner'),generateIdentity(),network,{transportFactory:factory});
    const published=await owner.publish(publicationInput(network));
    const root=directory('settled-sender'),identity=generateIdentity();
    const sender=await start(root,identity,network,{transportFactory:factory});
    const rows: {phase:string;methods:Record<string,number>}[]=[];
    const phase=async(name:string,work:()=>Promise<unknown>)=>{for(const key of Object.keys(methods))delete methods[key];await work();rows.push({phase:name,methods:{...methods}});};
    await phase('sender-deposit',()=>sender.requestOfflineDiscovery({index:currentIndex(network,published.publicationId),destinations:network.destinations,payload:'settled status',replyCapability:'reply',createdAt:now,expiresAt:now+6*DAY}));
    await phase('unacknowledged-status',()=>sender.refreshMailboxes());
    expect(rows.at(-1)!.methods).toMatchObject({fetchOfflineDiscoveryAck:5,lookupLeasedIndex:5});
    await phase('owner-durable-receive-and-ACK',()=>owner.refreshMailboxes());
    expect(owner.listOfflineInbox()).toHaveLength(1);
    await phase('newly-settled-status',()=>sender.refreshMailboxes());
    expect(sender.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
    const baseline=process.env.RESONANCE_TEST_SETTLED_ACK_BASELINE==='1';
    expect(rows.at(-1)!.methods.fetchOfflineDiscoveryAck).toBe(5);
    expect(rows.at(-1)!.methods.lookupLeasedIndex??0).toBe(baseline?5:0);
    await phase('already-settled-status',()=>sender.refreshMailboxes());
    expect(rows.at(-1)!.methods.fetchOfflineDiscoveryAck??0).toBe(0);
    expect(rows.at(-1)!.methods.lookupLeasedIndex??0).toBe(baseline?5:0);
    await phase('full-maintenance',()=>sender.runOnce());
    expect(rows.at(-1)!.methods.lookupLeasedIndex).toBe(5);
    for (let tick = 0; tick < 11; tick++) {
      now += 5_000;
      await sender.refreshMailboxes();
      await phase('scheduled-before-due', () => sender.runOnce({ scheduled: true }));
      expect(rows.at(-1)!.methods.lookupLeasedIndex ?? 0).toBe(0);
    }
    now += 5_000;
    await phase('scheduled-due', () => sender.runOnce({ scheduled: true }));
    expect(rows.at(-1)!.methods.lookupLeasedIndex).toBe(5);
    await sender.stop();
    let restarted!:ClientHeldRuntime;
    await phase('restart-full-open',async()=>{restarted=await start(root,identity,network,{transportFactory:factory});});
    expect(restarted.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
    await phase('restarted-status',()=>restarted.refreshMailboxes());
    expect(rows.at(-1)!.methods.lookupLeasedIndex??0).toBe(baseline?5:0);
    now+=7*DAY;
    await phase('expired-status',()=>restarted.refreshMailboxes());
    expect(rows.at(-1)!.methods).toEqual({});
    if(process.env.RESONANCE_TEST_SETTLED_ACK_OUTPUT)writeFileSync(process.env.RESONANCE_TEST_SETTLED_ACK_OUTPUT,JSON.stringify({
      kind:'public-runtime-five-replica-method-control',baseline,rows,
      runtimeSha256:createHash('sha256').update(readFileSync(new URL('../client-held-runtime.ts',import.meta.url))).digest('hex'),
      transport:'in-memory transport; actual runtime, encrypted local stores and five independent relay stores; fixed-test admission',
      physicalBytesMeasured:false,qualificationPass:false,
    },null,2)+'\n');
  });
});


it.each([false,true])('keeps target generation maintenance when a full pass joins settled status (scheduled:%s)', async scheduled => {
  let now=NOW;
  const network=new MemoryClientHeldNetwork(directory('settled-join'),()=>now,5);
  const owner=await start(directory('settled-join-owner'),generateIdentity(),network);
  const published=await owner.publish(publicationInput(network));
  const entered=testGate<void>(),release=testGate<void>(),joined=testGate<void>();
  let gate=false,inboxCalls=0,targetLookups=0;
  const sender=await start(directory('settled-join-sender'),generateIdentity(),network,{
    transportFactory(destination,provider){
      const client=network.transportFactory(destination,provider);
      return {...client,
        async fetchOfflineDiscovery(request){if(gate){if(++inboxCalls===5)entered.resolve();await release.promise;}return client.fetchOfflineDiscovery(request);},
        async lookupLeasedIndex(request){if(request.publicationId===published.publicationId)targetLookups++;return client.lookupLeasedIndex(request);},
      };
    },
  });
  await sender.publish({...publicationInput(network),originalBytes:new TextEncoder().encode('sender local publication')});
  await sender.requestOfflineDiscovery({index:currentIndex(network,published.publicationId),destinations:network.destinations,payload:'settled joined pass',replyCapability:'reply',createdAt:now,expiresAt:now+6*DAY});
  await owner.refreshMailboxes();await sender.refreshMailboxes();
  expect(sender.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
  now+=DAY;await owner.runOnce();
  const internal=sender as unknown as {startMailboxPass(...args:any[]):Promise<unknown>};
  const original=internal.startMailboxPass.bind(sender);
  const spy=vi.spyOn(internal,'startMailboxPass').mockImplementation((...args)=>{const result=original(...args);if(args[3]!==false)joined.resolve();return result;});
  gate=true;targetLookups=0;
  const status=sender.refreshMailboxes();await entered.promise;
  const full=sender.runOnce({scheduled,manual:!scheduled});await joined.promise;
  release.resolve();await status;await full;spy.mockRestore();
  expect(sender.listOfflineRequests()[0].generations).toHaveLength(2);
  expect(sender.listOfflineRequests()[0].generations[0].acknowledged).toBe(true);
  expect(targetLookups).toBe(5);expect(network.deposits).toHaveLength(10);
  // Routine maintenance may share this observation. A forced full caller
  // arrives after dispatch and requires a later observation on every front.
  expect(inboxCalls).toBe(scheduled ? 5 : 10);
});


it('bounds explicit publication contacts to one public runtime process call and closes every scope', async () => {
  const network = new MemoryClientHeldNetwork(directory('contact-scope'), () => NOW, 5);
  const scopes: import('../experimental-publication-contact-scope.js').ExperimentalPublicationContactScope[] = [];
  const calls: string[] = [];
  const runtime = await start(directory('contact-runtime'), generateIdentity(), network, {
    experimentalPublicationContactReuse: true,
    transportFactory(destination, provider) {
      const client = network.transportFactory(destination, provider);
      return { ...client,
        async lookupLeasedIndex(request, scope) {
          expect(scope).toBeDefined(); scope!.check(request.publicationId);
          scopes.push(scope!); calls.push('lookup');
          return client.lookupLeasedIndex(request);
        },
        async submitLeasedIndexOperation(bytes, scope) {
          expect(scope).toBeDefined(); scope!.check();
          scopes.push(scope!); calls.push('write');
          return client.submitLeasedIndexOperation(bytes);
        },
      };
    },
  });
  const publication = await runtime.publish(publicationInput(network));
  expect(publication.state).toBe('ready');
  expect(calls.filter(call => call === 'lookup')).toHaveLength(10);
  expect(calls.filter(call => call === 'write')).toHaveLength(5);
  expect(new Set(scopes).size).toBe(1);
  const first = scopes[0]; expect(first.signal.aborted).toBe(true);
  scopes.length = 0; calls.length = 0;
  await runtime.resumePublication(publication.publicationId);
  expect(calls).toHaveLength(5);
  expect(new Set(scopes).size).toBe(1);
  expect(scopes[0]).not.toBe(first); expect(scopes[0].signal.aborted).toBe(true);
});

it('retires only application-bound completed introductions after every generation and retry settles', async () => {
  let now = NOW, completed = false, missingFront = false, targetLookups = 0;
  const network = new MemoryClientHeldNetwork(directory('completed-introduction-network'), () => now, 5);
  const owner = await start(directory('completed-introduction-owner'), generateIdentity(), network);
  const published = await owner.publish(publicationInput(network));
  const root = directory('completed-introduction-sender'), identity = generateIdentity();
  const localKeys = generateRelationshipKeyMaterial(), peerKeys = generateRelationshipKeyMaterial();
  const channelId = createPairwiseChannelId(`match_${'I'.repeat(43)}`, localKeys.relationshipId, peerKeys.relationshipId);
  const options: Partial<ClientHeldRuntimeOptions> = {
    offlineReplayGuard: () => completed ? { consentChannelId: channelId, completedIntroduction: true } : undefined,
    transportFactory(destination, provider) {
      const client = network.transportFactory(destination, provider);
      return { ...client, async lookupLeasedIndex(request) {
        if (request.publicationId === published.publicationId) {
          targetLookups++;
          if (missingFront && destination.relayId === network.destinations[0].relayId) return null;
        }
        return client.lookupLeasedIndex(request);
      } };
    },
  };
  let sender = await start(root, identity, network, options);
  const ownPublication = await sender.publish(publicationInput(network));
  await sender.registerContentChannel({ channelId, localPublicationId: ownPublication.publicationId,
    partnerPublicationId: published.publicationId, localRelationshipKeys: localKeys,
    partnerRelationshipId: peerKeys.relationshipId, partnerRelationshipKey: Buffer.from(peerKeys.signingKeyPair.publicKey).toString('base64'),
    sharedKey: deriveSharedSecret(localKeys.channelKeyPair.secretKey, peerKeys.channelKeyPair.publicKey) });
  const request = await sender.requestOfflineDiscovery({ index: currentIndex(network, published.publicationId), destinations: network.destinations,
    payload: 'application introduction', replyCapability: 'reply', createdAt: now, expiresAt: now + 6 * DAY });
  await owner.refreshMailboxes(); await sender.refreshMailboxes();
  targetLookups = 0; await sender.runOnce();
  expect(targetLookups).toBe(5); // Registered channel plus ACK is insufficient.
  missingFront = true;
  await sender.retryOfflineDiscovery(request.requestId);
  completed = true;
  await sender.stop();
  targetLookups = 0;
  sender = await start(root, identity, network, options);
  expect(targetLookups).toBe(5);
  missingFront = false;
  await sender.runOnce();
  targetLookups = 0;
  await sender.runOnce();
  expect(targetLookups).toBe(0);
  completed = false;
  const failedTarget = vi.spyOn(sender as any, 'currentTargetIndex').mockRejectedValueOnce(new Error('conflicting current targets'));
  await expect(sender.retryOfflineDiscovery(request.requestId)).rejects.toThrow('conflicting');
  failedTarget.mockRestore();
  expect((sender as any).offline.listOutbox()[0].maintenanceUncertain).toBe(true);
  await sender.runOnce();
  now += DAY; await owner.runOnce(); await sender.runOnce();
  expect(sender.listOfflineRequests()[0].generations).toHaveLength(2);
  completed = true; targetLookups = 0; await sender.runOnce();
  expect(targetLookups).toBe(5); // A later retained generation remains unresolved.
  await owner.refreshMailboxes(); await sender.runOnce();
  expect(sender.listOfflineRequests()[0].generations.every(generation => generation.acknowledged)).toBe(true);
  targetLookups = 0; await sender.runOnce(); expect(targetLookups).toBe(0);
  for (const key of [request.requestId, `sender-ack:${request.requestId}`]) {
    (sender as any).rememberError(key, 'unresolved conflict/replay/drain');
    targetLookups = 0; await sender.runOnce(); expect(targetLookups).toBe(5);
    targetLookups = 0; await sender.runOnce(); expect(targetLookups).toBe(0);
  }
  // Recorded uncertainty survives restart, even though retryCounts itself is volatile.
  (sender as any).rememberError(`sender-ack:${request.requestId}`, 'lost reply before restart');
  await sender.stop(); targetLookups = 0;
  sender = await start(root, identity, network, options);
  expect(targetLookups).toBe(5);
  targetLookups = 0; await sender.runOnce(); expect(targetLookups).toBe(0);
  // Historical rows without an uncertainty record take one normal recovery pass.
  const snapshot = (sender as any).offline.snapshot;
  const legacy = snapshot.read();
  delete legacy.outbox[0].maintenanceUncertain; snapshot.write(legacy);
  await sender.stop(); targetLookups = 0;
  sender = await start(root, identity, network, options);
  expect(targetLookups).toBe(5);
  // A genuinely settled accepted introduction stays retired after a target refresh/restart.
  await sender.stop(); now += DAY; await owner.runOnce();
  targetLookups = 0; sender = await start(root, identity, network, options);
  await sender.runOnce(); expect(targetLookups).toBe(0);
  expect(sender.listOfflineRequests()[0].generations).toHaveLength(2);
  await sender.setContentConsent(channelId, false);
  await expect(sender.retryOfflineDiscovery(request.requestId)).rejects.toThrow('consent');
});

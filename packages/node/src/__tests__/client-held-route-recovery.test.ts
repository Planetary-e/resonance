import { createDecipheriv, createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as core from '@resonance/core';
import { generateIdentity, generateRelationshipKeyMaterial, createPairwiseChannelId, deriveSharedSecret } from '@resonance/core';
import { ClientHeldRuntime, type ClientHeldRuntimeOptions } from '../client-held-runtime.js';
import { deriveClientHeldRegistryKey } from '../config.js';
import { RelayOperationError } from '../relay-response.js';
import { openEncryptedLocalState } from '../encrypted-local-state.js';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';

const NOW = 1_800_000_000_000;
const roots: string[] = [], runtimes: ClientHeldRuntime[] = [];
afterEach(async () => {
  await Promise.allSettled(runtimes.splice(0).map(runtime => runtime.stop()));
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'client-held-route-recovery-')); roots.push(root);
  const directory = join(root, 'client'), identity = generateIdentity();
  const network = new MemoryClientHeldNetwork(join(root, 'network'), () => NOW, 3);
  const events: string[] = [];
  const openRegistry = () => openEncryptedLocalState<any>({ path: join(directory, 'client-held-registry.json'),
    key: deriveClientHeldRegistryKey(identity), domain: 'resonance:client-held-runtime-registry:v1', maxBytes: 16 * 1024 * 1024,
    initial: { version: 1, publications: [], channels: [] }, validate: (value: unknown): value is any => !!value });
  const decrypt = (path: string, key: Uint8Array, domain: string) => {
    const record = JSON.parse(readFileSync(path, 'utf8'));
    const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(record.nonce, 'base64url'));
    cipher.setAAD(Buffer.from(domain)); cipher.setAuthTag(Buffer.from(record.tag, 'base64url'));
    return JSON.parse(Buffer.concat([cipher.update(Buffer.from(record.ciphertext, 'base64url')), cipher.final()]).toString());
  };
  const registry = () => decrypt(join(directory, 'client-held-registry.json'), deriveClientHeldRegistryKey(identity), 'resonance:client-held-runtime-registry:v1');
  const publicationKey = (id: string) => createHash('sha512').update(Buffer.concat([
    deriveClientHeldRegistryKey(identity), Buffer.from(`resonance:client-held-publication:v1\0${id}`),
  ])).digest().subarray(0, 32);
  const publicationState = (id: string) => decrypt(join(directory, 'publications', `${id}.json`), publicationKey(id), 'resonance:leased-index-local:v1');
  const openPublication = (id: string) => openEncryptedLocalState<any>({ path: join(directory, 'publications', `${id}.json`),
    key: publicationKey(id), domain: 'resonance:leased-index-local:v1', maxBytes: 16 * 1024 * 1024,
    initial: {}, validate: (value: unknown): value is any => !!value });
  const start = async (options: Partial<ClientHeldRuntimeOptions> = {}) => {
    const runtime = await ClientHeldRuntime.start({ directory, identity, now: network.now, autoSchedule: false,
      admissionWallet: { provider: () => Object.assign(() => structuredClone(TEST_ADMISSION), { assertMaintenanceDestination() {} }) },
      transportFactory(destination, provider) {
        const client = network.transportFactory(destination, provider);
        const ordinal = network.destinations.findIndex(row => row.relayId === destination.relayId);
        return { ...client, async lookupLeasedIndex(request) {
          events.push(`read:${request.publicationId}`); return client.lookupLeasedIndex(request);
        }, async fetchOfflineDiscovery(request) { events.push('inbox'); return client.fetchOfflineDiscovery(request); },
        async pollContent(request) { events.push('poll'); return client.pollContent(request); }, async submitLeasedIndexOperationObserved(bytes) {
          events.push(`write:${JSON.parse(bytes).publicationId}`);
          expect(publicationState(JSON.parse(bytes).publicationId).initialDispatch).not.toBe('local-only');
          const ack = await client.submitLeasedIndexOperation(bytes);
          return { ack, relayId: destination.relayId,
            currentOperationBytes: network.leased[ordinal].getExactBytes(JSON.parse(bytes).publicationId) ?? null };
        } };
      }, ...options });
    runtimes.push(runtime); return runtime;
  };
  const publication = (selectedRelays = network.destinations) => ({ originalBytes: new TextEncoder().encode('saved original'),
    groupId: 'public', itemType: 'need' as const, derivationId: 'route-recovery', fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64), selectedRelays, createdAt: NOW, expiresAt: NOW + 86_400_000 });
  return { root, directory, identity, network, start, publication, registry, openRegistry, publicationState, openPublication, events };
}

it('keeps unavailable private routing local and restores only the durably never-dispatched first write', async () => {
  const f = fixture();
  const keys = [core.generateLeasedIndexKeyMaterialV1(), core.generateLeasedIndexKeyMaterialV1()]
    .sort((a, b) => a.publicationId < b.publicationId ? -1 : 1);
  vi.spyOn(core, 'generateLeasedIndexKeyMaterialV1').mockReturnValueOnce(keys[0]).mockReturnValueOnce(keys[1]);
  const first = await f.start(); const existing = await first.publish(f.publication()); await first.stop();
  let transports = 0, scheduled = 0;
  const local = await f.start({ networkEnabled: false, autoSchedule: true,
    scheduler: { setTimeout() { scheduled++; return undefined; }, clearTimeout() {} },
    transportFactory() { transports++; throw new Error('No direct fallback is allowed'); } });
  const saved = await local.publish(f.publication([]));
  expect(existing.publicationId < saved.publicationId).toBe(true);
  const a = generateRelationshipKeyMaterial(), b = generateRelationshipKeyMaterial();
  await local.registerContentChannel({ channelId: createPairwiseChannelId(`match_${'R'.repeat(43)}`, a.relationshipId, b.relationshipId),
    localPublicationId: existing.publicationId, partnerPublicationId: existing.publicationId, localRelationshipKeys: a,
    partnerRelationshipId: b.relationshipId, partnerRelationshipKey: Buffer.from(b.signingKeyPair.publicKey).toString('base64'),
    sharedKey: deriveSharedSecret(a.channelKeyPair.secretKey, b.channelKeyPair.publicKey) });
  expect(saved.state).toBe('waiting');
  await local.runOnce();
  expect(transports).toBe(0); expect(scheduled).toBe(0);
  expect(f.publicationState(saved.publicationId).initialDispatch).toBe('local-only');
  await local.stop();
  const lookups = f.network.lookupCalls, submissions = f.network.submitCalls;
  f.events.length = 0;
  const prepared: string[] = [];
  let foreground: Promise<unknown> | undefined;
  const original = (ClientHeldRuntime.prototype as any).processPublication;
  vi.spyOn(ClientHeldRuntime.prototype as any, 'processPublication').mockImplementation(function (this: ClientHeldRuntime, ...args: any[]) {
    prepared.push(args[0]);
    if (args[0] === saved.publicationId && !foreground) foreground = this.refreshMailboxes();
    return original.apply(this, args);
  });
  const restored = await f.start({ restoredPrivateDestinations: f.network.destinations });
  expect(restored.listPublications().map(row => row.state)).toEqual(['ready', 'ready']);
  expect(f.network.lookupCalls - lookups).toBe(3); // Existing publication still needs a fresh selected-replica read.
  expect(f.network.submitCalls - submissions).toBe(3);
  await foreground;
  expect(prepared.sort()).toEqual([existing.publicationId, saved.publicationId].sort());
  expect(f.events.filter(event => event === 'inbox')).toHaveLength(6);
  expect(f.events[0]).toBe('poll');
  expect(f.events.slice(1, 4)).toEqual(Array(3).fill(`write:${saved.publicationId}`));
  expect(f.events.indexOf(`read:${existing.publicationId}`)).toBeGreaterThan(3);
  expect(f.publicationState(saved.publicationId).initialDispatch).toBe('started');
  const reconciled = f.network.lookupCalls;
  await restored.runOnce();
  expect(f.network.lookupCalls - reconciled).toBe(6); // Fresh observations remain call-local.
});

it('keeps the offline-saved publication before older maintenance across a failed dispatch and cooldown retry', async () => {
  const f = fixture();
  const keys = [core.generateLeasedIndexKeyMaterialV1(), core.generateLeasedIndexKeyMaterialV1()]
    .sort((a, b) => a.publicationId < b.publicationId ? -1 : 1);
  vi.spyOn(core, 'generateLeasedIndexKeyMaterialV1').mockReturnValueOnce(keys[0]).mockReturnValueOnce(keys[1]);
  const first = await f.start(), existing = await first.publish(f.publication()); await first.stop();
  const local = await f.start({ networkEnabled: false });
  const saved = await local.publish(f.publication([])); await local.stop();
  expect(existing.publicationId < saved.publicationId).toBe(true);
  const prepared: string[] = [];
  const original = (ClientHeldRuntime.prototype as any).processPublication;
  vi.spyOn(ClientHeldRuntime.prototype as any, 'processPublication').mockImplementation(function (this: ClientHeldRuntime, ...args: any[]) {
    prepared.push(args[0]); return original.apply(this, args);
  });
  let now = NOW, fail = true;
  const restored = await f.start({ now: () => now, restoredPrivateDestinations: f.network.destinations,
    transportFactory(destination, provider) {
      const client = f.network.transportFactory(destination, provider);
      const ordinal = f.network.destinations.findIndex(front => front.relayId === destination.relayId);
      return { ...client, async submitLeasedIndexOperationObserved(bytes) {
        if (fail && ordinal === 2 && JSON.parse(bytes).publicationId === saved.publicationId) throw new RelayOperationError('rate_limited', 2000);
        const ack = await client.submitLeasedIndexOperation(bytes);
        return { ack, relayId: destination.relayId, currentOperationBytes: f.network.leased[ordinal].getExactBytes(JSON.parse(bytes).publicationId) ?? null };
      } };
    } });
  expect(prepared).toEqual([saved.publicationId, existing.publicationId]);
  expect(restored.listPublications().find(row => row.publicationId === saved.publicationId)?.state).toBe('waiting');
  expect(f.publicationState(saved.publicationId).initialDispatch).toBe('started');
  expect(f.publicationState(saved.publicationId).pendingBytes).toBeNull(); // Two fronts restored the writer, but placement is incomplete.
  prepared.length = 0; fail = false; now += 2001;
  await restored.runOnce({ scheduled: true });
  expect(prepared).toEqual([saved.publicationId, existing.publicationId]);
  expect(restored.listPublications().every(row => row.state === 'ready')).toBe(true);
  expect(f.network.leased.every(front => front.getExactBytes(saved.publicationId) === f.publicationState(saved.publicationId).currentBytes)).toBe(true);
  // Readiness retires the priority; the next pass processes the normal order once.
  prepared.length = 0; await restored.runOnce();
  expect(prepared).toEqual([existing.publicationId, saved.publicationId]);
});

it('does not infer never-dispatched authority from an old unbound registry record', async () => {
  const f = fixture(), local = await f.start({ networkEnabled: false });
  const saved = await local.publish(f.publication([])); await local.stop();
  const store = f.openPublication(saved.publicationId);
  const { initialDispatch, ...state } = store.read(); store.write(state); store.close();
  const restored = await f.start({ restoredPrivateDestinations: f.network.destinations });
  expect(restored.listPublications()[0].state).toBe('ready');
  expect(f.network.lookupCalls).toBe(3);
  expect(f.network.submitCalls).toBe(3);
});

it('consumes the durable first-dispatch fact before an uncertain write and reconciles after restart', async () => {
  const f = fixture(), local = await f.start({ networkEnabled: false });
  const saved = await local.publish(f.publication([])); await local.stop();
  const registryBeforeDispatch = readFileSync(join(f.directory, 'client-held-registry.json'));
  f.network.failLookups = true;
  const uncertain = await f.start({ restoredPrivateDestinations: f.network.destinations,
    transportFactory(destination, provider) {
      const client = f.network.transportFactory(destination, provider);
      return { ...client, async submitLeasedIndexOperationObserved(bytes) {
        expect(f.publicationState(saved.publicationId).initialDispatch).toBe('started');
        await client.submitLeasedIndexOperation(bytes); throw new Error('lost first write result');
      } };
    } });
  expect(uncertain.listPublications()[0].state).toBe('waiting');
  expect(f.network.submitCalls).toBe(3);
  await uncertain.stop(); f.network.failLookups = false;
  // Restoring an older registry cannot restore authority already consumed in
  // the independent publication snapshot, even after an uncertain first send.
  writeFileSync(join(f.directory, 'client-held-registry.json'), registryBeforeDispatch);
  const lookups = f.network.lookupCalls;
  const restored = await f.start({ restoredPrivateDestinations: f.network.destinations });
  expect(restored.listPublications()[0].state).toBe('ready');
  expect(f.network.lookupCalls - lookups).toBe(3);
  expect(f.network.submitCalls).toBe(3);
});

it('starts no transport if the durable first-dispatch barrier cannot commit', async () => {
  const f = fixture(); let enabled = false;
  const runtime = await f.start({ networkEnabled: () => enabled });
  const publication = await runtime.publish(f.publication([]));
  enabled = true; runtime.networkConfigurationChanged();
  await runtime.bindInitialPublication(publication.publicationId, f.network.destinations);
  const snapshot = (runtime as any).publication(publication.publicationId).store.snapshot;
  const write = vi.spyOn(snapshot, 'write').mockImplementationOnce(() => { throw new Error('disk unavailable before send'); });
  const failed = await runtime.resumePublication(publication.publicationId);
  expect(failed.state).toBe('waiting'); expect(failed.errors).toContain('disk unavailable before send');
  expect(f.network.submitCalls).toBe(0); expect(f.network.lookupCalls).toBe(0);
  expect(f.publicationState(publication.publicationId).initialDispatch).toBe('local-only');
  write.mockRestore();
  expect((await runtime.resumePublication(publication.publicationId)).state).toBe('ready');
  expect(f.network.submitCalls).toBe(3);
});


it('reevaluates direct/private availability and transport selection after live configuration changes', async () => {
  const f = fixture(); let configured = false, privateRoute = false;
  const modes: string[] = [];
  const runtime = await f.start({ networkEnabled: () => !configured || privateRoute,
    transportFactory(destination, provider) {
      modes.push(privateRoute ? 'private' : 'direct');
      return f.network.transportFactory(destination, provider);
    } });
  await runtime.publish(f.publication());
  expect(modes).toEqual(['direct', 'direct', 'direct']);
  configured = true; runtime.networkConfigurationChanged();
  const saved = await runtime.publish(f.publication([])), writes = f.network.submitCalls;
  await runtime.runOnce();
  expect(modes).toHaveLength(3); expect(f.network.submitCalls).toBe(writes);
  privateRoute = true; runtime.networkConfigurationChanged();
  await runtime.bindInitialPublication(saved.publicationId, f.network.destinations);
  await runtime.runOnce();
  expect(runtime.listPublications().every(row => row.state === 'ready')).toBe(true);
  expect(modes.slice(3)).toEqual(['private', 'private', 'private']);
  privateRoute = false; configured = false; runtime.networkConfigurationChanged();
  await runtime.runOnce();
  expect(modes.slice(6)).toEqual(['direct', 'direct', 'direct']);
});

it('retains a real relay cooldown across availability and route notifications', async () => {
  const f = fixture(); let enabled = true, lookups = 0;
  const runtime = await f.start({ networkEnabled: () => enabled,
    transportFactory(destination, provider) {
      const client = f.network.transportFactory(destination, provider);
      return { ...client, async lookupLeasedIndex() { lookups++; throw new Error('rate_limited:10000'); } };
    } });
  const publication = await runtime.publish(f.publication());
  expect(publication.state).toBe('waiting'); expect(lookups).toBe(3);
  enabled = false; runtime.networkConfigurationChanged();
  enabled = true; runtime.networkConfigurationChanged();
  const retry = await runtime.resumePublication(publication.publicationId);
  expect(retry.state).toBe('waiting');
  expect(retry.errors.every(error => error.includes('cooldown'))).toBe(true);
  expect(lookups).toBe(3);
});

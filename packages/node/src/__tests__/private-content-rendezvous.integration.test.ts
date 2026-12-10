import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import {
  createPairwiseChannelId, deriveSharedSecret, generateIdentity,
  generateLeasedIndexKeyMaterialV1, generateRelationshipKeyMaterial,
  setClientHeldDiagnosticObserver, verifyAdmissionCapabilityV2, verifyLeasedIndexV1,
  type AdmissionCapabilityV2, type ClientHeldSemanticEvent, type LeasedIndexV1,
} from '@resonance/core';
import { createRelayServer, RateLimiter, type RelayServer } from '@resonance/relay';
import { ClientHeldRuntime } from '../client-held-runtime.js';
import { ContentGrantStore } from '../content-grant-store.js';
import { deriveClientHeldContentStoreKey } from '../config.js';
import { createRelayClient, type AdmissionCapabilityProviderV2, type AdmissionCapabilityRequestContextV2 } from '../relay-client.js';
import { PRIVATE_OPERATION_DEADLINE_MS } from '../private-operation.js';
import { createHandoffAdmission } from './fixtures/dec026-configured-admission.js';

const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const provider: AdmissionCapabilityProviderV2 = Object.assign((context: AdmissionCapabilityRequestContextV2): AdmissionCapabilityV2 => ({
  version: 2, kind: 'admission-capability', scheme: 'live-test-v1', issuer: 'community:test',
  token: digest(`token:${context.requestBinding}`), requestProof: digest(context.requestBinding),
}), { assertMaintenanceDestination: () => {} });
const receipts: unknown[] = [];
const cleanups: Array<() => Promise<void>> = [];
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }
function category(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  return ['counterparty_offline', 'poll_expired', 'disconnected', 'fenced', 'consent'].find(value => text.includes(value)) ?? 'other';
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks(); setClientHeldDiagnosticObserver(undefined);
});
afterAll(() => {
  const output = process.env.RESONANCE_TEST_RENDEZVOUS_OUTPUT;
  if (output) writeFileSync(output, JSON.stringify({
    runtimeSourceSha256: createHash('sha256').update(readFileSync(join(__dirname, '../client-held-runtime.ts'))).digest('hex'),
    privateDeadlineMs: PRIVATE_OPERATION_DEADLINE_MS, receipts,
  }, null, 2) + '\n', { flag: 'wx' });
});

async function fixture(name: string, { holdP2 = false, configured = false } = {}) {
  let credentials: Awaited<ReturnType<typeof createHandoffAdmission>> | undefined;
  const root = mkdtempSync(join(tmpdir(), 'dec026-rendezvous-'));
  const identity = generateIdentity();
  const ownerRoot = join(root, 'owner');
  const peerKey = randomBytes(32);
  let owner: ClientHeldRuntime | undefined;
  let peer: ContentGrantStore | undefined;
  const relays: RelayServer[] = [];
  const clients: ReturnType<typeof createRelayClient>[] = [];
  const flights: Promise<unknown>[] = [];
  const p2Release = deferred(), p2Dispatched = deferred();
  const queuedWriteEntered = deferred(), queuedWriteRelease = deferred();
  let paused = false, queuedPublicationId = '';
  const registrations = [deferred(), deferred()];
  const events: Array<{ event: string; elapsedMs: number }> = [];
  const started = performance.now();
  const event = (value: string) => events.push({ event: value, elapsedMs: Math.round((performance.now() - started) * 1000) / 1000 });
  const bytes = { entry: { data: 0, socket: 0, sockets: 0 }, destination: { data: 0, socket: 0, sockets: 0 } };
  const charges: Record<string, { checks: number; chargedUnits: number; refused: number }> = {};
  const admission: Record<string, number> = {};
  let observerErrors = 0, pollCalls = 0, sendCalls = 0, receiveCount = 0;
  const pollLabels = new Map<string, number>();
  let channelId = '';
  const operations = new Map<string, string>();
  const nativeSet = Map.prototype.set;
  vi.spyOn(Map.prototype, 'set').mockImplementation(function (this: Map<unknown, unknown>, key: unknown, value: any) {
    const result = nativeSet.call(this, key, value);
    if (value && key === value.pollId && value.channelId === channelId && typeof value.deliver === 'function') {
      const number = pollLabels.get(value.pollId);
      if (number) { event(`P${number}-registered`); registrations[number - 1]?.resolve(); }
    }
    return result;
  });
  const nativeCharge = RateLimiter.prototype.checkMany;
  vi.spyOn(RateLimiter.prototype, 'checkMany').mockImplementation(function (this: RateLimiter, key, action, count) {
    const allowed = nativeCharge.call(this, key, action, count);
    const row = charges[action] ??= { checks: 0, chargedUnits: 0, refused: 0 };
    row.checks++; if (allowed) row.chargedUnits += count; else row.refused++;
    return allowed;
  });
  setClientHeldDiagnosticObserver(() => {}, { digestKey: randomBytes(32), onError: () => observerErrors++ });
  const observe = (role: keyof typeof bytes) => (value: ClientHeldSemanticEvent) => {
    if (value.observerRole !== 'relay-inbound') return;
    if (value.frameKind === 'raw') bytes[role].data += value.frameBytes;
    if (value.frameKind === 'lifecycle' && value.transportLifecycle) {
      bytes[role].socket += value.transportLifecycle.closeBytes; bytes[role].sockets++;
    }
  };
  cleanups.push(async () => {
    p2Release.resolve(); queuedWriteRelease.resolve();
    await owner?.stop();
    for (const client of clients) client.disconnect();
    await Promise.allSettled(flights);
    peer?.close();
    for (const relay of relays.reverse()) await relay.stop({ graceful: false });
    await credentials?.close();
    rmSync(root, { recursive: true, force: true });
  });
  for (const role of ['entry', 'destination'] as const) {
    const spent = new Map<string, string>();
    const relay = createRelayServer({
      port: 0, host: role === 'entry' ? '127.0.0.1' : '::1', persistDir: join(root, role), identityPassphrase: 'synthetic rendezvous fixture passphrase', privateEntryMix: false, privateReplyMix: false,
      tls: { cert: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.crt')),
        key: readFileSync(join(__dirname, '../../../relay/src/__tests__/fixtures/tls/localhost.key')) },
      diagnosticObserver: observe(role), diagnosticObserverError: () => observerErrors++,
      admissionVerifier: { verifyAndSpend(capability, context) {
        admission[context.action] = (admission[context.action] ?? 0) + 1;
        if (configured) {
          if (role !== 'destination' || !credentials) throw new Error('Configured destination is unavailable');
          return credentials.destinationVerifier.verifyAndSpend(capability, context);
        }
        if (!verifyAdmissionCapabilityV2(capability) || capability.requestProof !== digest(context.requestBinding)
          || capability.token !== digest(`token:${context.requestBinding}`)) return { status: 'rejected' as const };
        const previous = spent.get(capability.token);
        if (previous) return { status: previous === context.requestBinding ? 'replay' as const : 'rejected' as const };
        spent.set(capability.token, context.requestBinding); return { status: 'accepted' as const };
      } },
      relayDiscovery: { endpoints: [role === 'entry' ? 'wss://127.0.0.1:0/' : 'wss://[::1]:0/'], reachability: 'direct', supportedGroups: ['public'],
        storage: { capacityBytes: 32 * 1024 * 1024, availableBytes: 16 * 1024 * 1024 } },
    });
    relays.push(relay); await relay.start();
  }
  expect(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor()!)).toBe('accepted');
  const route = { relayUrl: `wss://[::1]:${relays[1].getListeningPort()}/`,
    privateEntryUrls: [`wss://127.0.0.1:${relays[0].getListeningPort()}/`], fallbackUrls: [],
    privateTraffic: { batchWindowMs: 10, jitterMs: 0 } };
  if (configured) credentials = await createHandoffAdmission(join(root, 'admission'), route.relayUrl);
  const receiverProvider = credentials?.receiverProvider ?? provider;
  const senderProvider = credentials?.senderProvider ?? provider;
  const startOwner = () => ClientHeldRuntime.start({ directory: ownerRoot, identity, networkEnabled: () => !paused,
    restoredPrivateDestinations: [{ relayId: relays[1].getRelayDescriptor()!.relayId, relayUrl: route.relayUrl }], admissionWallet: { provider: () => receiverProvider },
    ...(holdP2 ? { contentPollMs: PRIVATE_OPERATION_DEADLINE_MS } : {}),
    autoSchedule: false, transportFactory(destination, capability) {
      const client = createRelayClient({ ...route, relayUrl: destination.relayUrl, admissionCapabilityProvider: capability });
      clients.push(client);
      return { ...client,
        async submitLeasedIndexOperationObserved(bytes, expectedRelayId, fanout) {
          if (JSON.parse(bytes).publicationId === queuedPublicationId) {
            event('queued-write-entered'); queuedWriteEntered.resolve();
            await queuedWriteRelease.promise;
          }
          return client.submitLeasedIndexOperationObserved!(bytes, expectedRelayId, fanout);
        },
        async pollContent(request) {
          const number = ++pollCalls; pollLabels.set(request.pollId, number); event(`P${number}-dispatched`);
          if (number === 2) {
            p2Dispatched.resolve();
            if (holdP2) {
              event('P2-held');
              await Promise.all([sleep(250), p2Release.promise]);
              event('P2-released');
            }
          }
          return client.pollContent(request);
        },
        async acknowledgeContentOperation(request) { event('recipient-ACK-start'); const ack = await client.acknowledgeContentOperation(request); event('recipient-ACK-complete'); return ack; },
      };
    } });
  owner = await startOwner();
  const publication = await owner.publish({ originalBytes: new TextEncoder().encode('synthetic authorized original'),
    groupId: 'public', itemType: 'offer', derivationId: 'rendezvous-control', fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(7),
    selectedRelays: [{ relayId: relays[1].getRelayDescriptor()!.relayId, relayUrl: route.relayUrl }],
    createdAt: Date.now(), expiresAt: Date.now() + 86400000 });
  expect(publication.state, JSON.stringify(publication.errors)).toBe('ready');
  let internal = owner as any;
  const index = internal.publications.get(publication.publicationId).store.currentOperation() as LeasedIndexV1;
  expect(verifyLeasedIndexV1(index)).toBe(true);
  const senderKeys = generateLeasedIndexKeyMaterialV1();
  const recipientKeys = generateRelationshipKeyMaterial(), senderRelationship = generateRelationshipKeyMaterial();
  channelId = createPairwiseChannelId(`match_${'M'.repeat(43)}`, recipientKeys.relationshipId, senderRelationship.relationshipId);
  const shared = deriveSharedSecret(recipientKeys.channelKeyPair.secretKey, senderRelationship.channelKeyPair.publicKey);
  await owner.registerContentChannel({ channelId, localPublicationId: publication.publicationId,
    partnerPublicationId: senderKeys.publicationId, localRelationshipKeys: recipientKeys,
    partnerRelationshipId: senderRelationship.relationshipId,
    partnerRelationshipKey: Buffer.from(senderRelationship.signingKeyPair.publicKey).toString('base64'), sharedKey: shared });
  peer = ContentGrantStore.open({ path: join(root, 'requester.json'), encryptionKey: peerKey });
  peer.registerChannel({ channelId, localPublicationId: senderKeys.publicationId, partnerPublicationId: publication.publicationId,
    publicationKeys: senderKeys, localRelationshipKeys: senderRelationship,
    partnerRelationshipId: recipientKeys.relationshipId, partnerRelationshipKey: Buffer.from(recipientKeys.signingKeyPair.publicKey).toString('base64'), sharedKey: shared });
  const content = internal.content as ContentGrantStore;
  const receive = ContentGrantStore.prototype.receiveRequest;
  vi.spyOn(ContentGrantStore.prototype, 'receiveRequest').mockImplementation(function (this: ContentGrantStore, raw, now) {
    const result = receive.call(this, raw, now); receiveCount++; event(`${operations.get(raw) ?? 'unknown'}-durable-${result.status}`); return result;
  });
  const sender = createRelayClient({ ...route, admissionCapabilityProvider: senderProvider }); clients.push(sender);
  const prepared = ['M1', 'M2'].map((label, sequence) => {
    const now = Date.now() + sequence;
    const id = peer!.createRequest({ channelId, index, createdAt: now, expiresAt: now + 60000 });
    const raw = peer!.prepareRequest(id).operationBytes; operations.set(raw, label); return { id, raw, label };
  });
  function read() {
    const flight = internal.track((epoch: number) => internal.pollContentChannel(channelId, epoch)) as Promise<void>;
    flights.push(flight); flight.catch(() => {}); return flight;
  }
  async function send(number: number) {
    const message = prepared[number - 1]; sendCalls++; event(`${message.label}-send`);
    const began = performance.now();
    try {
      const result = await sender.sendContentOperation(message.raw);
      expect(result.status).toBe('ok'); peer!.markRequestSent(message.id); event(`${message.label}-sender-ok`);
      return { outcome: 'ok', elapsedMs: performance.now() - began };
    } catch (error) {
      const outcome = category(error);
      event(`${message.label}-sender-${outcome}`);
      if (number === 2 && outcome === 'counterparty_offline') p2Release.resolve();
      return { outcome, elapsedMs: performance.now() - began };
    }
  }
  async function finish(result: Record<string, unknown>, expectedRequests: number) {
    p2Release.resolve(); await owner!.stop();
    for (const client of clients) client.disconnect(); await Promise.allSettled(flights);
    const reopened = ContentGrantStore.open({ path: join(ownerRoot, 'client-held-content.json'), encryptionKey: deriveClientHeldContentStoreKey(identity) });
    const durableRequests = reopened.listRequests().length; reopened.close(); expect(durableRequests).toBe(expectedRequests);
    for (const { label } of prepared.slice(0, expectedRequests)) {
      const persisted = events.findIndex(row => row.event === `${label}-durable-received`);
      const ack = events.findIndex((row, i) => i > persisted && row.event === 'recipient-ACK-start');
      const senderOK = events.findIndex(row => row.event === `${label}-sender-ok`);
      expect(persisted).toBeGreaterThanOrEqual(0);
      expect(ack).toBeGreaterThan(persisted);
      expect(senderOK).toBeGreaterThan(ack);
    }
    await sleep(20); expect(observerErrors).toBe(0);
    const receipt = { name, ...result, sendCalls, recipientPollInvocations: pollCalls, receiveCalls: receiveCount,
      durableRequestsAfterReopen: durableRequests, events, bytes, fixedWindowCharges: charges, admissionChecks: admission,
      bytesBoundary: 'Each relay-inbound endpoint once: DATA and TLS plaintext API counters, not packets/ciphertext',
      senderDeadlineMs: PRIVATE_OPERATION_DEADLINE_MS, helperSenderRetries: 0, configuredAdmission: credentials?.stats() };
    receipts.push(receipt); return receipt;
  }
  return { owner, peer, content, channelId, read, send, event, events, registrations, p2Dispatched, p2Release,
    queuedWriteEntered, queuedWriteRelease,
    async restartWithQueuedPublication() {
      paused = true; owner!.networkConfigurationChanged();
      const queued = await owner!.publish({ originalBytes: new TextEncoder().encode('queued while private routing unavailable'),
        groupId: 'public', itemType: 'need', derivationId: 'queued-startup', fingerprintEpoch: 'epoch-1',
        fingerprint: new Uint8Array(64).fill(9), selectedRelays: [], createdAt: Date.now(), expiresAt: Date.now() + 86400000 });
      queuedPublicationId = queued.publicationId;
      expect((owner as any).publication(queued.publicationId).store.undispatchedGenesis()).not.toBeNull();
      await owner!.stop(); paused = false;
      owner = await startOwner(); internal = owner as any;
    },
    finish, pollCount: () => pollCalls, async dispatchP2IfNeeded() { if (pollCalls === 1) read(); await p2Dispatched.promise; } };
}

it('exposes M2 first-attempt refusal while P2 registration is held 250 ms after M1 ACK', async () => {
  const f = await fixture('delayed-registration', { holdP2: true });
  const firstRead = f.read(); await f.registrations[0].promise;
  expect((await f.send(1)).outcome).toBe('ok');
  await f.dispatchP2IfNeeded();
  const second = await f.send(2);
  // Retain the hole even if a future runtime changes ordering unexpectedly.
  expect(second.outcome).toBe('counterparty_offline');
  expect(second.elapsedMs).toBeLessThan(PRIVATE_OPERATION_DEADLINE_MS);
  await f.registrations[1].promise;
  await f.finish({ M1: 'ok', M2: second }, 1); await Promise.allSettled([firstRead]);
}, 20000);

it('sends M2 once successfully when P2 is actually registered before M2', async () => {
  const f = await fixture('registered-positive');
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  await f.dispatchP2IfNeeded(); await f.registrations[1].promise;
  expect((await f.send(2)).outcome).toBe('ok');
  await f.finish({ M1: 'ok', M2: 'ok' }, 2);
}, 20000);

it('refuses one send with no recipient poll', async () => {
  const f = await fixture('absent-recipient'); expect((await f.send(1)).outcome).toBe('counterparty_offline');
  await f.finish({ M1: 'counterparty_offline' }, 0);
}, 20000);

it('does not deliver M2 after the real recipient runtime is stopped', async () => {
  const f = await fixture('stopped-recipient');
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  await f.owner.stop(); f.event('recipient-stopped');
  expect((await f.send(2)).outcome).toBe('counterparty_offline');
  await f.finish({ M1: 'ok', M2: 'counterparty_offline' }, 1);
}, 20000);

it('preserves revoked consent and does not poll the revoked channel on a scheduled run', async () => {
  const f = await fixture('revoked-consent');
  f.read(); await f.registrations[0].promise; expect((await f.send(1)).outcome).toBe('ok');
  await f.owner.setContentConsent(f.channelId, false); f.event('consent-revoked');
  const before = f.pollCount(); await f.owner.runOnce({ scheduled: true, manual: true });
  expect(f.pollCount()).toBe(before);
  expect((await f.send(2)).outcome).toBe('counterparty_offline');
  expect(f.content.listChannels()[0].consentActive).toBe(false);
  await f.finish({ M1: 'ok', M2: 'counterparty_offline', consentActive: false }, 1);
}, 20000);

it('accepts a receiver-confirmed exact replay without spending a second blind token for M2', async () => {
  const f = await fixture('configured-explicit-replay', { holdP2: true, configured: true });
  f.read();
  await f.registrations[0].promise;
  expect((await f.send(1)).outcome).toBe('ok');
  await f.dispatchP2IfNeeded();
  expect((await f.send(2)).outcome).toBe('counterparty_offline');
  await f.registrations[1].promise;
  // This separately invoked send uses the same prepared bytes. Only the test can
  // observe destination registration; an ordinary sender has no such signal.
  expect((await f.send(2)).outcome).toBe('ok');
  const receipt = await f.finish({ M1: 'ok', M2: 'ok', explicitReplayCalls: 1, commonSenderDeadline: false }, 2);
  expect(receipt.configuredAdmission).toMatchObject({ 'mailbox-deposit:accepted': 2, 'mailbox-deposit:replay': 1 });
}, 30_000);


it('registers and ACKs an unknown first M1 before a queued startup publication can stall', async () => {
  const f = await fixture('unknown-M1-queued-publication');
  // The recipient has never seen M1 and has no outbound row hinting at it.
  expect(f.content.listRequests()).toHaveLength(0);
  const opening = f.restartWithQueuedPublication();
  try {
    await Promise.race([
      f.registrations[0].promise,
      f.queuedWriteEntered.promise.then(() => { throw new Error('Queued write preceded the first receive registration'); }),
      opening.then(() => { throw new Error('Startup completed before first receive registration'); }),
    ]);
    expect((await f.send(1)).outcome).toBe('ok');
    await f.queuedWriteEntered.promise;
    const queued = f.events.findIndex(row => row.event === 'queued-write-entered');
    const ack = f.events.findIndex(row => row.event === 'recipient-ACK-complete');
    expect(ack).toBeGreaterThan(f.events.findIndex(row => row.event === 'M1-durable-received'));
    expect(queued).toBeGreaterThan(ack);
  } finally {
    f.queuedWriteRelease.resolve(); await opening;
  }
  await f.finish({ M1: 'ok', queuedPublication: 'after-receive-and-ACK' }, 1);
}, 20000);

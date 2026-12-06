/** Bounded real-store/public-runtime control. No sockets or evaluator workload changes. */
import { afterAll, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAdmissionRequestBindingV2, generateIdentity, generateRelationshipKeyMaterial, OFFLINE_FETCH_FRAME_TYPE } from '@resonance/core';
import { ClientHeldRuntime, CLIENT_HELD_MIN_REFRESH_INTERVAL_MS, type ClientHeldTransportFactory } from '../client-held-runtime.js';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';

const NOW = 1_800_000_000_000;
const DAY = CLIENT_HELD_MIN_REFRESH_INTERVAL_MS;
const receipts: unknown[] = [];
type Counts = { calls: number; emptyFetches: number; nonemptyFetches: number; returnedDeposits: number; returnedDepositBytes: number; signedRequestBytes: number; syntheticFrameBytes: number };

it.each([1, 5, 17])('measures global requester status with %i independent resident publications', async resident => {
  const root = mkdtempSync(join(tmpdir(), 'dec026-resident-'));
  const network = new MemoryClientHeldNetwork(join(root, 'relays'), () => NOW, 5);
  const runtimes: ClientHeldRuntime[] = [];
  const rows = new Map<string, Counts>();
  let phase = 'setup', suppressUnrelatedInboxes = false;
  const suppressed = { calls: 0 };
  const statusBindings = new Set<string>();
  const count = (role: string, method: string) => {
    const key = `${phase}:${role}:${method}`;
    let row = rows.get(key);
    if (!row) { row = { calls: 0, emptyFetches: 0, nonemptyFetches: 0, returnedDeposits: 0, returnedDepositBytes: 0, signedRequestBytes: 0, syntheticFrameBytes: 0 }; rows.set(key, row); }
    row.calls++; return row;
  };
  const factory = (role: string): ClientHeldTransportFactory => (destination, provider) => {
    const client = network.transportFactory(destination, provider);
    return { ...client,
      async lookupLeasedIndex(request) { count(role, 'publication-or-target-lookup'); return client.lookupLeasedIndex(request); },
      async submitLeasedIndexOperation(bytes) { count(role, 'publication-write'); return client.submitLeasedIndexOperation(bytes); },
      async depositOfflineDiscoveryReserved(bytes, reservation) { count(role, 'deposit'); return client.depositOfflineDiscoveryReserved(bytes, reservation); },
      async fetchOfflineDiscoveryAck(request) { count(role, 'sender-ack-fetch'); return client.fetchOfflineDiscoveryAck(request); },
      async acknowledgeOfflineDiscovery(bytes) { count(role, 'recipient-ack-write'); return client.acknowledgeOfflineDiscovery(bytes); },
      async fetchOfflineDiscovery(request) {
        if (role === 'requester' && suppressUnrelatedInboxes) { suppressed.calls++; return []; }
        if (role === 'requester' && ['sender-status', 'already-acknowledged-status'].includes(phase)) {
          const key = JSON.stringify([destination.relayUrl, createAdmissionRequestBindingV2('mailbox-fetch', request)]);
          expect(statusBindings.has(key)).toBe(false);
          statusBindings.add(key);
        }
        const row = count(role, 'inbox-fetch');
        row.signedRequestBytes += Buffer.byteLength(JSON.stringify(request));
        row.syntheticFrameBytes += Buffer.byteLength(JSON.stringify({ type: OFFLINE_FETCH_FRAME_TYPE, request, admission: TEST_ADMISSION }));
        const result = await client.fetchOfflineDiscovery(request);
        if (result.length) row.nonemptyFetches++; else row.emptyFetches++;
        row.returnedDeposits += result.length; row.returnedDepositBytes += result.reduce((sum,bytes) => sum + Buffer.byteLength(bytes),0);
        return result;
      },
    };
  };
  const start = async (role: string) => {
    const runtime = await ClientHeldRuntime.start({ directory: join(root, role), identity: generateIdentity(),
      admissionWallet: { provider: () => Object.assign(() => structuredClone(TEST_ADMISSION), { assertMaintenanceDestination: () => {} }) },
      now: () => NOW, transportFactory: factory(role), autoSchedule: false });
    runtimes.push(runtime); return runtime;
  };
  const input = (ordinal: number) => ({ originalBytes: new TextEncoder().encode(`independent resident ${ordinal}`),
    groupId: 'public', itemType: ordinal < 0 ? 'offer' as const : 'need' as const, derivationId: 'resident-control', fingerprintEpoch: 'pilot-static-v1',
    fingerprint: new Uint8Array(64).fill(7), selectedRelays: network.destinations, createdAt: NOW, expiresAt: NOW + 7 * DAY });
  try {
    const owner = await start('owner'), requester = await start('requester');
    const target = await owner.publish(input(-1));
    const publications = [];
    for (let ordinal = 0; ordinal < resident; ordinal++) publications.push(await requester.publish(input(ordinal)));
    const indexes = publications.map(p => requester.currentIndex(p.publicationId)!);
    expect(new Set(indexes.map(index => index.publicationKey)).size).toBe(resident);
    expect(new Set(indexes.map(index => index.mailbox.id)).size).toBe(resident);
    const desktop = await import(join(__dirname, '../../../app/src/server/client-held-session.ts'));
    const requestPayload = (index: typeof indexes[number]) => desktop.encodeDesktopRequest({ version: 1,
      kind: desktop.CLIENT_HELD_DESKTOP_REQUEST_KIND, matchId: desktop.newDesktopMatchId(), requesterIndex: index,
      relationship: desktop.publicRelationship(generateRelationshipKeyMaterial()), similarity: 1 });
    phase = 'sender-deposit';
    const sent = await requester.requestOfflineDiscovery({ index: owner.currentIndex(target.publicationId)!,
      destinations: network.destinations, payload: requestPayload(indexes[0]), replyCapability: 'reply', createdAt: NOW, expiresAt: NOW + DAY });
    phase = 'owner-receive';
    expect((await owner.refreshMailboxes()).errors).toEqual([]);
    phase = 'sender-status';
    expect((await requester.refreshMailboxes()).errors).toEqual([]);
    expect(requester.listOfflineRequests().find(request => request.requestId === sent.requestId)?.state).toBe('acknowledged');
    expect(requester.listOfflineInbox()).toHaveLength(0);
    expect(rows.get('sender-status:requester:inbox-fetch')?.emptyFetches).toBe(resident * 5);
    expect(rows.get('sender-status:requester:sender-ack-fetch')?.calls).toBe(5);
    expect(rows.get('sender-status:requester:publication-or-target-lookup')).toBeUndefined();
    phase = 'already-acknowledged-status';
    expect((await requester.refreshMailboxes()).errors).toEqual([]);
    expect(rows.get('already-acknowledged-status:requester:inbox-fetch')?.emptyFetches).toBe(resident * 5);
    expect(rows.get('already-acknowledged-status:requester:sender-ack-fetch')).toBeUndefined();
    expect(statusBindings.size).toBe(2 * resident * network.destinations.length);
    for (let pass = 1; pass <= 4; pass++) {
      phase = `owner-drain-${pass}`;
      expect((await owner.refreshMailboxes()).errors).toEqual([]);
    }
    let counterexample: unknown = undefined;
    if (resident === 5) {
      phase = 'unsolicited-independent-deposit';
      const unsolicited = await owner.requestOfflineDiscovery({ index: indexes.at(-1)!, destinations: network.destinations,
        payload: requestPayload(owner.currentIndex(target.publicationId)!), replyCapability: 'reply', createdAt: NOW, expiresAt: NOW + DAY });
      phase = 'candidate-targeted-status'; suppressUnrelatedInboxes = true;
      expect((await requester.refreshMailboxes()).errors).toEqual([]);
      expect(requester.listOfflineInbox().some(request => request.requestId === unsolicited.requestId)).toBe(false);
      expect(suppressed.calls).toBe(25);
      phase = 'restored-global-status'; suppressUnrelatedInboxes = false;
      expect((await requester.refreshMailboxes()).errors).toEqual([]);
      const visible = requester.listOfflineInbox().find(request => request.requestId === unsolicited.requestId)!;
      expect(visible).toBeDefined();
      const parsed = desktop.parseDesktopPayload(visible.payload);
      expect(parsed.kind).toBe(desktop.CLIENT_HELD_DESKTOP_REQUEST_KIND);
      expect(desktop.desktopMatchSimilarity(indexes.at(-1)!, parsed.requesterIndex, NOW)).toBe(1);
      expect(rows.get('restored-global-status:requester:inbox-fetch')?.nonemptyFetches).toBe(5);
      counterexample = { suppressedFetches: suppressed.calls, candidateSawNewUnrelatedMatch: false, unchangedGlobalStatusSawIt: true, recognizedByActualDesktopProjectionHelpers: true,
        meaning: 'Test-only targeted suppression saves routes but violates fresh global inbox visibility; not an accepted implementation.' };
    }
    receipts.push({ residentPublications: resident, distinctBindingsAcrossTwoRequesterScans: statusBindings.size, replicas: 5, independentPublicationKeys: resident,
      independentMailboxIds: resident, rows: [...rows].map(([key, counts]) => ({ key, ...counts })), counterexample,
      boundary: 'Actual public ClientHeldRuntime methods, independent real relay stores and encrypted local stores; in-memory transport, synthetic admission. No socket/packet/latency/RSS claim.',
      exclusions: 'No HTTP handler, app-level target discovery, reverse desktop channel payload, automatic scheduling, expiry/renewal, failed work, content or repeated status retries.' });
  } finally {
    await Promise.allSettled(runtimes.map(runtime => runtime.stop()));
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);

afterAll(() => {
  if (!process.env.DEC026_RESIDENT_OUTPUT) return;
  const source = ['packages/node/src/client-held-runtime.ts', 'packages/node/src/offline-request-store.ts',
    'packages/node/src/__tests__/fixtures/client-held-runtime-transport.ts', 'packages/node/src/__tests__/resident-mailbox-growth.control.test.ts',
    'packages/app/src/server/api.ts', 'packages/app/src/server/session.ts', 'packages/app/src/server/client-held-session.ts', 'packages/eval/src/client-held-integrated-resources.ts',
    'packages/eval/src/client-held-integrated-fixtures.ts'].map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }));
  writeFileSync(process.env.DEC026_RESIDENT_OUTPUT, JSON.stringify({ baseCommit: 'a7a11f9', source, receipts, qualified: false }, null, 2) + '\n', { flag: 'wx' });
});

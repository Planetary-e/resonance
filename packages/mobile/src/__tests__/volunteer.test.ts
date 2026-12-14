import { expect, it, vi, onTestFinished } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelayClient } from '../../../node/src/relay-client';
import { generateIdentity } from '../../../core/src/crypto';
import { createRelayServer } from '@resonance/relay';
import { makePost, recover, stopMatching } from '../exchange';
import { runVolunteer, volunteerStore } from '../volunteer';

it.each([false, true])('replicates on an approved phone and withdraws on return (hybrid=%s)', async hybrid => {
  if (hybrid) {
    vi.stubEnv('VITE_RESONANCE_REPLICA_PQ', 'require-hybrid');
    vi.stubEnv('RESONANCE_REPLICA_PQ', 'require-hybrid');
    onTestFinished(() => { vi.unstubAllEnvs(); });
  }
  const dir = await mkdtemp(join(tmpdir(), 'mobile-volunteer-'));
  const placeholder = 'ws://127.0.0.1:0/';
  const disk = new Map<string, unknown>();
  const vault = {
    readVolunteer<T>(key: string) { return structuredClone(disk.get(key) ?? null) as T | null; },
    saveVolunteer(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  };
  // Approve the phone before the OS assigns the relay's listening port.
  const identity = generateIdentity();
  const id = identity.did;
  const server = createRelayServer({ host:'127.0.0.1', port:0, persistDir:dir,
    inboundReplicaTargetIds:[id], replicaRepairIntervalMs:250,
    relayDiscovery:{endpoints:[placeholder], reachability:'direct', supportedGroups:['public'],
      storage:{capacityBytes:1000000, availableBytes:800000}},
  });
  const wait = (check: () => void) => vi.waitFor(check, {timeout:10000, interval:100});
  let stop: (() => void) | undefined;
  try {
    await server.start();
    const endpoint = 'ws://127.0.0.1:' + server.getListeningPort() + '/';
    vault.saveVolunteer(endpoint, { identity, records: [] });
    const load = () => volunteerStore(vault, endpoint);
    const firstStore = load();
    const fingerprint = new Uint8Array(64).fill(13);
    const phoneOnly = makePost('Volunteer search fixture', 'offer', fingerprint, endpoint);
    expect(firstStore.put(phoneOnly.record).status).toBe('stored');
    stop = runVolunteer(endpoint, firstStore, () => {}, 0);
    await wait(() => expect(server.getRelayLinkStatus().inboundRelayIds).toContain(id));
    const searcher = createRelayClient({ relayUrl:endpoint, identity:generateIdentity() });
    const result = await searcher.searchV2({
      groupId:'public', fingerprintEpoch:'pilot-static-v1', fingerprint, itemType:'need', k:5, threshold:.7,
    });
    expect(result.results.map(r => r.publicationId)).toContain(phoneOnly.record.publicationId);
    const post = makePost('Bicycle', 'need', new Uint8Array(64).fill(42), endpoint);
    const save = () => {};
    await recover(post, save);
    await wait(() => expect(server.getReplicaReceipts(post.record.publicationId).some(r => r.responderRelayId === id && r.status === 'stored')).toBe(true));
    expect(!!server.getReplicaReceipts(post.record.publicationId).find(r => r.responderRelayId === id)?.hybridProof).toBe(hybrid);
    expect(load().state.records.find(r => r.publicationId === post.record.publicationId)?.signature).toBe(post.record.signature);
    stop();
    await wait(() => expect(server.getRelayLinkStatus().inboundRelayIds).not.toContain(id));
    const offer = makePost('Bicycle', 'offer', new Uint8Array(64).fill(42), endpoint);
    await recover(offer, save);
    expect(offer.matches).toHaveLength(1);
    stop = runVolunteer(endpoint, load(), () => {}, 0);
    await wait(() => expect(server.getRelayLinkStatus().inboundRelayIds).toContain(id));
    await stopMatching(post, save);
    await wait(() => expect(load().state.records.find(r => r.publicationId === post.record.publicationId)?.kind).toBe('publication-tombstone'));
    expect(load().put(post.record).reason).toBe('terminal');
  } finally { stop?.(); await server.stop(); await rm(dir, {recursive:true, force:true}); }
}, 35000);

it('publishes and reads matches while the volunteer link is still waiting for its slot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mobile-pending-volunteer-'));
  const server = createRelayServer({ host: '127.0.0.1', port: 0, persistDir: dir });
  let stop: (() => void) | undefined;
  try {
    await server.start();
    const endpoint = 'ws://127.0.0.1:' + server.getListeningPort() + '/';
    const store = volunteerStore({ readVolunteer: () => null, saveVolunteer: () => {} }, endpoint);
    const status = vi.fn();
    const draw = vi.spyOn(Math, 'random').mockReturnValue(.5);
    try { stop = runVolunteer(endpoint, store, status); }
    finally { draw.mockRestore(); }

    const bits = new Uint8Array(64).fill(42);
    const need = makePost('Bike pump', 'need', bits, endpoint);
    const offer = makePost('Bike pump', 'offer', bits, endpoint);
    const saved = vi.fn();
    await recover(need, saved);
    await recover(offer, saved);
    await recover(need, saved);
    expect(need.published).toBe(true);
    expect(need.matches).toHaveLength(1);
    expect(status.mock.calls).toEqual([['Waiting for a volunteer slot']]);
  } finally {
    stop?.();
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

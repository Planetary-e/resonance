import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import * as core from '@resonance/core';
import { createRelayServer, type RelayServer } from '@resonance/relay';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.js';
import { createRelayClient } from '../relay-client.js';
import { sendPrivateContentComparatorForTest } from '../private-relay-client.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
async function fixture(lifetime = 60000) {
  const dir = mkdtempSync(join(tmpdir(), 'sender-comparator-'));
  const servers: RelayServer[] = [];
  for (const [i, host] of ['127.0.0.1', '::1'].entries()) {
    const server = createRelayServer({ port: 0, host, persistDir: join(dir, String(i)), relayDiscovery: {
      endpoints: [i ? 'ws://[::1]:0/' : 'ws://127.0.0.1:0/'], reachability: 'direct', supportedGroups: ['public'],
      storage: { capacityBytes: 1000000, availableBytes: 900000 }, maxKnownRelays: 8,
    } });
    servers.push(server); await server.start();
  }
  servers[0].observeRelayDescriptor(servers[1].getRelayDescriptor()!);
  const client = createRelayClient({ relayUrl: `ws://[::1]:${servers[1].getListeningPort()}/`, privateEntryUrls: [`ws://127.0.0.1:${servers[0].getListeningPort()}/`], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
  cleanups.push(async () => { client.disconnect(); for (const server of servers.reverse()) await server.stop(); rmSync(dir, { recursive: true, force: true }); });
  const now = Date.now(), owner = core.generateLeasedIndexKeyMaterialV1(), requester = core.generateLeasedIndexKeyMaterialV1();
  const ownerRelationship = core.generateRelationshipKeyMaterial(), requesterRelationship = core.generateRelationshipKeyMaterial();
  const channelId = `chn_${'C'.repeat(43)}`;
  const index = core.createLeasedIndexV1({ groupId: 'public', itemType: 'offer', derivationId: 'comparator', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64), originalCommitment: core.createOriginalCommitmentV1(new Uint8Array(8), core.generateOriginalCommitmentKeyV1()), createdAt: now, expiresAt: now + 86400000 }, owner);
  const record = core.createContentRequestV1({ channelId, requesterRelationshipId: requesterRelationship.relationshipId, index, createdAt: now, expiresAt: now + lifetime }, requester);
  const bytes = core.serializeContentChannelOperationV2(core.createContentChannelOperationV2({ record, recipientRelationshipId: ownerRelationship.relationshipId, sequence: 0, sharedKey: core.deriveSharedSecret(requesterRelationship.channelKeyPair.secretKey, ownerRelationship.channelKeyPair.publicKey), relationshipKeys: requesterRelationship, createdAt: now, expiresAt: now + lifetime }));
  const identity = loadOrCreateRelayIdentity(join(dir, '1'));
  cleanups.push(async () => { identity.secretKey.fill(0); });
  const controller = new AbortController();
  let active = true, count = 0;
  const times: number[] = [];
  const encrypt = core.createPrivateResponseV1;
  let change: ((payload: any, count: number) => any) | undefined;
  vi.spyOn(core, 'createPrivateResponseV1').mockImplementation((plaintext, key, requestId, destinationId, ...rest) => {
    const message = core.parseMessage(Buffer.from(plaintext).toString());
    if ((message.payload as any)?.ref === channelId) {
      count++; times.push(performance.now());
      const payload = change?.(message.payload, count);
      if (payload) plaintext = Buffer.from(core.serializeMessage(core.createMessage(message.type, payload, identity)));
    }
    return encrypt(plaintext, key, requestId, destinationId, ...rest);
  });
  return { client, bytes, controller, times, count: () => count, revoke: () => { active = false; }, change: (fn: NonNullable<typeof change>) => { change = fn; }, guard: { signal: controller.signal, isActive: () => active } };
}

describe('test-only bounded private sender comparator', () => {
  it('leaves default sending at one attempt', async () => {
    const f = await fixture(); await expect(f.client.sendContentOperation(f.bytes)).rejects.toThrow('counterparty_offline'); expect(f.count()).toBe(1);
  });
  it('replays once using existing one-second base and stops when still offline', async () => {
    const f = await fixture(); await expect(sendPrivateContentComparatorForTest(f.client, f.bytes, f.guard)).rejects.toThrow('counterparty_offline');
    expect(f.count()).toBe(2); expect(f.times[1] - f.times[0]).toBeGreaterThanOrEqual(990);
  });
  it.each(['generic', 'rate', 'mismatch'])('does not replay %s negative ACK', async kind => {
    const f = await fixture(); f.change(payload => ({ ...payload, ...(kind === 'generic' ? { message: 'other' } : kind === 'rate' ? { retryAfterMs: 500 } : { ref: 'unrelated' }) }));
    await expect(sendPrivateContentComparatorForTest(f.client, f.bytes, f.guard)).rejects.toThrow(); expect(f.count()).toBe(1);
  });
  it.each(['cancel', 'consent'])('does not replay after %s during backoff', async kind => {
    const f = await fixture(); f.change(() => { setTimeout(() => kind === 'cancel' ? f.controller.abort() : f.revoke(), 100); return undefined; });
    await expect(sendPrivateContentComparatorForTest(f.client, f.bytes, f.guard)).rejects.toThrow(); expect(f.count()).toBe(1);
  });
  it('fails closed without a guard before sending', async () => {
    const f = await fixture(); await expect(sendPrivateContentComparatorForTest(f.client, f.bytes, undefined as any)).rejects.toThrow('guard'); expect(f.count()).toBe(0);
  });
  it('does not extend the signed expiry across the wait', async () => {
    const f = await fixture(750); await expect(sendPrivateContentComparatorForTest(f.client, f.bytes, f.guard)).rejects.toThrow('expired'); expect(f.count()).toBe(1);
  });
  it('does not replay an uncertain transport failure', async () => {
    const f = await fixture();
    const original = WebSocket.prototype.send;
    vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function(this: WebSocket, data: any, ...rest: any[]) {
      let frame: any; try { frame = JSON.parse(String(data)); } catch {}
      if (f.count() > 0 && frame?.type === 'private_response') { this.terminate(); return; }
      return Reflect.apply(original, this, [data, ...rest]);
    });
    await expect(sendPrivateContentComparatorForTest(f.client, f.bytes, f.guard)).rejects.toThrow();
    expect(f.count()).toBe(1);
  });
  it('retains the original ten-second budget when the first reply arrives late', async () => {
    const f = await fixture();
    const original = WebSocket.prototype.send;
    let delayed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function(this: WebSocket, data: any, ...rest: any[]) {
      let frame: any; try { frame = JSON.parse(String(data)); } catch {}
      if (!delayed && f.count() > 0 && frame?.type === 'private_response') {
        delayed = true; timer = setTimeout(() => { if (this.readyState === WebSocket.OPEN) Reflect.apply(original, this, [data, ...rest]); }, 9200); return;
      }
      return Reflect.apply(original, this, [data, ...rest]);
    });
    const started = performance.now();
    try {
      await expect(sendPrivateContentComparatorForTest(f.client, f.bytes, f.guard)).rejects.toThrow();
      expect(delayed).toBe(true); expect(f.count()).toBe(1);
      expect(performance.now() - started).toBeLessThan(11000);
    } finally { if (timer) clearTimeout(timer); }
  }, 15000);

});

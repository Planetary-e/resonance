import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { publicVerif } from '@cloudflare/privacypass-ts';
import {
  createBlindAdmissionRequestV2, createPublicationRecord, generatePublicationKeyMaterial,
  createContentPollRequestV1, createPairwiseChannelId, generateRelationshipKeyMaterial,
  issueBlindAdmissionRequestV2,
  setClientHeldDiagnosticObserver,
  type ClientHeldSemanticEvent,
} from '@resonance/core';
import { createLocalBlindAdmissionVerifierV2, createRelayServer, type RelayServer } from '@resonance/relay';
import { loadOrCreateRelayIdentity } from '../../../relay/src/relay-identity-store.js';
import { openBlindAdmissionWalletV2 } from '../blind-admission-wallet.js';
import { createRelayClient } from '../relay-client.js';
import { openPrivateRequestOutbox, type PrivateRequestOutbox } from '../private-request-outbox.js';
import { openPublicationOutbox, type PublicationOutbox } from '../publication-outbox.js';

let ENTRY: string, DESTINATION: string, SAME_DOMAIN: string;
const directoryId = randomBytes(8).toString('hex');
const dirs = [0, 1, 2].map(index => `/tmp/resonance-private-client-${directoryId}-${index}`);
const servers: RelayServer[] = [];

function relay(port: number, host: string, endpoint: string, persistDir: string): RelayServer {
  return createRelayServer({
    port, host, persistDir,
    relayDiscovery: {
      endpoints: [endpoint], reachability: 'direct', supportedGroups: ['public'],
      storage: { capacityBytes: 1_000_000, availableBytes: 900_000 },
      maxKnownRelays: 8,
    },
  });
}

beforeAll(async () => {
  servers.push(relay(0, '127.0.0.1', 'ws://127.0.0.1:0/', dirs[0]));
  await servers[0].start();
  // IPv4 and IPv6 listeners may legitimately have the same numeric port.
  // Force that case so packet-injection tests must identify the full endpoint.
  servers.push(relay(servers[0].getListeningPort()!, '::1', `ws://[::1]:${servers[0].getListeningPort()}/`, dirs[1]),
    relay(0, '127.0.0.1', 'ws://127.0.0.1:0/', dirs[2]));
  for (const server of servers.slice(1)) await server.start();
  ENTRY = `ws://127.0.0.1:${servers[0].getListeningPort()}/`;
  DESTINATION = `ws://[::1]:${servers[1].getListeningPort()}/`;
  SAME_DOMAIN = `ws://127.0.0.1:${servers[2].getListeningPort()}/`;
  const destinationDescriptor = servers[1].getRelayDescriptor();
  const sameDomainDescriptor = servers[2].getRelayDescriptor();
  expect(destinationDescriptor).toBeDefined();
  expect(sameDomainDescriptor).toBeDefined();
  expect(servers[0].observeRelayDescriptor(destinationDescriptor!)).toBe('accepted');
  expect(servers[0].observeRelayDescriptor(sameDomainDescriptor!)).toBe('accepted');
});

afterAll(async () => {
  for (const server of [...servers].reverse()) await server.stop();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

afterEach(() => setClientHeldDiagnosticObserver(undefined));

describe('personal client private transport', () => {
  it.each([false, true])('checks the original poll parent deadline before accepted diagnostics (late=%s)', async late => {
    const core = await import('@resonance/core');
    const events: ClientHeldSemanticEvent[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(31) });
    const now = Date.now(), recipient = core.generateRelationshipKeyMaterial(), sender = core.generateRelationshipKeyMaterial();
    const owner = core.generateLeasedIndexKeyMaterialV1(), requester = core.generateLeasedIndexKeyMaterialV1();
    const index = core.createLeasedIndexV1({ groupId: 'public', itemType: 'offer', derivationId: 'poll-deadline',
      fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64),
      originalCommitment: core.createOriginalCommitmentV1(new Uint8Array(8), core.generateOriginalCommitmentKeyV1()),
      createdAt: now, expiresAt: now + 86_400_000 }, owner);
    const channelId = `chn_${'P'.repeat(43)}`;
    const content = core.createContentRequestV1({ channelId, requesterRelationshipId: sender.relationshipId,
      index, createdAt: now, expiresAt: now + 30_000 }, requester);
    const operationBytes = core.serializeContentChannelOperationV2(core.createContentChannelOperationV2({ record: content,
      recipientRelationshipId: recipient.relationshipId, sequence: 1, sharedKey: new Uint8Array(32).fill(3),
      relationshipKeys: sender, createdAt: now, expiresAt: now + 30_000 }));
    const poll = core.createContentPollRequestV1({ channelId, createdAt: now, expiresAt: now + 500 }, recipient);
    const identity = loadOrCreateRelayIdentity(dirs[1]);
    const encrypt = core.createPrivateResponseV1;
    let replaced = 0, parsed = 0;
    // Controlled destination substitutes a valid signed/encrypted content response
    // for its empty-poll expiry. This tests local acceptance, not honest delivery.
    const responseSpy = vi.spyOn(core, 'createPrivateResponseV1').mockImplementation((plaintext, ...rest) => {
      const message = core.parseMessage(Buffer.from(plaintext).toString());
      if ((message.payload as any)?.ref === poll.pollId) {
        replaced++;
        plaintext = Buffer.from(core.serializeMessage(core.createMessage(core.CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
          { requestId: poll.pollId, kind: 'content', operationBytes }, identity)));
      }
      return encrypt(plaintext, ...rest);
    });
    const parse = core.parseClientHeldResponsePayloadV1;
    const clock = performance.now.bind(performance);
    let offset = 0;
    const clockSpy = vi.spyOn(performance, 'now').mockImplementation(() => clock() + offset);
    const parseSpy = vi.spyOn(core, 'parseClientHeldResponsePayloadV1').mockImplementation((...args) => {
      const result = parse(...args);
      if (args[1] === poll.pollId) { parsed++; if (late) offset = 10_001; }
      return result;
    });
    const client = createRelayClient({ relayUrl: DESTINATION, privateEntryUrls: [ENTRY],
      privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    try {
      const pending = client.pollContent(poll);
      if (late) await expect(pending).rejects.toMatchObject({ code: 'PRIVATE_OPERATION_TIMEOUT', outcome: 'unknown' });
      else expect(await pending).toBe(operationBytes);
      expect(replaced).toBe(1); expect(parsed).toBe(1);
      expect(events.filter(event => event.frameKind === 'terminal' && event.operationKind === 'content')
        .map(event => event.outcome)).toEqual([late ? 'unknown' : 'accepted']);
    } finally { offset = 0; client.disconnect(); parseSpy.mockRestore(); clockSpy.mockRestore(); responseSpy.mockRestore(); identity.secretKey.fill(0); }
  });

  it('keeps a transmitted unknown attempt unknown when a later destination validates successfully', async () => {
    const events: ClientHeldSemanticEvent[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(17) });
    const extraDir = `${dirs[0]}-fallback`;
    const extra = relay(0, '::1', 'ws://[::1]:0/', extraDir);
    await extra.start();
    expect(servers[0].observeRelayDescriptor(extra.getRelayDescriptor()!)).toBe('accepted');
    const original = WebSocket.prototype.send;
    let lost = false;
    const spy = vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function(this: WebSocket, data: any, ...rest: any[]) {
      let frame: any; try { frame = JSON.parse(String(data)); } catch {}
      const transport = (this as any)._socket;
      if (!lost && transport?.localAddress === '127.0.0.1' && transport.localPort === servers[0].getListeningPort() && frame?.type === 'private_response') {
        lost = true; this.terminate(); return;
      }
      return Reflect.apply(original, this, [data, ...rest]);
    });
    const client = createRelayClient({ relayUrl: DESTINATION, fallbackUrls: [`ws://[::1]:${extra.getListeningPort()}/`], privateEntryUrls: [ENTRY], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    try {
      await client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64), itemType: 'need', k: 5, threshold: 0.9 });
      const terminals = events.filter(event => event.frameKind === 'terminal' && event.operationKind === 'search');
      expect(terminals.map(event => event.outcome)).toEqual(['unknown', 'accepted']);
      expect(new Set(terminals.map(event => event.observerId)).size).toBe(2);
    } finally { client.disconnect(); spy.mockRestore(); await extra.stop(); rmSync(extraDir, { recursive: true, force: true }); }
  });

  it('keeps a signed acknowledged response with an unrelated embedded ACK unknown', async () => {
    const core = await import('@resonance/core');
    const events: ClientHeldSemanticEvent[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(25) });
    const keys = core.generateLeasedIndexKeyMaterialV1(), sender = core.generateSigningKeyPair(), now = Date.now();
    const index = core.createLeasedIndexV1({ leaseSequence: 0, semanticRevision: 0, groupId: 'public', itemType: 'need', derivationId: 'ack-binding-test', fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64), originalCommitment: core.createOriginalCommitmentV1(new Uint8Array(8), core.generateOriginalCommitmentKeyV1()), createdAt: now, expiresAt: now + 86400000 }, keys);
    const original = core.createOfflineDiscoveryRequestV1({ requestNonce: new Uint8Array(16).fill(1), createdAt: now, expiresAt: now + 60000, payload: 'request', replyCapability: 'reply' }, index, sender);
    const unrelated = core.createOfflineDiscoveryRequestV1({ requestNonce: new Uint8Array(16).fill(2), createdAt: now, expiresAt: now + 60000, payload: 'request', replyCapability: 'reply' }, index, sender);
    const ackBytes = core.serializeOfflineDiscoveryAckV1(core.createOfflineDiscoveryAckV1(unrelated, index, keys, now + 1));
    const request = core.createOfflineAckFetchRequestV1({ offlineRequestId: original.requestId, clientLeaseId: index.clientLeaseId, generationId: original.generationId, createdAt: now, expiresAt: now + 30000 }, sender);
    const identity = loadOrCreateRelayIdentity(dirs[1]);
    const encrypt = core.createPrivateResponseV1;
    let changed = 0;
    const spy = vi.spyOn(core, 'createPrivateResponseV1').mockImplementation((plaintext, responseKey, requestId, destinationRelayId, ...rest) => {
      const message = core.parseMessage(Buffer.from(plaintext).toString());
      if ((message.payload as any)?.kind === 'offline-ack-fetch') {
        changed++;
        const payload = { requestId: request.requestId, kind: 'offline-ack-fetch', status: 'acknowledged', ackBytes };
        plaintext = Buffer.from(core.serializeMessage(core.createMessage(message.type, payload, identity)));
      }
      return encrypt(plaintext, responseKey, requestId, destinationRelayId, ...rest);
    });
    const client = createRelayClient({ relayUrl: DESTINATION, privateEntryUrls: [ENTRY], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    try {
      await expect(client.fetchOfflineDiscoveryAck(request)).rejects.toThrow('Offline ACK does not match');
      expect(changed).toBe(1);
      expect(events.filter(event => event.frameKind === 'terminal' && event.operationKind === 'mailbox').map(event => event.outcome)).toEqual(['unknown']);
    } finally { client.disconnect(); spy.mockRestore(); identity.secretKey.fill(0); }
  });

  it('labels only a verified request-bound negative ACK as rejected', async () => {
    const events: ClientHeldSemanticEvent[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(21) });
    const extraDir = `${dirs[0]}-rejected`;
    const extra = createRelayServer({ host: '::1', port: 0, persistDir: extraDir,
      admissionVerifier: { verifyAndSpend: () => ({ status: 'rejected' as const }) },
      relayDiscovery: { endpoints: ['ws://[::1]:0/'], reachability: 'direct', supportedGroups: ['public'], storage: { capacityBytes: 1000000, availableBytes: 900000 } } });
    await extra.start(); expect(servers[0].observeRelayDescriptor(extra.getRelayDescriptor()!)).toBe('accepted');
    const client = createRelayClient({ relayUrl: `ws://[::1]:${extra.getListeningPort()}/`, privateEntryUrls: [ENTRY], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    try {
      await expect(client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64), itemType: 'need', k: 5, threshold: 0.9 })).rejects.toThrow();
      expect(events.filter(event => event.frameKind === 'terminal' && event.operationKind === 'search').map(event => event.outcome)).toEqual(['rejected']);
    } finally { client.disconnect(); await extra.stop(); rmSync(extraDir, { recursive: true, force: true }); }
  });

  it.each(['malformed', 'cancelled-after-send'] as const)('captures every raw reply and preserves delivery uncertainty for %s', async fault => {
    const events: ClientHeldSemanticEvent[] = [];
    setClientHeldDiagnosticObserver(event => events.push(event), { digestKey: new Uint8Array(32).fill(18) });
    const original = WebSocket.prototype.send;
    let client: ReturnType<typeof createRelayClient>;
    const spy = vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function(this: WebSocket, data: any, ...rest: any[]) {
      let frame: any; try { frame = JSON.parse(String(data)); } catch {}
      if ((this as any)._socket?.localAddress === '127.0.0.1' && (this as any)._socket?.localPort === servers[0].getListeningPort() && frame?.type === 'private_response') {
        if (fault === 'cancelled-after-send') { client.disconnect(); return; }
        return Reflect.apply(original, this, ['malformed-private-response', ...rest]);
      }
      return Reflect.apply(original, this, [data, ...rest]);
    });
    client = createRelayClient({ relayUrl: DESTINATION, privateEntryUrls: [ENTRY], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    try {
      await expect(client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64), itemType: 'need', k: 5, threshold: 0.9 })).rejects.toThrow();
      const terminal = events.filter(event => event.frameKind === 'terminal' && event.operationKind === 'search');
      expect(terminal.map(event => event.outcome)).toEqual(['unknown']);
      const responses = events.filter(event => event.frameKind === 'raw' && event.operationKind === 'search' && event.direction === 'relay_to_client');
      expect(responses).toHaveLength(fault === 'malformed' ? 1 : 0);
    } finally { client.disconnect(); spy.mockRestore(); }
  });

  it.each(['private_discovery_response', 'private_response'])('rejects a valid encrypted/signed %s sent as a binary frame', async type => {
    const send = WebSocket.prototype.send; let changed = 0;
    const spy = vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function(this: WebSocket, data: any, ...rest: any[]) {
      let frame: any; try { frame = JSON.parse(String(data)); } catch { /* Other protocol payload. */ }
      const socket = (this as WebSocket & { _socket?: { localAddress?: string; localPort?: number } })._socket;
      if (frame?.type === type && socket?.localAddress === '127.0.0.1' && socket.localPort === servers[0].getListeningPort()) {
        changed++; return send.call(this, data, { binary: true }, rest.find(value => typeof value === 'function'));
      }
      return Reflect.apply(send, this, [data, ...rest]);
    });
    const client = createRelayClient({ relayUrl: DESTINATION, privateEntryUrls: [ENTRY], privateTraffic: { batchWindowMs: 10, jitterMs: 0 } });
    try {
      await expect(client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64), itemType: 'need', k: 5, threshold: 0.9 })).rejects.toThrow('JSON text');
      expect(changed).toBe(1);
    } finally { client.disconnect(); spy.mockRestore(); }
  });

  it('preserves the wallet when a live signed poll expires during local preparation', async () => {
    const recipient = generateRelationshipKeyMaterial();
    const peer = generateRelationshipKeyMaterial();
    const channelId = createPairwiseChannelId(`match_${'B'.repeat(43)}`, recipient.relationshipId, peer.relationshipId);
    const started = Date.now();
    const expiresAt = started + 8_000;
    const poll = createContentPollRequestV1({ channelId, createdAt: started, expiresAt }, recipient);
    const reserve = vi.fn(() => undefined);
    // Advance only after both authenticated route contacts and the policy check.
    const check = vi.fn(() => { vi.spyOn(Date, 'now').mockReturnValue(expiresAt); });
    const client = createRelayClient({
      relayUrl: DESTINATION, privateEntryUrls: [ENTRY],
      admissionCapabilityProvider: Object.assign(reserve, { assertCurrent: check }),
    });
    try {
      await expect(client.pollContent(poll)).rejects.toThrow('expired');
      expect(check).toHaveBeenCalled();
      expect(reserve).not.toHaveBeenCalled();
    } finally { vi.restoreAllMocks(); client.disconnect(); }
  });

  it('does not allow the same relay URL to act as entry and destination', () => {
    expect(() => createRelayClient({ relayUrl: ENTRY, privateEntryUrls: [ENTRY] }))
      .toThrow('separate entry and destination');
  });

  it('sends publication, search, and mailbox operations through separate observed domains', async () => {
    const client = createRelayClient({
      relayUrl: DESTINATION,
      privateEntryUrls: [ENTRY],
    });
    const keys = generatePublicationKeyMaterial();
    const now = Date.now();
    const record = createPublicationRecord({
      groupId: 'public', fingerprintEpoch: 'pilot-static-v1',
      fingerprint: new Uint8Array(64).fill(0xb5), itemType: 'offer',
      createdAt: now, expiresAt: now + 86_400_000,
    }, keys);
    const ack = await client.submitPublicationOperation(record);
    expect(ack).toMatchObject({ status: 'ok', ref: record.publicationId });
    expect(servers[0].getStats().stored_publications).toBe(0);
    expect(servers[1].getStats().stored_publications).toBe(1);

    const [search, mailbox] = await Promise.all([client.searchV2({
      groupId: 'public', fingerprintEpoch: 'pilot-static-v1',
      fingerprint: new Uint8Array(64).fill(0xb5), itemType: 'need',
      k: 5, threshold: 0.9,
    }), client.fetchMailbox(record, keys)]);
    expect(search.results.some(result => result.publicationId === record.publicationId)).toBe(true);
    expect(mailbox.envelopes).toEqual([]);
  }, 10_000); // Includes discovery, client scheduling, and both entry collection windows.

  it.each(['disconnect', 'deadline'] as const)('closes active discovery on %s without starting another fallback', async reason => {
    const stalledEntry = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(stalledEntry, 'listening');
    const address = stalledEntry.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP port');
    let connections = 0;
    stalledEntry.on('connection', () => { connections++; });
    const client = createRelayClient({
      relayUrl: DESTINATION, fallbackUrls: [SAME_DOMAIN, 'ws://[::1]:0/'],
      privateEntryUrls: [`ws://127.0.0.1:${address.port}/`],
      privateTraffic: { batchWindowMs: reason === 'deadline' ? 1_000 : 10, jitterMs: 0 },
    });
    try {
      const connected = once(stalledEntry, 'connection');
      const started = performance.now();
      const pending = client.connect();
      const outcome = expect(pending).rejects.toMatchObject({
        code: reason === 'deadline' ? 'PRIVATE_OPERATION_TIMEOUT' : 'PRIVATE_OPERATION_CANCELLED',
        outcome: 'not-sent',
      });
      const [socket] = await connected;
      const closed = once(socket, 'close');
      if (reason === 'disconnect') client.disconnect();
      await outcome;
      await closed;
      if (reason === 'deadline') {
        expect(performance.now() - started).toBeGreaterThanOrEqual(9_950);
        expect(performance.now() - started).toBeLessThan(11_000);
      }
      // Give any erroneously scheduled fallback time to open another socket.
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(connections).toBe(reason === 'deadline' ? 2 : 1);
      expect(stalledEntry.clients.size).toBe(0);
    } finally {
      client.disconnect();
      for (const socket of stalledEntry.clients) socket.terminate();
      await new Promise<void>(resolve => stalledEntry.close(() => resolve()));
    }
  }, 12_000);

  it('fails closed when both reachable contacts share one observed IP domain', async () => {
    const client = createRelayClient({
      relayUrl: SAME_DOMAIN,
      privateEntryUrls: [ENTRY],
    });
    const keys = generatePublicationKeyMaterial();
    const now = Date.now();
    const record = createPublicationRecord({
      groupId: 'public', fingerprintEpoch: 'pilot-static-v1',
      fingerprint: new Uint8Array(64).fill(0xc5), itemType: 'offer',
      createdAt: now, expiresAt: now + 86_400_000,
    }, keys);
    await expect(client.submitPublicationOperation(record)).rejects.toThrow('overlap the entry network domain');
    expect(servers[2].getStats().stored_publications).toBe(0);
  });

  it('does not discover or reserve a capability when a publication expires while waiting locally', async () => {
    const provider = vi.fn();
    const client = createRelayClient({ relayUrl: DESTINATION, privateEntryUrls: [ENTRY],
      admissionCapabilityProvider: provider, privateTraffic: { batchWindowMs: 100, jitterMs: 0 } });
    const now = Date.now();
    const record = createPublicationRecord({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1',
      fingerprint: new Uint8Array(64).fill(0xb4), itemType: 'offer', createdAt: now, expiresAt: now + 50,
    }, generatePublicationKeyMaterial());
    const wire = vi.spyOn(WebSocket.prototype, 'send');
    try {
      await expect(client.submitPublicationOperation(record)).rejects.toMatchObject({ outcome: 'not-sent' });
      expect(provider).not.toHaveBeenCalled(); expect(wire).not.toHaveBeenCalled();
    } finally { wire.mockRestore(); client.disconnect(); }
  });

  it('keeps a lost search response uncertain and creates a fresh admission binding only on explicit rerun', async () => {
    const bindings: string[] = [];
    const options: Parameters<typeof openPrivateRequestOutbox>[0] = {
      path: join(dirs[0], 'saved-searches.json'), encryptionKey: randomBytes(32),
      admissionCapabilityProvider: context => { bindings.push(context.requestBinding); return undefined; },
      execute: async (intent, client) => {
        if (intent.kind !== 'search') throw new Error('Expected search');
        const reply = await client.searchV2({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1',
          fingerprint: Buffer.from(intent.fingerprint, 'base64'), itemType: intent.itemType, k: 10, threshold: 0.65 });
        return { kind: 'search', results: reply.results };
      },
    };
    let box: PrivateRequestOutbox = openPrivateRequestOutbox(options);
    const held = box.hold({ kind: 'search', text: 'Saved search', itemType: 'need', fingerprint: Buffer.alloc(64, 0xb5).toString('base64') },
      { relayUrl: DESTINATION, fallbackUrls: [], privateEntryUrls: [ENTRY] });
    box.close(); box = openPrivateRequestOutbox(options); expect(bindings).toHaveLength(0);
    const originalSend = WebSocket.prototype.send; let lostReply = false;
    const spy = vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function (this: WebSocket, data, ...args) {
      const socket = (this as WebSocket & { _socket?: { localPort: number; localAddress: string } })._socket;
      if (socket?.localAddress === '127.0.0.1' && socket.localPort === servers[0].getListeningPort()
        && typeof data === 'string' && JSON.parse(data).type === 'private_response') { lostReply = true; return; }
      return Reflect.apply(originalSend, this, [data, ...args]);
    });
    try {
      await expect(box.release(held.id)).rejects.toThrow('deadline');
      expect(lostReply).toBe(true); expect(box.list()[0].state).toBe('outcome-unknown'); expect(bindings).toHaveLength(1);
      box.close(); box = openPrivateRequestOutbox(options); expect(bindings).toHaveLength(1);
      spy.mockRestore();
      expect((await box.release(held.id)).kind).toBe('search');
      expect(bindings).toHaveLength(2); expect(bindings[0]).not.toBe(bindings[1]);
      expect(box.list()[0]).toMatchObject({ state: 'completed', attempts: 2 });
    } finally { spy.mockRestore(); box.close(); }
  }, 16_000);

  it('preserves an accepted publication and exact blind-token retry after the shared deadline loses its reply', async () => {
    const entryDir = `${dirs[0]}-blind-entry`;
    const destinationDir = `${dirs[0]}-blind-destination`;
    const scope = { issuer: 'community-test', community: 'public', epoch: '2026-09' };
    const mode = publicVerif.BlindRSAMode.PSS;
    const keys = await publicVerif.Issuer.generateKey(mode, {
      modulusLength: 2048, publicExponent: Uint8Array.from([1, 0, 1]),
    });
    const issuer = new publicVerif.Issuer(mode, scope.issuer, keys.privateKey, keys.publicKey);
    const blinded = await createBlindAdmissionRequestV2(scope, keys.publicKey);
    const token = await blinded.finalize(await issueBlindAdmissionRequestV2(issuer, blinded.request));
    const wallet = openBlindAdmissionWalletV2({
      path: join(entryDir, 'client-wallet.json'), encryptionKey: randomBytes(32),
      issuerPublicKey: keys.publicKey, scope,
    });
    expect(await wallet.importTokens([token])).toBe(1);
    const verifier = createLocalBlindAdmissionVerifierV2({
      directory: destinationDir, scope, issuerPublicKey: keys.publicKey,
    });
    const entry = relay(0, '127.0.0.1', 'ws://127.0.0.1:0/', entryDir);
    const destination = createRelayServer({
      port: 0, host: '::1', persistDir: destinationDir,
      admissionVerifier: verifier,
      relayDiscovery: {
        endpoints: ['ws://[::1]:0/'], reachability: 'direct', supportedGroups: ['public'],
        storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, maxKnownRelays: 8,
      },
    });
    await entry.start();
    await destination.start();
    const entryEndpoint = `ws://127.0.0.1:${entry.getListeningPort()}/`;
    const destinationEndpoint = `ws://[::1]:${destination.getListeningPort()}/`;
    let replySpy: ReturnType<typeof vi.spyOn> | undefined;
    let outbox: PublicationOutbox | undefined;
    try {
      expect(entry.observeRelayDescriptor(destination.getRelayDescriptor()!)).toBe('accepted');
      const client = createRelayClient({
        relayUrl: destinationEndpoint,
        privateEntryUrls: [entryEndpoint],
        admissionCapabilityProvider: context => wallet.capabilityFor(context),
      });
      const now = Date.now();
      const record = createPublicationRecord({
        groupId: 'public', fingerprintEpoch: 'pilot-static-v1',
        fingerprint: new Uint8Array(64).fill(0xd6), itemType: 'offer',
        createdAt: now, expiresAt: now + 86_400_000,
      }, generatePublicationKeyMaterial());
      const cancelled = client.submitPublicationOperation(record);
      client.disconnect();
      await expect(cancelled).rejects.toThrow('disconnected');
      expect(wallet.available()).toBe(1);
      const originalSend = WebSocket.prototype.send;
      let heldSocket: WebSocket | undefined;
      let heldCallback: ((error?: Error) => void) | undefined;
      replySpy = vi.spyOn(WebSocket.prototype, 'send').mockImplementation(function (this: WebSocket, data, ...args) {
        const socket = (this as WebSocket & { _socket?: { localPort: number; localAddress: string } })._socket;
        if (socket?.localAddress === '127.0.0.1' && socket.localPort === entry.getListeningPort()
          && typeof data === 'string' && JSON.parse(data).type === 'private_response') {
          // Destination accepted the record; hold the entry's final write to the client.
          heldSocket = this;
          heldCallback = args.find(value => typeof value === 'function');
          return;
        }
        return Reflect.apply(originalSend, this, [data, ...args]);
      });
      const outboxOptions = { path: join(entryDir, 'outbox.json'), encryptionKey: randomBytes(32),
        admissionCapabilityProvider: (context: Parameters<typeof wallet.capabilityFor>[0]) => wallet.capabilityFor(context) };
      outbox = openPublicationOutbox(outboxOptions);
      const held = outbox.hold(record, { relayUrl: destinationEndpoint, fallbackUrls: [], privateEntryUrls: [entryEndpoint] });
      expect(wallet.available()).toBe(1);
      expect(destination.getStats().stored_publications).toBe(0);
      await expect(outbox.release(held.id)).rejects.toMatchObject({
        code: 'PRIVATE_OPERATION_TIMEOUT', outcome: 'unknown',
      });
      expect(outbox.list()[0].state).toBe('outcome-unknown');
      outbox.close(); outbox = openPublicationOutbox(outboxOptions);
      expect(outbox.list()[0].state).toBe('outcome-unknown');
      expect(heldCallback).toBeDefined();
      expect(destination.getStats().stored_publications).toBe(1);
      expect(wallet.available()).toBe(0);
      await expect.poll(() => heldSocket?.readyState).toBe(WebSocket.CLOSED);
      replySpy.mockRestore();
      heldCallback?.(new Error('Late write failure'));
      // The original signed operation reuses its reserved capability; no new token is available.
      expect((await outbox.release(held.id)).status).toBe('ok');
      expect(outbox.list()[0].state).toBe('delivered');
      expect(entry.getStats().stored_publications).toBe(0);
      expect(destination.getStats().stored_publications).toBe(1);
      expect(wallet.available()).toBe(0);
    } finally {
      replySpy?.mockRestore();
      outbox?.close();
      wallet.close();
      await destination.stop();
      await entry.stop();
      verifier.close();
      rmSync(entryDir, { recursive: true, force: true });
      rmSync(destinationDir, { recursive: true, force: true });
    }
  }, 30_000); // RSA setup, one intentional ten-second timeout, then an independent ten-second retry budget.
});

it('keeps signed request and decrypted reply observers with each real batched caller', async () => {
  const context=new AsyncLocalStorage<string>();
  const seen: {caller:string|undefined;request:number;response:number}[]=[];
  setClientHeldDiagnosticObserver(event=>{
    if(event.observerRole==='desktop-client'&&event.frameKind==='inner'&&event.innerLayer==='signed-application')
      seen.push({caller:context.getStore(),request:event.costs.signedApplicationRequestBytes,response:event.costs.signedApplicationResponseBytes});
  },{digestKey:new Uint8Array(32).fill(93)});
  const client=createRelayClient({relayUrl:DESTINATION,privateEntryUrls:[ENTRY],privateTraffic:{batchWindowMs:20,jitterMs:0}});
  try{
    await Promise.all(['first','second'].map((caller,index)=>context.run(caller,()=>client.searchV2({
      groupId:'public',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(index),itemType:'need',k:5,threshold:0.9,
    }))));
    for(const caller of ['first','second']){
      expect(seen.filter(row=>row.caller===caller&&row.request>0)).toHaveLength(1);
      expect(seen.filter(row=>row.caller===caller&&row.response>0)).toHaveLength(1);
    }
    expect(seen).toHaveLength(4);
  }finally{client.disconnect();}
});

it('retains actual close evidence for a real zero-DATA diagnostic socket', async () => {
  const { ClientSocketDiagnostics } = await import('../client-held-diagnostic-socket.js');
  const events: ClientHeldSemanticEvent[]=[];
  setClientHeldDiagnosticObserver(event=>events.push(event),{digestKey:new Uint8Array(32).fill(94)});
  const socket=new WebSocket(ENTRY);
  new ClientSocketDiagnostics(socket,'contact-discovery','discovery');
  await once(socket,'open');
  const closed=once(socket,'close');socket.close(1000);await closed;
  const life=events.find(event=>event.frameKind==='lifecycle')?.transportLifecycle;
  expect(life?.termination).toMatchObject({webSocketCloseCode:1000,closeFrameSent:true,closeFrameReceived:true,transportDestroyed:true});
  expect(life?.wire?.sent.messages).toBe(0);expect(life?.wire?.received.messages).toBe(0);
  expect(events.filter(event=>event.frameKind==='raw')).toHaveLength(0);
  expect(life?.closeBytes).toBeGreaterThan(0);
});

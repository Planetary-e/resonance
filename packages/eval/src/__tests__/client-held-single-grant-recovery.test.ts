import { afterEach, expect, it, vi } from 'vitest';
import {
  createContentChannelOperationV2, createContentGrantV1, createContentRequestV1, createContentResponseV1,
  createLeasedIndexV1, createOriginalCommitmentV1, deriveSharedSecret,
  generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1, generateRelationshipKeyMaterial,
  serializeContentChannelOperationV2,
} from '@resonance/core';
import { singleGrantRecovery } from '../client-held-single-grant-recovery.js';
import { exchangeIntegratedContent } from '../client-held-integrated-fixtures.js';

const NOW = 1_800_000_000_000;
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
function fixture() {
  let now = NOW + 4;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const owner = generateLeasedIndexKeyMaterialV1(), requester = generateLeasedIndexKeyMaterialV1();
  const sender = generateRelationshipKeyMaterial(), recipient = generateRelationshipKeyMaterial();
  const originalBytes = new TextEncoder().encode('original'), commitmentKey = generateOriginalCommitmentKeyV1();
  const index = createLeasedIndexV1({ groupId: 'public', itemType: 'offer', derivationId: 'fixed-v1',
    fingerprintEpoch: 'epoch-1', fingerprint: new Uint8Array(64).fill(1),
    originalCommitment: createOriginalCommitmentV1(originalBytes, commitmentKey), createdAt: NOW, expiresAt: NOW + 86400000 }, owner);
  const channelId = `chn_${'C'.repeat(43)}`;
  const request = createContentRequestV1({ channelId, requesterRelationshipId: recipient.relationshipId,
    index, createdAt: NOW + 1, expiresAt: NOW + 100000 }, requester);
  const grant = createContentGrantV1(request, index, owner, NOW + 2, NOW + 50000);
  const response = createContentResponseV1({ grant, index, originalBytes, commitmentKey, owner, createdAt: NOW + 3 });
  const operation = () => serializeContentChannelOperationV2(createContentChannelOperationV2({ record: response,
    recipientRelationshipId: recipient.relationshipId, sequence: 0,
    sharedKey: deriveSharedSecret(sender.channelKeyPair.secretKey, recipient.channelKeyPair.publicKey),
    relationshipKeys: sender, createdAt: response.createdAt, expiresAt: response.expiresAt }));
  const snapshot = {
    requests: [{ ...request, direction: 'inbound', state: 'held', responseReceived: false }],
    grants: [{ ...grant, state: 'outcome-unknown', responsePrepared: true }],
    pendingOperations: [{ kind: 'response', requestId: request.requestId, grantId: grant.grantId, channelId,
      state: 'outcome-unknown', expiresAt: grant.expiresAt, operationBytes: operation() }],
    channels: [{ channelId, active: true, localPublicationId: owner.publicationId, partnerPublicationId: requester.publicationId }],
    runtimeChannels: [{ channelId, consentActive: true, localPublicationId: owner.publicationId, partnerPublicationId: requester.publicationId }],
  };
  const context = { requestId: request.requestId, channelId, observation: { status: 409, disposition: 'counterparty_offline' as const } };
  const deadline = now + 10000;
  const api = vi.fn(async (_path: string, _body?: unknown, _deadline?: number) => ({ status: 200, body: [] }));
  const ipc = vi.fn(async (_command: string): Promise<any> => snapshot);
  return { snapshot, context, deadline, api, ipc, grant, operation, setNow: (value: number) => { now = value; } };
}

it('dispatches exactly one ordinary owner GET for the exact pending signed response, retaining the original deadline and no grant POST', async () => {
  const f = fixture(), control = singleGrantRecovery({ api: f.api, request: f.ipc }, f.deadline);
  expect(await control.recover(f.context)).toEqual({ grantId: f.grant.grantId });
  expect(await control.recover(f.context)).toBeUndefined();
  expect(f.ipc).toHaveBeenCalledTimes(2);
  expect(f.api.mock.calls).toEqual([['/api/content-requests', undefined, f.deadline]]);
  expect(control.receipt).toEqual({ considered: 1, getAttempts: 1, disposition: 'attempted', httpStatus: 200 });
});

it('does not recover success, timeout, empty-wallet or a non409 offline result', async () => {
  const f = fixture();
  for (const observation of [{ status: 200, disposition: 'accepted' as const }, { status: 409, disposition: 'empty_wallet' as const },
    { status: 409, disposition: 'refused' as const }, { status: 503, disposition: 'counterparty_offline' as const }]) {
    const control = singleGrantRecovery({ api: f.api, request: f.ipc }, f.deadline);
    expect(await control.recover({ ...f.context, observation })).toBeUndefined();
    expect(control.receipt.considered).toBe(0);
  }
  expect(f.ipc).not.toHaveBeenCalled(); expect(f.api).not.toHaveBeenCalled();
});

it.each(['no-pending', 'wrong-grant', 'wrong-channel', 'duplicate-grant', 'not-response', 'used', 'expired', 'bad-signature', 'runtime-revoked', 'app-closed', 'wrong-owner', 'missing-runtime', 'other-request', 'other-grant'])(
  'refuses a %s snapshot without a GET', async kind => {
    const f = fixture(), s: any = f.snapshot;
    if (kind === 'no-pending') s.pendingOperations = [];
    if (kind === 'wrong-grant') s.pendingOperations[0].grantId = 'other';
    if (kind === 'wrong-channel') s.pendingOperations[0].channelId = 'other';
    if (kind === 'duplicate-grant') s.grants.push(s.grants[0]);
    if (kind === 'not-response') s.pendingOperations[0].kind = 'request';
    if (kind === 'used') s.grants[0].state = 'used';
    if (kind === 'expired') f.setNow(f.grant.expiresAt);
    if (kind === 'bad-signature') s.pendingOperations[0].operationBytes = s.pendingOperations[0].operationBytes.replace('channel-message', 'channel-close');
    if (kind === 'runtime-revoked') s.runtimeChannels[0].consentActive = false;
    if (kind === 'app-closed') s.channels[0].active = false;
    if (kind === 'wrong-owner') s.runtimeChannels[0].localPublicationId = 'other';
    if (kind === 'missing-runtime') delete s.runtimeChannels;
    if (kind === 'other-request') s.pendingOperations.push({ ...s.pendingOperations[0], kind: 'request', requestId: 'other' });
    if (kind === 'other-grant') s.pendingOperations.push({ ...s.pendingOperations[0], grantId: 'other', requestId: 'other' });
    const control = singleGrantRecovery({ api: f.api, request: f.ipc }, f.deadline);
    await control.recover(f.context).catch(() => undefined);
    expect(f.api).not.toHaveBeenCalled(); expect(control.receipt.getAttempts).toBe(0);
  });

it.each(['bytes', 'withdrawal', 'lock', 'late'])('rechecks %s after the first snapshot and refuses dispatch', async kind => {
  const f = fixture(); let reads = 0;
  f.ipc.mockImplementation(async () => {
    if (++reads === 1) return structuredClone(f.snapshot);
    if (kind === 'bytes') f.snapshot.pendingOperations[0].operationBytes = f.operation();
    if (kind === 'withdrawal') f.snapshot.runtimeChannels[0].consentActive = false;
    if (kind === 'lock') throw new Error('locked');
    if (kind === 'late') f.setNow(f.deadline);
    return f.snapshot;
  });
  const control = singleGrantRecovery({ api: f.api, request: f.ipc }, f.deadline);
  await control.recover(f.context).catch(() => undefined);
  expect(f.api).not.toHaveBeenCalled(); expect(control.receipt.getAttempts).toBe(0);
});

it('bounds a lost snapshot and ignores its late continuation without dispatch', async () => {
  const f = fixture(); vi.useFakeTimers(); vi.setSystemTime(NOW + 4);
  let release!: (value: any) => void; f.ipc.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const control = singleGrantRecovery({ api: f.api, request: f.ipc }, f.deadline);
  const result = expect(control.recover(f.context)).rejects.toThrow('private_operation_deadline');
  await vi.advanceTimersByTimeAsync(10000); await result;
  release(f.snapshot); await Promise.resolve();
  expect(f.api).not.toHaveBeenCalled(); expect(control.receipt).toMatchObject({ getAttempts: 0, disposition: 'failed', errorClass: 'deadline' });
});

it('retains a failed GET and never retries it or calls a grant POST', async () => {
  const f = fixture(); f.api.mockResolvedValue({ status: 503, body: [] });
  const control = singleGrantRecovery({ api: f.api, request: f.ipc }, f.deadline);
  await control.recover(f.context); await control.recover(f.context);
  expect(f.api).toHaveBeenCalledTimes(1); expect(control.receipt.httpStatus).toBe(503);
});

it('refuses HTTP200 completing at the original deadline', async () => {
  const f = fixture(); f.api.mockImplementation(async () => { f.setNow(f.deadline); return { status: 200, body: [] }; });
  const control = singleGrantRecovery({ api: f.api, request: f.ipc }, f.deadline);
  await expect(control.recover(f.context)).rejects.toThrow('private_operation_deadline');
  expect(control.receipt).toMatchObject({ getAttempts: 1, httpStatus: 200, disposition: 'failed' });
});

it('preserves the original refused grant result when recovery gets200 but requester ACK evidence is absent', async () => {
  const f = fixture(); let posted = false, receiving = false;
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  const requester = { async request() { return { requests: posted ? [{ requestId: f.context.requestId, channelId: f.context.channelId, direction: 'outbound' }] : [] }; },
    async api(_path: string, body?: unknown) {
      if (body) { posted = true; return { status: 200, body: { requestId: f.context.requestId } }; }
      receiving = true; await held; return { status: 200, body: [] };
    } };
  const owner = { request: f.ipc, async api(_path: string, body?: unknown) {
    return body ? { status: 409, body: { error: 'counterparty_offline' } } : { status: 200, body: [{ ...f.context, direction: 'inbound' }] };
  } };
  const observed: unknown[] = [];
  await expect(exchangeIntegratedContent(requester, owner, f.context.channelId, 'original', f.deadline, () => {},
    row => { observed.push(row); f.setNow(f.deadline); release(); }, async () => ({ grantId: f.grant.grantId }))).rejects.toThrow();
  expect(receiving).toBe(true); expect(observed).toEqual([{ status: 409, disposition: 'counterparty_offline' }]);
});

it.each(['exact-used', 'other-used', 'pending-only'])('requires verified requester text plus %s at the exact original grant identity', async kind => {
  const f = fixture(); let posted = false;
  let releaseReceive!: (value: any) => void;
  const receive = new Promise<any>(resolve => { releaseReceive = resolve; });
  const requester = { async request() { return { requests: posted ? [{ requestId: f.context.requestId, channelId: f.context.channelId, direction: 'outbound' }] : [] }; },
    async api(_path: string, body?: unknown) {
      if (body) { posted = true; return { status: 200, body: { requestId: f.context.requestId } }; }
      return receive;
    } };
  const recoveryPeer = { request: f.ipc, async api(path: string, body?: unknown, deadline?: number) {
    await f.api(path, body, deadline);
    if (kind === 'exact-used') f.snapshot.grants[0].state = 'used';
    if (kind === 'other-used') f.snapshot.grants.push({ ...f.snapshot.grants[0], grantId: 'other', state: 'used' });
    releaseReceive({ status: 200, body: [{ requestId: f.context.requestId, channelId: f.context.channelId,
      direction: 'outbound', responseReceived: true, receivedText: 'original' }] });
    return { status: 200, body: [] };
  } };
  const control = singleGrantRecovery(recoveryPeer, f.deadline);
  const owner = { request: f.ipc, async api(_path: string, body?: unknown) {
    return body ? { status: 409, body: { error: 'counterparty_offline' } }
      : { status: 200, body: [{ requestId: f.context.requestId, channelId: f.context.channelId, direction: 'inbound' }] };
  } };
  const observed: unknown[] = [];
  const result = exchangeIntegratedContent(requester, owner, f.context.channelId, 'original', f.deadline, () => {},
    row => { observed.push(row); }, control.recover);
  if (kind === 'exact-used') await expect(result).resolves.toMatchObject({ granted: { status: 409 } });
  else await expect(result).rejects.toThrow('durable acknowledgement');
  expect(f.api.mock.calls).toEqual([['/api/content-requests', undefined, f.deadline]]);
  expect(observed).toEqual([{ status: 409, disposition: 'counterparty_offline' }]);
});

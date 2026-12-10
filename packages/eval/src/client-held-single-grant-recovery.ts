import { parseContentChannelOperationV2 } from '@resonance/core';
import type { IntegratedGrantObservation } from './client-held-integrated-fixtures.js';

/** These identities remain inside the evaluator and fixture IPC. Never serialize them into a receipt. */
export interface SingleGrantRecoveryContext {
  requestId: string;
  channelId: string;
  observation: IntegratedGrantObservation;
}
export interface SingleGrantRecoveryPeer {
  request(command: string): Promise<any>;
  api(path: string, body?: unknown, deadline?: number): Promise<{ status: number; body: any }>;
}
export interface SingleGrantRecoveryReceipt {
  considered: number;
  getAttempts: number;
  disposition: 'not_considered' | 'ineligible' | 'changed' | 'attempted' | 'failed';
  httpStatus?: number;
  errorClass?: 'deadline' | 'transport_or_snapshot';
}

/**
 * Default-off diagnostic comparator, not an app retry policy. One ordinary owner
 * GET can drive the existing exact retained response. The normal runtime keeps
 * every authorization, route draw, consent check and token reservation. This
 * helper neither sends the retained bytes nor creates a grant or funding.
 *
 * The supplied peer must enforce the supplied absolute HTTP deadline, including
 * response bodies. A local timer bounds awaiting even a lost IPC/read response;
 * it cannot cancel an IPC snapshot already dispatched. No late continuation can
 * dispatch the GET. Two local snapshots narrow races; runtime epoch/consent
 * enforcement remains authoritative after dispatch.
 */
export function singleGrantRecovery(owner: SingleGrantRecoveryPeer, deadline: number) {
  const monotonicDeadline = performance.now() + Math.max(0, deadline - Date.now());
  const receipt: SingleGrantRecoveryReceipt = { considered: 0, getAttempts: 0, disposition: 'not_considered' };
  let considered = false;
  function remaining() { return Math.min(deadline - Date.now(), monotonicDeadline - performance.now()); }
  function check() { if (remaining() <= 0) throw new Error('single_grant_deadline'); }
  async function bounded<T>(work: () => Promise<T>): Promise<T> {
    check();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([Promise.resolve().then(() => { check(); return work(); }), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('single_grant_deadline')), Math.max(1, Math.ceil(remaining())));
      })]);
    } finally { if (timer !== undefined) clearTimeout(timer); }
  }
  function candidate(snapshot: any, context: SingleGrantRecoveryContext) {
    const fields = ['requests', 'grants', 'pendingOperations', 'channels', 'runtimeChannels'];
    if (!snapshot || fields.some(field => !Array.isArray(snapshot[field]) || snapshot[field].length > 4096)
      || snapshot.pendingOperations.length !== 1) return;
    const one = (rows: any[]) => rows.length === 1 ? rows[0] : undefined;
    const request = one(snapshot.requests.filter((row: any) => row.requestId === context.requestId));
    const grant = one(snapshot.grants.filter((row: any) => row.requestId === context.requestId));
    const pending = one(snapshot.pendingOperations.filter((row: any) => row.requestId === context.requestId));
    const channel = one(snapshot.channels.filter((row: any) => row.channelId === context.channelId));
    const runtime = one(snapshot.runtimeChannels.filter((row: any) => row.channelId === context.channelId));
    const now = Date.now();
    if (!request || !grant || !pending || !channel || !runtime || channel.active !== true || runtime.consentActive !== true
      || request.direction !== 'inbound' || request.state === 'denied'
      || request.channelId !== context.channelId || grant.channelId !== context.channelId || pending.channelId !== context.channelId
      || typeof grant.grantId !== 'string' || pending.kind !== 'response' || pending.grantId !== grant.grantId
      || grant.state !== 'outcome-unknown' || pending.state !== 'outcome-unknown' || grant.responsePrepared !== true
      || !Number.isSafeInteger(grant.createdAt) || !Number.isSafeInteger(grant.expiresAt)
      || now < grant.createdAt || now >= grant.expiresAt || pending.expiresAt !== grant.expiresAt
      || !Number.isSafeInteger(request.expiresAt) || now >= request.expiresAt
      || request.publicationId !== grant.publicationId || request.generationId !== grant.generationId
      || request.requesterPublicationId !== grant.requesterPublicationId
      || channel.localPublicationId !== grant.publicationId || runtime.localPublicationId !== grant.publicationId
      || channel.partnerPublicationId !== grant.requesterPublicationId || runtime.partnerPublicationId !== grant.requesterPublicationId
      || typeof pending.operationBytes !== 'string' || Buffer.byteLength(pending.operationBytes) > 32768) return;
    try {
      const operation = parseContentChannelOperationV2(pending.operationBytes);
      if (operation.channelId !== context.channelId || operation.recipientRelationshipId !== request.requesterRelationshipId
        || operation.createdAt < grant.createdAt || operation.createdAt > now || operation.expiresAt !== grant.expiresAt) return;
    } catch { return; }
    // Exact bytes are held locally only; no digest/key or operation body is exported.
    return { grantId: grant.grantId as string, operationBytes: pending.operationBytes as string,
      publicationId: grant.publicationId, generationId: grant.generationId, expiresAt: grant.expiresAt };
  }
  return {
    receipt,
    async recover(context: SingleGrantRecoveryContext): Promise<{ grantId: string } | undefined> {
      // Refusal must be an actual original grant result, not a pending state or a
      // guessed timeout. Other failures preserve the original behavior.
      if (considered || context.observation.status !== 409 || context.observation.disposition !== 'counterparty_offline') return;
      considered = true; receipt.considered = 1; receipt.disposition = 'ineligible';
      try {
        const first = candidate(await bounded(() => owner.request('content')), context);
        check();
        if (!first) return;
        const second = candidate(await bounded(() => owner.request('content')), context);
        check();
        if (!second || first.grantId !== second.grantId || first.operationBytes !== second.operationBytes
          || first.publicationId !== second.publicationId || first.generationId !== second.generationId || first.expiresAt !== second.expiresAt) {
          receipt.disposition = 'changed'; return;
        }
        // Synchronous final check and one dispatch, with the original deadline.
        check(); receipt.getAttempts = 1; receipt.disposition = 'attempted';
        const result = await bounded(() => owner.api('/api/content-requests', undefined, deadline));
        receipt.httpStatus = result.status;
        check();
        // HTTP200 is not delivery success. The exchange must still verify the
        // original requester text and this exact grant's durable used state.
        return { grantId: first.grantId };
      } catch (error) {
        receipt.disposition = 'failed';
        receipt.errorClass = error instanceof Error && error.message === 'single_grant_deadline' ? 'deadline' : 'transport_or_snapshot';
        throw new Error(receipt.errorClass === 'deadline' ? 'private_operation_deadline' : 'Single grant recovery unavailable');
      }
    },
  };
}

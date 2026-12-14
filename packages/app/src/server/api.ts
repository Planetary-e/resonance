/**
 * REST API route handlers for the web UI.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { EmbeddingInputError } from '@resonance/core';
import { localHttpBoundary } from './local-http-boundary.js';
import { issueSessionToken, matchesSessionToken, onSessionTokenChange } from './local-session-auth.js';
import { readLocalJsonBody } from './local-json-body.js';
import { localApiLifetime, LOCAL_API_OPERATION_MS, LOCAL_API_HISTORY_MS } from './local-api-lifetime.js';
import { exactWitnessFields } from '@resonance/core/admission-witness';
import { historyRecoveryActions, type RelayHistoryRecoveryAction } from './history-recovery.js';
import {
  getSession,
  ModelLoadError,
  WalletLoadError,
  getAdmissionWalletStatus, configureAdmissionWallet, importAdmissionTokens, installAdmissionPolicy, updateAdmissionPolicy,
  requestAdmissionTokens, completeAdmissionIssuance, cancelAdmissionIssuance, planAdmissionWalletRetirement, retireAdmissionWallet,
  listExternalMailboxMatches,
  getRelayActivity,
  isUnlocked,
  isInitialized,
  isRelayMode,
  initSession,
  unlockSession,
  lockSession,
  resetInactivityTimer,
  startRelayMode,
  stopRelayMode,
  getRelayStats, getRelayMaintenanceStatus, beginRelayHistoryMaintenance, finishRelayHistoryMaintenance,
  getRelayHistoryActivationInput, planRelayHistoryActivation, applyRelayHistoryActivation, cancelRelayHistoryOperation,
  getRelayHistoryRecoveryInput, performRelayHistoryRecovery,
  getRelayHistorySetupInput, performRelayHistorySetup, measureRelayHistoryStorage,
  planRelayStorageBootstrap, applyRelayStorageBootstrap, cancelRelayStorageBootstrap,
  planRelayStorageAdoption, applyRelayStorageAdoption, cancelRelayStorageAdoption,
  planRelayStorageActivation, applyRelayStorageActivation, cancelRelayStorageActivation,
  planRelayStorageLimit, applyRelayStorageLimit, cancelRelayStorageLimit, getRelayStorageStatus,
  planRelayStorageScope, applyRelayStorageScope, cancelRelayStorageScope,
  getRelayVolunteerActivationInput, planRelayVolunteerActivation, applyRelayVolunteerActivation,
  getRelayHistoryCollectionInput, planRelayHistoryCollectionActivation, applyRelayHistoryCollectionActivation,
  getRelayPolicyObserverInput, planRelayPolicyObserverActivation, applyRelayPolicyObserverActivation,
  getRelayPolicyObserverSetupInput, performRelayPolicyObserverSetup,
  getRelayPolicyObserverRecoveryInput, performRelayPolicyObserverRecovery,
  publishItem,
  listSessionItems,
  releaseHeldPublication,
  cancelHeldPublication,
  removeHeldPublication,
  withdrawItem,
  syncMatchMailboxes,
  searchRelay,
  holdSearch, holdMailboxCheck, listHeldRequests, releaseHeldRequest, cancelHeldRequest, removeHeldRequest, setAutomaticMailboxChecks,
  initiateChannel,
  refreshClientHeldMailboxes,
  waitForClientHeldContentPolls,
  requestClientHeldOffline,
  listClientHeldMatches,
  listClientHeldChannels,
  closeClientHeldChannel,
  requestClientHeldContent,
  listClientHeldContentRequests,
  grantClientHeldContent,
  denyClientHeldContent,
} from './session.js';

type Req = IncomingMessage;
type Res = ServerResponse;

function utcTimestamp(value: string): string {
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}Z` : value;
}

const responseOrigins = new WeakMap<Res, string>();

function json(res: Res, data: unknown, status = 200): void {
  if (res.destroyed || res.writableEnded) return;
  localApiLifetime(res.req).assertCurrent();
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': responseOrigins.get(res) ?? '',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function requestAbortController(req: Req): AbortController {
  const controller = new AbortController(), signal = localApiLifetime(req).signal;
  if (signal.aborted) controller.abort(signal.reason);
  else signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  return controller;
}

async function readBody(req: Req) {
  const body = await readLocalJsonBody(req);
  // A token valid when headers arrived cannot authorize a body completed after
  // locking or rotating the session. Also recheck after an event-loop stall.
  localApiLifetime(req).assertCurrent();
  return body;
}

function error(res: Res, message: string, status = 400): void {
  json(res, { error: message }, status);
}

/** Verify the session is unlocked AND the request carries a valid Bearer token. */
function hasAuthentication(req: Req): boolean {
  const auth = req.headers.authorization ?? '';
  return isUnlocked() && auth.startsWith('Bearer ') && matchesSessionToken(auth.slice(7));
}
function requireAuth(req: Req, res: Res): boolean {
  if (!isUnlocked()) {
    error(res, 'Session locked. POST /api/unlock first.', 401);
    return false;
  }
  if (!hasAuthentication(req)) {
    error(res, 'Invalid or missing authorization token.', 401);
    return false;
  }
  resetInactivityTimer();
  if (req.url !== '/api/lock') {
    const owner = getSession();
    localApiLifetime(req).admit(req.url?.startsWith('/api/relay/history/') ? LOCAL_API_HISTORY_MS : LOCAL_API_OPERATION_MS,
      () => getSession() === owner && hasAuthentication(req), onSessionTokenChange);
  }
  return true;
}

export async function handleApi(req: Req, res: Res, relayUrl: string): Promise<boolean> {
  const url = req.url ?? '';
  const method = req.method ?? 'GET';

  const boundary = localHttpBoundary(req);
  if (!boundary.allowed) { error(res, 'Untrusted local request origin or host', 403); return true; }
  responseOrigins.set(res, boundary.origin);

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': boundary.origin,
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Credentials': 'true',
      'Vary': 'Origin',
    });
    res.end();
    return true;
  }

  // --- Session ---

  if (url === '/api/status' && method === 'GET') {
    const initialized = isInitialized();
    const unlocked = hasAuthentication(req);
    const s = unlocked ? getSession() : null;
    json(res, {
      initialized,
      unlocked,
      did: s?.identity.did ?? null,
      relayConnected: s?.relayClient.isConnected() ?? false,
      relayActivity: unlocked ? getRelayActivity() : 'not-checked',
      relayMode: unlocked && isRelayMode(),
      privateDeliveryAvailable: !!s?.privatePublicationRoute,
      savedRequestsAvailable: !!s && (!!s.privatePublicationRoute || !s.requestOutbox.automaticMailboxes() || s.requestOutbox.list().length > 0),
      automaticMailboxes: s?.requestOutbox.automaticMailboxes() ?? true,
      items: s ? listSessionItems().length : 0,
      matches: s ? listExternalMailboxMatches().length : 0,
    });
    return true;
  }

  if (url === '/api/init' && method === 'POST') {
    if (isInitialized()) { error(res, 'Already initialized'); return true; }
    const body = await readBody(req);
    const password = body.password;
    if (typeof password !== 'string' || !password) { error(res, 'Password required'); return true; }
    try {
      const lifetime = localApiLifetime(req); lifetime.admit(LOCAL_API_HISTORY_MS);
      const result = await initSession(password, lifetime.signal); lifetime.assertCurrent();
      json(res, result);
    } catch (err) {
      error(res, err instanceof ModelLoadError ? err.message : 'Internal error',
        err instanceof ModelLoadError ? 503 : 500);
    }
    return true;
  }

  if (url === '/api/unlock' && method === 'POST') {
    if (!isInitialized()) { error(res, 'Not initialized. POST /api/init first.'); return true; }
    const body = await readBody(req);
    const password = body.password;
    if (typeof password !== 'string' || !password) { error(res, 'Password required'); return true; }
    try {
      const lifetime = localApiLifetime(req); lifetime.admit(LOCAL_API_HISTORY_MS);
      const result = await unlockSession(password, relayUrl, lifetime.signal); lifetime.assertCurrent();
      if (!isUnlocked()) throw new Error('Session locked during unlock');
      json(res, { ...result, token: issueSessionToken() });
    } catch (err) {
      error(res, err instanceof ModelLoadError || err instanceof WalletLoadError ? err.message : 'Wrong password or corrupted identity',
        err instanceof ModelLoadError || err instanceof WalletLoadError ? 503 : 401);
    }
    return true;
  }

  if (url === '/api/lock' && method === 'POST') {
    if (isUnlocked() && !requireAuth(req, res)) return true;
    lockSession();
    json(res, { locked: true });
    return true;
  }

  // Tokens and trust configuration are available only inside the authenticated local session.
  if ((url === '/api/admission-wallet' || url.startsWith('/api/admission-wallet?')) && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    const params = new URL(url, 'http://localhost').searchParams;
    if ([...params.keys()].some(key => key !== 'cursor') || params.getAll('cursor').length > 1 || (params.get('cursor')?.length ?? 0) > 2048) { error(res, 'Invalid wallet status query', 400); return true; }
    try { json(res, getAdmissionWalletStatus(params.get('cursor') ?? undefined)); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Wallet status unavailable', 409); }
    return true;
  }
  if (url === '/api/admission-wallet/configure' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    try { await configureAdmissionWallet(await readBody(req)); json(res, { ok: true }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Wallet setup failed', 409); }
    return true;
  }
  if (url === '/api/admission-wallet/policy' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if ((!exactWitnessFields(body, ['policy', 'authority']) && !exactWitnessFields(body, ['policy', 'authority', 'observers']))
      || typeof body.authority !== 'string') { error(res, 'Provide the signed policy, independently verified authority and optional observer pins'); return true; }
    try { await installAdmissionPolicy(body.policy, body.authority, body.observers); json(res, { ok: true }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Policy update failed', 409); }
    return true;
  }
  if (url === '/api/admission-wallet/update' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    if (!exactWitnessFields(await readBody(req), [])) { error(res, 'Policy update uses the saved private route and accepts no fields'); return true; }
    try { json(res, await updateAdmissionPolicy(localApiLifetime(req).signal)); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Private policy update failed', 409); }
    return true;
  }
  if (url === '/api/admission-wallet/import' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if (!Array.isArray(body.tokens) || body.tokens.length > 256 || body.tokens.some(value => typeof value !== 'string')) {
      error(res, 'Provide at most 256 access tokens'); return true;
    }
    try { const imported = await importAdmissionTokens(body.tokens as string[]); json(res, { imported }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Token import failed', 409); }
    return true;
  }

  if (url === '/api/admission-wallet/request' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if (typeof body.count !== 'number') { error(res, 'Choose a token count'); return true; }
    try { json(res, { request: await requestAdmissionTokens(body.count) }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Token request failed', 409); }
    return true;
  }
  if (url === '/api/admission-wallet/complete' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { imported: await completeAdmissionIssuance(await readBody(req)) }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Token issuance failed', 409); }
    return true;
  }
  if (url === '/api/admission-wallet/cancel' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    try { cancelAdmissionIssuance(); json(res, { ok: true }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Cancellation failed', 409); }
    return true;
  }

  if ((url === '/api/admission-wallet/retirement-plan' || url === '/api/admission-wallet/retire') && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req), apply = url.endsWith('/retire');
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).sort().join(',') !== (apply ? 'approvalDigest,keyFingerprint' : 'keyFingerprint')
      || typeof body.keyFingerprint !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(body.keyFingerprint)
      || (apply && (typeof body.approvalDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(body.approvalDigest)))) {
      error(res, 'Provide a wallet key and, for cleanup, its reviewed approval'); return true;
    }
    try { json(res, apply ? retireAdmissionWallet(body.keyFingerprint, body.approvalDigest as string) : planAdmissionWalletRetirement(body.keyFingerprint)); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Wallet cleanup failed', 409); }
    return true;
  }

  // --- Items ---

  if (url === '/api/items' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    const items = listSessionItems();
    json(res, items.map(i => ({
      id: i.id, type: i.type, rawText: i.rawText, privacyLevel: i.privacyLevel,
      epsilon: i.epsilon, status: i.status, createdAt: utcTimestamp(i.createdAt), delivery: i.delivery,
      propagationPending: i.propagationPending,
    })));
    return true;
  }

  if (url === '/api/items' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    const text = body.text as string;
    const type = (body.type ?? 'need') as string;
    const privacy = (body.privacy ?? 'medium') as string;
    const delivery = body.delivery ?? 'send';
    if (delivery !== 'send' && delivery !== 'hold') { error(res, 'Delivery must be send or hold'); return true; }
    if (!text) { error(res, 'Text required'); return true; }
    if (!['need', 'offer'].includes(type)) { error(res, 'Type must be need or offer'); return true; }
    if (!['low', 'medium', 'high'].includes(privacy)) { error(res, 'Privacy must be low, medium, or high'); return true; }
    try {
      const result = await publishItem(text, type as any, privacy as any, delivery, localApiLifetime(req).signal);
      json(res, result);
    } catch (err) {
      error(res, err instanceof Error ? err.message : 'Could not save publication', err instanceof EmbeddingInputError ? 400 : 503);
    }
    return true;
  }

  const outboxAction = /^\/api\/outbox\/(out_[a-f0-9]{32})\/(release|cancel|remove)$/.exec(url);
  if (outboxAction && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    try {
      const [, id, action] = outboxAction;
      if (action === 'release') await releaseHeldPublication(id);
      else if (action === 'cancel') cancelHeldPublication(id);
      else removeHeldPublication(id);
      json(res, { ok: true });
    } catch (err) {
      error(res, err instanceof Error ? err.message : 'Saved publication action failed', 503);
    }
    return true;
  }

  if (url.startsWith('/api/items/') && method === 'DELETE') {
    if (!requireAuth(req, res)) return true;
    const id = url.slice('/api/items/'.length);
    try {
      const propagation = await withdrawItem(id);
      json(res, { withdrawn: true, ...propagation });
    } catch (err) {
      error(res, err instanceof Error ? err.message : 'Withdrawal failed', 503);
    }
    return true;
  }

  // --- Matches ---

  if (url === '/api/matches' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    await syncMatchMailboxes();
    await refreshClientHeldMailboxes();
    const s = getSession()!;
    const mailboxMatches = listExternalMailboxMatches().map(match => ({
      id: match.matchId,
      itemId: match.itemId,
      partnerDID: match.partnerPublicationId,
      similarity: match.similarity,
      protocolVersion: 2,
      channelStatus: s.pairwiseChannelMgr.getByMatchId(match.matchId)?.status ?? null,
    }));
    json(res, [...mailboxMatches, ...listClientHeldMatches()]);
    return true;
  }

  if (url === '/api/client-held/requests' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if (Object.keys(body).sort().join(',') !== 'sourcePublicationId,targetPublicationId'
      || typeof body.sourcePublicationId !== 'string' || typeof body.targetPublicationId !== 'string') {
      error(res, 'Provide source and target publication IDs'); return true;
    }
    try { json(res, await requestClientHeldOffline(body.sourcePublicationId, body.targetPublicationId)); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Offline discovery request failed', 503); }
    return true;
  }

  if (url === '/api/private-requests' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    json(res, listHeldRequests()); return true;
  }
  if (url === '/api/private-requests/mailbox-mode' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if (typeof body.automatic !== 'boolean') { error(res, 'Automatic must be true or false'); return true; }
    try { setAutomaticMailboxChecks(body.automatic); json(res, { ok: true }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Could not change mailbox checks', 409); }
    return true;
  }
  if (url === '/api/private-requests/hold-mailbox' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if (!['publication-mailbox', 'relationship-mailbox'].includes(String(body.kind)) || typeof body.id !== 'string') {
      error(res, 'A valid mailbox is required'); return true;
    }
    try { const held = holdMailboxCheck(body.kind as 'publication-mailbox' | 'relationship-mailbox', body.id); json(res, { saved: held.id }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Could not save mailbox check', 409); }
    return true;
  }
  const heldAction = /^\/api\/private-requests\/(reqhold_[a-f0-9]{32})\/(release|cancel|remove)$/.exec(url);
  if (heldAction && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    try {
      const [, id, action] = heldAction;
      if (action === 'release') json(res, { result: await releaseHeldRequest(id) });
      else { if (action === 'cancel') cancelHeldRequest(id); else removeHeldRequest(id); json(res, { ok: true }); }
    } catch (err) { error(res, err instanceof Error ? err.message : 'Saved request failed', 503); }
    return true;
  }

  // --- Search ---

  if ((url === '/api/search/refine' || url === '/api/search/refine/cancel') && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    const cancel = url === '/api/search/refine/cancel';
    if (typeof body.handle !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.handle)
      || Object.keys(body).length !== (cancel ? 1 : 2) || (!cancel && typeof body.clarification !== 'string')) {
      error(res, 'Invalid local refinement request'); return true;
    }
    const s = getSession()!;
    try {
      const result = cancel
        ? s.localRefinement.cancel(body.handle) && { cancelled: true }
        : await s.localRefinement.refine(body.handle, body.clarification as string, s.engine,
          id => s.clientHeldRuntime.isLocallyWithdrawn(id), localApiLifetime(req).signal);
      if (result) json(res, result);
      else error(res, 'Local refinement unavailable', 410);
    } catch (err) {
      // Model errors may contain private input.
      error(res, 'Local refinement failed', err instanceof EmbeddingInputError ? 400 : 503);
    }
    return true;
  }

  if (url === '/api/search' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if ('handle' in body || 'clarification' in body || (body.localRefinement !== undefined && typeof body.localRefinement !== 'boolean')
      || (body.localRefinement && body.delivery === 'hold')) {
      error(res, 'Local refinement is available only for a live search'); return true;
    }
    const text = body.text as string;
    const type = (body.type ?? 'need') as string;
    if (!text) { error(res, 'Text required'); return true; }
    if (typeof text !== 'string' || !['need', 'offer'].includes(type)) { error(res, 'Valid search text and type required'); return true; }
    if (body.delivery !== undefined && body.delivery !== 'send' && body.delivery !== 'hold') { error(res, 'Delivery must be send or hold'); return true; }
    try {
      if (body.delivery === 'hold') { const held = await holdSearch(text, type as any, localApiLifetime(req).signal); json(res, { saved: held.id }); return true; }
      const result = await searchRelay(text, type as any, localApiLifetime(req).signal, body.localRefinement === true);
      json(res, result);
    } catch (err) {
      error(res, err instanceof Error ? err.message : 'Search failed', err instanceof EmbeddingInputError ? 400 : 503);
    }
    return true;
  }

  // --- Explicit client-held content authorization ---

  if (url === '/api/content-requests' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    await waitForClientHeldContentPolls();
    localApiLifetime(req).assertCurrent();
    json(res, listClientHeldContentRequests());
    return true;
  }

  if (url === '/api/content-requests' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if (Object.keys(body).sort().join(',') !== 'channelId' || typeof body.channelId !== 'string'
      || !/^chn_[A-Za-z0-9_-]{43}$/.test(body.channelId)) { error(res, 'Provide a client-held channel ID'); return true; }
    try { json(res, await requestClientHeldContent(body.channelId)); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Content request failed', 503); }
    return true;
  }

  const contentAction = /^\/api\/content-requests\/(creq_[A-Za-z0-9_-]{43})\/(grant|deny)$/.exec(url);
  if (contentAction && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    if (Object.keys(body).length) { error(res, 'Content authorization accepts no extra fields'); return true; }
    try {
      const [, requestId, action] = contentAction;
      if (action === 'grant') json(res, await grantClientHeldContent(requestId));
      else { await denyClientHeldContent(requestId); json(res, { denied: true }); }
    } catch (err) { error(res, err instanceof Error ? err.message : 'Content authorization failed', 409); }
    return true;
  }

  // --- Channels ---

  if (url === '/api/channels' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    await syncMatchMailboxes();
    await refreshClientHeldMailboxes('channels');
    const s = getSession()!;
    const pairwiseChannels = s.pairwiseChannelMgr.list().map(channel => ({
      id: channel.channelId ?? channel.localKeys.relationshipId,
      matchId: channel.matchId,
      partnerDID: channel.partnerRelationshipId ?? channel.partnerPublicationId,
      state: channel.status === 'active' ? 'open' : channel.status === 'closed' ? 'closed' : 'pending',
      createdAt: channel.createdAt,
      protocolVersion: 2,
    }));
    json(res, [...pairwiseChannels, ...listClientHeldChannels()]);
    return true;
  }

  if (url === '/api/channels' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    const matchId = body.matchId as string;
    if (!matchId) { error(res, 'matchId required'); return true; }
    try {
      const result = await initiateChannel(matchId);
      json(res, result);
    } catch (err) {
      error(res, err instanceof Error ? err.message : 'Channel initiation failed', 503);
    }
    return true;
  }

  // Channel actions: /api/channels/:id/disclose, /accept, /reject, /close
  const channelMatch = url.match(/^\/api\/channels\/([^/]+)\/(\w+)$/);
  if (channelMatch && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const [, channelId, action] = channelMatch;
    const s = getSession()!;
    const body = await readBody(req);

    const pairwise = s.pairwiseChannelMgr.list().find(
      (candidate) => (candidate.channelId ?? candidate.localKeys.relationshipId) === channelId,
    );
    if (pairwise) {
      if (action !== 'disclose') {
        error(res, 'Protocol v2 consent is completed during channel establishment.', 409);
        return true;
      }
      try {
        const level = body.level as 'general' | 'specific' | 'identifying';
        if (!['general', 'specific', 'identifying'].includes(level)) {
          error(res, 'Invalid disclosure level');
          return true;
        }
        const message = await s.pairwiseChannelMgr.sendDisclosure(channelId, body.text as string, level);
        json(res, { sent: true, messageId: message.messageId });
      } catch (err) {
        error(res, err instanceof Error ? err.message : 'Disclosure failed', 503);
      }
      return true;
    }

    error(res, 'Protocol v2 channel not found', 404);
    return true;
  }

  if (url.match(/^\/api\/channels\/[^/]+$/) && method === 'DELETE') {
    if (!requireAuth(req, res)) return true;
    const channelId = url.slice('/api/channels/'.length);
    if (listClientHeldChannels().some(channel => channel.id === channelId)) {
      try { await closeClientHeldChannel(channelId); json(res, { closed: true }); }
      catch (err) { error(res, err instanceof Error ? err.message : 'Channel close failed', 503); }
      return true;
    }
    const pairwise = getSession()!.pairwiseChannelMgr.list().find(
      (candidate) => (candidate.channelId ?? candidate.localKeys.relationshipId) === channelId,
    );
    if (pairwise) {
      try {
        await getSession()!.pairwiseChannelMgr.close(channelId);
        json(res, { closed: true });
      } catch (err) {
        error(res, err instanceof Error ? err.message : 'Channel close failed', 503);
      }
      return true;
    }
    error(res, 'Protocol v2 channel not found', 404);
    return true;
  }

  if (url.match(/^\/api\/channels\/[^/]+$/) && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    await syncMatchMailboxes();
    await refreshClientHeldMailboxes();
    const channelId = url.slice('/api/channels/'.length);
    const clientHeld = listClientHeldChannels().find(channel => channel.id === channelId);
    if (clientHeld) { json(res, clientHeld); return true; }
    const s = getSession()!;
    const pairwise = s.pairwiseChannelMgr.list().find(
      (candidate) => (candidate.channelId ?? candidate.localKeys.relationshipId) === channelId,
    );
    if (pairwise) {
      json(res, {
        id: pairwise.channelId ?? pairwise.localKeys.relationshipId,
        matchId: pairwise.matchId,
        partnerDID: pairwise.partnerRelationshipId ?? pairwise.partnerPublicationId,
        state: pairwise.status === 'active' ? 'open' : pairwise.status === 'closed' ? 'closed' : 'pending',
        createdAt: pairwise.createdAt,
        protocolVersion: 2,
        messages: pairwise.channelId ? s.pairwiseChannelMgr.listMessages(pairwise.channelId).map(message => ({
          type: message.kind === 'disclosure' ? 'disclosure' : 'system',
          text: message.content?.text ?? (message.direction === 'sent'
            ? 'You closed the channel.'
            : 'The partner closed the channel.'),
          level: message.content?.level,
          from: message.direction === 'sent' ? 'me' : 'partner',
          time: message.createdAt,
        })) : [],
      });
      return true;
    }
    error(res, 'Protocol v2 channel not found', 404);
    return true;
  }

  // --- Relay mode ---

  if (url === '/api/relay/history/policy-observer' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayPolicyObserverInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved observer selection unavailable', 409); }
    return true;
  }
  if (['/api/relay/history/policy-observer/review', '/api/relay/history/policy-observer/apply'].includes(url) && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req), applying = url.endsWith('/apply');
      if (!exactWitnessFields(body, applying ? ['input', 'approvalDigest'] : ['input'])
        || applying && (typeof body.approvalDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(body.approvalDigest))) throw new Error('Supply the observer selection and its reviewed approval when applying');
      const result = applying ? await applyRelayPolicyObserverActivation(body.input, body.approvalDigest as string, controller.signal)
        : await planRelayPolicyObserverActivation(body.input, controller.signal);
      json(res, result);
    } catch (err) { error(res, err instanceof Error ? err.message : 'Observer selection failed; retain history and maintenance', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/storage' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, getRelayStorageStatus()); }
    catch { error(res, 'Storage status is unavailable; retain the saved settings and files', 409); }
    return true;
  }

  if (['/api/relay/storage/bootstrap/review', '/api/relay/storage/bootstrap/apply', '/api/relay/storage/bootstrap/cancel',
    '/api/relay/storage/adoption/review', '/api/relay/storage/adoption/apply', '/api/relay/storage/adoption/cancel',
    '/api/relay/storage/activation/review', '/api/relay/storage/activation/apply', '/api/relay/storage/activation/cancel',
    '/api/relay/storage/limit/review', '/api/relay/storage/limit/apply', '/api/relay/storage/limit/cancel',
    '/api/relay/storage/scope/review', '/api/relay/storage/scope/apply', '/api/relay/storage/scope/cancel'].includes(url!) && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const owner = getSession(), controller = requestAbortController(req);
    const disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req); controller.signal.throwIfAborted();
      // Authentication at request arrival cannot authorize a body received after
      // locking/unlocking the application into a different session.
      if (getSession() !== owner || !isUnlocked()) throw new Error('Desktop session changed; review storage setup again');
      let result: unknown;
      const operation = url!.startsWith('/api/relay/storage/scope/')
        ? { review: planRelayStorageScope, apply: applyRelayStorageScope, cancel: cancelRelayStorageScope }
        : url!.startsWith('/api/relay/storage/limit/')
        ? { review: planRelayStorageLimit, apply: applyRelayStorageLimit, cancel: cancelRelayStorageLimit }
        : url!.startsWith('/api/relay/storage/activation/')
        ? { review: planRelayStorageActivation, apply: applyRelayStorageActivation, cancel: cancelRelayStorageActivation }
        : url!.startsWith('/api/relay/storage/adoption/')
          ? { review: planRelayStorageAdoption, apply: applyRelayStorageAdoption, cancel: cancelRelayStorageAdoption }
          : { review: planRelayStorageBootstrap, apply: applyRelayStorageBootstrap, cancel: cancelRelayStorageBootstrap };
      if (url!.endsWith('/review')) result = await operation.review(body, controller.signal);
      else if (url!.endsWith('/apply')) {
        if (!exactWitnessFields(body, ['approvalDigest']) || typeof body.approvalDigest !== 'string' || !/^[a-f0-9]{64}$/.test(body.approvalDigest)) throw new Error('Supply the exact storage review approval');
        result = operation.apply(body.approvalDigest);
      } else {
        if (!exactWitnessFields(body, [])) throw new Error('Storage cancellation accepts no extra fields');
        result = operation.cancel();
      }
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Storage setup failed; retain all files and maintenance', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/history/collection' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayHistoryCollectionInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved collection selection unavailable', 409); }
    return true;
  }
  if (['/api/relay/history/collection/review', '/api/relay/history/collection/apply'].includes(url!) && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req), applying = url!.endsWith('/apply');
      if (!exactWitnessFields(body, applying ? ['input', 'approvalDigest'] : ['input'])
        || (applying && (typeof body.approvalDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(body.approvalDigest)))) throw new Error('Supply the collection selection and reviewed approval when applying');
      const result = applying ? await applyRelayHistoryCollectionActivation(body.input, body.approvalDigest as string, controller.signal)
        : await planRelayHistoryCollectionActivation(body.input, controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Collection selection failed; retain existing history', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/history/volunteer-activation' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayVolunteerActivationInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved volunteer selection unavailable', 409); }
    return true;
  }
  if (['/api/relay/history/volunteer-activation/review', '/api/relay/history/volunteer-activation/apply'].includes(url!) && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req), applying = url!.endsWith('/apply');
      if (!exactWitnessFields(body, applying ? ['input', 'approvalDigest'] : ['input'])
        || (applying && (typeof body.approvalDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(body.approvalDigest)))) throw new Error('Supply the complete volunteer selection and reviewed approval when applying');
      const result = applying ? await applyRelayVolunteerActivation(body.input, body.approvalDigest as string, controller.signal)
        : await planRelayVolunteerActivation(body.input, controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Volunteer activation failed; retain history and configuration', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/history/storage' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      if (!exactWitnessFields(await readBody(req), [])) throw new Error('Storage inventory uses saved locations and accepts no extra fields');
      const result = await measureRelayHistoryStorage(controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Storage inventory unavailable', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/history/policy-observer/recovery' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayPolicyObserverRecoveryInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved observer recovery selection unavailable', 409); }
    return true;
  }
  if (url === '/api/relay/history/policy-observer/recovery' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req);
      const actions = ['plan', 'start', 'status', 'step', 'review', 'restore', 'resume-plan', 'resume', 'export-plan', 'export'];
      const applying = body && ['start', 'restore', 'resume', 'export'].includes(body.action as string);
      if (!body || !actions.includes(body.action as string) || !exactWitnessFields(body, ['action', 'input', ...(applying ? ['approvalDigest'] : [])])) {
        throw new Error('Supply a fixed observer recovery action and its exact fields');
      }
      const result = await performRelayPolicyObserverRecovery(body.action as import('./policy-observer-recovery.js').RelayPolicyObserverRecoveryAction,
        body.input, body.approvalDigest, controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Observer recovery failed; retain the workspace and history', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/history/policy-observer/setup' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayPolicyObserverSetupInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved observer setup selection unavailable', 409); }
    return true;
  }
  if (url === '/api/relay/history/policy-observer/setup' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req);
      if (!body || !['review', 'apply'].includes(body.action as string)
        || !exactWitnessFields(body, ['action', 'input', ...(body.action === 'apply' ? ['approvalDigest'] : [])])) throw new Error('Supply a fixed observer setup action and its exact fields');
      const result = await performRelayPolicyObserverSetup(body.action as 'review' | 'apply', body.input, body.approvalDigest, controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Observer setup failed; retain all created files', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/history/setup' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayHistorySetupInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved setup selection unavailable', 409); }
    return true;
  }
  if (url === '/api/relay/history/setup' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req);
      if (!body || !['review', 'apply'].includes(body.action as string)
        || !exactWitnessFields(body, ['action', 'input', ...(body.action === 'apply' ? ['approvalDigest'] : [])])) throw new Error('Supply a fixed setup action and its exact fields');
      const result = await performRelayHistorySetup(body.action as 'review' | 'apply', body.input, body.approvalDigest, controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Setup failed; retain all created files', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/history/recovery' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayHistoryRecoveryInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved recovery selection unavailable', 409); }
    return true;
  }
  if (url === '/api/relay/history/recovery' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req);
      if (!body || typeof body.action !== 'string' || !historyRecoveryActions.includes(body.action as RelayHistoryRecoveryAction)
        || !exactWitnessFields(body, ['action', 'input', ...(['start', 'restore', 'ready'].includes(body.action) ? ['approvalDigest'] : [])])) {
        throw new Error('Supply a supported recovery action and its exact fields');
      }
      const result = await performRelayHistoryRecovery(body.action as RelayHistoryRecoveryAction,
        body.input, body.approvalDigest, controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'Recovery failed; retain pending work and maintenance', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }
  if (url === '/api/relay/history/activation' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    try { json(res, { input: getRelayHistoryActivationInput() }); }
    catch (err) { error(res, err instanceof Error ? err.message : 'Saved history selection unavailable', 409); }
    return true;
  }
  if (url === '/api/relay/history/cancel' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    json(res, cancelRelayHistoryOperation()); return true;
  }
  if (['/api/relay/history/activation/review', '/api/relay/history/activation/apply'].includes(url!) && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const controller = requestAbortController(req), disconnected = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', disconnected);
    try {
      const body = await readBody(req), applying = url!.endsWith('/apply');
      if (!exactWitnessFields(body, applying ? ['input', 'approvalDigest'] : ['input'])
        || (applying && (typeof body.approvalDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(body.approvalDigest)))) {
        throw new Error('Supply an activation selection and the exact reviewed approval when applying');
      }
      const result = applying ? await applyRelayHistoryActivation(body.input, body.approvalDigest as string, controller.signal)
        : await planRelayHistoryActivation(body.input, controller.signal);
      if (!res.destroyed) json(res, result);
    } catch (err) { if (!res.destroyed) error(res, err instanceof Error ? err.message : 'History activation failed; retain maintenance', 409); }
    finally { res.removeListener('close', disconnected); }
    return true;
  }

  if (url === '/api/relay/maintenance' && ['GET', 'POST', 'DELETE'].includes(method!)) {
    if (!requireAuth(req, res)) return true;
    try {
      const state = method === 'POST' ? await beginRelayHistoryMaintenance()
        : method === 'DELETE' ? await finishRelayHistoryMaintenance() : getRelayMaintenanceStatus();
      json(res, state);
    } catch (err) { error(res, err instanceof Error ? err.message : 'Relay maintenance unavailable', 409); }
    return true;
  }

  if (url === '/api/relay/status' && method === 'GET') {
    if (!requireAuth(req, res)) return true;
    const stats = await getRelayStats();
    json(res, stats ?? {
      enabled: false, running: false, admissionReady: null, port: null, contacts: [], controls: {}, stats: null,
    });
    return true;
  }

  if (url === '/api/relay/start' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    const body = await readBody(req);
    const port = body.port as number | undefined;
    const contacts = body.contacts as string[] | undefined;
    const controls = body.controls as Parameters<typeof startRelayMode>[2];
    if (port !== undefined && (typeof port !== 'number' || port < 1024 || port > 65535)) {
      error(res, 'Port must be a number between 1024 and 65535');
      return true;
    }
    if (contacts !== undefined && (!Array.isArray(contacts)
      || contacts.some(value => typeof value !== 'string'))) {
      error(res, 'Contacts must be a list of relay endpoints');
      return true;
    }
    try {
      const result = await startRelayMode(port, contacts, controls);
      json(res, result);
    } catch (err) {
      error(res, err instanceof Error ? err.message : 'Relay service failed', 500);
    }
    return true;
  }

  if (url === '/api/relay/stop' && method === 'POST') {
    if (!requireAuth(req, res)) return true;
    try {
      await stopRelayMode();
      json(res, { stopped: true });
    } catch (err) {
      error(res, err instanceof Error ? err.message : 'Relay service failed', 500);
    }
    return true;
  }

  return false; // Not an API route
}

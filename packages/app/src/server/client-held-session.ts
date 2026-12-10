import { randomBytes } from 'node:crypto';
import {
  decodeBase64,
  encodeBase64,
  hammingSimilarity,
  isLeasedIndexActiveV1,
  verifyLeasedIndexV1,
  serializeLeasedIndexOperationV1,
  createLeasedIndexGenerationIdV1,
  createPairwiseChannelId,
  verifyOfflineDiscoveryRequestV1,
  type OfflineDiscoveryRequestV1,
  type ItemType,
  type LeasedIndexV1,
  type PrivacyLevel,
  type RelationshipKeyMaterial,
} from '@resonance/core';
import { normalizeAdmissionRelay } from '@resonance/core/admission-policy';
import { openEncryptedLocalState } from '@resonance/core/local-state';
import type { ClientHeldOfflineRequestIdentity, ClientHeldRelayDestination } from '@resonance/node';

export const CLIENT_HELD_DESKTOP_ORIGINAL_KIND = 'resonance-desktop-original-v1';
export const CLIENT_HELD_DESKTOP_REQUEST_KIND = 'resonance-desktop-discovery-request-v1';
export const CLIENT_HELD_DESKTOP_REPLY_KIND = 'resonance-desktop-discovery-reply-v1';

export interface DesktopOriginalV1 {
  version: 1;
  kind: typeof CLIENT_HELD_DESKTOP_ORIGINAL_KIND;
  text: string;
  itemType: ItemType;
  privacyLevel: PrivacyLevel;
  epsilon: number;
  fingerprint: string;
}

export interface DesktopRelationshipPublicV1 {
  relationshipId: string;
  relationshipKey: string;
  channelKey: string;
}

export interface DesktopDiscoveryRequestV1 {
  version: 1;
  kind: typeof CLIENT_HELD_DESKTOP_REQUEST_KIND;
  matchId: string;
  requesterIndex: LeasedIndexV1;
  relationship: DesktopRelationshipPublicV1;
  similarity: number;
}

export interface DesktopDiscoveryReplyV1 {
  version: 1;
  kind: typeof CLIENT_HELD_DESKTOP_REPLY_KIND;
  matchId: string;
  responderIndex: LeasedIndexV1;
  relationship: DesktopRelationshipPublicV1;
}

interface StoredKeyPair { publicKey: string; secretKey: string }
interface StoredRelationshipKeys {
  relationshipId: string;
  signingKeyPair: StoredKeyPair;
  channelKeyPair: StoredKeyPair;
  mailboxId: string;
  mailboxKeyPair: StoredKeyPair;
}

interface PendingRelationship {
  matchId: string;
  localPublicationId: string;
  partnerPublicationId: string;
  partnerIndex: LeasedIndexV1;
  localRelationshipKeys: StoredRelationshipKeys;
  similarity: number;
  createdAt: number;
}

export interface ClientHeldPendingRelationship extends Omit<PendingRelationship, 'localRelationshipKeys'> {
  localRelationshipKeys: RelationshipKeyMaterial;
}

export interface ClientHeldChannelRecord {
  matchId: string;
  channelId: string;
  localPublicationId: string;
  partnerPublicationId: string;
  partnerIndex: LeasedIndexV1;
  similarity: number;
  replyPayload: string | null;
  replyIndex: LeasedIndexV1 | null;
  replySent: boolean;
  /** Optional on historical records; adopted only from one exact retained outbox. */
  replyRequestId?: string | null;
  /** Present only after this requester accepted the exact matching desktop reply. */
  completedIntroduction?: {
    request: ClientHeldOfflineRequestIdentity;
    reply: OfflineDiscoveryRequestV1;
  };
  active: boolean;
  createdAt: number;
}

interface State {
  version: 1;
  destinations: ClientHeldRelayDestination[];
  pending: PendingRelationship[];
  channels: ClientHeldChannelRecord[];
}

export interface ClientHeldSessionState {
  destinations(): ClientHeldRelayDestination[];
  setDestinations(value: readonly ClientHeldRelayDestination[]): void;
  pending(matchId: string): ClientHeldPendingRelationship | undefined;
  listPending(): ClientHeldPendingRelationship[];
  savePending(value: ClientHeldPendingRelationship): void;
  removePending(matchId: string): void;
  listChannels(): ClientHeldChannelRecord[];
  channelByMatch(matchId: string): ClientHeldChannelRecord | undefined;
  channelById(channelId: string): ClientHeldChannelRecord | undefined;
  saveChannel(value: ClientHeldChannelRecord): void;
  markReplySent(matchId: string): void;
  markReplyPending(matchId: string): void;
  bindReplyRequest(matchId: string, requestId: string): void;
  setChannelActive(channelId: string, active: boolean): void;
  close(): void;
}

export function openClientHeldSessionState(options: {
  path: string;
  encryptionKey: Uint8Array;
}): ClientHeldSessionState {
  const snapshot = openEncryptedLocalState<State>({
    path: options.path,
    key: options.encryptionKey,
    domain: 'resonance:desktop-client-held-session:v1',
    maxBytes: 4 * 1024 * 1024,
    initial: { version: 1, destinations: [], pending: [], channels: [] },
    validate: validState,
  });
  let closed = false;
  const ensureOpen = () => { if (closed) throw new Error('Client-held desktop state is closed'); };
  const read = () => { ensureOpen(); return snapshot.read(); };
  return {
    destinations: () => structuredClone(read().destinations),
    setDestinations(value) {
      const destinations = validDestinations(value);
      const state = read();
      snapshot.write({ ...state, destinations });
    },
    pending(matchId) {
      const value = read().pending.find(candidate => candidate.matchId === matchId);
      return value ? decodePending(value) : undefined;
    },
    listPending: () => read().pending.map(decodePending),
    savePending(value) {
      const state = read();
      const existing = state.pending.find(candidate => candidate.matchId === value.matchId);
      const encoded = encodePending(value);
      if (existing && JSON.stringify(existing) !== JSON.stringify(encoded)) throw new Error('Pending client-held relationship changed');
      if (!existing && state.pending.length >= 64) throw new Error('Client-held pending relationship capacity reached');
      snapshot.write({ ...state, pending: existing ? state.pending : [...state.pending, encoded] });
    },
    removePending(matchId) {
      const state = read();
      snapshot.write({ ...state, pending: state.pending.filter(candidate => candidate.matchId !== matchId) });
    },
    listChannels: () => structuredClone(read().channels),
    channelByMatch(matchId) {
      return structuredClone(read().channels.find(candidate => candidate.matchId === matchId));
    },
    channelById(channelId) {
      return structuredClone(read().channels.find(candidate => candidate.channelId === channelId));
    },
    saveChannel(value) {
      validateChannel(value);
      const state = read();
      const existing = state.channels.find(candidate => candidate.matchId === value.matchId);
      if (existing && existing.channelId !== value.channelId) throw new Error('Client-held channel identity changed');
      if (existing?.replyPayload && (existing.replyPayload !== value.replyPayload
        || serializeLeasedIndexOperationV1(existing.partnerIndex) !== serializeLeasedIndexOperationV1(value.partnerIndex)
        || JSON.stringify(existing.replyIndex) !== JSON.stringify(value.replyIndex)
        || existing.localPublicationId !== value.localPublicationId || existing.partnerPublicationId !== value.partnerPublicationId
        || existing.replyRequestId && value.replyRequestId && existing.replyRequestId !== value.replyRequestId)) {
        throw new Error('Original reply intent or bound outbox identity changed');
      }
      if (existing?.completedIntroduction && JSON.stringify(existing.completedIntroduction) !== JSON.stringify(value.completedIntroduction)) throw new Error('Completed introduction evidence changed');
      if (!existing && state.channels.length >= 64) throw new Error('Client-held channel capacity reached');
      snapshot.write({ ...state, pending: state.pending.filter(candidate => candidate.matchId !== value.matchId), channels: existing
        ? state.channels.map(candidate => candidate.matchId === value.matchId ? { ...structuredClone(value), ...(existing.replyRequestId ? { replyRequestId: existing.replyRequestId } : {}) } : candidate)
        : [...state.channels, structuredClone(value)] });
    },
    bindReplyRequest(matchId, requestId) {
      const state = read();
      const channel = state.channels.find(value => value.matchId === matchId);
      if (!channel || !channel.replyPayload || !/^oreq_[A-Za-z0-9_-]{43}$/.test(requestId)
        || channel.replyRequestId && channel.replyRequestId !== requestId) throw new Error('Reply outbox identity conflict');
      if (channel.replyRequestId === requestId) return;
      snapshot.write({ ...state, channels: state.channels.map(value => value === channel ? { ...value, replyRequestId: requestId } : value) });
    },
    markReplyPending(matchId) {
      const state = read();
      if (!state.channels.find(channel => channel.matchId === matchId)?.replySent) return;
      snapshot.write({ ...state, channels: state.channels.map(channel => channel.matchId === matchId ? { ...channel, replySent: false } : channel) });
    },
    markReplySent(matchId) {
      const state = read();
      if (state.channels.find(channel => channel.matchId === matchId)?.replySent) return;
      snapshot.write({ ...state, channels: state.channels.map(channel => channel.matchId === matchId
        ? { ...channel, replySent: true }
        : channel) });
    },
    setChannelActive(channelId, active) {
      const state = read();
      snapshot.write({ ...state, channels: state.channels.map(channel => channel.channelId === channelId
        ? { ...channel, active }
        : channel) });
    },
    close() { if (!closed) { closed = true; snapshot.close(); } },
  };
}

export function encodeDesktopOriginal(input: Omit<DesktopOriginalV1, 'version' | 'kind'>): Uint8Array {
  const value: DesktopOriginalV1 = { version: 1, kind: CLIENT_HELD_DESKTOP_ORIGINAL_KIND, ...input };
  validateOriginal(value);
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  if (bytes.byteLength > 8192) throw new Error('Client-held original exceeds the 8192-byte limit');
  return bytes;
}

export function decodeDesktopOriginal(bytes: Uint8Array): DesktopOriginalV1 {
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  validateOriginal(value);
  return value;
}

export function encodeDesktopRequest(input: DesktopDiscoveryRequestV1): string {
  validateRequest(input);
  const payload = JSON.stringify(input);
  if (Buffer.byteLength(payload) > 2048) throw new Error('Desktop discovery payload exceeds 2048 bytes');
  return payload;
}

export function encodeDesktopReply(input: DesktopDiscoveryReplyV1): string {
  validateReply(input);
  const payload = JSON.stringify(input);
  if (Buffer.byteLength(payload) > 2048) throw new Error('Desktop discovery reply exceeds 2048 bytes');
  return payload;
}

export function desktopReplyCapability(matchId: string): string {
  validateMatchId(matchId);
  return JSON.stringify({ version: 1, kind: 'resonance-desktop-discovery-reply-capability-v1', matchId });
}

export function parseDesktopPayload(payload: string): DesktopDiscoveryRequestV1 | DesktopDiscoveryReplyV1 {
  if (typeof payload !== 'string' || Buffer.byteLength(payload) > 2048) throw new Error('Invalid desktop discovery payload');
  const value = JSON.parse(payload) as unknown;
  if (value && typeof value === 'object' && 'kind' in value && value.kind === CLIENT_HELD_DESKTOP_REQUEST_KIND) {
    validateRequest(value as DesktopDiscoveryRequestV1);
    return value as DesktopDiscoveryRequestV1;
  }
  validateReply(value as DesktopDiscoveryReplyV1);
  return value as DesktopDiscoveryReplyV1;
}

export function publicRelationship(keys: RelationshipKeyMaterial): DesktopRelationshipPublicV1 {
  return {
    relationshipId: keys.relationshipId,
    relationshipKey: encodeBase64(keys.signingKeyPair.publicKey),
    channelKey: encodeBase64(keys.channelKeyPair.publicKey),
  };
}

export function desktopMatchSimilarity(target: LeasedIndexV1, requester: LeasedIndexV1, now: number): number {
  if (!isLeasedIndexActiveV1(target, now) || !isLeasedIndexActiveV1(requester, now)
    || target.groupId !== 'public' || requester.groupId !== 'public'
    || target.fingerprint.epoch !== 'pilot-static-v1' || requester.fingerprint.epoch !== 'pilot-static-v1'
    || target.fingerprint.bits !== 512 || requester.fingerprint.bits !== 512
    || target.itemType === requester.itemType) throw new Error('Invalid desktop discovery index scope, type, or activity');
  return hammingSimilarity(decodeBase64(target.fingerprint.value), decodeBase64(requester.fingerprint.value));
}

export function desktopChannelMatchSimilarity(
  target: LeasedIndexV1,
  request: DesktopDiscoveryRequestV1,
  now: number,
): number {
  const similarity = desktopMatchSimilarity(target, request.requesterIndex, now);
  if (similarity < 0.65) throw new Error('The publications no longer meet the local matching threshold');
  return similarity;
}

export function newDesktopMatchId(): string {
  return `match_${randomBytes(32).toString('base64url')}`;
}

function validState(value: unknown): value is State {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'channels,destinations,pending,version') return false;
  const state = value as State;
  if (state.version !== 1 || !Array.isArray(state.destinations) || !Array.isArray(state.pending) || !Array.isArray(state.channels)
    || state.pending.length > 64 || state.channels.length > 64) return false;
  try {
    validDestinations(state.destinations);
    const pendingMatches = new Set<string>();
    for (const pending of state.pending) {
      const decoded = decodePending(pending);
      validateMatchId(decoded.matchId);
      if (pendingMatches.has(decoded.matchId)) return false;
      pendingMatches.add(decoded.matchId);
    }
    const channelIds = new Set<string>();
    const channelMatches = new Set<string>();
    for (const channel of state.channels) {
      validateChannel(channel);
      if (channelIds.has(channel.channelId) || channelMatches.has(channel.matchId)) return false;
      channelIds.add(channel.channelId);
      channelMatches.add(channel.matchId);
    }
    return true;
  } catch { return false; }
}

function validDestinations(value: readonly ClientHeldRelayDestination[]): ClientHeldRelayDestination[] {
  if (!Array.isArray(value) || value.length > 5) throw new Error('Invalid client-held destinations');
  const result = value.map(destination => ({ relayId: destination.relayId, relayUrl: normalizeAdmissionRelay(destination.relayUrl) }));
  if (new Set(result.map(destination => destination.relayId)).size !== result.length
    || new Set(result.map(destination => destination.relayUrl)).size !== result.length) throw new Error('Duplicate client-held destination');
  return result;
}

function encodePending(value: ClientHeldPendingRelationship): PendingRelationship {
  return { ...value, localRelationshipKeys: encodeRelationship(value.localRelationshipKeys) };
}

function decodePending(value: PendingRelationship): ClientHeldPendingRelationship {
  return { ...value, localRelationshipKeys: decodeRelationship(value.localRelationshipKeys) };
}

function encodeRelationship(keys: RelationshipKeyMaterial): StoredRelationshipKeys {
  return {
    relationshipId: keys.relationshipId,
    signingKeyPair: encodeKeyPair(keys.signingKeyPair),
    channelKeyPair: encodeKeyPair(keys.channelKeyPair),
    mailboxId: keys.mailboxId,
    mailboxKeyPair: encodeKeyPair(keys.mailboxKeyPair),
  };
}

function decodeRelationship(keys: StoredRelationshipKeys): RelationshipKeyMaterial {
  return {
    relationshipId: keys.relationshipId,
    signingKeyPair: decodeKeyPair(keys.signingKeyPair),
    channelKeyPair: decodeKeyPair(keys.channelKeyPair),
    mailboxId: keys.mailboxId,
    mailboxKeyPair: decodeKeyPair(keys.mailboxKeyPair),
  };
}

function encodeKeyPair(keys: { publicKey: Uint8Array; secretKey: Uint8Array }): StoredKeyPair {
  return { publicKey: encodeBase64(keys.publicKey), secretKey: encodeBase64(keys.secretKey) };
}

function decodeKeyPair(keys: StoredKeyPair): { publicKey: Uint8Array; secretKey: Uint8Array } {
  return { publicKey: decodeBase64(keys.publicKey), secretKey: decodeBase64(keys.secretKey) };
}

function validateOriginal(value: unknown): asserts value is DesktopOriginalV1 {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid desktop original');
  const original = value as DesktopOriginalV1;
  if (Object.keys(original).sort().join(',') !== 'epsilon,fingerprint,itemType,kind,privacyLevel,text,version'
    || original.version !== 1 || original.kind !== CLIENT_HELD_DESKTOP_ORIGINAL_KIND
    || typeof original.text !== 'string' || !['need', 'offer'].includes(original.itemType)
    || !['low', 'medium', 'high'].includes(original.privacyLevel)
    || typeof original.epsilon !== 'number' || !Number.isFinite(original.epsilon) || original.epsilon < 0
    || typeof original.fingerprint !== 'string' || decodeBase64(original.fingerprint).length !== 64) throw new Error('Invalid desktop original');
}

function validateRequest(value: DesktopDiscoveryRequestV1): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'kind,matchId,relationship,requesterIndex,similarity,version'
    || value.version !== 1 || value.kind !== CLIENT_HELD_DESKTOP_REQUEST_KIND
    || !verifyLeasedIndexV1(value.requesterIndex) || typeof value.similarity !== 'number'
    || !Number.isFinite(value.similarity) || value.similarity < 0 || value.similarity > 1) throw new Error('Invalid desktop discovery request');
  validateMatchId(value.matchId);
  validateRelationship(value.relationship);
}

function validateReply(value: DesktopDiscoveryReplyV1): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'kind,matchId,relationship,responderIndex,version'
    || value.version !== 1 || value.kind !== CLIENT_HELD_DESKTOP_REPLY_KIND
    || !verifyLeasedIndexV1(value.responderIndex)) throw new Error('Invalid desktop discovery reply');
  validateMatchId(value.matchId);
  validateRelationship(value.relationship);
}

function validateRelationship(value: DesktopRelationshipPublicV1): void {
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== 'channelKey,relationshipId,relationshipKey'
    || !/^rel_[A-Za-z0-9_-]{43}$/.test(value.relationshipId)
    || decodeBase64(value.relationshipKey).length !== 32 || decodeBase64(value.channelKey).length !== 32) {
    throw new Error('Invalid desktop relationship');
  }
}

function validateMatchId(value: string): void {
  if (typeof value !== 'string' || !/^match_[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('Invalid desktop match ID');
}

function validateChannel(channel: ClientHeldChannelRecord): void {
  if (!channel || typeof channel !== 'object' || Object.keys(channel).filter(key => key !== 'replyRequestId' && key !== 'completedIntroduction').sort().join(',')
    !== 'active,channelId,createdAt,localPublicationId,matchId,partnerIndex,partnerPublicationId,replyIndex,replyPayload,replySent,similarity') {
    throw new Error('Invalid client-held channel');
  }
  validateMatchId(channel.matchId);
  if (channel.completedIntroduction) validateCompletedIntroduction(channel);
  if (!/^chn_[A-Za-z0-9_-]{43}$/.test(channel.channelId)
    || !verifyLeasedIndexV1(channel.partnerIndex)
    || (channel.replyIndex !== null && !verifyLeasedIndexV1(channel.replyIndex))
    || (channel.replyPayload !== null && parseDesktopPayload(channel.replyPayload).kind !== CLIENT_HELD_DESKTOP_REPLY_KIND)
    || (channel.replyPayload === null) !== (channel.replyIndex === null)
    || channel.replyRequestId !== undefined && channel.replyRequestId !== null && (!channel.replyPayload || !/^oreq_[A-Za-z0-9_-]{43}$/.test(channel.replyRequestId))
    || typeof channel.replySent !== 'boolean' || typeof channel.active !== 'boolean'
    || !Number.isSafeInteger(channel.createdAt) || !Number.isFinite(channel.similarity)) throw new Error('Invalid client-held channel');
}

/** The existing partner index freezes the original recipient; replyIndex is our own signed index. */
export function desktopReplyIntent(channel: ClientHeldChannelRecord) {
  if (!channel.replyPayload || !channel.replyIndex) throw new Error('Pending reply intent is unavailable');
  const payload = parseDesktopPayload(channel.replyPayload);
  if (payload.kind !== CLIENT_HELD_DESKTOP_REPLY_KIND || payload.matchId !== channel.matchId
    || channel.partnerIndex.publicationId !== channel.partnerPublicationId
    || channel.replyIndex.publicationId !== channel.localPublicationId
    || !verifyLeasedIndexV1(channel.partnerIndex) || !verifyLeasedIndexV1(channel.replyIndex)
    || serializeLeasedIndexOperationV1(payload.responderIndex) !== serializeLeasedIndexOperationV1(channel.replyIndex)) {
    throw new Error('Invalid original signed reply intent');
  }
  return { index: channel.partnerIndex, payload: channel.replyPayload, matchId: channel.matchId,
    expiresAt: Math.min(channel.partnerIndex.expiresAt, channel.replyIndex.expiresAt) };
}

export function assertDesktopReplyIdentity(channel: ClientHeldChannelRecord, request: ClientHeldOfflineRequestIdentity): void {
  const intent = desktopReplyIntent(channel);
  if (!request.index || serializeLeasedIndexOperationV1(request.index) !== serializeLeasedIndexOperationV1(intent.index)
    || request.requestId !== null && (request.generationIds?.length !== 1 || request.generationIds[0] !== createLeasedIndexGenerationIdV1(intent.index))
    || request.payload !== intent.payload || request.replyCapability !== desktopReplyCapability(intent.matchId)
    || request.expiresAt !== Math.min(intent.expiresAt, request.createdAt + 7 * 24 * 60 * 60 * 1000)
    || channel.replyRequestId && request.requestId !== channel.replyRequestId) {
    throw new Error('Retained reply has a different signed target, expiry, or outbox identity');
  }
}

export function desktopReplyReplayGuard(state: ClientHeldSessionState) {
  return (request: ClientHeldOfflineRequestIdentity, retained: readonly ClientHeldOfflineRequestIdentity[]): { consentChannelId: string; freezeOriginalGeneration?: true; completedIntroduction?: true } | void => {
    let raw: unknown;
    try { raw = JSON.parse(request.payload); } catch { return; }
    if (!raw || typeof raw !== 'object' || !('kind' in raw)) return;
    if (raw.kind === CLIENT_HELD_DESKTOP_REQUEST_KIND) {
      const payload = parseDesktopPayload(request.payload);
      const channel = state.channelByMatch(payload.matchId);
      if (!channel?.completedIntroduction) return;
      validateCompletedIntroduction(channel);
      const matching = retained.filter(entry => { try { return parseDesktopPayload(entry.payload).matchId === payload.matchId; } catch { return false; } });
      if (matching.length !== 1 || immutableIntroduction(request) !== immutableIntroduction(channel.completedIntroduction.request)
        || immutableIntroduction(matching[0]) !== immutableIntroduction(request)) throw new Error('Completed introduction outbox identity changed');
      if (!channel.active) throw new Error('Introduction channel consent is inactive');
      return { consentChannelId: channel.channelId, completedIntroduction: true };
    }
    if (raw.kind !== CLIENT_HELD_DESKTOP_REPLY_KIND) return;
    const payload = parseDesktopPayload(request.payload);
    const matching = retained.filter(entry => { try { return parseDesktopPayload(entry.payload).matchId === payload.matchId; } catch { return false; } });
    if (matching.length > 1 || request.requestId === null && matching.length > 0) throw new Error('Ambiguous or already-created reply outbox identity');
    const channel = state.channelByMatch(payload.matchId);
    if (!channel || !channel.active) throw new Error('Reply channel consent is inactive');
    assertDesktopReplyIdentity(channel, request);
    if (Date.now() < request.createdAt || Date.now() >= request.expiresAt) throw new Error('Original signed reply intent has expired');
    return { consentChannelId: channel.channelId, freezeOriginalGeneration: true };
  };
}


// Generations may be reconciled after reply acceptance; the original request is immutable.
function immutableIntroduction(request: ClientHeldOfflineRequestIdentity): string {
  return JSON.stringify([request.requestId, request.index && serializeLeasedIndexOperationV1(request.index),
    request.payload, request.replyCapability, request.createdAt, request.expiresAt]);
}

function validateCompletedIntroduction(channel: ClientHeldChannelRecord): void {
  const evidence = channel.completedIntroduction!;
  const original = evidence.request;
  const introduction = parseDesktopPayload(original.payload);
  const reply = parseDesktopPayload(evidence.reply.payload);
  if (!original.requestId || !/^oreq_[A-Za-z0-9_-]{43}$/.test(original.requestId)
    || !original.index || !verifyLeasedIndexV1(original.index)
    || !verifyOfflineDiscoveryRequestV1(evidence.reply)
    || introduction.kind !== CLIENT_HELD_DESKTOP_REQUEST_KIND || reply.kind !== CLIENT_HELD_DESKTOP_REPLY_KIND
    || channel.replyPayload !== null || channel.replyIndex !== null
    || introduction.matchId !== channel.matchId || reply.matchId !== channel.matchId
    || introduction.requesterIndex.publicationId !== channel.localPublicationId
    || original.index.publicationId !== channel.partnerPublicationId
    || reply.responderIndex.publicationId !== channel.partnerPublicationId
    || serializeLeasedIndexOperationV1(reply.responderIndex) !== serializeLeasedIndexOperationV1(channel.partnerIndex)
    || evidence.reply.publicationId !== channel.localPublicationId
    || evidence.reply.clientLeaseId !== introduction.requesterIndex.clientLeaseId
    || original.replyCapability !== desktopReplyCapability(channel.matchId)
    || evidence.reply.replyCapability !== desktopReplyCapability(channel.matchId)
    || !Number.isSafeInteger(original.createdAt) || !Number.isSafeInteger(original.expiresAt)
    || original.expiresAt !== Math.min(original.index.expiresAt, original.createdAt + 7 * 24 * 60 * 60 * 1000)
    || channel.channelId !== createPairwiseChannelId(channel.matchId, introduction.relationship.relationshipId, reply.relationship.relationshipId)) {
    throw new Error('Invalid completed desktop introduction evidence');
  }
}

/** Unknown/legacy or ambiguous retained requests keep the normal maintenance path. */
export function completedDesktopIntroduction(
  pending: ClientHeldPendingRelationship,
  reply: OfflineDiscoveryRequestV1,
  retained: readonly ClientHeldOfflineRequestIdentity[],
): ClientHeldChannelRecord['completedIntroduction'] {
  const matching = retained.filter(entry => { try { return parseDesktopPayload(entry.payload).matchId === pending.matchId; } catch { return false; } });
  if (matching.length !== 1) return;
  const request = matching[0];
  const payload = parseDesktopPayload(request.payload);
  if (payload.kind !== CLIENT_HELD_DESKTOP_REQUEST_KIND || !request.index
    || serializeLeasedIndexOperationV1(request.index) !== serializeLeasedIndexOperationV1(pending.partnerIndex)
    || JSON.stringify(payload.relationship) !== JSON.stringify(publicRelationship(pending.localRelationshipKeys))) return;
  const evidence = { request: structuredClone(request), reply: structuredClone(reply) };
  try {
    const response = parseDesktopPayload(reply.payload);
    if (response.kind !== CLIENT_HELD_DESKTOP_REPLY_KIND) return;
    validateCompletedIntroduction({ matchId: pending.matchId,
      channelId: createPairwiseChannelId(pending.matchId, pending.localRelationshipKeys.relationshipId, response.relationship.relationshipId),
      localPublicationId: pending.localPublicationId, partnerPublicationId: pending.partnerPublicationId,
      partnerIndex: response.responderIndex, similarity: pending.similarity, replyPayload: null, replyIndex: null,
      replySent: true, active: true, createdAt: pending.createdAt, completedIntroduction: evidence });
  } catch { return; }
  return evidence;
}

/**
 * Browser-side API client for the Resonance web UI.
 * Talks to the local HTTP server.
 *
 * In dev mode (Vite on :5173), API is on localhost:3000.
 * In production (Tauri WebView), API is same-origin.
 */
function resolveApiBase(): string {
  // Tauri production: tauri://localhost or https://tauri.localhost — API is on localhost:3000
  const origin = window.location.origin;
  if (origin.startsWith('tauri://') || origin.startsWith('https://tauri.')) {
    return 'http://localhost:3000';
  }
  // Vite dev server (port 5173) — API is on localhost:3000
  if (window.location.port === '5173') {
    return 'http://localhost:3000';
  }
  // Same-origin (e.g., served by backend directly)
  return '';
}

const API_BASE = resolveApiBase();

// ============================================================================
// Types
// ============================================================================

export interface StatusResponse {
  initialized: boolean;
  unlocked: boolean;
  did: string | null;
  relayConnected: boolean;
  relayActivity: 'not-checked' | 'succeeded' | 'failed';
  relayMode: boolean;
  privateDeliveryAvailable: boolean;
  savedRequestsAvailable: boolean;
  automaticMailboxes: boolean;
  items: number;
  matches: number;
}

export interface PublicationDelivery {
  id: string; state: 'held' | 'sending' | 'delivered' | 'cancelled' | 'expired' | 'outcome-unknown';
  expiresAt: number; mayHaveBeenSent: boolean;
}

export interface Item {
  propagationPending?: boolean;
  delivery?: PublicationDelivery;
  id: string;
  type: 'need' | 'offer';
  rawText: string;
  privacyLevel: 'low' | 'medium' | 'high';
  epsilon: number;
  status: string;
  createdAt: string;
}

export interface Match {
  id: string;
  itemId: string;
  partnerDID: string;
  similarity: number;
  protocolVersion?: 1 | 2;
  clientHeld?: boolean;
}

export interface Channel {
  id: string;
  matchId: string;
  partnerDID: string;
  state: 'pending' | 'open' | 'accepted' | 'rejected' | 'closed';
  similarity?: number;
  createdAt?: string;
  protocolVersion?: 1 | 2;
  clientHeld?: boolean;
  messages?: Array<{
    type: 'disclosure' | 'system';
    text: string;
    level?: string;
    from: 'me' | 'partner';
    time: string;
  }>;
}

export interface ContentRequest {
  requestId: string;
  channelId: string;
  direction: 'inbound' | 'outbound';
  state: string;
  publicationId: string;
  createdAt: number;
  expiresAt: number;
  responseReceived: boolean;
  grantId: string | null;
  grantState: string | null;
  receivedText?: string;
}

export interface SearchResult {
  publicationId: string;
  similarity: number;
  itemType: string;
}

export interface PublishResult {
  id: string;
  status: string;
  dims: number;
}

export interface RelayStatus {
  enabled: boolean;
  running: boolean;
  /** Initial admission readiness, not a current replica or quorum count. */
  admissionReady: boolean | null;
  port: number | null;
  contacts: string[];
  controls: RelayOwnerControls;
  storageCommitmentFloorBytes?: number;
  stats: {
    history?: import('@resonance/relay').RelayHistoryHealth | null;
    relay_id?: string;
    connected_relays?: number;
    inbound_authenticated_relays?: number;
    outbound_authenticated_relays?: number;
    connected_query_peers?: number;
    peer_confirmed_direct_endpoints?: number;
    active_publications?: number;
    placement_intents?: number;
    minimum_confirmed_placements?: number;
    publication_storage_reserved_bytes?: number;
    publication_storage_quota_bytes?: number;
    transport_ingress_bytes?: number;
    transport_egress_bytes?: number;
    lan_ingress_bytes?: number;
    lan_egress_bytes?: number;
    process_cpu_milliseconds?: number;
    data_file_bytes?: number;
    mailbox_storage_reserved_bytes?: number;
    journal_bytes?: number;
    publication_commitment_floor_bytes?: number;
    mailbox_commitment_floor_bytes?: number;
    journal_commitment_floor_bytes?: number;
  } | null;
}

export interface RelayOwnerControls {
  publicationStorageMiB?: number;
  newWorkIngressMiBPerHour?: number;
  totalBandwidthMiBPerHour?: number;
  cpuMillisecondsPerMinute?: number;
  activeHours?: string;
  onlyWhenCharging?: boolean;
}

export interface AppEvent {
  type: 'match' | 'channel_ready' | 'confirm_result' | 'disclosure' | 'accept' | 'reject' | 'close';
  [key: string]: unknown;
}

// ============================================================================
// Auth token (set after unlock, sent with every authenticated request)
// ============================================================================

let _authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  _authToken = token;
}

// ============================================================================
// Helpers
// ============================================================================

async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T & { error?: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (_authToken) {
    headers['Authorization'] = `Bearer ${_authToken}`;
  }
  const opts: RequestInit = { method, headers };
  if (body !== undefined) {
    opts.body = JSON.stringify(body);
  }
  try {
    const res = await fetch(API_BASE + path, opts);
    return await res.json();
  } catch (err) {
    return { error: (err as Error).message } as T & { error: string };
  }
}

// ============================================================================
// Session
// ============================================================================

export async function getStatus(): Promise<StatusResponse & { error?: string }> {
  return api<StatusResponse>('GET', '/api/status');
}

export async function initIdentity(password: string): Promise<{ did: string; error?: string }> {
  return api('POST', '/api/init', { password });
}

export async function unlock(password: string): Promise<{ did: string; token?: string; error?: string }> {
  return api('POST', '/api/unlock', { password });
}

export async function lock(): Promise<{ locked: boolean; error?: string }> {
  return api('POST', '/api/lock');
}

// ============================================================================
// Items
// ============================================================================

export async function getItems(): Promise<Item[]> {
  const data = await api<Item[]>('GET', '/api/items');
  if ((data as any).error || !Array.isArray(data)) return [];
  return data;
}

export async function publishItem(
  text: string,
  type: 'need' | 'offer',
  privacy: 'low' | 'medium' | 'high',
  delivery: 'send' | 'hold' = 'send',
): Promise<PublishResult & { error?: string }> {
  return api('POST', '/api/items', { text, type, privacy, delivery });
}

export async function outboxAction(id: string, action: 'release' | 'cancel' | 'remove'): Promise<{ error?: string }> {
  return api('POST', `/api/outbox/${id}/${action}`);
}

export async function withdrawItem(id: string): Promise<{ withdrawn: boolean; error?: string }> {
  return api('DELETE', `/api/items/${id}`);
}

// ============================================================================
// Matches
// ============================================================================

export async function getMatches(): Promise<Match[]> {
  const data = await api<Match[]>('GET', '/api/matches');
  if ((data as any).error || !Array.isArray(data)) return [];
  return data;
}

// ============================================================================
// Search
// ============================================================================

export async function search(
  text: string,
  type: 'need' | 'offer',
  delivery: 'send' | 'hold' = 'send',
  localRefinement?: boolean,
): Promise<{ results?: SearchResult[]; saved?: string; refinement?: { handle: string; expiresAt: number }; error?: string }> {
  return api('POST', '/api/search', { text, type, delivery, localRefinement });
}

export async function refineSearch(handle: string, clarification: string): Promise<{
  publicationIds?: string[]; remoteFreshness?: 'unknown'; requiresAuthorizedCheck?: true; error?: string;
}> {
  return api('POST', '/api/search/refine', { handle, clarification });
}

export async function cancelSearchRefinement(handle: string): Promise<{ cancelled?: true; error?: string }> {
  return api('POST', '/api/search/refine/cancel', { handle });
}

// ============================================================================
// Channels
// ============================================================================

export async function getChannels(): Promise<Channel[]> {
  const data = await api<Channel[]>('GET', '/api/channels');
  if ((data as any).error || !Array.isArray(data)) return [];
  return data;
}

export async function initiateChannel(matchId: string): Promise<{ channelId: string; error?: string }> {
  return api('POST', '/api/channels', { matchId });
}

export async function requestOfflineDiscovery(
  sourcePublicationId: string,
  targetPublicationId: string,
): Promise<{ requestId?: string; matchId?: string; error?: string }> {
  return api('POST', '/api/client-held/requests', { sourcePublicationId, targetPublicationId });
}

export async function getContentRequests(): Promise<ContentRequest[]> {
  const data = await api<ContentRequest[]>('GET', '/api/content-requests');
  if ((data as any).error || !Array.isArray(data)) return [];
  return data;
}

export async function requestContent(channelId: string): Promise<{ requestId?: string; error?: string }> {
  return api('POST', '/api/content-requests', { channelId });
}

export async function grantContent(requestId: string): Promise<{ status?: string; grantId?: string; error?: string }> {
  return api('POST', `/api/content-requests/${requestId}/grant`, {});
}

export async function denyContent(requestId: string): Promise<{ denied?: boolean; error?: string }> {
  return api('POST', `/api/content-requests/${requestId}/deny`, {});
}

export async function getChannel(channelId: string): Promise<Channel & { error?: string }> {
  return api<Channel>('GET', `/api/channels/${channelId}`);
}

export async function sendDisclosure(
  channelId: string,
  text: string,
  level: string,
): Promise<{ sent: boolean; error?: string }> {
  return api('POST', `/api/channels/${channelId}/disclose`, { text, level });
}

export async function acceptChannel(
  channelId: string,
  message?: string,
): Promise<{ accepted: boolean; error?: string }> {
  return api('POST', `/api/channels/${channelId}/accept`, { message });
}

export async function rejectChannel(
  channelId: string,
  reason?: string,
): Promise<{ rejected: boolean; error?: string }> {
  return api('POST', `/api/channels/${channelId}/reject`, { reason });
}

export async function closeChannel(channelId: string): Promise<{ closed: boolean; error?: string }> {
  return api('DELETE', `/api/channels/${channelId}`);
}

// ============================================================================
// Relay
// ============================================================================

export async function getRelayStatus(): Promise<RelayStatus & { error?: string }> {
  return api<RelayStatus>('GET', '/api/relay/status');
}

export async function startRelay(
  contacts: string[], controls: RelayOwnerControls, port?: number,
): Promise<{ port: number; error?: string }> {
  return api('POST', '/api/relay/start', { contacts, controls, ...(port ? { port } : {}) });
}

export async function stopRelay(): Promise<{ stopped: boolean; error?: string }> {
  return api('POST', '/api/relay/stop');
}

// ============================================================================
// WebSocket Events
// ============================================================================

export function connectEvents(
  token: string,
  onEvent: (event: AppEvent) => void,
  onClose?: () => void,
): WebSocket {
  // WebSocket must connect to the API server, not the Vite/Tauri origin
  const wsBase = API_BASE ? API_BASE.replace(/^http/, 'ws') : `ws://${window.location.host}`;
  const ws = new WebSocket(`${wsBase}/api/events?token=${token}`);

  ws.onmessage = (e) => {
    try {
      const event = JSON.parse(e.data) as AppEvent;
      onEvent(event);
    } catch {
      // Ignore malformed events
    }
  };

  ws.onclose = () => {
    onClose?.();
  };

  ws.onerror = () => {
    // Will trigger onclose
  };

  return ws;
}

export interface HeldPrivateRequest {
  id: string; kind: 'search' | 'publication-mailbox' | 'relationship-mailbox'; label: string;
  state: 'held' | 'sending' | 'completed' | 'cancelled' | 'expired' | 'outcome-unknown';
  heldAt: number; expiresAt: number; attempts: number; mayHaveBeenSent: boolean;
  result: { kind: 'search'; results: SearchResult[] } | { kind: 'mailbox'; matchesAdded: number; messagesProcessed: number; channelOperationsProcessed: number; channelsActivated: number } | null;
}
export interface PrivateRequestList {
  automaticMailboxes: boolean; requests: HeldPrivateRequest[];
  mailboxes: Array<{ kind: 'publication-mailbox' | 'relationship-mailbox'; id: string; label: string }>;
}
export function getPrivateRequests() { return api<PrivateRequestList>('GET', '/api/private-requests'); }
export function privateRequestAction(id: string, action: 'release' | 'cancel' | 'remove') {
  return api<{ result?: NonNullable<HeldPrivateRequest['result']> }>('POST', `/api/private-requests/${id}/${action}`);
}
export function holdMailboxCheck(kind: 'publication-mailbox' | 'relationship-mailbox', id: string) {
  return api('POST', '/api/private-requests/hold-mailbox', { kind, id });
}
export function setAutomaticMailboxChecks(automatic: boolean) { return api('POST', '/api/private-requests/mailbox-mode', { automatic }); }

export interface AdmissionWalletStatus {
  configured: boolean; scope?: { issuer: string; community: string; epoch: string };
  keyFingerprint?: string; relayUrls?: string[];
  available: number; reserved: number; total: number; capacity: number; availableCapacity: number;
  archivedTotal?: number; nextCursor?: string;
  archived: Array<{ scope: { issuer: string; community: string; epoch: string }; keyFingerprint: string; available: number; reserved: number; permanentlyRetired: boolean; canRetire: boolean; tokensRemoved?: number; reservationsRemoved?: number }>;
  pendingIssuance?: { batchId: string; requests: string[] };
  freshness?: { required: true; installedRevision: number; observedRevision: number; conflicted: boolean };
  policy?: { currentKeys: number; archivedKeys: number; revision: number; authorityFingerprint: string; expiresAt: number; issueUntil: number; spendUntil: number; retryUntil: number };
}
export function getAdmissionWallet(cursor?: string) { return api<AdmissionWalletStatus>('GET', '/api/admission-wallet' + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '')); }
export function configureAdmissionWallet(profile: { version: 1; scope: NonNullable<AdmissionWalletStatus['scope']>; issuerPublicKey: string; relayUrls: string[] }) {
  return api('POST', '/api/admission-wallet/configure', profile);
}
export function importAdmissionTokens(tokens: string[]) { return api<{ imported: number }>('POST', '/api/admission-wallet/import', { tokens }); }

export function requestAdmissionTokens(count: number) { return api('POST', '/api/admission-wallet/request', { count }); }
export function completeAdmissionIssuance(response: unknown) { return api<{ imported: number }>('POST', '/api/admission-wallet/complete', response); }
export function cancelAdmissionIssuance() { return api('POST', '/api/admission-wallet/cancel'); }

export function installAdmissionPolicy(policy: unknown, authority: string, observers?: unknown) { return api('POST', '/api/admission-wallet/policy', { policy, authority, observers }); }
export function updateAdmissionPolicy() { return api<{ updated: boolean; revision: number; remaining: number }>('POST', '/api/admission-wallet/update', {}); }

export interface AdmissionWalletRetirementPlan {
  kind: 'admission-wallet-retirement'; issuerKey: string; scope: NonNullable<AdmissionWalletStatus['scope']>;
  authorityFingerprint: string; policyRevision: number; policyDigest: string; retryUntil: number;
  tokensRemoved: number; unusedTokensRemoved: number; reservationsRemoved: number; denialMarkersRetained: number;
  approvalDigest: string;
}
export function planAdmissionWalletRetirement(keyFingerprint: string) {
  return api<AdmissionWalletRetirementPlan>('POST', '/api/admission-wallet/retirement-plan', { keyFingerprint });
}
export function retireAdmissionWallet(keyFingerprint: string, approvalDigest: string) {
  return api<AdmissionWalletRetirementPlan>('POST', '/api/admission-wallet/retire', { keyFingerprint, approvalDigest });
}

export interface RelayMaintenanceStatus { active: boolean; createdAt: number | null }
export function getRelayMaintenance() { return api<RelayMaintenanceStatus>('GET', '/api/relay/maintenance'); }
export function beginRelayMaintenance() { return api<RelayMaintenanceStatus>('POST', '/api/relay/maintenance'); }
export function finishRelayMaintenance() { return api<RelayMaintenanceStatus>('DELETE', '/api/relay/maintenance'); }

export interface RelayHistoryActivationInput {
  historyConfigFile: string; enrollmentFile: string; policyFile: string; storageKeyFile: string;
  authorityFile: string; historyDirectory: string; linksFile: string; operatorTransportFile: string;
}
export type { AdmissionHistoryActivationReview } from '@resonance/relay';
export function getRelayHistoryActivationInput() { return api<{ input: RelayHistoryActivationInput | null }>('GET', '/api/relay/history/activation'); }
export function reviewRelayHistoryActivation(input: RelayHistoryActivationInput) {
  return api<import('@resonance/relay').AdmissionHistoryActivationReview>('POST', '/api/relay/history/activation/review', { input });
}
export function applyRelayHistoryActivation(input: RelayHistoryActivationInput, approvalDigest: string) {
  return api<{ result: string; readiness: string; maintenanceActive: boolean }>('POST', '/api/relay/history/activation/apply', { input, approvalDigest });
}
export function cancelRelayHistoryOperation() { return api<{ active: boolean }>('POST', '/api/relay/history/cancel'); }

export interface RelayHistoryCollectionInput { configurationFile: string }
export interface RelayPolicyObserverInput { configurationFile: string; linksFile: string }
export type { RelayPolicyObserverRecoveryInput, RelayPolicyObserverRecoveryAction, RelayPolicyObserverRecoveryResult } from './policy-observer-recovery.types';
export function getRelayPolicyObserverRecoveryInput() {
  return api<{ input: import('./policy-observer-recovery.types').RelayPolicyObserverRecoveryInput | null }>('GET', '/api/relay/history/policy-observer/recovery');
}
export function runRelayPolicyObserverRecovery(action: import('./policy-observer-recovery.types').RelayPolicyObserverRecoveryAction,
  input: import('./policy-observer-recovery.types').RelayPolicyObserverRecoveryInput, approvalDigest?: string) {
  return api<{ input: import('./policy-observer-recovery.types').RelayPolicyObserverRecoveryInput; result: import('./policy-observer-recovery.types').RelayPolicyObserverRecoveryResult }>(
    'POST', '/api/relay/history/policy-observer/recovery', { action, input, ...(['start', 'restore', 'resume', 'export'].includes(action) ? { approvalDigest } : {}) });
}
export type { RelayPolicyObserverSetupInput, RelayPolicyObserverSetupResult } from './policy-observer-setup.types';
export function getRelayPolicyObserverSetupInput() {
  return api<{ input: import('./policy-observer-setup.types').RelayPolicyObserverSetupInput | null }>('GET', '/api/relay/history/policy-observer/setup');
}
export function runRelayPolicyObserverSetup(action: 'review' | 'apply', input: import('./policy-observer-setup.types').RelayPolicyObserverSetupInput, approvalDigest?: string) {
  return api<{ input: import('./policy-observer-setup.types').RelayPolicyObserverSetupInput; result: import('./policy-observer-setup.types').RelayPolicyObserverSetupResult }>(
    'POST', '/api/relay/history/policy-observer/setup', { action, input, ...(action === 'apply' ? { approvalDigest } : {}) });
}
export interface RelayPolicyObserverReview {
  replacement: { kind: 'policy-observer-generation-replacement'; workspaceDirectory: string; previousDirectory: string; previousRootId: string; rootId: string; generation: number } | null;
  kind: 'policy-observer-activation'; configurationFile: string; contextId: string; genesisId: string; rootId: string; directory: string;
  owner: string; authority: string; generation: number; head: { revision: number; digest: string; transition: string };
  pending: boolean; blocked: boolean; fenced: boolean; members: Array<{ publicKey: string; endpoint: string }>;
  policyCurrent: boolean; policyExpiresAt: number;
  routing: Array<{ publicKey: string; relayId: string; viaRelayId?: string }> | null;
  readiness: 'unverified'; startsService: false; approvalDigest: string;
}
export function getRelayPolicyObserverInput() { return api<{ input: RelayPolicyObserverInput | null }>('GET', '/api/relay/history/policy-observer'); }
export function reviewRelayPolicyObserver(input: RelayPolicyObserverInput) { return api<RelayPolicyObserverReview>('POST', '/api/relay/history/policy-observer/review', { input }); }
export function applyRelayPolicyObserver(input: RelayPolicyObserverInput, approvalDigest: string) {
  return api<{ result: string; readiness: 'unverified'; startsService: false }>('POST', '/api/relay/history/policy-observer/apply', { input, approvalDigest });
}
export interface RelayHistoryCollectionReview {
  kind: 'history-collection-activation'; configurationFile: string;
  histories: Array<{ contextId: string; genesisId: string; member: string; directory: string }>;
  controllers: Array<{ relayId: string; endpoint: string }>;
  health: { histories: number; generations: number; retainedBlocks: number; reservedBytes: number; maximumGenerations: number };
  readiness: 'unverified'; startsService: false; approvalDigest: string;
}
export function getRelayHistoryCollectionInput() { return api<{ input: RelayHistoryCollectionInput | null }>('GET', '/api/relay/history/collection'); }
export function reviewRelayHistoryCollection(input: RelayHistoryCollectionInput) { return api<RelayHistoryCollectionReview>('POST', '/api/relay/history/collection/review', { input }); }
export function applyRelayHistoryCollection(input: RelayHistoryCollectionInput, approvalDigest: string) {
  return api<{ result: string; readiness: 'unverified'; startsService: false }>('POST', '/api/relay/history/collection/apply', { input, approvalDigest });
}

export interface RelayVolunteerActivationInput {
  enrollmentFile: string; signingKeyFile: string; storageKeyFile: string; directory: string; controllersFile: string; output: string;
  generationMiB: number; blocksPerGeneration: number; maximumGenerations: number;
}
export interface RelayVolunteerActivationReview {
  kind: 'history-volunteer-activation'; contextId: string; genesisId: string; member: string; directory: string; output: string; owner: string; authority: string;
  controllers: Array<{ relayId: string; endpoint: string }>; health: { generations: number; retainedBlocks: number; reservedBytes: number;
    maximumGenerationBytes: number; maximumGenerationBlocks: number; maximumGenerations: number };
  readiness: 'unverified'; startsService: false; approvalDigest: string;
}
export function getRelayVolunteerActivationInput() { return api<{ input: RelayVolunteerActivationInput | null }>('GET', '/api/relay/history/volunteer-activation'); }
export function reviewRelayVolunteerActivation(input: RelayVolunteerActivationInput) {
  return api<RelayVolunteerActivationReview>('POST', '/api/relay/history/volunteer-activation/review', { input });
}
export function applyRelayVolunteerActivation(input: RelayVolunteerActivationInput, approvalDigest: string) {
  return api<{ result: string; readiness: 'unverified'; startsService: false }>('POST', '/api/relay/history/volunteer-activation/apply', { input, approvalDigest });
}

export type { RelayHistorySetupInput, RelayHistorySetupResult } from './history-setup.types';
export function getRelayHistorySetupInput() {
  return api<{ input: import('./history-setup.types').RelayHistorySetupInput | null }>('GET', '/api/relay/history/setup');
}
export function runRelayHistorySetup(action: 'review' | 'apply', input: import('./history-setup.types').RelayHistorySetupInput, approvalDigest?: string) {
  return api<{ input: import('./history-setup.types').RelayHistorySetupInput; result: import('./history-setup.types').RelayHistorySetupResult }>(
    'POST', '/api/relay/history/setup', { action, input, ...(approvalDigest === undefined ? {} : { approvalDigest }) });
}

export type { RelayHistoryRecoveryInput, RelayHistoryRecoveryAction, RelayHistoryRecoveryResult } from './history-recovery.types';
export function getRelayHistoryRecoveryInput() {
  return api<{ input: import('./history-recovery.types').RelayHistoryRecoveryInput | null }>('GET', '/api/relay/history/recovery');
}
export function runRelayHistoryRecovery(action: import('./history-recovery.types').RelayHistoryRecoveryAction,
  input: import('./history-recovery.types').RelayHistoryRecoveryInput, approvalDigest?: string) {
  return api<import('./history-recovery.types').RelayHistoryRecoveryResult>('POST', '/api/relay/history/recovery',
    { action, input, ...(approvalDigest === undefined ? {} : { approvalDigest }) });
}

export interface RelayStorageInventory {
  kind: 'storage-inventory'; selectedDirectories: number; selectedFiles: number; scannedRoots: number; directories: number; files: number;
  logicalBytes: number; allocatedBytes: number | null; startedAt: number; completedAt: number; atomicSnapshot: false; enforcesQuota: false;
}
export function measureRelayStorage() { return api<RelayStorageInventory>('POST', '/api/relay/history/storage', {}); }

export type { RelayStorageStatus, RelayStorageOperation, RelayStorageReview } from './relay-storage.types';
export function getRelayStorage() { return api<import('./relay-storage.types').RelayStorageStatus>('GET', '/api/relay/storage'); }
export function reviewRelayStorage(operation: import('./relay-storage.types').RelayStorageOperation, input: unknown) {
  return api<import('./relay-storage.types').RelayStorageReview>('POST', `/api/relay/storage/${operation}/review`, input);
}
export function applyRelayStorage(operation: import('./relay-storage.types').RelayStorageOperation, approvalDigest: string) {
  return api<{ result: string; maintenanceActive: boolean }>('POST', `/api/relay/storage/${operation}/apply`, { approvalDigest });
}
export function cancelRelayStorage(operation: import('./relay-storage.types').RelayStorageOperation) {
  return api<{ active: boolean }>('POST', `/api/relay/storage/${operation}/cancel`, {});
}

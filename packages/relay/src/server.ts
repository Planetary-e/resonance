import { startBridgeVolunteer } from './bridge-volunteer.js';
import { BridgeGateway, bridgeAnnouncement, matchesBridgeAnnouncement, type BridgePolicy } from './bridge-gateway.js';
import { publicRelayTicket, createRelayReplicaHandoffResponseFrameV1, createRelayReplicaHandoffResponseV1, isRelayReplicaHandoffRequestActiveV1, parseRelayReplicaHandoffRequestFrameV1, serializeRelayReplicaHandoffResponseFrameV1, RELAY_REPLICA_HANDOFF_REQUEST_FRAME_TYPE, BRIDGE_GROUP, BRIDGE_UPLINK, BRIDGE_LIST, BRIDGE_CATALOG, bridgeOrigin, bridgeEndpoint } from '@resonance/core';
import { ReplicaPeerBackoff } from './replica-peer-backoff.js';
import { observeServerProtocol } from '@resonance/core';
/**
 * Relay server: WebSocket + HTTP admin API.
 * Accepts self-authenticating protocol v2 operations over short connections.
 */

import type { ClientHeldDiagnosticObserver } from '@resonance/core';
import { prepareDiagnosticWire } from '@resonance/core';
import { observeRelaySocket } from './client-held-diagnostic-socket.js';
import { ReplicaReceiptPolicy } from './replica-receipt-policy.js';
import { isRelayResponseLive, relayResponseDeadline, type RelayResponseDeadline } from './relay-response-deadline.js';
import { Buffer } from 'node:buffer';
import type { AdmissionWitness } from './admission-witness.js';
import { createHash, X509Certificate } from 'node:crypto';
import { createLeasedWriteObservationV1 } from '@resonance/core';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { isIP, type Socket } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { RelayTrafficMeter, relayDataFileBytes } from './relay-resource-meter.js';
import { PrivateReplayLog } from './private-replay-log.js';
import { ADMISSION_POLICY_QUERY_TYPE, ADMISSION_POLICY_QUERY_REPLY_TYPE, ADMISSION_POLICY_QUERY_MAX_BYTES,
  ADMISSION_POLICY_QUERY_REPLY_MAX_BYTES, type AdmissionPolicyQueryReply } from '@resonance/core/admission-policy-query';
import { ADMISSION_POLICY_EVIDENCE_TYPE, ADMISSION_POLICY_EVIDENCE_REPLY_TYPE, type AdmissionPolicyEvidenceReply, ADMISSION_POLICY_CHUNK_TYPE, ADMISSION_POLICY_CHUNK_REPLY_TYPE, ADMISSION_POLICY_CHUNK_REQUEST_MAX_BYTES,
  ADMISSION_POLICY_CHUNK_REPLY_MAX_BYTES, type AdmissionPolicyChunkReply } from '@resonance/core/admission-policy-transfer';
import { DirectReachabilityObservations } from './direct-reachability.js';
import {
  assertSecureRelayTransportEndpoint, relayTlsClientOptions, relayTlsOptions, requireHybridRelayTls,
  isPrivateRelayAddress,
  MessageTypes,
  MAILBOX_DEPOSIT_FRAME_TYPE,
  MAILBOX_REQUEST_FRAME_TYPE,
  MAILBOX_RESPONSE_MESSAGE_TYPE,
  MAX_FRESH_MAILBOX_ACK_IDS,
  MAX_RELAY_DISCOVERY_FRAME_BYTES,
  MAX_PRIVATE_REQUEST_LIFETIME_MS,
  MAX_PRIVATE_FRAME_BYTES,
  RELAY_PRIVATE_FORWARD_FRAME_TYPE,
  PrivateRequestReplayCacheV1,
  MAX_RELAY_REPLICA_INVENTORY_BATCH_RECEIPTS,
  PUBLICATION_OPERATION_FRAME_TYPE,
  RELAY_LINK_OPEN_FRAME_TYPE,
  RELAY_LINK_CHALLENGE_REQUEST_FRAME_TYPE,
  RELAY_REPLICA_INVENTORY_BATCH_REQUEST_FRAME_TYPE,
  RELAY_REPLICA_HANDOFF_RESPONSE_FRAME_TYPE,
  RELAY_REPLICA_INVENTORY_REQUEST_FRAME_TYPE,
  RELAY_REPLICA_RECONCILIATION_REQUEST_FRAME_TYPE,
  RELAY_REPLICA_PUT_FRAME_TYPE,
  RELATIONSHIP_MAILBOX_DEPOSIT_FRAME_TYPE,
  RELATIONSHIP_MAILBOX_REQUEST_FRAME_TYPE,
  RELAY_PEER_REQUEST_FRAME_TYPE,
  PRIVATE_DISCOVERY_REQUEST_TYPE,
  SEARCH_REQUEST_FRAME_TYPE,
  SEARCH_RESPONSE_MESSAGE_TYPE,
  RELAY_QUERY_REQUEST_FRAME_TYPE,
  RELAY_QUERY_RESPONSE_FRAME_TYPE,
  RELAY_MAILBOX_SYNC_REQUEST_FRAME_TYPE,
  RELAY_RELATIONSHIP_MAILBOX_SYNC_REQUEST_FRAME_TYPE,
  MAX_RELAY_MAILBOX_SYNC_EVENTS,
  MAX_RELAY_QUERY_HOPS,
  createAdmissionRequestBindingV2,
  createMatchOperationV2,
  createMatchNoticeMessage,
  createRelayLinkAcceptFrameV1,
  createRelayLinkAcceptV1,
  createRelayLinkChallengeV1,
  createRelayReplicaInventoryBatchResponseFrameV1,
  createRelayReplicaInventoryBatchResponseV1,
  createRelayReplicaInventoryResponseFrameV1,
  createRelayReplicaInventoryResponseV1,
  createRelayReplicaReconciliationResponseFrameV1,
  createRelayReplicaReconciliationResponseV1,
  createRelayReplicaReceiptFrameV1,
  createRelayReplicaReceiptV1,
  createRelayReplicaHandoffRequestFrameV1,
  createRelayReplicaHandoffRequestV1,
  decodeRelayReplicaHandoffResultV1,
  createRelayDescriptorV1,
  createRelayPeerResponseFrameV1,
  createRelayPeerResponseV1,
  createRelayContactHintV1,
  createPrivateDiscoveryResponseV1,
  createPrivateResponseV1,
  createRelayPrivateForwardV1,
  generateRelayTransportKeyV1,
  createSearchResponsePayloadV2,
  createRelayQueryRequestV1,
  createRelayQueryRequestFrameV1,
  createRelayQueryResponseV1,
  createRelayQueryResponseFrameV1,
  createRelayMailboxSyncResponseV1,
  createRelayRelationshipMailboxSyncResponseV1,
  decodeBase64,
  encryptMatchNotice,
  hammingSimilarity,
  isPublicationActive,
  isRelayLinkOpenActiveV1,
  isRelayReplicaInventoryBatchRequestActiveV1,
  isRelayReplicaInventoryRequestActiveV1,
  isRelayReplicaReconciliationReceiptV1,
  isRelayReplicaReconciliationRequestActiveV1,
  isRelayReplicaPutActiveV1,
  isRelayPeerRequestActiveV1,
  isRelayPrivateForwardActiveV1,
  isSearchRequestActiveV2,
  isRelayQueryRequestActiveV1,
  verifyRelayMailboxSyncRequestV1,
  verifyRelayRelationshipMailboxSyncRequestV1,
  parseMailboxDepositFrame,
  parseMailboxRequestFrame,
  parsePublicationOperationFrame,
  parseRelationshipMailboxDepositFrameV2,
  parseRelationshipMailboxRequestFrameV2,
  parseRelayLinkOpenFrameV1,
  parseRelayLinkChallengeRequestV1,
  parseRelayReplicaInventoryBatchRequestFrameV1,
  parseRelayReplicaInventoryRequestFrameV1,
  parseRelayReplicaReconciliationRequestFrameV1,
  parseRelayReplicaPutFrameV1,
  parseRelayReplicaHandoffResponseFrameV1,
  parseRelayPeerRequestFrameV1,
  parsePrivateDiscoveryRequestV1,
  parseRelayPrivateForwardV1,
  parsePrivateRequestLayerV1,
  parsePrivateResponseV1,
  parseSearchRequestFrameV2,
  parseRelayQueryRequestFrameV1,
  parseRelayQueryResponseFrameV1,
  parseRelayMailboxSyncRequestFrameV1,
  parseRelayRelationshipMailboxSyncRequestFrameV1,
  parseMessage,
  verifyMessage,
  verifyRelayReplicaHandoffResponseV1,
  createMessage as signEnvelope,
  serializeMessage,
  serializeRelayLinkAcceptFrameV1,
  serializeRelayReplicaInventoryBatchResponseFrameV1,
  serializeRelayReplicaInventoryResponseFrameV1,
  serializeRelayReplicaReconciliationResponseFrameV1,
  serializeRelayReplicaReceiptFrameV1,
  serializeRelayReplicaHandoffRequestFrameV1,
  serializeRelayPeerResponseFrameV1,
  serializeRelayPrivateForwardV1,
  serializePrivateResponseV1,
  serializeRelayQueryRequestFrameV1,
  serializeRelayQueryResponseFrameV1,
  serializeRelayMailboxSyncResponseFrameV1,
  serializeRelayRelationshipMailboxSyncResponseFrameV1,
  verifyMatchOperationAgainstPublicationsV2,
  verifyRelayQueryResponseV1,
  openPrivateEntryRequestV1,
  openPrivateDestinationRequestV1,
  type AckPayload,
  type AdmissionCapabilityV2,
  type MailboxResponsePayload,
  type MailboxDepositRequest,
  type MailboxRequest,
  type PublicationOperation,
  type RelayAdmissionActionV2,
  type RelationshipMailboxDepositV2,
  type RelationshipMailboxRequestV2,
  type RelayDescriptorV1,
  type RelayLinkChallengeV1,
  type RelayContactHintV1,
  type RelayTransportKeyMaterialV1,
  type PrivateRequestLayerV1,
  type RelayReachability,
  type RelayStorageCapacityV1,
  type RelayReplicaInventoryBatchRequestV1,
  type RelayReplicaInventoryRequestV1,
  type RelayReplicaInventoryRejectionReasonV1,
  type RelayReplicaReconciliationRequestV1,
  type RelayReplicaReconciliationResponseV1,
  type RelayReplicaReconciliationRejectionReasonV1,
  type RelayReplicaPutV1,
  type RelayReplicaReceiptV1,
  type RelayReplicaHandoffRequestV1,
  type RelayReplicaHandoffResponseV1,
  type RelayReplicaRejectionReasonV1,
  type RelayQueryRequestV1,
  type RelayQueryResponseV1,
  type RelayQueryStatusV1,
  type SearchRequestV2,
  type SearchResultV2,
  type RelayMailboxEventV1,
  type RelayMailboxSyncRequestV1,
  type RelayRelationshipMailboxEventV1,
  type RelayRelationshipMailboxSyncRequestV1,
} from '@resonance/core';
import {
  CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
  CLIENT_HELD_REPAIR_FRAME_TYPE,
  CONTENT_ACK_FRAME_TYPE,
  CONTENT_HANDOFF_FRAME_TYPE,
  CONTENT_HANDOFF_MAX_SENDER_BUDGET_MS, CONTENT_HANDOFF_CLOCK_SKEW_MS,
  CONTENT_HANDOFF_TRANSPORT_MARGIN_MS, CONTENT_HANDOFF_ADMISSION_WAIT_MS,
  MAX_CONTENT_HANDOFF_ADMISSIONS, verifyContentPollRequestV1, verifyAdmissionCapabilityV2,
  type ContentHandoffStatusV1,
  CONTENT_POLL_FRAME_TYPE,
  CONTENT_SEND_FRAME_TYPE,
  LEASED_INDEX_LOOKUP_FRAME_TYPE,
  LEASED_INDEX_OPERATION_FRAME_TYPE,
  LEASED_INDEX_SEARCH_FRAME_TYPE,
  OFFLINE_ACK_FRAME_TYPE,
  OFFLINE_ACK_FETCH_FRAME_TYPE,
  OFFLINE_DEPOSIT_FRAME_TYPE,
  OFFLINE_FETCH_FRAME_TYPE,
  OFFLINE_SYNC_FRAME_TYPE,
  createLeasedIndexGenerationIdV1,
  isLeasedIndexActiveV1,
  parseClientHeldFrameV1,
  parseContentChannelOperationV2,
  parseLeasedIndexOperationV1,
  parseOfflineDiscoveryAckV1,
  parseOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryDepositV1,
  type ClientHeldFrameV1,
  type ClientHeldResponsePayloadV1,
  type LeasedIndexOperationV1,
  type OfflineDiscoverySyncEventV1,
} from '@resonance/core';
import { join } from 'node:path';
import { LeasedIndexStore } from './leased-index-store.js';
import { MailboxGenerationStore } from './mailbox-generation-store.js';
import { MatchingEngine, type MatchNotification } from './matching-engine.js';
import { RateLimiter } from './rate-limiter.js';

type WithoutRequestId<T> = T extends unknown ? Omit<T, 'requestId'> : never;
import { log, diagnosticLogStatus } from './logger.js';
import { PublicationOperationStore, type PublicationApplyStatus } from './publication-store.js';
import { MailboxStore } from './mailbox-store.js';
import { MatchOperationStore } from './match-operation-store.js';
import { compactPublicationHistory } from './journal-compaction.js';
import { compactMailboxHistory } from './mailbox-journal-compaction.js';
import {
  compactMatchHistory,
  compactPlacementHistory,
  compactReconciliationHistory,
} from './evidence-journal-compaction.js';
import {
  RelayOperationLog,
  RelayJournalCapacityError, RelayJournalRecordSizeError,
  type RelayOperationLogEntry,
  type RelayReconciliationAdoptionLogEntry,
  type RelayPublicationOperationLogEntry,
  type RelayPublicationStorageAllocationLog,
} from './operation-log.js';
import { loadOrCreateRelayIdentity } from './relay-identity-store.js';
import {
  RelayDirectory,
  type RelayDescriptorObservation,
} from './relay-directory.js';
import {
  discoverRelayContactV1,
  RelayContactDiscoveryError,
  type RelayContactDiscoveryOptions,
  type RelayContactDiscoveryResult,
} from './relay-discovery-client.js';
import {
  RelayLinkManager,
  type RelayLinkManagerOptions,
  type RelayLinkManagerStatus,
} from './relay-link-client.js';
import {
  DEFAULT_DESIRED_REPLICA_COUNT,
  DEFAULT_MINIMUM_HEALTHY_REPLICA_COUNT,
  ReplicaInventoryScheduler,
  ReplicaPlacementTracker,
  ReplicaReconciliationScheduler,
  isPermanentReplicaRejection,
  placementMatchesOperation,
  type ReplicaPlacementIntentV1,
  type ReplicaReconciliationRequirementV1,
  type ReplicaPlacementStatus,
} from './replica-placement.js';
import { MobileWakes, type WakeSender } from './mobile-wake.js';
import { ReplicaHours } from './replica-hours.js';
import { prioritizeReplicaDiversity } from './replica-diversity.js';
import { ReverseReplicaRequests } from './reverse-replica-link.js';
import { HISTORY_LINK_FRAME_TYPE } from './history-relay-link.js';
import type { HistoryRelayRouter } from './history-relay-router.js';
import {
  FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
  ReplicaStorageLedger,
  publicationStorageAllocatableBytes,
  publicationStorageReservationBytes,
  type PublicationStorageAllocationPrincipal,
} from './replica-storage-ledger.js';
import type { AdmissionCapabilityVerifierV2 } from './admission.js';
import type { RelayHistoryHealth } from './history-health.js';
import { createPrivateEntryMix, type PrivateEntryMixOptions } from './private-entry-mix.js';

export interface RelayDiscoveryConfig {
  endpoints: string[];
  reachability: RelayReachability;
  supportedGroups: string[];
  storage: RelayStorageCapacityV1;
  /** Maximum independently verified remote descriptors retained in memory. */
  maxKnownRelays?: number;
  /** Descriptor lifetime; capped by the core protocol at 24 hours. */
  descriptorLifetimeMs?: number;
}

/** Opt-in local failure evidence. Peer close markers are observations, not authenticated causes. */
export interface PrivateForwardDiagnosticEvent {
  cause: 'timeout' | 'cancelled' | 'accounting' | 'send' | 'invalid-reply' | 'transport' | 'downstream-closed';
  stage: 'connect' | 'request';
  elapsedMs: number;
  peerClose?: 'forward-refused' | 'invalid-destination' | 'other';
  /** Evaluator-owned ephemeral socket label; present only with a semantic observer. */
  localSocketId?: string;
}

/** An actual local admission decision; no raw request, caller identity or peer text. */
export interface PrivateDestinationDiagnosticEvent {
  gate: 'private-forward-discovery';
  outcome: 'refused';
  cause: 'discovery-capacity' | 'binary-frame';
  retryAfterMs?: number;
  /** Evaluator-owned ephemeral socket label; present only with a semantic observer. */
  localSocketId?: string;
}

export interface RelayConfig {
  /** Enable only on endpoints whose clients understand dual signatures. */
  hybridResponses?: boolean;
  /** Optional relay DID to canonical base64 ML-DSA-65 public key pins. */
  replicaPqPins?: ReadonlyMap<string, string>;
  mobileWake?: WakeSender;
  bridgeSeeds?: string[];
  bridge?: BridgePolicy;
  port: number;
  host: string;
  /** PEM credentials for a direct HTTPS/WSS listener; omit behind a loopback TLS proxy. */
  tls?: { cert: string | Buffer; key: string | Buffer };
  /** Passphrase for the relay infrastructure identity's encrypted keystore. */
  identityPassphrase?: string;
  persistDir: string;
  persistIntervalMs: number;
  matchThreshold: number;
  matchK: number;
  matchExpiryMs: number;
  maxPublishesPerMin: number;
  maxSearchesPerMin: number;
  authWindowMs: number;
  /** Enables the exact operational /stats endpoint; null disables it. */
  adminApiKey: string | null;
  maxAuthAttemptsPerMin: number;
  maxPeerRequestsPerMin: number;
  maxReplicaRequestsPerMin: number;
  maxInboundRelayLinks: number;
  /** Total accepted TCP sockets, including incomplete HTTP/TLS openings. */
  maxInboundConnections: number;
  /** HTTP/TLS opening and first WebSocket request bounds; never extended by input. */
  inboundHandshakeTimeoutMs: number;
  relayLinkHeartbeatIntervalMs: number;
  relayLinkHeartbeatTimeoutMs: number;
  /** Desired number of configured, authenticated relay copies per publication. */
  desiredReplicaCount: number;
  /** Receipt-confirmed copy count required before a placement meets its quorum. */
  minimumHealthyReplicaCount: number;
  /** How often unfinished placements are retried over live configured links. */
  replicaRepairIntervalMs: number;
  /** Maximum age of a signed inventory answer before receipt-holders are checked again. */
  replicaInventoryIntervalMs: number;
  /** Offline grace period before a selected target may be replaced by a live spare. */
  replicaOfflineReplacementDelayMs: number;
  /** Maximum retained publication-state allocation this relay will accept. */
  publicationStorageQuotaBytes?: number;
  /** Maximum retained replica allocation attributed to any one relay identity. */
  maxReplicaStorageBytesPerRelay?: number;
  /** Retained encrypted envelopes and acknowledgement IDs this relay will hold. */
  maxMailboxStorageBytes?: number;
  /** Disk budget for the journal plus its temporary compaction copy. */
  maxJournalStorageBytes?: number;
  /** Omit to disable public relay discovery on this server. */
  relayDiscovery?: RelayDiscoveryConfig;
  /** Authenticated outbound relay links; requires relayDiscovery. */
  relayLinks?: Omit<RelayLinkManagerOptions, 'onEvent' | 'replicaReceiptPolicy'>;
  /** Caller-owned history router shared by inbound and outbound authenticated links. */
  historyLinks?: HistoryRelayRouter;
  /** Explicitly approved inbound-link identities eligible for replica placement. */
  inboundReplicaTargetIds?: string[];
  /** When set, every v2 operation must present an anonymous one-use capability. */
  admissionVerifier?: AdmissionCapabilityVerifierV2;
  /** Optional fixed-membership witness role; votes contain only request/token digests. */
  admissionWitness?: AdmissionWitness;
  /** Public policy metadata, accepted only inside a one-use private request. */
  policyQuery?: (value: unknown, signal: AbortSignal) => Promise<AdmissionPolicyQueryReply>;
  policyTransfer?: (value: unknown, signal: AbortSignal) => Promise<AdmissionPolicyChunkReply | AdmissionPolicyEvidenceReply>;
  /** Shared queue for experimental private forwards; false is an explicit unmixed mode. */
  privateEntryMix?: PrivateEntryMixOptions | false;
  /** One-shot ACK/poll experiment; disabled by default. */
  experimentalContentHandoff?: boolean;
  /** Independent shared queue for encrypted private replies; enabled by default. */
  privateReplyMix?: PrivateEntryMixOptions | false;
  /** Decline discretionary first admissions while retaining existing obligations. */
  acceptNewWork?: (ingressBytes: number) => boolean;
  /** Shared meter also used by the standalone owner's total-usage policy. */
  resourceMeter?: RelayTrafficMeter;
  /** Optional read-only semantic diagnostics; receives no plaintext, tokens, or secret keys. */
  diagnosticObserver?: ClientHeldDiagnosticObserver;
  /** Records observer-only failures without changing protocol control flow. */
  diagnosticObserverError?: (error: unknown) => void;
  /** Opt-in local evidence; excludes external identifiers/peer data, permits an ephemeral local socket label. */
  privateForwardDiagnostic?: (event: PrivateForwardDiagnosticEvent) => void;
  /** Opt-in destination gate evidence, emitted after initiating the existing refusal. */
  privateDestinationDiagnostic?: (event: PrivateDestinationDiagnosticEvent) => void;
  /** Local aggregate history state; exposed only through authenticated operational stats. */
  historyHealth?: () => RelayHistoryHealth;
}

export interface RelayStats {
  relay_id: string;
  admission_ready: boolean;
  history: RelayHistoryHealth | null;
  transport_ingress_bytes: number;
  transport_egress_bytes: number;
  lan_ingress_bytes: number;
  lan_egress_bytes: number;
  process_cpu_milliseconds: number;
  data_file_bytes: number;
  diagnostic_log: ReturnType<typeof diagnosticLogStatus>;
  publication_commitment_floor_bytes: number;
  mailbox_commitment_floor_bytes: number;
  journal_commitment_floor_bytes: number;
  indexed_embeddings: number;
  stored_publications: number;
  active_publications: number;
  leased_active_publications: number;
  retained_tombstones: number;
  publication_storage_quota_bytes: number;
  publication_storage_withdrawal_reserve_bytes: number;
  publication_storage_reserved_bytes: number;
  publication_storage_available_bytes: number;
  replica_storage_reserved_bytes: number;
  replica_storage_relays: number;
  legacy_unattributed_storage_reserved_bytes: number;
  mailbox_envelopes: number;
  mailbox_storage_quota_bytes: number;
  mailbox_storage_reserved_bytes: number;
  journal_storage_quota_bytes: number;
  journal_bytes: number;
  stored_matches: number;
  journal_entries: number;
  connected_nodes: number;
  matches_today: number;
  known_relays: number;
  connected_relays: number;
  inbound_authenticated_relays: number;
  outbound_authenticated_relays: number;
  connected_query_peers: number;
  peer_confirmed_direct_endpoints: number;
  durability_receipts: number;
  placement_intents: number;
  minimum_confirmed_placements: number;
  uptime: number;
}

export interface RelayDiscoveryIngestResult extends RelayContactDiscoveryResult {
  observations: Array<{
    relayId: string;
    status: RelayDescriptorObservation;
  }>;
}

export interface RelayServer {
  start(): Promise<void>;
  stop(options?: { graceful?: boolean }): Promise<void>;
  /** Local listener inspection, including unadvertised outbound-only relays. */
  getListeningPort(): number | null;
  getStats(): RelayStats;
  getRelayDescriptor(now?: number): RelayDescriptorV1 | null;
  observeRelayDescriptor(value: unknown, now?: number): RelayDescriptorObservation;
  getKnownRelayDescriptors(now?: number): RelayDescriptorV1[];
  discoverRelay(
    hint: RelayContactHintV1,
    options?: RelayContactDiscoveryOptions,
  ): Promise<RelayDiscoveryIngestResult>;
  getRelayLinkStatus(): RelayLinkManagerStatus & { inboundRelayIds: string[] };
  getReplicaReceipts(publicationId: string): RelayReplicaReceiptV1[];
  getReplicaPlacementStatus(publicationId: string): ReplicaPlacementStatus | undefined;
}

const DEFAULT_CONFIG: RelayConfig = {
  port: 9090,
  host: '127.0.0.1',
  persistDir: './data',
  persistIntervalMs: 60_000,
  matchThreshold: 0.70,  // Hamming similarity threshold for LSH matching
  matchK: 10,
  matchExpiryMs: 7 * 24 * 60 * 60 * 1000,
  maxPublishesPerMin: 10,
  maxSearchesPerMin: 30,
  authWindowMs: 30_000,
  adminApiKey: null,
  maxAuthAttemptsPerMin: 5,
  maxPeerRequestsPerMin: 60,
  maxReplicaRequestsPerMin: 120,
  maxInboundRelayLinks: 64,
  maxInboundConnections: 256,
  inboundHandshakeTimeoutMs: 10_000,
  relayLinkHeartbeatIntervalMs: 30_000,
  relayLinkHeartbeatTimeoutMs: 90_000,
  desiredReplicaCount: DEFAULT_DESIRED_REPLICA_COUNT,
  minimumHealthyReplicaCount: DEFAULT_MINIMUM_HEALTHY_REPLICA_COUNT,
  replicaRepairIntervalMs: 30_000,
  replicaInventoryIntervalMs: 5 * 60_000,
  replicaOfflineReplacementDelayMs: 5 * 60_000,
  maxMailboxStorageBytes: 128 * 1024 * 1024,
};

const MAX_TIMEOUT_DELAY_MS = 2_147_483_647;
const MAX_SEEN_REPLICA_REQUESTS = 8_192;
const MAX_SEEN_REPLICA_REQUESTS_PER_RELAY = 256;
const MAX_REPLICA_INVENTORY_CHECKS_PER_REPAIR = 32;
const MAX_REPLICA_RECONCILIATIONS_PER_REPAIR = 16;
const MAX_REPLICA_HANDOFF_OPERATIONS = 64;
const REPLICA_HANDOFF_TIMEOUT_MS = 2_000;
const DEFAULT_PUBLICATION_STORAGE_QUOTA_BYTES = 1024 * 1024 * 1024;
const STORAGE_AVAILABILITY_GRANULARITY_BYTES = 64 * 1024;
const STORAGE_AVAILABILITY_REFRESH_MS = 60_000;
const MAX_MAILBOX_ENVELOPE_LIFETIME_MS = 30 * 24 * 60 * 60_000;
const JOURNAL_TERMINAL_RESERVE_BYTES = 1024;
const JOURNAL_ACK_RESERVE_BYTES = 2048;
const MAX_QUERY_FANOUT = 5;
const MAX_QUERY_WAIT_MS = 3_000;
const MAX_SEEN_SEARCHES = 8_192;
const MAX_PENDING_INBOUND_QUERIES = 64;
const MAX_MAILBOX_SYNCS_PER_REPAIR = 16;
const MIN_MAILBOX_SYNC_INTERVAL_MS = 5_000;
type PublicationCommitStatus = PublicationApplyStatus | 'capacity-exhausted';

export function createRelayServer(config?: Partial<RelayConfig>): RelayServer {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const replicaReceiptPolicy = new ReplicaReceiptPolicy(cfg.replicaPqPins);
  const wakes = cfg.mobileWake ? new MobileWakes(cfg.mobileWake, cfg.authWindowMs, cfg.acceptNewWork) : undefined;
  cfg.relayDiscovery?.endpoints.forEach(assertSecureRelayTransportEndpoint);
  const advertisedEndpoints = cfg.relayDiscovery?.endpoints ?? [];
  // A volunteer may receive local IPC over loopback behind its outbound WSS
  // link. An advertised proxy or a LAN listener cannot enforce this policy.
  const localBackend = (cfg.host === '127.0.0.1' || cfg.host === '::1') && advertisedEndpoints.length === 0;
  if (requireHybridRelayTls && !cfg.tls && !localBackend) {
    throw new Error('Hybrid relay TLS requires a native TLS listener');
  }
  if (cfg.tls && (!cfg.tls.cert || !cfg.tls.key)) {
    throw new Error('Relay TLS requires both a certificate and private key');
  }
  if (cfg.tls && advertisedEndpoints.some(endpoint => new URL(endpoint).protocol !== 'wss:')) {
    throw new Error('A TLS relay can advertise only wss:// endpoints');
  }
  if (cfg.tls) {
    let certificate: X509Certificate;
    try { certificate = new X509Certificate(cfg.tls.cert); }
    catch { throw new Error('Invalid relay TLS certificate'); }
    const now = Date.now();
    if (now < Date.parse(certificate.validFrom) || now >= Date.parse(certificate.validTo)) {
      throw new Error('Relay TLS certificate is not currently valid');
    }
    for (const endpoint of advertisedEndpoints) {
      const hostname = new URL(endpoint).hostname.replace(/^\[|\]$/g, '');
      const matched = isIP(hostname) ? certificate.checkIP(hostname) : certificate.checkHost(hostname);
      if (!matched) throw new Error('Relay TLS certificate does not cover an advertised endpoint');
    }
  }
  if (!cfg.tls && advertisedEndpoints.some(endpoint => new URL(endpoint).protocol === 'wss:')
    && !['127.0.0.1', '::1', 'localhost'].includes(cfg.host)) {
    throw new Error('A relay using an external TLS proxy must bind its cleartext backend to loopback');
  }
  if ((cfg.tls || advertisedEndpoints.some(endpoint => new URL(endpoint).protocol === 'wss:'))
    && !cfg.identityPassphrase) {
    throw new Error('A reachable WSS relay requires an encrypted identity keystore passphrase');
  }
  const publicationStorageQuotaBytes = config?.publicationStorageQuotaBytes
    ?? cfg.relayDiscovery?.storage.availableBytes
    ?? DEFAULT_PUBLICATION_STORAGE_QUOTA_BYTES;
  const maxReplicaStorageBytesPerRelay = config?.maxReplicaStorageBytesPerRelay
    ?? publicationStorageQuotaBytes;
  const maxMailboxStorageBytes = cfg.maxMailboxStorageBytes ?? 128 * 1024 * 1024;
  const maxJournalStorageBytes = config?.maxJournalStorageBytes ?? 1024 * 1024 * 1024;
  const maxJournalFileBytes = Math.floor(maxJournalStorageBytes / 2);
  if (!Number.isSafeInteger(publicationStorageQuotaBytes) || publicationStorageQuotaBytes < 0
    || !Number.isSafeInteger(maxReplicaStorageBytesPerRelay)
    || maxReplicaStorageBytesPerRelay < 0
    || maxReplicaStorageBytesPerRelay > publicationStorageQuotaBytes) {
    throw new Error('Invalid publication or per-relay replica storage quota');
  }
  if (!Number.isSafeInteger(maxMailboxStorageBytes) || maxMailboxStorageBytes < 0) {
    throw new Error('Invalid mailbox storage quota');
  }
  if (!Number.isSafeInteger(maxJournalStorageBytes) || maxJournalStorageBytes < 0) {
    throw new Error('Invalid journal storage quota');
  }
  if (cfg.relayDiscovery
    && (publicationStorageQuotaBytes > cfg.relayDiscovery.storage.capacityBytes
      || publicationStorageQuotaBytes > cfg.relayDiscovery.storage.availableBytes)) {
    throw new Error('Publication storage quota cannot exceed advertised relay availability');
  }
  const allocatablePublicationStorageBytes = publicationStorageAllocatableBytes(
    publicationStorageQuotaBytes,
  );
  if (!Number.isSafeInteger(cfg.maxInboundRelayLinks)
    || cfg.maxInboundRelayLinks < 1
    || cfg.maxInboundRelayLinks > 4_096) {
    throw new Error('Inbound relay link limit must be between 1 and 4096');
  }
  if (!Number.isSafeInteger(cfg.maxInboundConnections) || cfg.maxInboundConnections < 1 || cfg.maxInboundConnections > 4096
    || !Number.isSafeInteger(cfg.inboundHandshakeTimeoutMs) || cfg.inboundHandshakeTimeoutMs < 250 || cfg.inboundHandshakeTimeoutMs > 10_000) {
    throw new Error('Invalid inbound connection or handshake bounds');
  }
  if (!Number.isSafeInteger(cfg.maxReplicaRequestsPerMin)
    || cfg.maxReplicaRequestsPerMin < 1
    || cfg.maxReplicaRequestsPerMin > 1_000_000) {
    throw new Error('Replica request rate limit must be between 1 and 1000000');
  }
  if (!Number.isSafeInteger(cfg.desiredReplicaCount)
    || cfg.desiredReplicaCount < 1
    || cfg.desiredReplicaCount > DEFAULT_DESIRED_REPLICA_COUNT) {
    throw new Error(`Desired replica count must be between 1 and ${DEFAULT_DESIRED_REPLICA_COUNT}`);
  }
  if (!Number.isSafeInteger(cfg.minimumHealthyReplicaCount)
    || cfg.minimumHealthyReplicaCount < 1
    || cfg.minimumHealthyReplicaCount > cfg.desiredReplicaCount) {
    throw new Error('Minimum receipt-confirmed replica count must not exceed the desired count');
  }
  if (!Number.isSafeInteger(cfg.replicaRepairIntervalMs)
    || cfg.replicaRepairIntervalMs < 100
    || cfg.replicaRepairIntervalMs > MAX_TIMEOUT_DELAY_MS) {
    throw new Error('Replica repair interval must be between 100 ms and the maximum timer delay');
  }
  if (!Number.isSafeInteger(cfg.replicaInventoryIntervalMs)
    || cfg.replicaInventoryIntervalMs < 100
    || cfg.replicaInventoryIntervalMs > MAX_TIMEOUT_DELAY_MS) {
    throw new Error('Replica inventory interval must be between 100 ms and the maximum timer delay');
  }
  if (!Number.isSafeInteger(cfg.replicaOfflineReplacementDelayMs)
    || cfg.replicaOfflineReplacementDelayMs < 100
    || cfg.replicaOfflineReplacementDelayMs > MAX_TIMEOUT_DELAY_MS) {
    throw new Error('Replica offline replacement delay must be between 100 ms and the maximum timer delay');
  }
  if (!Number.isSafeInteger(cfg.relayLinkHeartbeatIntervalMs)
    || cfg.relayLinkHeartbeatIntervalMs < 25
    || cfg.relayLinkHeartbeatIntervalMs > MAX_TIMEOUT_DELAY_MS
    || !Number.isSafeInteger(cfg.relayLinkHeartbeatTimeoutMs)
    || cfg.relayLinkHeartbeatTimeoutMs <= cfg.relayLinkHeartbeatIntervalMs
    || cfg.relayLinkHeartbeatTimeoutMs > MAX_TIMEOUT_DELAY_MS) {
    throw new Error('Invalid inbound relay link heartbeat timing');
  }

  const engine = new MatchingEngine({ matchExpiryMs: cfg.matchExpiryMs, matchThreshold: cfg.matchThreshold });
  engine.initialize();
  const publicationStore = new PublicationOperationStore();
  const mailboxStore = new MailboxStore();
  const matchStore = new MatchOperationStore();
  function journalReserveAfter(entry: RelayOperationLogEntry): number {
    let livePublications = publicationStore.liveRecordCount;
    let pendingEnvelopes = mailboxStore.envelopeCount;
    if (entry.kind === 'publication') {
      const previous = publicationStore.get(entry.operation.publicationId);
      if (entry.operation.kind === 'publication' && !previous) livePublications++;
      if (entry.operation.kind === 'publication-tombstone' && previous?.kind === 'publication') {
        livePublications--;
      }
    } else if (entry.kind === 'reconciliation-adoption') {
      const previous = publicationStore.get(entry.rejection.publicationId);
      if (entry.response.operation?.kind === 'publication-tombstone'
        && previous?.kind === 'publication') livePublications--;
    } else if (entry.kind === 'match') {
      pendingEnvelopes += entry.envelopes.filter(envelope => (
        !mailboxStore.hasEnvelope(envelope.mailboxId, envelope.envelopeId)
        && !mailboxStore.hasAcknowledgedEnvelope(envelope.mailboxId, envelope.envelopeId)
      )).length;
    } else if (entry.kind === 'mailbox-deposit') {
      pendingEnvelopes++;
    } else if (entry.kind === 'mailbox-ack') {
      pendingEnvelopes -= mailboxStore.presentEnvelopeIds(
        entry.request.mailboxId, entry.request.envelopeIds,
      ).length;
    } else if (entry.kind === 'mailbox-replica-event') {
      if (entry.event.kind === 'envelope') pendingEnvelopes++;
      else pendingEnvelopes -= mailboxStore.hasEnvelope(
        entry.event.mailboxId, entry.event.envelopeId,
      ) ? 1 : 0;
    }
    const firstSeenTombstone = entry.kind === 'publication'
      && entry.operation.kind === 'publication-tombstone'
      && !publicationStore.get(entry.operation.publicationId);
    const reserveFirstSeen = publicationStore.firstSeenTombstoneCount === 0 && !firstSeenTombstone;
    return JOURNAL_TERMINAL_RESERVE_BYTES * (livePublications + (reserveFirstSeen ? 1 : 0))
      + JOURNAL_ACK_RESERVE_BYTES * pendingEnvelopes;
  }
  const operationLog = new RelayOperationLog(
    cfg.persistDir, maxJournalFileBytes, journalReserveAfter,
  );
  if (cfg.bridgeSeeds?.length && (cfg.host !== '127.0.0.1' || cfg.tls || cfg.bridgeSeeds.length > 16)) {
    throw new Error('Bridge volunteers require a loopback backend and up to sixteen WSS introductions');
  }
  for (const seed of cfg.bridgeSeeds ?? []) bridgeEndpoint(bridgeOrigin(seed) ?? seed);
  let stopBridgeVolunteer: (() => void) | undefined;
  if (cfg.bridge && (cfg.relayDiscovery?.reachability !== 'direct' ||
      !cfg.relayDiscovery.endpoints.some(endpoint => endpoint.startsWith('wss://')))) {
    throw new Error('Announcing a WSS bridge requires a reachable public WSS endpoint');
  }
  const bridgeGateway = cfg.bridge ? new BridgeGateway(new Set(cfg.bridge.targetIds), id => {
    // Revalidate one existing placement on uplink renewal before listing this device again.
    for (const intent of placementTracker.listIntents()) {
      if (!intent.targetRelayIds.includes(id)) continue;
      const record = publicationStore.getRecord(intent.publicationId);
      if (record?.groupId !== 'public' || !isPublicationActive(record,Date.now())) continue;
      const refresh = replicaRefreshes.get(intent.publicationId) ?? {operationSignature:record.signature, targets:new Set<string>()};
      refresh.targets.add(id);
      replicaRefreshes.set(intent.publicationId,refresh);
      break;
    }
    queueReplicaRepair();
  }) : undefined;
  const relayIdentity = loadOrCreateRelayIdentity(cfg.persistDir, cfg.identityPassphrase);
  function createMessage<T>(type: string, payload: T, identity: typeof relayIdentity) {
    return signEnvelope(type, payload, identity, cfg.hybridResponses === true);
  }
  try { cfg.historyLinks?.bindLocalIdentity(relayIdentity.did); }
  catch (error) { relayIdentity.secretKey.fill(0); throw error; }
  const clientHeldDirectory = join(cfg.persistDir, 'client-held');
  const leasedIndexes = new LeasedIndexStore();
  leasedIndexes.load(clientHeldDirectory);
  const generationMailbox = new MailboxGenerationStore({
    directory: join(cfg.persistDir, 'generation-mailbox'),
    relayIdentity,
    currentIndex: (clientLeaseId, publicationId) => publicationId
      ? leasedIndexes.currentByPublication(publicationId)
      : leasedIndexes.currentByLease(clientLeaseId),
    authorizedIndex: clientLeaseId => leasedIndexes.authorizedByLease(clientLeaseId),
    indexForGeneration: generationId => leasedIndexes.byGeneration(generationId),
    verifyAdmission: () => true,
  });
  const handoffAdmissions = new Set<Promise<boolean>>();
  const pendingContentPolls = new Map<string, {
    pollId: string;
    channelId: string;
    relationshipId: string;
    expiresAt: number;
    deliver(raw: string): void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  const contentDeliveries = new Map<string, {
    channelId: string;
    relationshipId: string;
    sequence: number;
    digest: string;
    operationBytes: string | null;
    expiresAt: number;
    acknowledged: boolean;
    releaseBy?: number;
    handoffAttempt?: { requestId: string; state: 'admitting' | 'registered' | ContentHandoffStatusV1 };
    timer?: ReturnType<typeof setTimeout>;
    sender?: {
      socket: WebSocket;
      finish(status: 'ok' | 'error', message: string): void;
    };
  }>();
  const replicaStorageLedger = new ReplicaStorageLedger();
  const trafficMeter = cfg.resourceMeter ?? new RelayTrafficMeter(cfg.persistDir);

  const rateLimiter = new RateLimiter({
    maxPublishesPerMin: cfg.maxPublishesPerMin,
    maxSearchesPerMin: cfg.maxSearchesPerMin,
    maxDiscoveriesPerMin: cfg.maxPeerRequestsPerMin,
    maxReplicasPerMin: cfg.maxReplicaRequestsPerMin,
  });

  const relayDirectory = new RelayDirectory(
    cfg.relayDiscovery?.maxKnownRelays ?? 256,
    relayIdentity.did,
  );
  const directReachability = new DirectReachabilityObservations();

  const seenSearches = new Map<string, number>();
  const pendingInboundQueries = new Map<string, {
    request: RelayQueryRequestV1;
    targetRelayId: string;
    socket: WebSocket;
    timer: ReturnType<typeof setTimeout>;
    deadline: RelayResponseDeadline;
    resolve: (response: RelayQueryResponseV1) => void;
    reject: (error: Error) => void;
  }>();
  const mailboxSyncCursors = new Map<string, { send: number; receive: number }>();
  const mailboxSyncNextAt = new Map<string, number>();
  let mailboxSyncOffset = 0;
  const relationshipMailboxSyncCursors = new Map<string, { send: number; receive: number }>();
  const relationshipMailboxSyncNextAt = new Map<string, number>();
  let relationshipMailboxSyncOffset = 0;
  const seenPeerRequests = new Map<string, number>();
  const seenPrivateDiscoveryRequests = new Map<string, number>();
  const privateReplayLog = new PrivateReplayLog(cfg.persistDir);
  let privateReplay = new PrivateRequestReplayCacheV1();
  const privateEntryMix = cfg.privateEntryMix === false ? null : createPrivateEntryMix(cfg.privateEntryMix);
  const privateReplyMix = cfg.privateReplyMix === false ? null : createPrivateEntryMix(cfg.privateReplyMix);
  const privateForwardControllers = new Set<AbortController>();
  const privateDiscoveryControllers = new Set<AbortController>();
  let activeTransportKey: RelayTransportKeyMaterialV1 | null = null;
  const transportKeys = new Map<string, RelayTransportKeyMaterialV1>();
  async function currentTransportKey(now: number): Promise<RelayTransportKeyMaterialV1> {
    if (!activeTransportKey
      || activeTransportKey.attestation.expiresAt - now < MAX_PRIVATE_REQUEST_LIFETIME_MS + 5_000) {
      const generated = await generateRelayTransportKeyV1(relayIdentity, now);
      activeTransportKey = generated;
      transportKeys.set(generated.attestation.keyId, generated);
    }
    for (const [keyId, material] of transportKeys) {
      if (material.attestation.expiresAt <= now) transportKeys.delete(keyId);
    }
    return activeTransportKey;
  }
  const seenRelayLinks = new Map<string, number>();
  const seenRelayReplicaRequests = new Map<string, {
    expiresAt: number;
    senderRelayId: string;
    requestSignature: string;
    response?: string;
    responseGroup?: string;
  }>();
  const seenRelayReplicaRequestCounts = new Map<string, number>();
  const inboundRelayLinks = new Map<string, {
    socket: WebSocket;
    descriptor: RelayDescriptorV1;
    observedEndpoint: string;
    linkId: string;
    directoryMember?: boolean;
    checkedBridgeAnnouncement?: boolean;
    lastPongAt: number;
  }>();
  const approvedInboundTargets = new Set(cfg.inboundReplicaTargetIds ?? []);
  const reverseReplicaRequests = new ReverseReplicaRequests(
    relayIdentity, relayId => inboundRelayLinks.get(relayId), replicaReceiptPolicy,
  );
  const pendingReplicaHandoffs = new Map<string, {
    request: RelayReplicaHandoffRequestV1;
    controllerRelayId: string;
    timer: ReturnType<typeof setTimeout>;
    deadline: RelayResponseDeadline;
    resolve: (response: RelayReplicaHandoffResponseV1) => void;
    reject: (error: Error) => void;
  }>();
  let relayDescriptor: RelayDescriptorV1 | null = null;
  const replicaHours = new ReplicaHours(cfg.persistDir);
  let lastHoursSample = -Infinity;
  const announcedBridges = new Map<string,{descriptor:RelayDescriptorV1; until:number}>();
  let relayDescriptorSequence = Date.now();
  let relayDescriptorStorageUpdatedAt = 0;

  let httpServer: HttpServer | HttpsServer;
  let protocolDiagnostics: ReturnType<typeof observeServerProtocol> | undefined;
  let wss: WebSocketServer;
  const inboundSockets = new Set<Socket>();
  const inboundOperations = new Set<Promise<void>>();
  let publicationExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  let cleanupTimer: ReturnType<typeof setInterval> | null = null;
  let resourceCheckpointTimer: ReturnType<typeof setInterval> | null = null;
  let lastJournalCompactionCheckLength = 0;
  let mailboxExpiredSinceCompaction = 0;
  let lastCapacityCompactionLength = -1;
  let lastCapacityCompactionExpiryCount = -1;
  let relayLinkHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let replicaRepairTimer: ReturnType<typeof setInterval> | null = null;
  let replicaRepairWakeupTimer: ReturnType<typeof setTimeout> | null = null;
  const replicaBackoff = new ReplicaPeerBackoff();
  let replicaRepairQueued = false;
  let replicaRepairRunning = false;
  let stopping = false;
  let stopPromise: Promise<void> | undefined;
  const replicaRefreshes = new Map<string, { operationSignature: string; targets: Set<string> }>();
  const startTime = Date.now();
  const placementTracker = new ReplicaPlacementTracker(relayIdentity.did);
  const inventoryScheduler = new ReplicaInventoryScheduler();
  const reconciliationScheduler = new ReplicaReconciliationScheduler();
  const replicaTargetOfflineSince = new Map<string, number>();

  function advertisedRelayStorage(): RelayStorageCapacityV1 {
    const discovery = cfg.relayDiscovery;
    if (!discovery) throw new Error('Relay discovery is disabled');
    const journalReservedBytes = JOURNAL_TERMINAL_RESERVE_BYTES
      * (publicationStore.liveRecordCount + (publicationStore.firstSeenTombstoneCount === 0 ? 1 : 0))
      + JOURNAL_ACK_RESERVE_BYTES * mailboxStore.envelopeCount;
    const exactAvailableBytes = Math.max(0, Math.min(
      allocatablePublicationStorageBytes - replicaStorageLedger.reservedBytes,
      maxJournalFileBytes - operationLog.byteLength - journalReservedBytes,
    ));
    return {
      capacityBytes: discovery.storage.capacityBytes,
      // A public descriptor is a placement hint, not an activity feed. Round
      // downward to avoid byte-level publication activity in descriptors.
      availableBytes: Math.floor(exactAvailableBytes / STORAGE_AVAILABILITY_GRANULARITY_BYTES)
        * STORAGE_AVAILABILITY_GRANULARITY_BYTES,
    };
  }

  function getOwnRelayDescriptor(now = Date.now()): RelayDescriptorV1 | null {
    const discovery = cfg.relayDiscovery;
    if (!discovery) return null;
    const lifetimeMs = discovery.descriptorLifetimeMs ?? 60 * 60_000;
    const refreshWindowMs = Math.min(60_000, Math.floor(lifetimeMs / 4));
    const previousDescriptor = relayDescriptor;
    const currentStorage = advertisedRelayStorage();
    const storageChanged = previousDescriptor === null
      || previousDescriptor.storage.capacityBytes !== currentStorage.capacityBytes
      || previousDescriptor.storage.availableBytes !== currentStorage.availableBytes;
    // A stale positive hint can keep attracting placements after the relay
    // becomes full. Publish that one-way transition immediately; ordinary
    // bucket changes remain rate-limited to avoid an activity feed.
    const becameFull = previousDescriptor !== null
      && previousDescriptor.storage.availableBytes > 0
      && currentStorage.availableBytes === 0;
    const canRefreshStorage = previousDescriptor === null
      || becameFull
      || now - relayDescriptorStorageUpdatedAt >= STORAGE_AVAILABILITY_REFRESH_MS;
    const storage = storageChanged && !canRefreshStorage
      ? previousDescriptor.storage
      : currentStorage;
    if (!previousDescriptor
      || (storageChanged && canRefreshStorage)
      || previousDescriptor.expiresAt - now <= refreshWindowMs) {
      relayDescriptorSequence = Math.max(relayDescriptorSequence + 1, now);
      relayDescriptor = createRelayDescriptorV1({
        sequence: relayDescriptorSequence,
        endpoints: discovery.endpoints,
        reachability: discovery.reachability,
        capabilities: {
          storesPublications: true,
          storesMailboxes: true,
          answersQueries: true,
          forwardsQueries: true,
          replicaExchange: true,
        },
        supportedGroups: bridgeGateway ? [...new Set([...discovery.supportedGroups, BRIDGE_GROUP])] : discovery.supportedGroups,
        storage,
        issuedAt: now,
        expiresAt: now + lifetimeMs,
      }, relayIdentity);
      if (!previousDescriptor || (storageChanged && canRefreshStorage)) {
        relayDescriptorStorageUpdatedAt = now;
      }
    }
    return relayDescriptor;
  }

  // Validate discovery configuration before the server can accept traffic.
  if (cfg.relayDiscovery) getOwnRelayDescriptor(startTime);
  if (cfg.relayLinks && !cfg.relayDiscovery) {
    throw new Error('Outbound relay links require relay discovery configuration');
  }
  const custodyBridges = new Set<string>();
  const learnedBridges = new Set<string>();
  const outboundRelayLinks = cfg.relayLinks || (cfg.bridgeSeeds?.length && cfg.relayDiscovery)
    ? new RelayLinkManager(relayIdentity, () => {
      const descriptor = getOwnRelayDescriptor();
      if (!descriptor) throw new Error('Relay discovery is disabled');
      return descriptor;
    }, {
      targets: [], ...cfg.relayLinks, replicaReceiptPolicy,
      historyLinks: cfg.historyLinks,
      onTransportSocket: socket => trafficMeter.observe(socket),
      onAuthenticatedLink(peer, linkId, socket) {
        const key = cfg.bridge?.directoryKey;
        if (key && peer.supportedGroups.includes(BRIDGE_GROUP)) {
          socket.send(JSON.stringify({type:'bridge_announce_v1', proof:bridgeAnnouncement(key,linkId,relayIdentity.did,peer.relayId)}));
        }
      },
      onReplicaHandoffRequest: acceptReplicaHandoffRequest,
      onQueryRequest: request => processForwardedSearch(request, request.senderRelayId),
      onReplicaRequestFrame(raw, remote, socket) {
        const frame = JSON.parse(raw) as { type?: string };
        if (frame.type === RELAY_REPLICA_HANDOFF_RESPONSE_FRAME_TYPE) {
          handleReplicaHandoffResponse(socket, raw, remote.relayId);
        } else if (frame.type === RELAY_REPLICA_PUT_FRAME_TYPE) {
          handleReplicaPlacement(socket, raw, remote.relayId, remote);
        } else if (frame.type === RELAY_REPLICA_INVENTORY_REQUEST_FRAME_TYPE) {
          handleReplicaInventory(socket, raw, remote.relayId, remote);
        } else if (frame.type === RELAY_REPLICA_INVENTORY_BATCH_REQUEST_FRAME_TYPE) {
          handleReplicaInventoryBatch(socket, raw, remote.relayId, remote);
        } else if (frame.type === RELAY_REPLICA_RECONCILIATION_REQUEST_FRAME_TYPE) {
          handleReplicaReconciliation(socket, raw, remote.relayId, remote);
        } else if (frame.type === RELAY_MAILBOX_SYNC_REQUEST_FRAME_TYPE) {
          handleRelayMailboxSyncRequest(raw, remote.relayId, socket, remote);
        } else if (frame.type === RELAY_RELATIONSHIP_MAILBOX_SYNC_REQUEST_FRAME_TYPE) {
          handleRelayRelationshipMailboxSyncRequest(raw, remote.relayId, socket, remote);
        }
      },
      onEvent(event) {
        log(event.kind === 'failed' ? 'warn' : 'info', `relay_link_${event.kind}`, {
          endpoint: event.endpoint,
          relayId: event.relayId,
          error: event.error,
        });
        if (event.relayId) {
          if (event.kind === 'connected') markReplicaPeerConnected(event.relayId);
          else if (event.kind === 'disconnected' && !replicaTargetOfflineSince.has(event.relayId)) {
            replicaTargetOfflineSince.set(event.relayId, Date.now());
          }
        }
        if (event.kind === 'connected' || event.kind === 'disconnected') queueReplicaRepair();
      },
    })
    : null;

  function markReplicaPeerConnected(relayId: string): void {
    replicaTargetOfflineSince.delete(relayId);
    // The same identity can return with an empty journal. Re-offer its mailbox
    // pages on the next repair pass, subject to the existing peer cooldown.
    for (const cursors of [mailboxSyncCursors, relationshipMailboxSyncCursors,
      mailboxSyncNextAt, relationshipMailboxSyncNextAt]) {
      for (const key of cursors.keys()) {
        if (key.endsWith(':' + relayId)) cursors.delete(key);
      }
    }
  }

  function connectedRelayIds(): string[] {
    const ids = new Set(inboundRelayLinks.keys());
    for (const relayId of outboundRelayLinks?.status().connectedRelayIds ?? []) ids.add(relayId);
    return [...ids].sort();
  }

  function canShareFingerprint(peer: RelayDescriptorV1 | undefined, group: string): boolean {
    if (!peer?.supportedGroups.includes(group)) return false;
    return group === 'public'
      || (!learnedBridges.has(peer.relayId) && !bridgeGateway?.invited(peer.relayId));
  }

  function authorizedReplicaPeer(
    ws: WebSocket, relayId: string, outboundDescriptor?: RelayDescriptorV1,
  ): boolean {
    if (outboundDescriptor) {
      return outboundDescriptor.relayId === relayId
        && outboundDescriptor.capabilities.replicaExchange;
    }
    const inbound = inboundRelayLinks.get(relayId);
    return inbound?.socket === ws && inbound.descriptor.capabilities.replicaExchange;
  }

  function localSearchResults(search: SearchRequestV2, now: number): SearchResultV2[] {
    const scope = `${search.groupId}\n${search.fingerprint.algorithm}:${search.fingerprint.bits}:${search.fingerprint.epoch}`;
    return engine.search(
      decodeBase64(search.fingerprint.value),
      search.itemType,
      search.k,
      Math.max(search.threshold, cfg.matchThreshold),
      scope,
    ).flatMap(match => {
      const publication = publicationStore.get(match.did);
      if (!publication || publication.kind !== 'publication' || !isPublicationActive(publication, now)) {
        return [];
      }
      return [{
        publicationId: publication.publicationId,
        similarity: match.similarity,
        itemType: publication.itemType,
      }];
    });
  }

  function rememberSearch(searchId: string, expiresAt: number, now: number): boolean {
    if (seenSearches.has(searchId)) return false;
    if (seenSearches.size >= MAX_SEEN_SEARCHES) {
      for (const [id, expiry] of seenSearches) {
        if (expiry <= now) seenSearches.delete(id);
      }
    }
    if (seenSearches.size >= MAX_SEEN_SEARCHES) return false;
    seenSearches.set(searchId, expiresAt);
    return true;
  }

  function mergeSearchResults(
    search: SearchRequestV2,
    batches: readonly (readonly SearchResultV2[])[],
  ): SearchResultV2[] {
    const byPublication = new Map<string, SearchResultV2>();
    const localIds = new Set((batches[0] ?? []).map(result => result.publicationId));
    for (const batch of batches) {
      for (const result of batch) {
        if (result.itemType === search.itemType || result.similarity < search.threshold) continue;
        const previous = byPublication.get(result.publicationId);
        if (!previous || (!localIds.has(result.publicationId)
          && result.similarity > previous.similarity)) {
          byPublication.set(result.publicationId, result);
        }
      }
    }
    return [...byPublication.values()]
      .sort((first, second) => second.similarity - first.similarity
        || first.publicationId.localeCompare(second.publicationId))
      .slice(0, search.k);
  }

  function queryInboundRelay(
    targetRelayId: string,
    search: SearchRequestV2,
    admission: AdmissionCapabilityV2 | undefined,
    remainingHops: number,
    timeoutMs: number,
  ): Promise<RelayQueryResponseV1> {
    const link = inboundRelayLinks.get(targetRelayId);
    if (!link || link.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Inbound relay query target is unavailable'));
    }
    if (pendingInboundQueries.size >= MAX_PENDING_INBOUND_QUERIES) {
      return Promise.reject(new Error('Inbound relay query limit reached'));
    }
    const createdAt = Date.now(), began = performance.now();
    const request = createRelayQueryRequestV1(
      search, targetRelayId, relayIdentity, remainingHops,
      admission, createdAt, Math.min(search.expiresAt, createdAt + timeoutMs),
    );
    const serialized = serializeRelayQueryRequestFrameV1(createRelayQueryRequestFrameV1(request));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingInboundQueries.delete(request.requestId);
        reject(new Error('Inbound relay query timed out'));
      }, timeoutMs);
      timer.unref?.();
      pendingInboundQueries.set(request.requestId, {
        request, targetRelayId, socket: link.socket, deadline: relayResponseDeadline(request, timeoutMs, began), timer, resolve, reject,
      });
      link.socket.send(serialized, error => {
        if (!error) return;
        const pending = pendingInboundQueries.get(request.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingInboundQueries.delete(request.requestId);
        pending.reject(error);
      });
    });
  }

  async function routeSearch(
    search: SearchRequestV2,
    admission: AdmissionCapabilityV2 | undefined,
    remainingHops: number,
    excludeRelayId: string | undefined,
    deadline: number,
  ): Promise<SearchResultV2[]> {
    const local = localSearchResults(search, Date.now());
    if (remainingHops <= 0 || local.length >= search.k || Date.now() + 100 >= deadline) return local;
    const eligible = [...eligibleQueryPeers(search.groupId, excludeRelayId).values()]
      .sort((a, b) => a.relayId.localeCompare(b.relayId));
    if (eligible.length === 0) return local;
    // Rotate the bounded fanout by one-use search ID so the same first peers
    // do not receive every query when a volunteer has more than five links.
    const offset = createHash('sha256').update(search.searchId).digest()[0] % eligible.length;
    const selected = [...eligible.slice(offset), ...eligible.slice(0, offset)].slice(0, MAX_QUERY_FANOUT);
    const remote = await Promise.all(selected.map(async peer => {
      const timeoutMs = Math.min(MAX_QUERY_WAIT_MS, deadline - Date.now());
      if (timeoutMs < 100) return [];
      try {
        const hops = peer.forwardsQueries ? remainingHops - 1 : 0;
        const response = peer.outbound
          ? await outboundRelayLinks!.queryRelay(
            peer.relayId, search, admission, hops, timeoutMs,
          )
          : await queryInboundRelay(
            peer.relayId, search, admission, hops, timeoutMs,
          );
        return response.status === 'ok' ? response.results : [];
      } catch (error) {
        log('warn', 'relay_query_failed', { relayId: peer.relayId, error: String(error) });
        return [];
      }
    }));
    return mergeSearchResults(search, [local, ...remote]);
  }

  function eligibleQueryPeers(
    groupId: string, excludeRelayId?: string,
  ): Map<string, { relayId: string; outbound: boolean; forwardsQueries: boolean }> {
    const peers = new Map<string, { relayId: string; outbound: boolean; forwardsQueries: boolean }>();
    for (const peer of outboundRelayLinks?.connectedPeers() ?? []) {
      if (learnedBridges.has(peer.relayId) || peer.relayId === excludeRelayId
        || !peer.descriptor.capabilities.answersQueries
        || !peer.descriptor.supportedGroups.includes(groupId)) continue;
      peers.set(peer.relayId, { relayId: peer.relayId, outbound: true, forwardsQueries: peer.descriptor.capabilities.forwardsQueries });
    }
    for (const [relayId, link] of inboundRelayLinks) {
      if (learnedBridges.has(relayId) || bridgeGateway?.invited(relayId) || relayId === excludeRelayId || peers.has(relayId)
        || link.socket.readyState !== WebSocket.OPEN
        || !link.descriptor.capabilities.answersQueries
        || (!link.descriptor.capabilities.forwardsQueries && !approvedInboundTargets.has(relayId))
        || !link.descriptor.supportedGroups.includes(groupId)) continue;
      peers.set(relayId, { relayId, outbound: false, forwardsQueries: link.descriptor.capabilities.forwardsQueries });
    }
    return peers;
  }

  async function processForwardedSearch(
    request: RelayQueryRequestV1,
    linkedRelayId: string,
  ): Promise<{ status: RelayQueryStatusV1; results: SearchResultV2[] }> {
    const now = Date.now();
    if (stopping || learnedBridges.has(linkedRelayId) || bridgeGateway?.invited(linkedRelayId) || !isRelayQueryRequestActiveV1(request, now)
      || request.senderRelayId !== linkedRelayId
      || request.targetRelayId !== relayIdentity.did) {
      return { status: 'unavailable', results: [] };
    }
    if (seenSearches.has(request.search.searchId)) return { status: 'duplicate', results: [] };
    if (cfg.admissionVerifier) {
      if (cfg.admissionVerifier.isReady?.() === false) return { status: 'unavailable', results: [] };
      if (!request.admission) return { status: 'admission-required', results: [] };
      try {
        const decision = await cfg.admissionVerifier.verifyAndSpend(request.admission, {
          action: 'search',
          requestBinding: createAdmissionRequestBindingV2('search', request.search),
          now,
        });
        if (decision.status !== 'accepted' && decision.status !== 'replay') {
          return { status: 'admission-rejected', results: [] };
        }
      } catch {
        return { status: 'unavailable', results: [] };
      }
    }
    if (cfg.acceptNewWork?.(Buffer.byteLength(JSON.stringify(request), 'utf8')) === false) {
      return { status: 'rate-limited', results: [] };
    }
    if (!rateLimiter.check(`relay:${linkedRelayId}`, 'search')
      || !rememberSearch(request.search.searchId, request.search.expiresAt, now)) {
      return { status: 'rate-limited', results: [] };
    }
    const deadline = Math.min(request.expiresAt, now + MAX_QUERY_WAIT_MS);
    const results = await routeSearch(
      request.search, request.admission, request.remainingHops, linkedRelayId, deadline,
    );
    return { status: 'ok', results };
  }

  function localAllocation(): PublicationStorageAllocationPrincipal {
    return { allocationOrigin: 'local', allocationRelayId: relayIdentity.did };
  }

  function replicaAllocation(relayId: string): PublicationStorageAllocationPrincipal {
    return { allocationOrigin: 'replica', allocationRelayId: relayId };
  }

  function allocationForJournalEntry(
    entry: RelayPublicationOperationLogEntry,
  ): PublicationStorageAllocationPrincipal {
    if (entry.allocationOrigin === 'local' || entry.allocationOrigin === 'replica') {
      return {
        allocationOrigin: entry.allocationOrigin,
        allocationRelayId: entry.allocationRelayId,
      };
    }
    // Never infer old provenance from an identity, signature, or timing. Both
    // unmarked journal shapes and explicit legacy rows share one conservative
    // virtual inbound allocation until an operator performs a future rewrite.
    return { allocationOrigin: 'legacy' };
  }

  function publicationJournalEntry(
    operation: PublicationOperation,
    allocation: PublicationStorageAllocationPrincipal,
  ): RelayPublicationOperationLogEntry {
    if (allocation.allocationOrigin === 'legacy') {
      return { kind: 'publication', operation, allocationOrigin: 'legacy' };
    }
    return { kind: 'publication', operation, ...allocation };
  }

  function allocationForReconciliationEntry(
    entry: RelayReconciliationAdoptionLogEntry,
  ): PublicationStorageAllocationPrincipal {
    if (entry.allocation.allocationOrigin === 'legacy') return { allocationOrigin: 'legacy' };
    return {
      allocationOrigin: entry.allocation.allocationOrigin,
      allocationRelayId: entry.allocation.allocationRelayId,
    };
  }

  function journalAllocation(
    allocation: PublicationStorageAllocationPrincipal,
  ): RelayPublicationStorageAllocationLog {
    if (allocation.allocationOrigin === 'legacy') return { allocationOrigin: 'legacy' };
    return {
      allocationOrigin: allocation.allocationOrigin,
      allocationRelayId: allocation.allocationRelayId,
    };
  }

  function retainedPublicationAllocation(
    publicationId: string,
  ): PublicationStorageAllocationPrincipal | undefined {
    const allocation = replicaStorageLedger.allocationFor(publicationId);
    if (!allocation) return undefined;
    if (allocation.allocationOrigin === 'legacy') return { allocationOrigin: 'legacy' };
    return {
      allocationOrigin: allocation.allocationOrigin,
      allocationRelayId: allocation.allocationRelayId,
    };
  }

  function replayOperation(entry: RelayOperationLogEntry): void {
    // Placement state is replayed after every publication operation. An intent
    // may be durably appended immediately before a new publication operation;
    // if a crash prevents that operation from reaching the journal, its intent
    // is harmlessly ignored rather than becoming an orphaned repair job.
    if (entry.kind === 'placement-intent') return;
    if (entry.kind === 'placement-receipt') {
      // The journal validated signatures on load. Restore pins before the
      // placement pass so ordering cannot grandfather an older classical receipt.
      if (entry.receipt.senderRelayId === relayIdentity.did && entry.receipt.hybridProof
        && !replicaReceiptPolicy.acceptsVerified(entry.receipt)) {
        throw new Error('Conflicting replica identity in placement history');
      }
      return;
    }
    if (entry.kind === 'publication') {
      const result = publicationStore.apply(entry.operation);
      if (result.status !== 'accepted' && result.status !== 'duplicate') {
        throw new Error(`Cannot replay publication operation: ${result.status}`);
      }
      if (result.status === 'accepted') {
        replicaStorageLedger.record(
          entry.operation.publicationId,
          publicationStorageReservationBytes(
            entry.operation,
            publicationStore.getRecord(entry.operation.publicationId),
          ),
          allocationForJournalEntry(entry),
        );
      }
      return;
    }
    if (entry.kind === 'reconciliation-adoption') {
      const operation = entry.response.operation;
      if (!operation) throw new Error('Cannot replay empty reconciliation adoption');
      const prior = publicationStore.get(entry.rejection.publicationId);
      if (!prior || !operationMatchesReplicaReceipt(prior, entry.rejection)) {
        throw new Error('Cannot replay reconciliation adoption without its quarantined predecessor');
      }
      const result = publicationStore.apply(operation);
      if (result.status !== 'accepted') {
        throw new Error(`Cannot replay reconciliation adoption: ${result.status}`);
      }
      replicaStorageLedger.record(
        operation.publicationId,
        publicationStorageReservationBytes(
          operation,
          publicationStore.getRecord(operation.publicationId),
        ),
        allocationForReconciliationEntry(entry),
      );
      return;
    }
    if (entry.kind === 'match' || entry.kind === 'match-checkpoint') {
      const [firstReference, secondReference] = entry.operation.publications;
      const first = publicationStore.getRecord(firstReference.publicationId);
      const second = publicationStore.getRecord(secondReference.publicationId);
      if (!first || !second || !verifyMatchOperationAgainstPublicationsV2(
        entry.operation, first, second, cfg.matchThreshold,
      )) throw new Error('Cannot replay unauditable match operation');
      const result = matchStore.apply(entry.operation);
      if (result.status !== 'accepted' && result.status !== 'attestation' && result.status !== 'duplicate') {
        throw new Error(`Cannot replay match operation: ${result.status}`);
      }
      if (entry.kind === 'match') {
        for (const envelope of entry.envelopes) mailboxStore.enqueue(envelope);
      }
      return;
    }
    if (entry.kind === 'mailbox-deposit') {
      mailboxStore.enqueue(entry.request.envelope);
      return;
    }
    if (entry.kind === 'mailbox-ack') {
      mailboxStore.acknowledge(entry.request.mailboxId, entry.request.envelopeIds);
      return;
    }
    if (entry.kind === 'mailbox-replica-event') {
      const record = publicationStore.getRecord(entry.publicationId);
      const mailboxId = entry.event.kind === 'envelope'
        ? entry.event.envelope.mailboxId : entry.event.mailboxId;
      if (!record || record.mailbox.id !== mailboxId) {
        throw new Error('Cannot replay mailbox event without its publication');
      }
      if (entry.event.kind === 'envelope') mailboxStore.enqueue(entry.event.envelope);
      else mailboxStore.applyReplicatedAcknowledgement(
        mailboxId, entry.event.envelopeId, entry.event.expiresAt,
      );
      return;
    }
    throw new Error('Cannot replay unknown operation log entry');
  }

  function replayPlacementOperation(entry: RelayOperationLogEntry): void {
    if (entry.kind === 'placement-intent') {
      const operation = publicationStore.get(entry.intent.publicationId);
      if (operation && placementMatchesOperation(entry.intent, operation)) {
        placementTracker.applyIntent(entry.intent);
      }
      return;
    }
    if (entry.kind === 'placement-receipt' && placementTracker.canRecordReceipt(entry.receipt)) {
      // Keep legacy history readable, but leave the target pending for a
      // fresh signed write. Inventory checks only use active confirmations.
      if (!replicaReceiptPolicy.acceptsVerified(entry.receipt)) return;
      placementTracker.recordReceipt(entry.receipt);
    }
  }

  function maybeCompactJournal(minimumRedundantRecords: number, aggressive = false): void {
    const before = operationLog.length;
    const enoughExpiredMail = mailboxExpiredSinceCompaction >= 128
      || (before < 128 && mailboxExpiredSinceCompaction > 0);
    if (!aggressive && before - lastJournalCompactionCheckLength < minimumRedundantRecords
      && !enoughExpiredMail) return;
    const matchesRetained = compactMatchHistory(operationLog.entries, matchStore, publicationStore);
    const adoptedRetained = compactReconciliationHistory(matchesRetained);
    const publicationsRetained = compactPublicationHistory(
      adoptedRetained, publicationStore, replicaStorageLedger,
    );
    const mailboxesRetained = compactMailboxHistory(publicationsRetained, mailboxStore);
    const retained = compactPlacementHistory(mailboxesRetained, placementTracker, publicationStore);
    lastJournalCompactionCheckLength = before;
    const removed = before - retained.length;
    const compressedEntryBytes = operationLog.entries.reduce(
      (sum, record) => sum + Buffer.byteLength(JSON.stringify(record.entry), 'utf8'), 0,
    ) - retained.reduce(
      (sum, record) => sum + Buffer.byteLength(JSON.stringify(record.entry), 'utf8'), 0,
    );
    if (removed < (enoughExpiredMail ? 1 : minimumRedundantRecords)
      && (!aggressive || compressedEntryBytes <= 0)) return;
    // Avoid rewriting a large mixed journal for a tiny publication saving.
    if (!aggressive && minimumRedundantRecords > 1 && before >= 128
      && removed < 4096 && removed * 10 < before) return;
    try {
      operationLog.compact(retained);
    } catch (error) {
      if (error instanceof RelayJournalCapacityError) {
        log('warn', 'journal_compaction_deferred_for_capacity', { before, retained: retained.length });
        return;
      }
      throw error;
    }
    lastJournalCompactionCheckLength = operationLog.length;
    mailboxExpiredSinceCompaction = 0;
    log('info', 'journal_compacted', { before, after: operationLog.length, removed });
  }

  function appendOperation(entry: RelayOperationLogEntry, maxRecordBytes?: number): void {
    try {
      operationLog.append(entry, undefined, maxRecordBytes);
    } catch (error) {
      if (!(error instanceof RelayJournalCapacityError)) throw error;
      if (operationLog.length !== lastCapacityCompactionLength
        || mailboxExpiredSinceCompaction !== lastCapacityCompactionExpiryCount) {
        try {
          maybeCompactJournal(1, true);
        } finally {
          lastCapacityCompactionLength = operationLog.length;
          lastCapacityCompactionExpiryCount = mailboxExpiredSinceCompaction;
        }
      }
      operationLog.append(entry, undefined, maxRecordBytes);
    }
  }

  function commitMailboxDeposit(
    request: MailboxDepositRequest | RelationshipMailboxDepositV2,
  ): 'accepted' | 'duplicate' | 'expired' | 'capacity-exhausted' {
    const envelope = request.envelope;
    if (envelope.expiresAt <= Date.now()
      || envelope.expiresAt - envelope.createdAt > MAX_MAILBOX_ENVELOPE_LIFETIME_MS) return 'expired';
    if (mailboxStore.hasEnvelope(envelope.mailboxId, envelope.envelopeId)
      || mailboxStore.hasAcknowledgedEnvelope(envelope.mailboxId, envelope.envelopeId)) return 'duplicate';
    if (!mailboxStore.canEnqueue([envelope], maxMailboxStorageBytes)) return 'capacity-exhausted';
    try {
      appendOperation({ kind: 'mailbox-deposit', request });
    } catch (error) {
      if (error instanceof RelayJournalCapacityError) return 'capacity-exhausted';
      throw error;
    }
    const result = mailboxStore.enqueue(envelope);
    if (result === 'accepted') {
      if ('recipientPublicationId' in request) wakes?.notify(request.recipientPublicationId, Date.now());
      mailboxSyncNextAt.clear();
      relationshipMailboxSyncNextAt.clear();
      queueReplicaRepair();
    }
    return result;
  }

  function commitMailboxAcknowledgement(
    request: MailboxRequest | RelationshipMailboxRequestV2,
  ): number {
    const present = mailboxStore.presentEnvelopeIds(request.mailboxId, request.envelopeIds);
    if (present.length === 0) return 0;
    appendOperation({ kind: 'mailbox-ack', request }, present.length * JOURNAL_ACK_RESERVE_BYTES);
    const acknowledged = mailboxStore.acknowledge(request.mailboxId, request.envelopeIds);
    if (acknowledged > 0) {
      mailboxSyncNextAt.clear();
      relationshipMailboxSyncNextAt.clear();
      queueReplicaRepair();
    }
    return acknowledged;
  }

  function commitMailboxReplicaEvent(publicationId: string, event: RelayMailboxEventV1): boolean {
    const record = publicationStore.getRecord(publicationId);
    const mailboxId = event.kind === 'envelope' ? event.envelope.mailboxId : event.mailboxId;
    const now = Date.now();
    if (!record || record.mailbox.id !== mailboxId) return false;
    if (event.kind === 'envelope') {
      const envelope = event.envelope;
      if (envelope.expiresAt <= now
        || envelope.expiresAt - envelope.createdAt > MAX_MAILBOX_ENVELOPE_LIFETIME_MS) return false;
      if (mailboxStore.hasEnvelope(mailboxId, envelope.envelopeId)) return true;
      if (mailboxStore.hasAcknowledgedEnvelope(mailboxId, envelope.envelopeId)) {
        if ((mailboxStore.acknowledgementExpiry(mailboxId, envelope.envelopeId) ?? 0)
          >= envelope.expiresAt) return true;
        return commitMailboxReplicaEvent(publicationId, {
          kind: 'ack', mailboxId, envelopeId: envelope.envelopeId,
          expiresAt: envelope.expiresAt,
        });
      }
      if (!mailboxStore.canEnqueue([envelope], maxMailboxStorageBytes)) return false;
    } else {
      if (event.expiresAt <= now
        || event.expiresAt - now > MAX_MAILBOX_ENVELOPE_LIFETIME_MS) return false;
      if ((mailboxStore.acknowledgementExpiry(mailboxId, event.envelopeId) ?? 0)
        >= event.expiresAt && !mailboxStore.hasEnvelope(mailboxId, event.envelopeId)) return true;
      if (!mailboxStore.canApplyReplicatedAcknowledgement(
        mailboxId, event.envelopeId, event.expiresAt, maxMailboxStorageBytes,
      )) return false;
    }
    try {
      appendOperation({ kind: 'mailbox-replica-event', publicationId, event });
    } catch (error) {
      if (error instanceof RelayJournalCapacityError) return false;
      throw error;
    }
    if (event.kind === 'envelope') {
      if (mailboxStore.enqueue(event.envelope) === 'accepted') wakes?.notify(publicationId, Date.now());
    } else mailboxStore.applyReplicatedAcknowledgement(
      mailboxId, event.envelopeId, event.expiresAt,
    );
    mailboxSyncNextAt.clear();
    queueReplicaRepair();
    return true;
  }

  function commitMatch(notification: MatchNotification): void {
    const publisher = publicationStore.getRecord(notification.publisherDID);
    const matched = publicationStore.getRecord(notification.matchedDID);
    if (!publisher || !matched) return;
    const createdAt = Date.now();
    const expiresAt = Math.min(
      publisher.expiresAt, matched.expiresAt,
      createdAt + cfg.matchExpiryMs, createdAt + MAX_MAILBOX_ENVELOPE_LIFETIME_MS,
    );
    if (expiresAt <= createdAt) return;
    const operation = createMatchOperationV2(publisher, matched, relayIdentity, { createdAt, expiresAt });
    if (!verifyMatchOperationAgainstPublicationsV2(operation, publisher, matched, cfg.matchThreshold)) {
      throw new Error('Matching engine produced an invalid match decision');
    }
    if (matchStore.hasGeneration(operation)) return;

    const publisherEnvelope = encryptMatchNotice(
      createMatchNoticeMessage(publisher, matched, operation, relayIdentity),
      publisher,
    );
    const matchedEnvelope = encryptMatchNotice(
      createMatchNoticeMessage(matched, publisher, operation, relayIdentity),
      matched,
    );
    const envelopes = [publisherEnvelope, matchedEnvelope] as const;
    if (!mailboxStore.canEnqueue(envelopes, maxMailboxStorageBytes)) {
      log('warn', 'mailbox_capacity_exhausted', { matchId: operation.matchId });
      return;
    }

    // The signed match and both recipient deliveries are one durable fact.
    // Materialized views change only after the complete record reaches disk.
    try {
      appendOperation({ kind: 'match', operation, envelopes: [...envelopes] });
    } catch (error) {
      if (error instanceof RelayJournalCapacityError) {
        log('warn', 'journal_capacity_exhausted_for_match', { matchId: operation.matchId });
        return;
      }
      throw error;
    }
    const result = matchStore.apply(operation);
    if (result.status !== 'accepted') throw new Error(`Cannot apply committed match: ${result.status}`);
    if (mailboxStore.enqueue(publisherEnvelope) === 'accepted') wakes?.notify(publisher.publicationId, Date.now());
    if (mailboxStore.enqueue(matchedEnvelope) === 'accepted') wakes?.notify(matched.publicationId, Date.now());
    mailboxSyncNextAt.clear();
    queueReplicaRepair();
    log('info', 'mailbox_match', { matchId: operation.matchId, operationId: operation.operationId });
  }

  function canReservePublicationStorage(
    operation: PublicationOperation,
    allocation: PublicationStorageAllocationPrincipal,
  ): boolean {
    return replicaStorageLedger.canReserve(
      operation.publicationId,
      publicationStorageReservationBytes(
        operation,
        publicationStore.getRecord(operation.publicationId),
      ),
      allocation,
      publicationStorageQuotaBytes,
      maxReplicaStorageBytesPerRelay,
      usesFirstSeenTombstoneReserve(operation),
    );
  }

  function usesFirstSeenTombstoneReserve(operation: PublicationOperation): boolean {
    return operation.kind === 'publication-tombstone'
      && publicationStore.get(operation.publicationId) === undefined;
  }

  function commitPublicationOperation(
    operation: PublicationOperation,
    allocation: PublicationStorageAllocationPrincipal,
  ): PublicationCommitStatus {
    const result = publicationStore.evaluate(operation);
    if (result.status !== 'accepted' && result.status !== 'duplicate') return result.status;
    if (result.status === 'accepted') {
      const reservedBytes = publicationStorageReservationBytes(
        operation,
        publicationStore.getRecord(operation.publicationId),
      );
      if (!replicaStorageLedger.canReserve(
        operation.publicationId,
        reservedBytes,
        allocation,
        publicationStorageQuotaBytes,
        maxReplicaStorageBytesPerRelay,
        usesFirstSeenTombstoneReserve(operation),
      )) return 'capacity-exhausted';
      // Keep the original allocation principal durable. A later relay may
      // carry an update or tombstone, but must not inherit the prior source's
      // per-relay allocation when this journal is compacted.
      const currentAllocation = replicaStorageLedger.allocationFor(operation.publicationId);
      const effectiveAllocation = currentAllocation
        ? {
          allocationOrigin: currentAllocation.allocationOrigin,
          ...(currentAllocation.allocationOrigin === 'legacy'
            ? {}
            : { allocationRelayId: currentAllocation.allocationRelayId }),
        } as PublicationStorageAllocationPrincipal
        : allocation;
      try {
        appendOperation(publicationJournalEntry(operation, effectiveAllocation));
      } catch (error) {
        if (error instanceof RelayJournalCapacityError) return 'capacity-exhausted';
        throw error;
      }
      const applied = publicationStore.apply(operation);
      if (applied.status !== 'accepted') {
        throw new Error(`Cannot apply committed publication: ${applied.status}`);
      }
      replicaStorageLedger.record(operation.publicationId, reservedBytes, effectiveAllocation);
    }
    // Duplicate retries also repair a match whose atomic commit may have
    // failed after the publication itself reached disk.
    applyToMatchingIndex(operation);
    enforcePublicationExpiries();
    scheduleNextPublicationExpiry();
    return result.status;
  }

  function replicaPlacementPolicy(previous?: ReplicaPlacementIntentV1): {
    desiredReplicaCount: number;
    minimumHealthyReplicaCount: number;
  } {
    // An existing target remains a target for an update or tombstone. This
    // prevents a later operation from silently abandoning a relay that may
    // still hold an older, live version of the record.
    const desiredReplicaCount = Math.max(
      cfg.desiredReplicaCount,
      previous?.targetRelayIds.length ?? 0,
    );
    return {
      desiredReplicaCount,
      minimumHealthyReplicaCount: Math.min(cfg.minimumHealthyReplicaCount, desiredReplicaCount),
    };
  }

  function placementGroupId(operation: PublicationOperation): string | undefined {
    if (operation.kind === 'publication') return operation.groupId;
    return publicationStore.getRecord(operation.publicationId)?.groupId;
  }

  function selectReplicaTargets(
    operation: PublicationOperation,
    permanentlyRejectedRelayIds: readonly string[] = [],
    allowExpansion = true,
    additionallyRemovedRelayIds: readonly string[] = [],
  ): string[] {
    const current = placementTracker.getIntent(operation.publicationId);
    const policy = replicaPlacementPolicy(current);
    const permanentlyRejected = new Set(permanentlyRejectedRelayIds);
    const additionallyRemoved = new Set(additionallyRemovedRelayIds);
    const selected = new Set((current?.targetRelayIds ?? []).filter(relayId => (
      !permanentlyRejected.has(relayId) && !additionallyRemoved.has(relayId)
    )));
    const groupId = placementGroupId(operation);
    if (!groupId || !allowExpansion) return [...selected].sort();

    const invited = (id: string) => groupId === 'public' && bridgeGateway?.invited(id);
    const allocation = replicaStorageLedger.allocationFor(operation.publicationId);
    const delegatedPlacement = cfg.bridge && allocation?.allocationOrigin === 'replica';
    const eligiblePeers = [
      ...(outboundRelayLinks?.connectedPeers() ?? []),
      ...[...inboundRelayLinks]
        .filter(([relayId]) => approvedInboundTargets.has(relayId) || invited(relayId))
        .map(([relayId, link]) => ({
        relayId,
        endpoint: link.observedEndpoint,
        descriptor: link.descriptor,
        })),
    ]
      // RelayLinkManager only opens configured or otherwise explicit contacts.
      // Discovery observations never cause a connection or a placement target.
      .filter(peer => peer.relayId !== relayIdentity.did
        && (!delegatedPlacement || (bridgeGateway?.canHost(peer.relayId,allocation.allocationRelayId) && peer.relayId !== allocation.allocationRelayId))
        && (!learnedBridges.has(peer.relayId) || (groupId === 'public' && custodyBridges.has(peer.relayId)))
        && (peer.descriptor.reachability === 'direct'
          || (inboundRelayLinks.has(peer.relayId)
            && (approvedInboundTargets.has(peer.relayId) || invited(peer.relayId))))
        && peer.descriptor.capabilities.storesPublications
        && peer.descriptor.capabilities.replicaExchange
        && peer.descriptor.storage.availableBytes > 0
        && peer.descriptor.supportedGroups.includes(groupId)
        && !permanentlyRejected.has(peer.relayId)
        && !additionallyRemoved.has(peer.relayId));
    const candidates = prioritizeReplicaDiversity(
      eligiblePeers.sort((first, second) => {
        const firstScore = replicaTargetScore(operation.publicationId, first.relayId);
        const secondScore = replicaTargetScore(operation.publicationId, second.relayId);
        if (firstScore !== secondScore) return firstScore < secondScore ? -1 : 1;
        if (first.relayId === second.relayId) return 0;
        return first.relayId < second.relayId ? -1 : 1;
      }),
      selected, id => replicaHours.mask(id, Date.now()),
    ).sort((a,b) => Number(learnedBridges.has(a.relayId)) - Number(learnedBridges.has(b.relayId)));

    for (const candidate of candidates) {
      if (selected.size >= policy.desiredReplicaCount) break;
      selected.add(candidate.relayId);
    }
    return [...selected].sort();
  }

  function nextReplicaPlacementIntent(
    operation: PublicationOperation,
    {
      additionallyRejectedRelayIds = [],
      additionallyReconciliationRequiredRelayIds = [],
      additionallyReconciliationRequirements = [],
      additionallyRemovedRelayIds = [],
      allowExpansion = true,
    }: {
      additionallyRejectedRelayIds?: readonly string[];
      additionallyReconciliationRequiredRelayIds?: readonly string[];
      additionallyReconciliationRequirements?: readonly ReplicaReconciliationRequirementV1[];
      additionallyRemovedRelayIds?: readonly string[];
      allowExpansion?: boolean;
    } = {},
  ): ReplicaPlacementIntentV1 | undefined {
    if (!cfg.relayDiscovery || (!outboundRelayLinks && approvedInboundTargets.size === 0 && !bridgeGateway)) {
      return undefined;
    }
    const current = placementTracker.getIntent(operation.publicationId);
    const currentMatchesOperation = current !== undefined && placementMatchesOperation(current, operation);
    const currentRejections = currentMatchesOperation
      ? current.permanentlyRejectedRelayIds ?? []
      : [];
    const currentReconciliationRequired = currentMatchesOperation
      ? current.reconciliationRequiredRelayIds ?? []
      : [];
    const currentReconciliationRequirements = currentMatchesOperation
      ? current.reconciliationRequirements ?? []
      : [];
    const permanentlyRejectedRelayIds = [...new Set([
      ...currentRejections,
      ...additionallyRejectedRelayIds,
    ])].sort();
    const reconciliationRequiredRelayIds = [...new Set([
      ...currentReconciliationRequired,
      ...additionallyReconciliationRequiredRelayIds,
      ...additionallyReconciliationRequirements.map(requirement => requirement.relayId),
    ])].sort();
    const requirementsByRelayId = new Map<string, ReplicaReconciliationRequirementV1>();
    for (const requirement of [
      ...currentReconciliationRequirements,
      ...additionallyReconciliationRequirements,
    ]) {
      requirementsByRelayId.set(requirement.relayId, requirement);
    }
    const reconciliationRequirements = [...requirementsByRelayId.values()]
      .sort((first, second) => first.relayId.localeCompare(second.relayId));
    const policy = replicaPlacementPolicy(current);
    // Once a target signals a divergent or incompatible state, preserve the
    // existing exact-operation set and stop all automatic expansion. A later
    // local update/tombstone starts a fresh intent and clears this fence.
    const targetRelayIds = currentMatchesOperation && reconciliationRequiredRelayIds.length > 0
      ? current.targetRelayIds
      : selectReplicaTargets(
        operation,
        permanentlyRejectedRelayIds,
        allowExpansion && reconciliationRequiredRelayIds.length === 0,
        additionallyRemovedRelayIds,
      );
    return placementTracker.nextIntent(
      operation,
      targetRelayIds,
      policy,
      Date.now(),
      permanentlyRejectedRelayIds,
      reconciliationRequiredRelayIds,
      reconciliationRequirements,
    );
  }

  function replacePermanentlyRejectedReplicaTarget(receipt: RelayReplicaReceiptV1): boolean {
    if (!isPermanentReplicaRejection(receipt)
      || !placementTracker.canRecordPermanentRejection(receipt)) return false;
    const operation = publicationStore.get(receipt.publicationId);
    if (!operation) return false;
    // Do not select a replacement until every pending existing target in this
    // batch has answered. A later stale/terminal receipt must be able to fence
    // this operation before a newly selected relay ever receives it.
    const intent = nextReplicaPlacementIntent(operation, {
      additionallyRejectedRelayIds: [receipt.responderRelayId],
      allowExpansion: false,
    });
    if (!intent) return false;
    appendOperation({ kind: 'placement-intent', intent });
    if (!placementTracker.applyIntent(intent)) {
      throw new Error('Cannot apply permanent replica refusal placement intent');
    }
    log('warn', 'replica_target_rejected', {
      publicationId: receipt.publicationId,
      relayId: receipt.responderRelayId,
      reason: receipt.reason,
    });
    return true;
  }

  function replaceStaleOfflineReplicaTarget(
    operation: PublicationOperation,
    now = Date.now(),
  ): boolean {
    const current = placementTracker.getIntent(operation.publicationId);
    if (!current || !placementMatchesOperation(current, operation)
      || (current.reconciliationRequiredRelayIds ?? []).length > 0) return false;
    const connected = new Set(connectedRelayIds());
    for (const relayId of current.targetRelayIds) {
      if (connected.has(relayId)) continue;
      const offlineSince = replicaTargetOfflineSince.get(relayId) ?? startTime;
      if (now - offlineSince < cfg.replicaOfflineReplacementDelayMs) continue;
      const next = nextReplicaPlacementIntent(operation, {
        additionallyRemovedRelayIds: [relayId],
        allowExpansion: true,
      });
      // Do not discard durable evidence merely because a target is offline.
      // Rotate only when live eligible spares keep the placement at least as large.
      if (!next
        || next.targetRelayIds.includes(relayId)
        || next.targetRelayIds.length < current.targetRelayIds.length) continue;
      appendOperation({ kind: 'placement-intent', intent: next });
      if (!placementTracker.applyIntent(next)) {
        throw new Error('Cannot apply offline replica replacement intent');
      }
      log('warn', 'replica_offline_target_replaced', {
        publicationId: operation.publicationId,
        relayId,
        offlineMs: now - offlineSince,
      });
      queueReplicaRepair();
      return true;
    }
    return false;
  }

  async function acceptReplicaHandoffRequest(
    request: RelayReplicaHandoffRequestV1,
  ): Promise<{ accepted: boolean[]; safeElsewhere: boolean[] }> {
    if (stopping || !rateLimiter.checkMany(
      `relay:${request.retiringRelayId}`,
      'replica',
      request.operations.length,
    )) {
      return {
        accepted: request.operations.map(() => false),
        safeElsewhere: request.operations.map(() => false),
      };
    }
    const accepted: boolean[] = [];
    const safeElsewhere: boolean[] = [];
    for (const reference of request.operations) {
      const operation = publicationStore.get(reference.publicationId);
      const intent = placementTracker.getIntent(reference.publicationId);
      const receipts = placementTracker.receiptsFor(reference.publicationId);
      const retiringReceipt = receipts.find(receipt => (
        receipt.responderRelayId === request.retiringRelayId
        && receipt.operationSequence === reference.operationSequence
        && receipt.operationKind === reference.operationKind
        && receipt.operationSignature === reference.operationSignature
      ));
      const exact = operation !== undefined
        && operation.sequence === reference.operationSequence
        && operation.kind === reference.operationKind
        && operation.signature === reference.operationSignature;
      if (!exact || !intent || !placementMatchesOperation(intent, operation)
        || (intent.reconciliationRequiredRelayIds ?? []).length > 0
        || !intent.targetRelayIds.includes(request.retiringRelayId)
        || !retiringReceipt) {
        accepted.push(false);
        safeElsewhere.push(false);
        continue;
      }
      const alreadySafe = receipts.filter(receipt => (
        receipt.responderRelayId !== request.retiringRelayId
        && intent.targetRelayIds.includes(receipt.responderRelayId)
      )).length >= intent.minimumHealthyReplicaCount;
      const next = nextReplicaPlacementIntent(operation, {
        additionallyRejectedRelayIds: [request.retiringRelayId],
        allowExpansion: true,
      });
      if (!next || next.targetRelayIds.includes(request.retiringRelayId)) {
        accepted.push(false);
        safeElsewhere.push(false);
        continue;
      }
      appendOperation({ kind: 'placement-intent', intent: next });
      if (!placementTracker.applyIntent(next)) {
        throw new Error('Cannot apply graceful replica handoff placement intent');
      }
      accepted.push(true);
      safeElsewhere.push(alreadySafe);
      log('info', 'replica_handoff_accepted', {
        publicationId: reference.publicationId,
        retiringRelayId: request.retiringRelayId,
        safeElsewhere: alreadySafe,
      });
    }
    if (accepted.some(Boolean)) queueReplicaRepair();
    return { accepted, safeElsewhere };
  }

  function quarantineReplicaPlacement(receipt: RelayReplicaReceiptV1): boolean {
    if (!placementTracker.canRecordReconciliationRequirement(receipt)) return false;
    const operation = publicationStore.get(receipt.publicationId);
    if (!operation) return false;
    const intent = nextReplicaPlacementIntent(operation, {
      additionallyReconciliationRequiredRelayIds: [receipt.responderRelayId],
      additionallyReconciliationRequirements: isRelayReplicaReconciliationReceiptV1(receipt)
        ? [{ relayId: receipt.responderRelayId, rejection: receipt }]
        : [],
      allowExpansion: false,
    });
    if (!intent) return false;
    appendOperation({ kind: 'placement-intent', intent });
    if (!placementTracker.applyIntent(intent)) {
      throw new Error('Cannot apply reconciliation-required replica placement intent');
    }
    log('warn', 'replica_placement_quarantined', {
      publicationId: receipt.publicationId,
      relayId: receipt.responderRelayId,
      reason: receipt.reason,
    });
    return true;
  }

  function commitLocalPublicationOperation(operation: PublicationOperation): PublicationCommitStatus {
    const evaluation = publicationStore.evaluate(operation);
    if (evaluation.status !== 'accepted' && evaluation.status !== 'duplicate') return evaluation.status;
    if (evaluation.status === 'accepted' && !canReservePublicationStorage(operation, localAllocation())) {
      return 'capacity-exhausted';
    }

    // Intent is journaled before a new operation. If the process dies between
    // these two writes, replay ignores the unmatched intent; if both succeed,
    // repair can resume after restart without a client resubmission.
    const intent = nextReplicaPlacementIntent(operation);
    if (intent) appendOperation({ kind: 'placement-intent', intent });

    const status = commitPublicationOperation(operation, localAllocation());
    if ((status === 'accepted' || status === 'duplicate') && intent
      && !placementTracker.applyIntent(intent)) {
      throw new Error('Cannot apply committed replica placement intent');
    }
    // A duplicate client submission is an explicit idempotent retry. Refresh
    // all selected targets so a lost response can become an `already-stored`
    // receipt without turning the periodic repair loop into continuous probes.
    if (status === 'duplicate') replicaRefreshes.set(operation.publicationId, {
      operationSignature: operation.signature,
      targets: new Set(placementTracker.getIntent(operation.publicationId)?.targetRelayIds ?? []),
    });
    if (status === 'accepted' || status === 'duplicate') queueReplicaRepair();
    return status;
  }

  function queueReplicaRepair(): void {
    if (stopping) return;
    if (!outboundRelayLinks && approvedInboundTargets.size === 0 && !bridgeGateway) return;
    replicaRepairQueued = true;
    if (replicaRepairRunning || replicaRepairWakeupTimer) return;
    replicaRepairWakeupTimer = setTimeout(() => {
      replicaRepairWakeupTimer = null;
      void repairReplicaPlacements().catch(error => {
        log('warn', 'replica_repair_failed', { error: String(error) });
      });
    }, Math.floor(Math.random() * Math.min(250, cfg.replicaRepairIntervalMs)));
    replicaRepairWakeupTimer.unref?.();
  }

  function operationMatchesReplicaReceipt(
    operation: PublicationOperation,
    receipt: RelayReplicaReceiptV1,
  ): boolean {
    return operation.publicationId === receipt.publicationId
      && operation.sequence === receipt.operationSequence
      && operation.kind === receipt.operationKind
      && operation.signature === receipt.operationSignature;
  }

  function reconciliationRequirementForResponse(
    response: RelayReplicaReconciliationResponseV1,
  ): ReplicaReconciliationRequirementV1 | undefined {
    if (response.senderRelayId !== relayIdentity.did) return undefined;
    const intent = placementTracker.getIntent(response.publicationId);
    const operation = publicationStore.get(response.publicationId);
    if (!intent || !operation || !placementMatchesOperation(intent, operation)) return undefined;
    return (intent.reconciliationRequirements ?? []).find(requirement => (
      requirement.relayId === response.responderRelayId
      && requirement.rejection.senderRelayId === response.senderRelayId
      && requirement.rejection.responderRelayId === response.responderRelayId
      && requirement.rejection.requestId === response.rejectionRequestId
      && requirement.rejection.signature === response.rejectionSignature
      && operationMatchesReplicaReceipt(operation, requirement.rejection)
    ));
  }

  function selectReconciledOperation(
    candidates: Array<{
      requirement: ReplicaReconciliationRequirementV1;
      response: RelayReplicaReconciliationResponseV1;
    }>,
  ): {
    requirement: ReplicaReconciliationRequirementV1;
    response: RelayReplicaReconciliationResponseV1;
  } | undefined {
    const withOperation = candidates.filter((candidate): candidate is {
      requirement: ReplicaReconciliationRequirementV1;
      response: RelayReplicaReconciliationResponseV1 & { operation: PublicationOperation };
    } => candidate.response.status === 'operation' && candidate.response.operation !== null);
    if (withOperation.length === 0) return undefined;

    // A valid owner-signed withdrawal is absorbing, so it wins over every
    // live response without selecting a winner between live equivocations.
    const tombstones = withOperation.filter(candidate => (
      candidate.response.operation.kind === 'publication-tombstone'
    ));
    if (tombstones.length > 0) {
      return tombstones.reduce((selected, candidate) => (
        candidate.response.operation.sequence > selected.response.operation.sequence
          ? candidate
          : selected
      ));
    }

    const highestSequence = Math.max(...withOperation.map(candidate => candidate.response.operation.sequence));
    const highest = withOperation.filter(candidate => (
      candidate.response.operation.sequence === highestSequence
    ));
    const signatures = new Set(highest.map(candidate => candidate.response.operation.signature));
    if (signatures.size !== 1) return undefined;
    return highest[0];
  }

  function commitReconciledPublicationOperation(
    requirement: ReplicaReconciliationRequirementV1,
    response: RelayReplicaReconciliationResponseV1,
  ): boolean {
    const operation = response.operation;
    if (!operation || response.status !== 'operation') return false;
    const current = publicationStore.get(response.publicationId);
    const currentRequirement = reconciliationRequirementForResponse(response);
    if (!current || !currentRequirement
      || currentRequirement.relayId !== requirement.relayId
      || currentRequirement.rejection.signature !== requirement.rejection.signature) return false;
    if (operation.kind === 'publication' && !isPublicationActive(operation, Date.now())) return false;

    const evaluation = publicationStore.evaluate(operation);
    if (evaluation.status !== 'accepted') return false;
    const allocation = retainedPublicationAllocation(operation.publicationId);
    if (!allocation) return false;
    const reservedBytes = publicationStorageReservationBytes(
      operation,
      publicationStore.getRecord(operation.publicationId),
    );
    if (!replicaStorageLedger.canReserve(
      operation.publicationId,
      reservedBytes,
      allocation,
      publicationStorageQuotaBytes,
      maxReplicaStorageBytesPerRelay,
      false,
    )) return false;

    const entry: RelayReconciliationAdoptionLogEntry = {
      kind: 'reconciliation-adoption',
      rejection: requirement.rejection,
      response,
      allocation: journalAllocation(allocation),
    };
    appendOperation(entry);
    const applied = publicationStore.apply(operation);
    if (applied.status !== 'accepted') {
      throw new Error(`Cannot apply reconciled publication: ${applied.status}`);
    }
    replicaStorageLedger.record(operation.publicationId, reservedBytes, allocation);
    applyToMatchingIndex(operation);
    enforcePublicationExpiries();
    scheduleNextPublicationExpiry();
    if (!placementTracker.retireIntentIfMatches(current)) {
      throw new Error('Cannot retire reconciled replica placement intent');
    }
    replicaRefreshes.delete(operation.publicationId);
    log('info', 'replica_reconciliation_adopted', {
      publicationId: operation.publicationId,
      relayId: response.responderRelayId,
      kind: operation.kind,
      sequence: operation.sequence,
    });
    return true;
  }

  function reconcileReplicaResponses(
    responses: readonly RelayReplicaReconciliationResponseV1[],
  ): void {
    const candidatesByPublication = new Map<string, Array<{
      requirement: ReplicaReconciliationRequirementV1;
      response: RelayReplicaReconciliationResponseV1;
    }>>();
    for (const response of responses) {
      const requirement = reconciliationRequirementForResponse(response);
      if (!requirement) continue;
      log(response.status === 'rejected' ? 'warn' : 'info', 'replica_reconciliation', {
        publicationId: response.publicationId,
        relayId: response.responderRelayId,
        status: response.status,
        reason: response.reason,
      });
      if (response.status !== 'operation' || response.operation === null) continue;
      const candidates = candidatesByPublication.get(response.publicationId);
      const candidate = { requirement, response };
      if (candidates) candidates.push(candidate);
      else candidatesByPublication.set(response.publicationId, [candidate]);
    }
    for (const candidates of candidatesByPublication.values()) {
      const selected = selectReconciledOperation(candidates);
      if (selected) commitReconciledPublicationOperation(selected.requirement, selected.response);
    }
  }

  async function repairReplicaPlacements(): Promise<void> {
    if ((!outboundRelayLinks && approvedInboundTargets.size === 0 && !bridgeGateway)
      || replicaRepairRunning) return;
    replicaRepairRunning = true;
    try {
      replicaRepairQueued = false;
      await repairReplicaPlacementsOnce();
    } finally {
      replicaRepairRunning = false;
      if (replicaRepairQueued) queueReplicaRepair();
    }
  }

  async function repairReplicaPlacementsOnce(): Promise<void> {
    if (!outboundRelayLinks && approvedInboundTargets.size === 0 && !bridgeGateway) return;
    for (const [publicationId, refresh] of replicaRefreshes) {
      const operation = publicationStore.get(publicationId);
      if (!operation || operation.signature !== refresh.operationSignature
        || !placementTracker.getIntent(publicationId)
        || (operation.kind === 'publication' && !isPublicationActive(operation, Date.now()))) {
        replicaRefreshes.delete(publicationId);
      }
    }
    const repairOperations: PublicationOperation[] = [];
    const reconciliationRequirements: ReplicaReconciliationRequirementV1[] = [];
    for (const persistedIntent of placementTracker.listIntents()) {
      const operation = publicationStore.get(persistedIntent.publicationId);
      if (!operation || !placementMatchesOperation(persistedIntent, operation)) continue;
      if (operation.kind === 'publication' && !isPublicationActive(operation, Date.now())) continue;
      replaceStaleOfflineReplicaTarget(operation);
      const currentIntent = placementTracker.getIntent(operation.publicationId);
      if (!currentIntent || !placementMatchesOperation(currentIntent, operation)) continue;
      if ((currentIntent.reconciliationRequiredRelayIds ?? []).length > 0) {
        replicaRefreshes.delete(operation.publicationId);
        reconciliationRequirements.push(
          ...placementTracker.reconciliationRequirementsFor(operation.publicationId),
        );
        continue;
      }
      repairOperations.push(operation);
    }

    const connected = new Set(connectedRelayIds());
    replicaBackoff.prune(connected);
    const eligible = (id: string) => connected.has(id) && replicaBackoff.ready(id);
    const reconciliationBatch = reconciliationScheduler.take(
      reconciliationRequirements.filter(r => eligible(r.rejection.responderRelayId)),
      MAX_REPLICA_RECONCILIATIONS_PER_REPAIR,
    );
    const outboundIds = new Set(outboundRelayLinks?.status().connectedRelayIds ?? []);
    const reconciliationReceipts = reconciliationBatch.map(requirement => requirement.rejection);
    const reconciliationResponses = [
      ...(outboundRelayLinks
        ? await outboundRelayLinks.reconcileReplicaReceipts(reconciliationReceipts)
        : []),
      ...(await Promise.allSettled(reconciliationReceipts
        .filter(receipt => !outboundIds.has(receipt.responderRelayId)
          && inboundRelayLinks.has(receipt.responderRelayId))
        .map(receipt => reverseReplicaRequests.reconcileReplica(
          receipt.responderRelayId, receipt,
        )))).flatMap(result => result.status === 'fulfilled' ? [result.value] : []),
    ];
    replicaBackoff.observe(reconciliationReceipts.map(r => r.responderRelayId), reconciliationResponses);
    reconcileReplicaResponses(reconciliationResponses);

    const dueInventoryReceipts = repairOperations.flatMap(operation => (
      placementTracker.inventoryDueReceipts(operation.publicationId, cfg.replicaInventoryIntervalMs)
    ));
    const inventoryBatch = inventoryScheduler.take(
      dueInventoryReceipts.filter(r => eligible(r.responderRelayId)),
      MAX_REPLICA_INVENTORY_CHECKS_PER_REPAIR,
    );
    const reverseInventoryBatches = new Map<string, RelayReplicaReceiptV1[]>();
    for (const receipt of inventoryBatch) {
      if (outboundIds.has(receipt.responderRelayId)
        || !inboundRelayLinks.has(receipt.responderRelayId)) continue;
      const batch = reverseInventoryBatches.get(receipt.responderRelayId) ?? [];
      batch.push(receipt);
      reverseInventoryBatches.set(receipt.responderRelayId, batch);
    }
    const inventoryResponses = [
      ...(outboundRelayLinks
        ? await outboundRelayLinks.checkReplicaReceiptBatches(inventoryBatch)
        : []),
      ...(await Promise.allSettled([...reverseInventoryBatches].flatMap(([relayId, receipts]) => {
        const requests = [];
        for (let index = 0; index < receipts.length;
          index += MAX_RELAY_REPLICA_INVENTORY_BATCH_RECEIPTS) {
          requests.push(reverseReplicaRequests.checkReplicaBatch(
            relayId, receipts.slice(index, index + MAX_RELAY_REPLICA_INVENTORY_BATCH_RECEIPTS),
          ));
        }
        return requests;
      }))).flatMap(result => result.status === 'fulfilled' ? [result.value] : []),
    ];
    replicaBackoff.observe(inventoryBatch.map(r => r.responderRelayId), inventoryResponses);
    for (const response of inventoryResponses) {
      const recordedCount = placementTracker.recordInventoryBatchResponse(response);
      log(response.status === 'rejected' ? 'warn' : 'info', 'replica_inventory_batch', {
        relayId: response.responderRelayId,
        status: response.status,
        reason: response.reason,
        receiptCount: response.receiptSignatures.length,
        recordedCount,
      });
    }

    const outboundDescriptors = new Map(
      outboundRelayLinks?.connectedPeers().map(peer => [peer.relayId, peer.descriptor]),
    );
    for (const operation of repairOperations) {
      const status = placementTracker.statusFor(operation.publicationId);
      // Inventory checks await network I/O. A local update or tombstone may
      // have committed while they were in flight; never send the older queued
      // operation to targets chosen for that newer placement generation.
      if (!status || !placementMatchesOperation(status.intent, operation)) continue;
      if (status.reconciliationRequired) {
        replicaRefreshes.delete(operation.publicationId);
        continue;
      }
      let refresh = replicaRefreshes.get(operation.publicationId);
      if (refresh && refresh.operationSignature !== operation.signature) {
        replicaRefreshes.delete(operation.publicationId); refresh = undefined;
      }
      if (refresh) {
        for (const target of refresh.targets) {
          if (!status.intent.targetRelayIds.includes(target)) refresh.targets.delete(target);
        }
        if (refresh.targets.size === 0) replicaRefreshes.delete(operation.publicationId);
      }
      // Prior holders remain withdrawal targets even after a group change.
      const targetRelayIds = [...new Set([...status.pendingRelayIds, ...(refresh?.targets ?? [])])]
        .filter(id => eligible(id) && (operation.kind === 'publication-tombstone'
          || canShareFingerprint(outboundDescriptors.get(id) ?? inboundRelayLinks.get(id)?.descriptor, operation.groupId)));
      if (targetRelayIds.length === 0) continue;
      const receipts = [
        ...(outboundRelayLinks
          ? await outboundRelayLinks.replicateTo(operation, targetRelayIds)
          : []),
        ...(await Promise.allSettled(targetRelayIds
          .filter(relayId => !outboundIds.has(relayId) && inboundRelayLinks.has(relayId)
            && (operation.kind === 'publication-tombstone'
              || canShareFingerprint(inboundRelayLinks.get(relayId)?.descriptor, operation.groupId)))
          .map(relayId => reverseReplicaRequests.placeReplica(relayId, operation))))
          .flatMap(result => result.status === 'fulfilled' ? [result.value] : []),
      ];
      replicaBackoff.observe(targetRelayIds, receipts);
      for (const receipt of receipts) {
        const quarantined = quarantineReplicaPlacement(receipt);
        const replaced = quarantined ? false : replacePermanentlyRejectedReplicaTarget(receipt);
        if (placementTracker.canRecordReceipt(receipt)) {
          appendOperation({ kind: 'placement-receipt', receipt });
          if (!placementTracker.recordReceipt(receipt)) {
            throw new Error('Cannot apply committed replica durability receipt');
          }
        }
        if ((receipt.status === 'stored' || receipt.status === 'already-stored') && operation.kind === 'publication'
          && operation.groupId === 'public') bridgeGateway?.confirmPublicCopy(receipt.responderRelayId);
        log(receipt.status === 'rejected' ? 'warn' : 'info', 'replica_receipt', {
          publicationId: receipt.publicationId,
          relayId: receipt.responderRelayId,
          status: receipt.status,
          reason: receipt.reason,
        });
        if (quarantined || replaced) queueReplicaRepair();
        refresh?.targets.delete(receipt.responderRelayId);
      }
      // Offline targets and lost replies retain their explicit retry. Clear only
      // answered targets, so one offline volunteer does not repeatedly probe peers
      // that already answered. A newer client retry may have arrived during I/O.
      if (refresh?.targets.size === 0 && replicaRefreshes.get(operation.publicationId) === refresh) {
        replicaRefreshes.delete(operation.publicationId);
      }
    }

    // Process existing targets before expansion so a signed stale/terminal
    // response in this pass can fence the operation before a fresh volunteer
    // receives it. A missing response remains an availability failure rather
    // than evidence of divergent state, so the existing target stays pending
    // while another live volunteer can still fill an underfull placement.
    for (const operation of repairOperations) {
      const status = placementTracker.statusFor(operation.publicationId);
      if (!status || !placementMatchesOperation(status.intent, operation)
        || status.reconciliationRequired) continue;
      const expandedIntent = nextReplicaPlacementIntent(operation);
      if (!expandedIntent) continue;
      appendOperation({ kind: 'placement-intent', intent: expandedIntent });
      if (!placementTracker.applyIntent(expandedIntent)) {
        throw new Error('Cannot apply expanded replica placement intent');
      }
      queueReplicaRepair();
    }
    await syncReplicaMailboxes();
    await syncRelationshipMailboxes();
  }

  async function syncReplicaMailboxes(): Promise<void> {
    if (!outboundRelayLinks && approvedInboundTargets.size === 0 && !bridgeGateway) return;
    const connected = new Set([
      ...(outboundRelayLinks?.connectedPeers() ?? []).map(peer => peer.descriptor),
      ...Array.from(inboundRelayLinks.values(), link => link.descriptor),
    ].filter(descriptor => descriptor.capabilities.storesMailboxes).map(descriptor => descriptor.relayId));
    const candidates: Array<{ publicationId: string; relayId: string; receipt: RelayReplicaReceiptV1 }> = [];
    for (const intent of placementTracker.listIntents()) {
      const operation = publicationStore.get(intent.publicationId);
      const record = publicationStore.getRecord(intent.publicationId);
      const status = placementTracker.statusFor(intent.publicationId);
      if (!operation || !record || !status || !placementMatchesOperation(intent, operation)) continue;
      for (const relayId of status.confirmedRelayIds) {
        if (!connected.has(relayId)) continue;
        const receipt = placementTracker.receiptsFor(intent.publicationId)
          .find(candidate => candidate.responderRelayId === relayId
            && operationMatchesReplicaReceipt(operation, candidate));
        if (receipt) candidates.push({ publicationId: intent.publicationId, relayId, receipt });
      }
    }
    if (candidates.length === 0) {
      mailboxSyncCursors.clear();
      mailboxSyncNextAt.clear();
      return;
    }
    const activeKeys = new Set(candidates.map(candidate => (
      `${candidate.publicationId}:${candidate.relayId}`
    )));
    for (const key of mailboxSyncCursors.keys()) {
      if (!activeKeys.has(key)) mailboxSyncCursors.delete(key);
    }
    for (const key of mailboxSyncNextAt.keys()) {
      if (!activeKeys.has(key)) mailboxSyncNextAt.delete(key);
    }
    candidates.sort((a, b) => a.publicationId.localeCompare(b.publicationId)
      || a.relayId.localeCompare(b.relayId));
    const start = mailboxSyncOffset % candidates.length;
    const selected = [...candidates.slice(start), ...candidates.slice(0, start)]
      .slice(0, MAX_MAILBOX_SYNCS_PER_REPAIR);
    mailboxSyncOffset = (start + selected.length) % candidates.length;
    await Promise.all(selected.map(async ({ publicationId, relayId, receipt }) => {
      const key = `${publicationId}:${relayId}`;
      if (!replicaBackoff.ready(relayId) || (mailboxSyncNextAt.get(key) ?? 0) > Date.now()) return;
      mailboxSyncNextAt.set(key, Date.now() + MIN_MAILBOX_SYNC_INTERVAL_MS);
      const record = publicationStore.getRecord(publicationId);
      if (!record) return;
      const localEvents = mailboxStore.events(record.mailbox.id);
      const cursors = mailboxSyncCursors.get(key) ?? { send: 0, receive: 0 };
      const sendCursor = cursors.send < localEvents.length ? cursors.send : 0;
      const page = localEvents.slice(sendCursor, sendCursor + MAX_RELAY_MAILBOX_SYNC_EVENTS);
      try {
        const response = outboundRelayLinks?.status().connectedRelayIds.includes(relayId)
          ? await outboundRelayLinks.syncMailbox(relayId, receipt, cursors.receive, page)
          : await reverseReplicaRequests.syncMailbox(relayId, receipt, cursors.receive, page);
        replicaBackoff.observe([relayId], response.status === 'ok' ? [{ responderRelayId: relayId, reason: null }] : []);
        const current = publicationStore.get(publicationId);
        const intent = placementTracker.getIntent(publicationId);
        if (response.status !== 'ok' || !current || !intent
          || !operationMatchesReplicaReceipt(current, receipt)
          || !intent.targetRelayIds.includes(relayId)) return;
        for (const event of response.events) {
          if (!commitMailboxReplicaEvent(publicationId, event)) {
            log('warn', 'mailbox_sync_receive_rejected', { publicationId, relayId });
            return;
          }
        }
        mailboxSyncCursors.set(key, {
          send: sendCursor + page.length < localEvents.length ? sendCursor + page.length : 0,
          receive: response.nextCursor,
        });
      } catch (error) {
        replicaBackoff.observe([relayId], []);
        log('warn', 'mailbox_sync_failed', { publicationId, relayId, error: String(error) });
      }
    }));
  }

  /** Relationship mailboxes have no publication receipt; retain their signed client operations as repair proofs. */
  function relationshipMailboxEvents(now = Date.now()): Map<string, RelayRelationshipMailboxEventV1[]> {
    const mailboxes = new Map<string, RelayRelationshipMailboxEventV1[]>();
    for (const { entry } of operationLog.entries) {
      let mailboxId: string;
      let event: RelayRelationshipMailboxEventV1;
      if (entry.kind === 'mailbox-deposit' && entry.request.kind === 'relationship-mailbox-deposit') {
        const envelope = entry.request.envelope;
        if (envelope.expiresAt <= now || (!mailboxStore.hasEnvelope(envelope.mailboxId, envelope.envelopeId)
          && !mailboxStore.hasAcknowledgedEnvelope(envelope.mailboxId, envelope.envelopeId, now))) continue;
        mailboxId = envelope.mailboxId;
        event = { kind: 'deposit', request: entry.request };
      } else if (entry.kind === 'mailbox-ack'
        && entry.request.kind === 'relationship-mailbox-request') {
        if (!entry.request.envelopeIds.some(id => mailboxStore.hasAcknowledgedEnvelope(
          entry.request.mailboxId, id, now,
        ))) continue;
        mailboxId = entry.request.mailboxId;
        event = { kind: 'ack', request: entry.request };
      } else continue;
      const events = mailboxes.get(mailboxId) ?? [];
      events.push(event);
      mailboxes.set(mailboxId, events);
    }
    return mailboxes;
  }

  async function syncRelationshipMailboxes(): Promise<void> {
    if (!outboundRelayLinks && approvedInboundTargets.size === 0 && !bridgeGateway) return;
    const byMailbox = relationshipMailboxEvents();
    const peers = [
      ...(outboundRelayLinks?.connectedPeers() ?? []),
      ...[...inboundRelayLinks]
        .filter(([relayId]) => approvedInboundTargets.has(relayId))
        .map(([relayId, link]) => ({
          relayId, endpoint: link.observedEndpoint, descriptor: link.descriptor,
        })),
    ].filter(peer => peer.relayId !== relayIdentity.did
      && !learnedBridges.has(peer.relayId) && !bridgeGateway?.invited(peer.relayId)
      && peer.descriptor.capabilities.storesMailboxes
      && peer.descriptor.capabilities.replicaExchange);
    const candidates: Array<{ mailboxId: string; relayId: string }> = [];
    for (const mailboxId of byMailbox.keys()) {
      const ordered = prioritizeReplicaDiversity([...peers].sort((a, b) =>
        replicaTargetScore(mailboxId, a.relayId).localeCompare(replicaTargetScore(mailboxId, b.relayId))));
      for (const peer of ordered.slice(0, cfg.desiredReplicaCount)) {
        candidates.push({ mailboxId, relayId: peer.relayId });
      }
    }
    const activeKeys = new Set(candidates.map(({ mailboxId, relayId }) => `${mailboxId}:${relayId}`));
    for (const key of relationshipMailboxSyncCursors.keys()) {
      if (!activeKeys.has(key)) relationshipMailboxSyncCursors.delete(key);
    }
    for (const key of relationshipMailboxSyncNextAt.keys()) {
      if (!activeKeys.has(key)) relationshipMailboxSyncNextAt.delete(key);
    }
    if (candidates.length === 0) return;
    candidates.sort((a, b) => a.mailboxId.localeCompare(b.mailboxId) || a.relayId.localeCompare(b.relayId));
    const start = relationshipMailboxSyncOffset % candidates.length;
    const selected = [...candidates.slice(start), ...candidates.slice(0, start)]
      .slice(0, MAX_MAILBOX_SYNCS_PER_REPAIR);
    relationshipMailboxSyncOffset = (start + selected.length) % candidates.length;
    const outboundIds = new Set(outboundRelayLinks?.status().connectedRelayIds ?? []);
    await Promise.all(selected.map(async ({ mailboxId, relayId }) => {
      const key = `${mailboxId}:${relayId}`;
      if (!replicaBackoff.ready(relayId) || (relationshipMailboxSyncNextAt.get(key) ?? 0) > Date.now()) return;
      relationshipMailboxSyncNextAt.set(key, Date.now() + MIN_MAILBOX_SYNC_INTERVAL_MS);
      const events = byMailbox.get(mailboxId) ?? [];
      const cursors = relationshipMailboxSyncCursors.get(key) ?? { send: 0, receive: 0 };
      const sendCursor = cursors.send < events.length ? cursors.send : 0;
      const page = events.slice(sendCursor, sendCursor + MAX_RELAY_MAILBOX_SYNC_EVENTS);
      try {
        const response = outboundIds.has(relayId)
          ? await outboundRelayLinks!.syncRelationshipMailbox(relayId, mailboxId, cursors.receive, page)
          : await reverseReplicaRequests.syncRelationshipMailbox(relayId, mailboxId, cursors.receive, page);
        replicaBackoff.observe([relayId], response.status === 'ok' ? [{ responderRelayId: relayId, reason: null }] : []);
        if (response.status !== 'ok') return;
        for (const event of response.events) {
          if (!commitRelationshipMailboxReplicaEvent(mailboxId, event)) {
            log('warn', 'relationship_mailbox_sync_receive_rejected', { mailboxId, relayId });
            return;
          }
        }
        relationshipMailboxSyncCursors.set(key, {
          send: sendCursor + page.length < events.length ? sendCursor + page.length : 0,
          receive: response.nextCursor,
        });
      } catch (error) {
        replicaBackoff.observe([relayId], []);
        log('warn', 'relationship_mailbox_sync_failed', { mailboxId, relayId, error: String(error) });
      }
    }));
  }

  function commitRelationshipMailboxReplicaEvent(
    mailboxId: string, event: RelayRelationshipMailboxEventV1,
  ): boolean {
    if (event.kind === 'deposit') {
      if (event.request.recipientMailboxId !== mailboxId) return false;
      const result = commitMailboxDeposit(event.request);
      return result === 'accepted' || result === 'duplicate' || result === 'expired';
    }
    if (event.request.mailboxId !== mailboxId || event.request.action !== 'ack') return false;
    commitMailboxAcknowledgement(event.request);
    return true;
  }

  function applyToMatchingIndex(operation: PublicationOperation, trackStats = true): void {
    if (operation.kind === 'publication-tombstone' || operation.sequence !== 0) wakes?.cancel(operation.publicationId);
    if (operation.kind === 'publication-tombstone') {
      engine.withdraw(operation.publicationId, operation.publicationId);
      return;
    }
    const notifications = engine.replaceAndMatch(
      decodeBase64(operation.fingerprint.value),
      {
        did: operation.publicationId,
        itemId: operation.publicationId,
        itemType: operation.itemType,
        scope: `${operation.groupId}\n${operation.fingerprint.algorithm}:${operation.fingerprint.bits}:${operation.fingerprint.epoch}`,
        expiresAt: operation.expiresAt,
      },
      cfg.matchK,
      cfg.matchThreshold,
      false,
      trackStats,
    );
    for (const notification of notifications) commitMatch(notification);
  }

  function enforcePublicationExpiries(now = Date.now()): number {
    const removed = engine.expirePublications(now);
    wakes?.prune(now);
    const removedEnvelopes = mailboxStore.purgeExpired(now);
    if (removed > 0) log('info', 'publications_expired', { count: removed });
    if (removedEnvelopes > 0) {
      mailboxExpiredSinceCompaction += removedEnvelopes;
      log('info', 'mailbox_entries_expired', { count: removedEnvelopes });
    }
    return removed;
  }

  function scheduleNextPublicationExpiry(now = Date.now()): void {
    if (publicationExpiryTimer) clearTimeout(publicationExpiryTimer);
    publicationExpiryTimer = null;
    const expiresAt = publicationStore.nextExpiryAfter(now);
    if (expiresAt === undefined) return;
    const delay = Math.max(1, Math.min(expiresAt - now, MAX_TIMEOUT_DELAY_MS));
    publicationExpiryTimer = setTimeout(() => {
      publicationExpiryTimer = null;
      enforcePublicationExpiries();
      scheduleNextPublicationExpiry();
    }, delay);
    publicationExpiryTimer.unref?.();
  }

  function replicaPlacementMetrics(): {
    intentCount: number;
    receiptCount: number;
    minimumConfirmedCount: number;
  } {
    let receiptCount = 0;
    let minimumConfirmedCount = 0;
    const intents = placementTracker.listIntents();
    for (const intent of intents) {
      const status = placementTracker.statusFor(intent.publicationId);
      if (!status) continue;
      receiptCount += status.confirmedReplicaCount;
      if (status.minimumConfirmed) minimumConfirmedCount++;
    }
    return { intentCount: intents.length, receiptCount, minimumConfirmedCount };
  }

  function resourceMetrics(): Pick<RelayStats,
    'transport_ingress_bytes' | 'transport_egress_bytes' | 'process_cpu_milliseconds'
    | 'lan_ingress_bytes' | 'lan_egress_bytes'
    | 'data_file_bytes' | 'diagnostic_log' | 'publication_commitment_floor_bytes'
    | 'mailbox_commitment_floor_bytes' | 'journal_commitment_floor_bytes'> {
    const traffic = trafficMeter.snapshot();
    const hasPublicationObligations = replicaStorageLedger.reservedBytes > 0;
    const journalReserve = JOURNAL_TERMINAL_RESERVE_BYTES
      * (publicationStore.liveRecordCount
        + (hasPublicationObligations && publicationStore.firstSeenTombstoneCount === 0 ? 1 : 0))
      + JOURNAL_ACK_RESERVE_BYTES * mailboxStore.envelopeCount;
    return {
      transport_ingress_bytes: traffic.ingressBytes,
      transport_egress_bytes: traffic.egressBytes,
      lan_ingress_bytes: traffic.lanIngressBytes,
      lan_egress_bytes: traffic.lanEgressBytes,
      process_cpu_milliseconds: Math.floor(traffic.cpuMicros / 1_000),
      data_file_bytes: relayDataFileBytes(cfg.persistDir),
      diagnostic_log: diagnosticLogStatus(),
      publication_commitment_floor_bytes: hasPublicationObligations
        ? replicaStorageLedger.reservedBytes + FIRST_SEEN_TOMBSTONE_RESERVE_BYTES : 0,
      mailbox_commitment_floor_bytes: mailboxStore.commitmentFloorBytes,
      journal_commitment_floor_bytes: 2 * (operationLog.byteLength + journalReserve),
    };
  }

  function liveLinkMetrics(): Pick<RelayStats,
    'connected_relays' | 'inbound_authenticated_relays'
    | 'outbound_authenticated_relays' | 'connected_query_peers'
    | 'peer_confirmed_direct_endpoints'> {
    return {
      connected_relays: connectedRelayIds().length,
      inbound_authenticated_relays: [...inboundRelayLinks.values()]
        .filter(link => link.socket.readyState === WebSocket.OPEN).length,
      outbound_authenticated_relays: outboundRelayLinks?.connectedPeers().length ?? 0,
      connected_query_peers: new Set((cfg.relayDiscovery?.supportedGroups ?? [])
        .flatMap(groupId => [...eligibleQueryPeers(groupId).keys()])).size,
      peer_confirmed_direct_endpoints: directReachability.confirmedEndpointCount(
        getOwnRelayDescriptor(),
      ),
    };
  }

  function handleHttpRequest(req: { url?: string; method?: string }, res: {
    writeHead: (code: number, headers?: Record<string, string>) => void;
    end: (body?: string) => void;
  }): void {
    if (req.url === '/health' && req.method === 'GET') {
      const ready = !stopping && cfg.admissionVerifier?.isReady?.() !== false;
      res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: ready ? 'ok' : 'admission_starting' }));
      return;
    }
    if (req.url === '/relay-descriptor' && req.method === 'GET') {
      const descriptor = getOwnRelayDescriptor();
      if (!descriptor) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'relay_discovery_disabled' }));
        return;
      }
      res.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json',
      });
      res.end(JSON.stringify(descriptor));
      return;
    }
    if (req.url?.startsWith('/stats') && req.method === 'GET') {
      // These metrics include exact publication and capacity activity. Keep
      // the programmatic getStats() API for an embedding operator, but never
      // expose this HTTP endpoint without an explicit administrator key.
      if (!cfg.adminApiKey) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'stats_disabled' }));
        return;
      }
      const url = new URL(req.url, 'http://localhost');
      if (url.searchParams.get('key') !== cfg.adminApiKey) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      enforcePublicationExpiries();
      const stats = engine.getStats();
      const placement = replicaPlacementMetrics();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        relay_id: relayIdentity.did,
        admission_ready: !stopping && cfg.admissionVerifier?.isReady?.() !== false,
        history: cfg.historyHealth?.() ?? null,
        ...resourceMetrics(),
        indexed_embeddings: stats.total,
        stored_publications: publicationStore.size,
        active_publications: publicationStore.activeRecords().length,
        leased_active_publications: leasedIndexes.activeRecords(Date.now()).length,
        retained_tombstones: publicationStore.tombstoneCount,
        publication_storage_quota_bytes: publicationStorageQuotaBytes,
        publication_storage_withdrawal_reserve_bytes: Math.min(
          FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
          publicationStorageQuotaBytes,
        ),
        publication_storage_reserved_bytes: replicaStorageLedger.reservedBytes,
        publication_storage_available_bytes: Math.max(
          0,
          allocatablePublicationStorageBytes - replicaStorageLedger.reservedBytes,
        ),
        replica_storage_reserved_bytes: replicaStorageLedger.replicaReservedBytes,
        replica_storage_relays: replicaStorageLedger.replicaRelayCount,
        legacy_unattributed_storage_reserved_bytes:
          replicaStorageLedger.legacyUnattributedReservedBytes,
        mailbox_envelopes: mailboxStore.envelopeCount,
        mailbox_storage_quota_bytes: maxMailboxStorageBytes,
        mailbox_storage_reserved_bytes: mailboxStore.retainedBytes,
        journal_storage_quota_bytes: maxJournalStorageBytes,
        journal_bytes: operationLog.byteLength,
        stored_matches: matchStore.size,
        journal_entries: operationLog.length,
        connected_nodes: 0,
        matches_today: stats.matchesToday,
        known_relays: relayDirectory.size(),
        ...liveLinkMetrics(),
        durability_receipts: placement.receiptCount,
        placement_intents: placement.intentCount,
        minimum_confirmed_placements: placement.minimumConfirmedCount,
        uptime: Math.floor((Date.now() - startTime) / 1000),
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  }

  function createReplicaReceiptResponse(
    request: RelayReplicaPutV1,
    result: {
      status: 'stored' | 'already-stored' | 'rejected';
      reason?: RelayReplicaRejectionReasonV1;
    },
  ): string | undefined {
    try {
      const receipt = createRelayReplicaReceiptV1(
        request, relayIdentity, result, Date.now(), replicaReceiptPolicy.requireHybrid,
      );
      return serializeRelayReplicaReceiptFrameV1(createRelayReplicaReceiptFrameV1(receipt));
    } catch (error) {
      log('warn', 'replica_receipt_failed', {
        publicationId: request.operation.publicationId,
        error: String(error),
      });
      return undefined;
    }
  }

  function sendReplicaReceiptResponse(ws: WebSocket, response: string): void {
    ws.send(response, error => {
      if (error) ws.terminate();
    });
  }

  function sendReplicaReceipt(
    ws: WebSocket,
    request: RelayReplicaPutV1,
    result: {
      status: 'stored' | 'already-stored' | 'rejected';
      reason?: RelayReplicaRejectionReasonV1;
    },
  ): string | undefined {
    const response = createReplicaReceiptResponse(request, result);
    if (response) sendReplicaReceiptResponse(ws, response);
    else ws.terminate();
    return response;
  }

  function replicaReplayKey(
    kind: 'placement' | 'inventory' | 'inventory-batch' | 'reconciliation',
    requestId: string,
  ): string {
    return `${kind}:${requestId}`;
  }

  function pruneSeenRelayReplicaRequests(now = Date.now()): void {
    for (const [requestId, request] of seenRelayReplicaRequests) {
      if (request.expiresAt > now) continue;
      seenRelayReplicaRequests.delete(requestId);
      const current = seenRelayReplicaRequestCounts.get(request.senderRelayId) ?? 0;
      if (current <= 1) seenRelayReplicaRequestCounts.delete(request.senderRelayId);
      else seenRelayReplicaRequestCounts.set(request.senderRelayId, current - 1);
    }
  }

  function reserveSeenRelayReplicaRequest(
    kind: 'placement' | 'inventory' | 'inventory-batch' | 'reconciliation',
    request:
      | RelayReplicaPutV1
      | RelayReplicaInventoryRequestV1
      | RelayReplicaInventoryBatchRequestV1
      | RelayReplicaReconciliationRequestV1,
  ): {
    expiresAt: number;
    senderRelayId: string;
    requestSignature: string;
    response?: string;
    responseGroup?: string;
  } | undefined {
    if (seenRelayReplicaRequests.size >= MAX_SEEN_REPLICA_REQUESTS
      || (seenRelayReplicaRequestCounts.get(request.senderRelayId) ?? 0)
        >= MAX_SEEN_REPLICA_REQUESTS_PER_RELAY) return undefined;
    const entry = {
      expiresAt: request.expiresAt,
      senderRelayId: request.senderRelayId,
      requestSignature: request.signature,
    };
    seenRelayReplicaRequests.set(replicaReplayKey(kind, request.requestId), entry);
    seenRelayReplicaRequestCounts.set(
      request.senderRelayId,
      (seenRelayReplicaRequestCounts.get(request.senderRelayId) ?? 0) + 1,
    );
    return entry;
  }

  function handleReplicaPlacement(
    ws: WebSocket,
    raw: string,
    linkedRelayId: string,
    outboundDescriptor?: RelayDescriptorV1,
  ): void {
    let frame: ReturnType<typeof parseRelayReplicaPutFrameV1>;
    try {
      frame = parseRelayReplicaPutFrameV1(raw);
    } catch {
      ws.close(4000, 'invalid_replica_placement');
      return;
    }
    const request = frame.request;
    const now = Date.now();
    const publicOnly = learnedBridges.has(linkedRelayId) || bridgeGateway?.invited(linkedRelayId);
    const priorAllocation = replicaStorageLedger.allocationFor(request.operation.publicationId);
    if ((publicOnly && placementGroupId(request.operation) !== 'public'
          && !(request.operation.kind !== 'publication' && priorAllocation?.allocationOrigin === 'replica' && priorAllocation.allocationRelayId === linkedRelayId))
      || request.senderRelayId !== linkedRelayId
      || !isRelayReplicaPutActiveV1(request, now)) {
      ws.close(4003, 'unauthenticated_replica_placement');
      return;
    }
    if (!authorizedReplicaPeer(ws, linkedRelayId, outboundDescriptor)) {
      ws.close(4003, 'replica_exchange_not_advertised');
      return;
    }
    pruneSeenRelayReplicaRequests(now);
    const replay = seenRelayReplicaRequests.get(replicaReplayKey('placement', request.requestId));
    if (replay) {
      if (replay.senderRelayId !== request.senderRelayId
        || replay.requestSignature !== request.signature) {
        ws.close(4003, 'replayed_replica_placement');
        return;
      }
      if (replay.response) sendReplicaReceiptResponse(ws, replay.response);
      else ws.close(4008, 'replica_response_unavailable');
      return;
    }

    if (!rateLimiter.check(`relay:${linkedRelayId}`, 'replica')) {
      sendReplicaReceipt(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const replayEntry = reserveSeenRelayReplicaRequest('placement', request);
    if (!replayEntry) {
      sendReplicaReceipt(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const respond = (result: {
      status: 'stored' | 'already-stored' | 'rejected';
      reason?: RelayReplicaRejectionReasonV1;
    }): void => {
      const response = sendReplicaReceipt(ws, request, result);
      if (response) replayEntry.response = response;
    };
    const operation = request.operation;
    if (operation.kind === 'publication'
      && !publicationStore.get(operation.publicationId)
      && cfg.acceptNewWork?.(Buffer.byteLength(raw, 'utf8')) === false) {
      respond({ status: 'rejected', reason: 'rate-limited' });
      return;
    }
    if (operation.kind === 'publication') {
      if (!isPublicationActive(operation, now)) {
        respond({ status: 'rejected', reason: 'expired' });
        return;
      }
      if (!cfg.relayDiscovery?.supportedGroups.includes(operation.groupId)) {
        respond({ status: 'rejected', reason: 'unsupported-group' });
        return;
      }
    }

    let status: PublicationCommitStatus;
    try {
      status = commitPublicationOperation(operation, replicaAllocation(linkedRelayId));
    } catch (error) {
      log('error', 'replica_commit_failed', {
        publicationId: operation.publicationId,
        senderRelayId: linkedRelayId,
        error: String(error),
      });
      respond({ status: 'rejected', reason: 'persistence-failed' });
      return;
    }

    if (status === 'accepted' || status === 'duplicate') {
      // Only a configured storage controller can delegate public replica placement to this bridge.
      // Keep the replica allocation and its quota; forwarding is limited to enrolled successors.
      if ((cfg.bridge?.targetIds.includes(linkedRelayId) || bridgeGateway?.invited(linkedRelayId)) &&
          (operation.kind === 'publication' ? operation.groupId === 'public' : placementTracker.getIntent(operation.publicationId))) {
        const intent = nextReplicaPlacementIntent(operation);
        if (intent) {
          appendOperation({kind:'placement-intent',intent});
          placementTracker.applyIntent(intent);
        }
        queueReplicaRepair();
      }
      respond({
        status: status === 'accepted' ? 'stored' : 'already-stored',
      });
    } else {
      respond({
        status: 'rejected',
        reason: replicaRejectionReason(status),
      });
    }
    log('info', 'replica_operation', {
      publicationId: operation.publicationId,
      kind: operation.kind,
      senderRelayId: linkedRelayId,
      result: status,
    });
  }

  function createReplicaInventoryResponse(
    request: RelayReplicaInventoryRequestV1,
    result: {
      status: 'present' | 'missing' | 'rejected';
      reason?: RelayReplicaInventoryRejectionReasonV1;
    },
  ): string | undefined {
    try {
      const response = createRelayReplicaInventoryResponseV1(request, relayIdentity, result);
      return serializeRelayReplicaInventoryResponseFrameV1(
        createRelayReplicaInventoryResponseFrameV1(response),
      );
    } catch (error) {
      log('warn', 'replica_inventory_response_failed', {
        publicationId: request.receipt.publicationId,
        error: String(error),
      });
      return undefined;
    }
  }

  function sendReplicaInventoryResponse(ws: WebSocket, response: string): void {
    ws.send(response, error => {
      if (error) ws.terminate();
    });
  }

  function sendReplicaInventory(
    ws: WebSocket,
    request: RelayReplicaInventoryRequestV1,
    result: {
      status: 'present' | 'missing' | 'rejected';
      reason?: RelayReplicaInventoryRejectionReasonV1;
    },
  ): string | undefined {
    const response = createReplicaInventoryResponse(request, result);
    if (response) sendReplicaInventoryResponse(ws, response);
    else ws.terminate();
    return response;
  }

  function handleReplicaInventory(
    ws: WebSocket,
    raw: string,
    linkedRelayId: string,
    outboundDescriptor?: RelayDescriptorV1,
  ): void {
    let frame: ReturnType<typeof parseRelayReplicaInventoryRequestFrameV1>;
    try {
      frame = parseRelayReplicaInventoryRequestFrameV1(raw);
    } catch {
      ws.close(4000, 'invalid_replica_inventory_request');
      return;
    }
    const request = frame.request;
    const now = Date.now();
    if (request.senderRelayId !== linkedRelayId
      || request.targetRelayId !== relayIdentity.did
      || !isRelayReplicaInventoryRequestActiveV1(request, now)) {
      ws.close(4003, 'unauthenticated_replica_inventory_request');
      return;
    }
    if (!authorizedReplicaPeer(ws, linkedRelayId, outboundDescriptor)) {
      ws.close(4003, 'replica_exchange_not_advertised');
      return;
    }
    pruneSeenRelayReplicaRequests(now);
    const replay = seenRelayReplicaRequests.get(replicaReplayKey('inventory', request.requestId));
    if (replay) {
      if (replay.senderRelayId !== request.senderRelayId
        || replay.requestSignature !== request.signature) {
        ws.close(4003, 'replayed_replica_inventory_request');
        return;
      }
      if (replay.response) sendReplicaInventoryResponse(ws, replay.response);
      else ws.close(4008, 'replica_response_unavailable');
      return;
    }

    if (!rateLimiter.check(`relay:${linkedRelayId}`, 'replica')) {
      sendReplicaInventory(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const replayEntry = reserveSeenRelayReplicaRequest('inventory', request);
    if (!replayEntry) {
      sendReplicaInventory(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const respond = (result: {
      status: 'present' | 'missing' | 'rejected';
      reason?: RelayReplicaInventoryRejectionReasonV1;
    }): void => {
      const response = sendReplicaInventory(ws, request, result);
      if (response) replayEntry.response = response;
    };
    const current = publicationStore.get(request.receipt.publicationId);
    const exact = current !== undefined
      && current.sequence === request.receipt.operationSequence
      && current.kind === request.receipt.operationKind
      && current.signature === request.receipt.operationSignature
      && (current.kind === 'publication-tombstone' || isPublicationActive(current, now));
    respond({ status: exact ? 'present' : 'missing' });
    log('info', 'replica_inventory', {
      publicationId: request.receipt.publicationId,
      relayId: linkedRelayId,
      status: exact ? 'present' : 'missing',
    });
  }

  function createReplicaInventoryBatchResponse(
    request: RelayReplicaInventoryBatchRequestV1,
    result: { status: 'inventory'; present: readonly boolean[] }
      | { status: 'rejected'; reason: RelayReplicaInventoryRejectionReasonV1 },
  ): string | undefined {
    try {
      const response = createRelayReplicaInventoryBatchResponseV1(request, relayIdentity, result);
      return serializeRelayReplicaInventoryBatchResponseFrameV1(
        createRelayReplicaInventoryBatchResponseFrameV1(response),
      );
    } catch (error) {
      log('warn', 'replica_inventory_batch_response_failed', {
        receiptCount: request.receipts.length,
        error: String(error),
      });
      return undefined;
    }
  }

  function sendReplicaInventoryBatchResponse(ws: WebSocket, response: string): void {
    ws.send(response, error => {
      if (error) ws.terminate();
    });
  }

  function sendReplicaInventoryBatch(
    ws: WebSocket,
    request: RelayReplicaInventoryBatchRequestV1,
    result: { status: 'inventory'; present: readonly boolean[] }
      | { status: 'rejected'; reason: RelayReplicaInventoryRejectionReasonV1 },
  ): string | undefined {
    const response = createReplicaInventoryBatchResponse(request, result);
    if (response) sendReplicaInventoryBatchResponse(ws, response);
    else ws.terminate();
    return response;
  }

  function handleReplicaInventoryBatch(
    ws: WebSocket,
    raw: string,
    linkedRelayId: string,
    outboundDescriptor?: RelayDescriptorV1,
  ): void {
    let frame: ReturnType<typeof parseRelayReplicaInventoryBatchRequestFrameV1>;
    try {
      frame = parseRelayReplicaInventoryBatchRequestFrameV1(raw);
    } catch {
      ws.close(4000, 'invalid_replica_inventory_batch_request');
      return;
    }
    const request = frame.request;
    const now = Date.now();
    if (request.senderRelayId !== linkedRelayId
      || request.targetRelayId !== relayIdentity.did
      || !isRelayReplicaInventoryBatchRequestActiveV1(request, now)) {
      ws.close(4003, 'unauthenticated_replica_inventory_batch_request');
      return;
    }
    if (!authorizedReplicaPeer(ws, linkedRelayId, outboundDescriptor)) {
      ws.close(4003, 'replica_exchange_not_advertised');
      return;
    }
    pruneSeenRelayReplicaRequests(now);
    const replay = seenRelayReplicaRequests.get(
      replicaReplayKey('inventory-batch', request.requestId),
    );
    if (replay) {
      if (replay.senderRelayId !== request.senderRelayId
        || replay.requestSignature !== request.signature) {
        ws.close(4003, 'replayed_replica_inventory_batch_request');
        return;
      }
      if (replay.response) sendReplicaInventoryBatchResponse(ws, replay.response);
      else ws.close(4008, 'replica_response_unavailable');
      return;
    }

    if (!rateLimiter.checkMany(`relay:${linkedRelayId}`, 'replica', request.receipts.length)) {
      sendReplicaInventoryBatch(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const replayEntry = reserveSeenRelayReplicaRequest('inventory-batch', request);
    if (!replayEntry) {
      sendReplicaInventoryBatch(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const present = request.receipts.map(receipt => {
      const current = publicationStore.get(receipt.publicationId);
      return current !== undefined
        && current.sequence === receipt.operationSequence
        && current.kind === receipt.operationKind
        && current.signature === receipt.operationSignature
        && (current.kind === 'publication-tombstone' || isPublicationActive(current, now));
    });
    const response = sendReplicaInventoryBatch(ws, request, { status: 'inventory', present });
    if (response) replayEntry.response = response;
    const presentCount = present.filter(Boolean).length;
    log('info', 'replica_inventory_batch', {
      relayId: linkedRelayId,
      receiptCount: request.receipts.length,
      presentCount,
      missingCount: request.receipts.length - presentCount,
    });
  }

  function createReplicaReconciliationResponse(
    request: RelayReplicaReconciliationRequestV1,
    result: {
      status: 'operation' | 'missing' | 'rejected';
      operation?: PublicationOperation;
      reason?: RelayReplicaReconciliationRejectionReasonV1;
    },
  ): string | undefined {
    try {
      const response = createRelayReplicaReconciliationResponseV1(request, relayIdentity, result);
      return serializeRelayReplicaReconciliationResponseFrameV1(
        createRelayReplicaReconciliationResponseFrameV1(response),
      );
    } catch (error) {
      log('warn', 'replica_reconciliation_response_failed', {
        publicationId: request.receipt.publicationId,
        error: String(error),
      });
      return undefined;
    }
  }

  function sendReplicaReconciliationResponse(ws: WebSocket, response: string): void {
    ws.send(response, error => {
      if (error) ws.terminate();
    });
  }

  function sendReplicaReconciliation(
    ws: WebSocket,
    request: RelayReplicaReconciliationRequestV1,
    result: {
      status: 'operation' | 'missing' | 'rejected';
      operation?: PublicationOperation;
      reason?: RelayReplicaReconciliationRejectionReasonV1;
    },
  ): string | undefined {
    const response = createReplicaReconciliationResponse(request, result);
    if (response) sendReplicaReconciliationResponse(ws, response);
    else ws.terminate();
    return response;
  }

  function handleReplicaReconciliation(
    ws: WebSocket,
    raw: string,
    linkedRelayId: string,
    outboundDescriptor?: RelayDescriptorV1,
  ): void {
    let frame: ReturnType<typeof parseRelayReplicaReconciliationRequestFrameV1>;
    try {
      frame = parseRelayReplicaReconciliationRequestFrameV1(raw);
    } catch {
      ws.close(4000, 'invalid_replica_reconciliation_request');
      return;
    }
    const request = frame.request;
    const now = Date.now();
    if (request.senderRelayId !== linkedRelayId
      || request.targetRelayId !== relayIdentity.did
      || !isRelayReplicaReconciliationRequestActiveV1(request, now)) {
      ws.close(4003, 'unauthenticated_replica_reconciliation_request');
      return;
    }
    if (!authorizedReplicaPeer(ws, linkedRelayId, outboundDescriptor)) {
      ws.close(4003, 'replica_exchange_not_advertised');
      return;
    }
    pruneSeenRelayReplicaRequests(now);
    const peer = outboundDescriptor ?? inboundRelayLinks.get(linkedRelayId)?.descriptor;
    const replay = seenRelayReplicaRequests.get(replicaReplayKey('reconciliation', request.requestId));
    if (replay) {
      if (replay.senderRelayId !== request.senderRelayId
        || replay.requestSignature !== request.signature) {
        ws.close(4003, 'replayed_replica_reconciliation_request');
        return;
      }
      if (replay.responseGroup !== undefined && !canShareFingerprint(peer, replay.responseGroup)) {
        sendReplicaReconciliation(ws, request, { status: 'missing' });
        return;
      }
      if (replay.response) sendReplicaReconciliationResponse(ws, replay.response);
      else ws.close(4008, 'replica_response_unavailable');
      return;
    }

    if (!rateLimiter.check(`relay:${linkedRelayId}`, 'replica')) {
      sendReplicaReconciliation(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const replayEntry = reserveSeenRelayReplicaRequest('reconciliation', request);
    if (!replayEntry) {
      sendReplicaReconciliation(ws, request, { status: 'rejected', reason: 'rate-limited' });
      return;
    }
    const respond = (result: {
      status: 'operation' | 'missing' | 'rejected';
      operation?: PublicationOperation;
      reason?: RelayReplicaReconciliationRejectionReasonV1;
    }): void => {
      const response = sendReplicaReconciliation(ws, request, result);
      if (response) replayEntry.response = response;
    };

    const current = publicationStore.get(request.receipt.publicationId);
    if (current && (current.kind === 'publication-tombstone'
      || (isPublicationActive(current, now) && canShareFingerprint(peer, current.groupId)))) {
      if (current.kind === 'publication') replayEntry.responseGroup = current.groupId;
      respond({ status: 'operation', operation: current });
      log('info', 'replica_reconciliation', {
        publicationId: request.receipt.publicationId,
        relayId: linkedRelayId,
        status: 'operation',
      });
      return;
    }
    respond({ status: 'missing' });
    log('info', 'replica_reconciliation', {
      publicationId: request.receipt.publicationId,
      relayId: linkedRelayId,
      status: 'missing',
    });
  }

  function requestReplicaHandoff(
    controllerRelayId: string,
    operations: readonly PublicationOperation[],
    timeoutMs = REPLICA_HANDOFF_TIMEOUT_MS,
  ): Promise<RelayReplicaHandoffResponseV1> {
    const socket = inboundRelayLinks.get(controllerRelayId)?.socket ?? outboundRelayLinks?.handoffSocket(controllerRelayId);
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Replica controller link is unavailable'));
    }
    const createdAt = Date.now(), began = performance.now();
    const request = createRelayReplicaHandoffRequestV1(
      operations,
      controllerRelayId,
      relayIdentity,
      createdAt,
      createdAt + timeoutMs + 1_000,
    );
    const frame = serializeRelayReplicaHandoffRequestFrameV1(
      createRelayReplicaHandoffRequestFrameV1(request),
    );
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingReplicaHandoffs.delete(request.requestId);
        reject(new Error('Replica handoff timed out'));
      }, timeoutMs);
      timer.unref?.();
      pendingReplicaHandoffs.set(request.requestId, {
        request,
        deadline: relayResponseDeadline(request, timeoutMs, began),
        controllerRelayId,
        timer,
        resolve,
        reject,
      });
      socket.send(frame, error => {
        if (!error) return;
        const pending = pendingReplicaHandoffs.get(request.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingReplicaHandoffs.delete(request.requestId);
        pending.reject(error);
      });
    });
  }

  function handleReplicaHandoffResponse(
    ws: WebSocket,
    raw: string,
    linkedRelayId: string,
  ): void {
    try {
      const { response } = parseRelayReplicaHandoffResponseFrameV1(raw);
      const pending = pendingReplicaHandoffs.get(response.requestId);
      if (!pending) return; // A signed reply may outlive its local timer.
      if (pending.controllerRelayId !== linkedRelayId
        || response.controllerRelayId !== linkedRelayId
        || response.retiringRelayId !== relayIdentity.did
        || !verifyRelayReplicaHandoffResponseV1(response, pending.request)) {
        throw new Error('Replica handoff response is not bound to this request');
      }
      if (!isRelayResponseLive(pending.deadline)) {
        clearTimeout(pending.timer); pendingReplicaHandoffs.delete(response.requestId);
        pending.reject(new Error('Replica handoff response expired or timed out')); return;
      }
      clearTimeout(pending.timer);
      pendingReplicaHandoffs.delete(response.requestId);
      pending.resolve(response);
    } catch {
      ws.close(4000, 'invalid_replica_handoff_response');
    }
  }

  async function handoffHostedReplicas(): Promise<void> {
    const operationsByController = new Map<string, PublicationOperation[]>();
    for (const operation of publicationStore.list()) {
      const allocation = replicaStorageLedger.allocationFor(operation.publicationId);
      if (!allocation || allocation.allocationOrigin !== 'replica') continue;
      const operations = operationsByController.get(allocation.allocationRelayId);
      if (operations) operations.push(operation);
      else operationsByController.set(allocation.allocationRelayId, [operation]);
    }
    let hosted = 0;
    let acknowledged = 0;
    let safeElsewhere = 0;
    await Promise.all([...operationsByController].map(async ([controllerRelayId, operations]) => {
      hosted += operations.length;
      const deadline = Date.now() + REPLICA_HANDOFF_TIMEOUT_MS;
      for (let index = 0; index < operations.length; index += MAX_REPLICA_HANDOFF_OPERATIONS) {
        const chunk = operations.slice(index, index + MAX_REPLICA_HANDOFF_OPERATIONS);
        const remainingMs = deadline - Date.now();
        if (remainingMs < 100) break;
        try {
          const result = decodeRelayReplicaHandoffResultV1(
            await requestReplicaHandoff(controllerRelayId, chunk, remainingMs),
          );
          acknowledged += result.accepted.filter(Boolean).length;
          safeElsewhere += result.safeElsewhere.filter(Boolean).length;
        } catch (error) {
          log('warn', 'replica_handoff_failed', {
            controllerRelayId,
            operationCount: chunk.length,
            error: String(error),
          });
        }
      }
    }));
    if (hosted > 0) {
      log('info', 'replica_handoff_complete', {
        hosted,
        acknowledged,
        safeElsewhere,
        unacknowledged: hosted - acknowledged,
      });
    }
  }

  function handleRelayQueryResponse(raw: string, linkedRelayId: string, ws: WebSocket): void {
    try {
      const { response } = parseRelayQueryResponseFrameV1(raw);
      const pending = pendingInboundQueries.get(response.requestId);
      if (!pending) return;
      if (pending.targetRelayId !== linkedRelayId
        || pending.socket !== ws
        || !verifyRelayQueryResponseV1(response, pending.request)) {
        throw new Error('Relay query response is not bound to this link and request');
      }
      if (!isRelayResponseLive(pending.deadline)) {
        clearTimeout(pending.timer); pendingInboundQueries.delete(response.requestId);
        pending.reject(new Error('Inbound relay query expired or timed out')); return;
      }
      clearTimeout(pending.timer);
      pendingInboundQueries.delete(response.requestId);
      pending.resolve(response);
    } catch {
      ws.close(4000, 'invalid_relay_query_response');
    }
  }

  function handleRelayMailboxSyncRequest(
    raw: string, linkedRelayId: string, ws: WebSocket,
    outboundDescriptor?: RelayDescriptorV1,
  ): void {
    let request: RelayMailboxSyncRequestV1;
    try {
      request = parseRelayMailboxSyncRequestFrameV1(raw);
      if (!authorizedReplicaPeer(ws, linkedRelayId, outboundDescriptor)
        || !verifyRelayMailboxSyncRequestV1(request, Date.now())
        || request.senderRelayId !== linkedRelayId
        || request.targetRelayId !== relayIdentity.did) {
        throw new Error('Mailbox sync is not bound to this relay link');
      }
    } catch {
      ws.close(4000, 'invalid_mailbox_sync_request');
      return;
    }
    const receipt = request.receipt;
    const operation = publicationStore.get(receipt.publicationId);
    const record = publicationStore.getRecord(receipt.publicationId);
    const exact = operation && record
      && operation.sequence === receipt.operationSequence
      && operation.kind === receipt.operationKind
      && operation.signature === receipt.operationSignature;
    let status: 'ok' | 'rejected' = 'ok';
    let events: RelayMailboxEventV1[] = [];
    let nextCursor = 0;
    if (!exact || !rateLimiter.checkMany(
      `mailbox-sync:${linkedRelayId}`, 'replica', Math.max(1, request.events.length),
    )) {
      status = 'rejected';
    } else {
      const available = mailboxStore.events(record.mailbox.id);
      const start = request.cursor < available.length ? request.cursor : 0;
      events = available.slice(start, start + MAX_RELAY_MAILBOX_SYNC_EVENTS);
      nextCursor = start + events.length < available.length ? start + events.length : 0;
      try {
        for (const event of request.events) {
          if (!commitMailboxReplicaEvent(receipt.publicationId, event)) {
            status = 'rejected';
            events = [];
            nextCursor = 0;
            break;
          }
        }
      } catch (error) {
        log('warn', 'mailbox_replica_commit_failed', { error: String(error) });
        status = 'rejected';
        events = [];
        nextCursor = 0;
      }
    }
    try {
      const response = createRelayMailboxSyncResponseV1(
        request, status, events, nextCursor, relayIdentity,
      );
      ws.send(serializeRelayMailboxSyncResponseFrameV1(response));
    } catch {
      ws.close(4000, 'mailbox_sync_response_failed');
    }
  }

  function handleRelayRelationshipMailboxSyncRequest(
    raw: string, linkedRelayId: string, ws: WebSocket,
    outboundDescriptor?: RelayDescriptorV1,
  ): void {
    let request: RelayRelationshipMailboxSyncRequestV1;
    try {
      request = parseRelayRelationshipMailboxSyncRequestFrameV1(raw);
      if (learnedBridges.has(linkedRelayId) || bridgeGateway?.invited(linkedRelayId) || !authorizedReplicaPeer(ws, linkedRelayId, outboundDescriptor)
        || !verifyRelayRelationshipMailboxSyncRequestV1(request, Date.now())
        || request.senderRelayId !== linkedRelayId
        || request.targetRelayId !== relayIdentity.did) {
        throw new Error('Relationship mailbox sync is not bound to this relay link');
      }
    } catch {
      ws.close(4000, 'invalid_relationship_mailbox_sync_request');
      return;
    }
    let status: 'ok' | 'rejected' = 'ok';
    let events: RelayRelationshipMailboxEventV1[] = [];
    let nextCursor = 0;
    if (!rateLimiter.checkMany(
      `relationship-mailbox-sync:${linkedRelayId}`, 'replica', Math.max(1, request.events.length),
    )) status = 'rejected';
    else {
      const available = relationshipMailboxEvents().get(request.mailboxId) ?? [];
      const start = request.cursor < available.length ? request.cursor : 0;
      events = available.slice(start, start + MAX_RELAY_MAILBOX_SYNC_EVENTS);
      nextCursor = start + events.length < available.length ? start + events.length : 0;
      try {
        for (const event of request.events) {
          if (!commitRelationshipMailboxReplicaEvent(request.mailboxId, event)) {
            status = 'rejected';
            events = [];
            nextCursor = 0;
            break;
          }
        }
      } catch (error) {
        log('warn', 'relationship_mailbox_replica_commit_failed', { error: String(error) });
        status = 'rejected';
        events = [];
        nextCursor = 0;
      }
    }
    try {
      const response = createRelayRelationshipMailboxSyncResponseV1(
        request, status, events, nextCursor, relayIdentity,
      );
      ws.send(serializeRelayRelationshipMailboxSyncResponseFrameV1(response));
    } catch {
      ws.close(4000, 'relationship_mailbox_sync_response_failed');
    }
  }

  function handleRelayQueryRequest(raw: string, linkedRelayId: string, ws: WebSocket): void {
    let request: RelayQueryRequestV1;
    try {
      request = parseRelayQueryRequestFrameV1(raw).request;
      if (inboundRelayLinks.get(linkedRelayId)?.socket !== ws
        || request.senderRelayId !== linkedRelayId
        || request.targetRelayId !== relayIdentity.did
        || !isRelayQueryRequestActiveV1(request, Date.now())) {
        throw new Error('Relay query request is not bound to this link');
      }
    } catch {
      ws.close(4000, 'invalid_relay_query_request');
      return;
    }
    void processForwardedSearch(request, linkedRelayId).then(result => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const response = createRelayQueryResponseV1(
        request, relayIdentity, result.status, result.results,
      );
      ws.send(serializeRelayQueryResponseFrameV1(
        createRelayQueryResponseFrameV1(response),
      ), error => { if (error) ws.terminate(); });
    }).catch(error => {
      log('warn', 'relay_query_response_failed', { relayId: linkedRelayId, error: String(error) });
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        const response = createRelayQueryResponseV1(request, relayIdentity, 'unavailable');
        ws.send(serializeRelayQueryResponseFrameV1(createRelayQueryResponseFrameV1(response)));
      } catch { /* The signed request expired before the fallback response. */ }
    });
  }

  function queuePrivateForward(client: WebSocket, destination: PrivateRequestLayerV1): void {
    if (client.readyState !== WebSocket.OPEN) return;
    if (stopping) { client.terminate(); return; }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    privateForwardControllers.add(controller);
    client.once('close', cancel);
    const work = (signal: AbortSignal) => forwardPrivateRequest(client, destination, signal);
    const forwarded = privateEntryMix
      ? privateEntryMix.schedule({ bytes: Buffer.byteLength(JSON.stringify(destination)),
        expiresAt: destination.expiresAt, signal: controller.signal }, work)
      : work(controller.signal);
    void forwarded.then(reply => {
      if (!reply) return;
      const release = (signal: AbortSignal) => sendPrivateReply(client, reply, signal, destination.expiresAt);
      return privateReplyMix
        ? privateReplyMix.schedule({ bytes: Buffer.byteLength(reply),
          expiresAt: destination.expiresAt, signal: controller.signal }, release)
        : release(controller.signal);
    }).catch(() => {
      if (stopping) client.terminate();
      else if (client.readyState === WebSocket.OPEN) client.close(4008, 'private_mix_unavailable');
    }).finally(() => {
      client.off('close', cancel);
      privateForwardControllers.delete(controller);
    });
  }

  function sendPrivateReply(
    client: WebSocket, reply: string, signal: AbortSignal, expiresAt: number,
  ): Promise<void> {
    const remainingMs = expiresAt - Date.now();
    if (remainingMs <= 0 || signal.aborted || stopping || client.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Private reply cancelled'));
    }
    return new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = (error?: Error): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (error) { client.terminate(); reject(error); }
        else { client.close(1000, 'private_request_complete'); resolve(); }
      };
      const abort = () => finish(new Error('Private reply cancelled'));
      // The explicit unmixed mode must also bound a stalled socket write.
      const timer = setTimeout(() => finish(new Error('Private reply expired')), remainingMs);
      signal.addEventListener('abort', abort, { once: true });
      // Keep the reply charged to the queue until the socket write completes.
      try { client.send(reply, error => finish(error)); }
      catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  async function forwardPrivateRequest(
    client: WebSocket, destination: PrivateRequestLayerV1, signal: AbortSignal,
  ): Promise<string | undefined> {
    if (signal.aborted || stopping || client.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    const descriptor = relayDirectory.select({
      limit: cfg.relayDiscovery?.maxKnownRelays ?? 256, now,
    }).find(peer => peer.relayId === destination.relayId);
    const ownDescriptor = getOwnRelayDescriptor(now);
    if (bridgeGateway?.has(destination.relayId) && ownDescriptor) {
      if (cfg.acceptNewWork?.(destination.ciphertext.length) === false) {
        client.close(4008, 'bridge_capacity_unavailable');
        return;
      }
      const forward = createRelayPrivateForwardV1(destination, ownDescriptor, relayIdentity, now);
      const response = await bridgeGateway.forward(forward, signal);
      if (!response && client.readyState === WebSocket.OPEN) client.close(4004, 'bridge_route_unavailable');
      return response;
    }
    if (!descriptor || descriptor.reachability !== 'direct' || !ownDescriptor) {
      client.close(4004, 'private_destination_unavailable');
      return;
    }
    const endpoint = descriptor.endpoints[0];
    if (!endpoint) {
      client.close(4004, 'private_destination_unavailable');
      return;
    }
    try { assertSecureRelayTransportEndpoint(endpoint); }
    catch { client.close(4004, 'private_destination_unavailable'); return; }
    const timeoutMs = Math.min(10_000, destination.expiresAt - now);
    if (timeoutMs <= 0) { client.close(4003, 'private_request_expired'); return; }
    const request = createRelayPrivateForwardV1(destination, ownDescriptor, relayIdentity, now);
    return new Promise<string | undefined>(resolveForward => {
      const downstream = new WebSocket(endpoint, { ...relayTlsClientOptions,
        handshakeTimeout: timeoutMs,
        maxPayload: MAX_RELAY_DISCOVERY_FRAME_BYTES,
        followRedirects: false,
        perMessageDeflate: false,
      });
      const downstreamDiagnostics = observeRelaySocket(
        downstream,
        undefined,
        cfg.diagnosticObserver,
        true,
        cfg.diagnosticObserverError,
      );
      const started = cfg.privateForwardDiagnostic ? performance.now() : 0;
      let opened = false;
      let done = false;
      const finish = (
        reply?: string, failure: PrivateForwardDiagnosticEvent['cause'] = 'downstream-closed',
        peerClose?: PrivateForwardDiagnosticEvent['peerClose'],
      ): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolveForward(reply);
        if (downstream.readyState === WebSocket.OPEN) {
          downstream.close(1000, 'private_forward_complete');
        } else if (downstream.readyState === WebSocket.CONNECTING) {
          downstream.terminate();
        }
        if (!reply && client.readyState === WebSocket.OPEN) client.close(1011, 'private_forward_failed');
        if (!reply && cfg.privateForwardDiagnostic) {
          // Keep peer-controlled identifiers, close codes/reasons and exception
          // messages outside the observer. A marker is not a verified cause.
          try {
            cfg.privateForwardDiagnostic({
              cause: failure,
              stage: opened ? 'request' : 'connect',
              elapsedMs: Math.round(performance.now() - started),
              ...(peerClose === undefined ? {} : { peerClose }),
              ...(downstreamDiagnostics ? { localSocketId: downstreamDiagnostics.observerId } : {}),
            });
          } catch { /* Disposable diagnostics must not prevent forward cleanup. */ }
        }
      };
      const timer = setTimeout(() => finish(undefined, 'timeout'), timeoutMs);
      const abort = (): void => {
        finish(undefined, 'cancelled');
        if (downstream.readyState !== WebSocket.CLOSED) downstream.terminate();
        if (stopping) client.terminate();
      };
      signal.addEventListener('abort', abort, { once: true });
      downstream.on('upgrade', response => {
        if (done) return;
        try { trafficMeter.observe(response.socket); }
        catch { finish(undefined, 'accounting'); }
      });
      downstream.on('open', () => {
        opened = true;
        if (done || signal.aborted || stopping) return;
        try {
          downstream.send(serializeRelayPrivateForwardV1(request), error => {
            if (error) finish(undefined, 'send');
          });
        } catch { finish(undefined, 'send'); }
      });
      downstream.on('message', (data, isBinary) => {
        if (done || signal.aborted) return;
        if (isBinary) { finish(undefined, 'invalid-reply'); return; }
        const raw = data.toString('utf8');
        try {
          const reply = parsePrivateResponseV1(raw);
          if (reply.destinationRelayId !== descriptor.relayId
            || reply.requestId !== destination.requestId) throw new Error('Invalid private reply');
          finish(raw);
        } catch { finish(undefined, 'invalid-reply'); }
      });
      downstream.on('error', () => finish(undefined, 'transport'));
      downstream.on('close', (code, reason) => finish(undefined, 'downstream-closed',
        code === 4008 && reason.toString() === 'private_forward_rejected' ? 'forward-refused'
          : code === 4000 && reason.toString() === 'invalid_private_destination' ? 'invalid-destination' : 'other'));
    });
  }

  function handleConnection(ws: WebSocket, req: any): void {
    protocolDiagnostics?.upgraded(req.socket);
    const diagnostics = observeRelaySocket(ws, req.socket, cfg.diagnosticObserver, false, cfg.diagnosticObserverError,
      undefined, protocolDiagnostics?.linked(req.socket));
    const ip = req?.socket?.remoteAddress ?? 'unknown';
    if (req.url === BRIDGE_UPLINK) {
      if (!bridgeGateway || !rateLimiter.check(`transport:${ip}`, 'discovery') || cfg.acceptNewWork?.(1) === false) {
        ws.close(4008, 'bridge_unavailable');
      } else bridgeGateway.accept(ws, relayIdentity.did);
      return;
    }
    let linkedRelayId: string | null = null;
    let pendingLinkChallenge: RelayLinkChallengeV1 | null = null;
    let receivedPrivateEntry = false;
    let privateReply: { entryId: string; responseKey: string; requestId: string } | null = null;

    function sendClientResponse(raw: string, closeReason: string): void {
      if (!privateReply) {
        ws.send(raw, () => ws.close(1000, closeReason));
        return;
      }
      diagnostics?.inner(raw, 'application-response', 'sent', privateReply.requestId);
      void createPrivateResponseV1(
        Buffer.from(raw, 'utf8'), privateReply.responseKey,
        privateReply.requestId, relayIdentity.did,
      ).then(response => {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(serializePrivateResponseV1(response), error => {
          if (error) ws.terminate();
          else ws.close(1000, closeReason);
        });
      }).catch(() => ws.close(4000, 'private_response_failed'));
    }

    function respondClientHeld(
      requestId: string,
      payload: WithoutRequestId<ClientHeldResponsePayloadV1>,
    ): void {
      sendClientResponse(serializeMessage(createMessage(
        CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
        { ...payload, requestId },
        relayIdentity,
      )), 'client_held_complete');
    }

    async function handleClientHeld(frame: ClientHeldFrameV1): Promise<void> {
      const now = Date.now();
      if (frame.type === LEASED_INDEX_OPERATION_FRAME_TYPE) {
        const operation = parseLeasedIndexOperationV1(frame.operationBytes);
        if (operation.kind === 'leased-discovery-index' && !isLeasedIndexActiveV1(operation, now)) {
          sendOperationAck(ws, operation.publicationId, 'error', 'expired'); return;
        }
        const exactReplay = operation.kind === 'leased-discovery-index'
          ? leasedIndexes.getExactBytes(
            operation.publicationId,
            createLeasedIndexGenerationIdV1(operation),
          ) === frame.operationBytes
          : leasedIndexes.getExactBytes(operation.publicationId) === frame.operationBytes;
        if (!exactReplay && cfg.acceptNewWork?.(Buffer.byteLength(frame.operationBytes)) === false) {
          sendOperationAck(ws, operation.publicationId, 'error', 'owner_limited'); return;
        }
        if (!exactReplay && !await authorizeAdmission(
          ws, operation.publicationId, frame.admission, 'publication-write', operation, now,
        )) return;
        if (!rateLimiter.check(`transport:${ip}`, 'publish')) {
          sendOperationAck(ws, operation.publicationId, 'error', 'rate_limited',
            rateLimiter.retryAfterMs(`transport:${ip}`, 'publish')); return;
        }
        const result = leasedIndexes.apply(frame.operationBytes, now);
        if (['accepted', 'conflict'].includes(result.status)) leasedIndexes.save(clientHeldDirectory);
        if (operation.kind === 'leased-discovery-withdrawal'
          && (result.status === 'accepted' || result.status === 'duplicate')) {
          generationMailbox.withdraw(operation);
        }
        // The private request's one-use response key binds this observation to
        // this invocation. Read CURRENT state after saving: a historical exact
        // duplicate is not evidence that these bytes remain current. Never
        // disclose a different operation under publication-write admission.
        const successful = result.status === 'accepted' || result.status === 'duplicate';
        // Existing exact replay is admission-free. Do not turn that path into
        // a free current-state oracle; duplicates retain paid ordinary readback.
        const observation = privateReply && cfg.admissionVerifier && !exactReplay && result.status === 'accepted'
          && leasedIndexes.getExactBytes(operation.publicationId) === frame.operationBytes
          ? createLeasedWriteObservationV1(frame.operationBytes) : undefined;
        sendOperationAck(ws, operation.publicationId,
          successful ? 'ok' : 'error', observation ?? result.status);
        return;
      }
      if (frame.type === LEASED_INDEX_LOOKUP_FRAME_TYPE) {
        const request = frame.request;
        if (now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.requestId, 'error', 'expired'); return;
        }
        if (!await authorizeAdmission(ws, request.requestId, frame.admission, 'search', request, now)) return;
        respondClientHeld(request.requestId, {
          kind: 'lookup',
          operationBytes: leasedIndexes.getExactBytes(request.publicationId, request.generationId) ?? null,
        });
        return;
      }
      if (frame.type === LEASED_INDEX_SEARCH_FRAME_TYPE) {
        const request = frame.request;
        if (now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.requestId, 'error', 'expired'); return;
        }
        if (!await authorizeAdmission(ws, request.requestId, frame.admission, 'search', request, now)) return;
        if (!rateLimiter.check(`transport:${ip}`, 'search')) {
          sendOperationAck(ws, request.requestId, 'error', 'rate_limited',
            rateLimiter.retryAfterMs(`transport:${ip}`, 'search')); return;
        }
        const matches = leasedIndexes.matching.search(
          decodeBase64(request.fingerprint), request.itemType, request.limit, undefined,
          `${request.groupId}\n${request.fingerprintEpoch}`, request.requestId,
        );
        const operationBytes = matches.flatMap(match => {
          if (!match.publicationId || !match.generationId) return [];
          const bytes = leasedIndexes.getActiveExactBytes(match.publicationId, match.generationId, now);
          return bytes ? [bytes] : [];
        });
        respondClientHeld(request.requestId, { kind: 'search', operationBytes });
        return;
      }
      if (frame.type === OFFLINE_DEPOSIT_FRAME_TYPE) {
        const deposit = parseOfflineDiscoveryDepositV1(frame.depositBytes);
        let result = generationMailbox.preflightDeposit(frame.depositBytes, now);
        if ((result.status === 'admission_required' || result.status === 'conflicting_request')
          && cfg.acceptNewWork?.(Buffer.byteLength(frame.depositBytes)) === false) {
          respondClientHeld(deposit.requestId, { kind: 'offline-deposit', status: 'owner_limited' });
          return;
        }
        if (result.status === 'admission_required') {
          if (!await authorizeAdmission(
            ws, deposit.requestId, frame.admission, 'mailbox-deposit', deposit, now,
          )) return;
          result = generationMailbox.depositPreauthorized(frame.depositBytes, frame.admission!, now);
        } else if (result.status === 'conflicting_request') {
          result = generationMailbox.commitConflict(frame.depositBytes, now);
        }
        respondClientHeld(deposit.requestId, {
          kind: 'offline-deposit', status: result.status, ...(result.receipt ? { receipt: result.receipt } : {}),
        });
        return;
      }
      if (frame.type === OFFLINE_FETCH_FRAME_TYPE) {
        const request = frame.request;
        if (now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.requestId, 'error', 'expired'); return;
        }
        const current = leasedIndexes.currentByPublication(request.publicationId);
        if (!current || createLeasedIndexGenerationIdV1(current) !== request.generationId
          || current.publicationId !== request.publicationId || current.clientLeaseId !== request.clientLeaseId
          || current.publicationKey !== request.publicationKey || current.mailbox.id !== request.mailboxId
          || !isLeasedIndexActiveV1(current, now)) {
          sendOperationAck(ws, request.requestId, 'error', 'stale_or_quarantined'); return;
        }
        if (generationMailbox.isGenerationQuarantined(request.clientLeaseId, request.generationId)) {
          sendOperationAck(ws, request.requestId, 'error', 'conflicting_request'); return;
        }
        if (!await authorizeAdmission(ws, request.requestId, frame.admission, 'mailbox-fetch', request, now)) return;
        let currentObservation: import('@resonance/core').OfflineFetchCurrentObservationV1 | undefined;
        const fetchNow = Date.now();
        // Admission is asynchronous. Every owner fetch, including ordinary
        // legacy frames, must still name the exact active, unquarantined owner
        // and mailbox immediately before any mailbox bytes are accessed.
        const currentAfterAdmission = leasedIndexes.currentByPublication(request.publicationId);
        const exactBytes = leasedIndexes.getExactBytes(request.publicationId);
        if (fetchNow < request.createdAt || fetchNow >= request.expiresAt || !currentAfterAdmission || !exactBytes
          || !isLeasedIndexActiveV1(currentAfterAdmission, fetchNow)
          || createLeasedIndexGenerationIdV1(currentAfterAdmission) !== request.generationId
          || currentAfterAdmission.publicationId !== request.publicationId
          || currentAfterAdmission.clientLeaseId !== request.clientLeaseId
          || currentAfterAdmission.publicationKey !== request.publicationKey
          || currentAfterAdmission.mailbox.id !== request.mailboxId
          || generationMailbox.isGenerationQuarantined(request.clientLeaseId, request.generationId)) {
          sendOperationAck(ws, request.requestId, 'error', 'stale_or_quarantined'); return;
        }
        // Open relays and direct calls cannot manufacture admitted private evidence.
        if (frame.observeCurrent && privateReply && cfg.admissionVerifier) currentObservation = {
          version: 1, relayId: relayIdentity.did, requestId: request.requestId,
          publicationId: request.publicationId, clientLeaseId: request.clientLeaseId,
          generationId: request.generationId, mailboxId: request.mailboxId,
          operationDigest: `sha256:${createHash('sha256').update(exactBytes).digest('hex')}`,
        };
        respondClientHeld(request.requestId, {
          kind: 'offline-fetch', depositBytes: generationMailbox.fetch(request.mailboxId, fetchNow),
          ...(currentObservation ? { currentObservation } : {}),
        });
        return;
      }
      if (frame.type === OFFLINE_ACK_FETCH_FRAME_TYPE) {
        const request = frame.request;
        if (now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.requestId, 'error', 'expired'); return;
        }
        if (!await authorizeAdmission(ws, request.requestId, frame.admission, 'mailbox-fetch', request, now)) return;
        if (!rateLimiter.check(`transport:${ip}`, 'search')) {
          sendOperationAck(ws, request.requestId, 'error', 'rate_limited',
            rateLimiter.retryAfterMs(`transport:${ip}`, 'search')); return;
        }
        const result = generationMailbox.fetchAck(request, now);
        respondClientHeld(request.requestId, {
          kind: 'offline-ack-fetch', status: result.status,
          ...(result.status === 'acknowledged' ? { ackBytes: result.ackBytes } : {}),
        });
        return;
      }
      if (frame.type === OFFLINE_ACK_FRAME_TYPE) {
        const ack = parseOfflineDiscoveryAckV1(frame.ackBytes);
        const result = generationMailbox.acknowledge(frame.ackBytes, now);
        sendOperationAck(ws, ack.ackId,
          result.status === 'acknowledged' || result.status === 'duplicate' ? 'ok' : 'error', result.status);
        return;
      }
      if (frame.type === CLIENT_HELD_REPAIR_FRAME_TYPE) {
        const request = frame.request;
        if (request.targetRelayId !== relayIdentity.did
          || !approvedInboundTargets.has(request.senderRelayId)
          || now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.requestId, 'error', 'repair_unauthorized'); return;
        }
        const result = leasedIndexes.apply(request.operationBytes, now, true);
        if (['accepted', 'conflict'].includes(result.status)) leasedIndexes.save(clientHeldDirectory);
        const repairedOperation = parseLeasedIndexOperationV1(request.operationBytes);
        if (repairedOperation.kind === 'leased-discovery-withdrawal'
          && (result.status === 'accepted' || result.status === 'duplicate')) {
          generationMailbox.withdraw(repairedOperation);
        }
        sendOperationAck(ws, request.requestId,
          ['accepted', 'duplicate', 'conflict'].includes(result.status) ? 'ok' : 'error', result.status);
        return;
      }
      if (frame.type === OFFLINE_SYNC_FRAME_TYPE) {
        const request = frame.request;
        if (request.targetRelayId !== relayIdentity.did
          || !approvedInboundTargets.has(request.senderRelayId)
          || now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.requestId, 'error', 'sync_unauthorized'); return;
        }
        for (const event of request.events) {
          if (event.kind === 'withdrawal') continue;
          const raw = serializeOfflineDiscoveryDepositV1(event.deposit);
          const preflight = generationMailbox.preflightDeposit(raw, now, true);
          if (preflight.status === 'admission_required'
            && !await authorizeAdmission(ws, request.requestId, event.admission, 'mailbox-deposit', event.deposit, now)) return;
        }
        for (const event of request.events) generationMailbox.applySyncEvent(event, now);
        const page = generationMailbox.syncEvents(request.cursor, 8);
        respondClientHeld(request.requestId, { kind: 'sync', events: page.events, nextCursor: page.nextCursor });
        return;
      }
      if (frame.type === CONTENT_POLL_FRAME_TYPE) {
        const request = frame.request;
        if (now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.pollId, 'error', 'expired'); return;
        }
        if (!await authorizeAdmission(ws, request.pollId, frame.admission, 'mailbox-fetch', request, now)) return;
        // Admission can await remote/durable work. Never extend the signed poll
        // lifetime by that wait or release retained content after it expires.
        const admittedAt = Date.now();
        if (ws.readyState !== WebSocket.OPEN) return;
        if (admittedAt < request.createdAt || admittedAt >= request.expiresAt) {
          sendOperationAck(ws, request.pollId, 'error', 'expired'); return;
        }
        const retained = Array.from(contentDeliveries.values()).filter(candidate => (
          !candidate.acknowledged && candidate.operationBytes !== null && candidate.expiresAt > Date.now()
          && candidate.channelId === request.channelId && candidate.relationshipId === request.relationshipId
        )).sort((a, b) => a.sequence - b.sequence)[0];
        if (retained?.operationBytes) {
          respondClientHeld(request.pollId, { kind: 'content', operationBytes: retained.operationBytes });
          return;
        }
        if (pendingContentPolls.size >= 256 && !pendingContentPolls.has(request.pollId)) {
          sendOperationAck(ws, request.pollId, 'error', 'online_capacity'); return;
        }
        if (pendingContentPolls.has(request.pollId)) {
          sendOperationAck(ws, request.pollId, 'error', 'duplicate_poll'); return;
        }
        const timer = setTimeout(() => {
          pendingContentPolls.delete(request.pollId);
          if (ws.readyState === WebSocket.OPEN) sendOperationAck(ws, request.pollId, 'error', 'poll_expired');
        }, Math.max(0, request.expiresAt - Date.now()));
        pendingContentPolls.set(request.pollId, {
          pollId: request.pollId,
          channelId: request.channelId,
          relationshipId: request.relationshipId,
          expiresAt: request.expiresAt,
          timer,
          deliver(raw: string) {
            respondClientHeld(request.pollId, { kind: 'content', operationBytes: raw });
          },
        });
        ws.once('close', () => {
          const pending = pendingContentPolls.get(request.pollId);
          if (pending) { clearTimeout(pending.timer); pendingContentPolls.delete(request.pollId); }
        });
        return;
      }
      if (frame.type === CONTENT_HANDOFF_FRAME_TYPE) {
        const { ack, requestId } = frame.request;
        if (!cfg.experimentalContentHandoff) {
          sendOperationAck(ws, ack.ackId, 'error', 'content_handoff_unsupported'); return;
        }
        const delivery = contentDeliveries.get(ack.operationId);
        if (now < ack.createdAt || now >= ack.expiresAt || !delivery
          || delivery.channelId !== ack.channelId || delivery.relationshipId !== ack.relationshipId) {
          sendOperationAck(ws, ack.ackId, 'error', 'unknown_operation'); return;
        }
        const reply = (status: ContentHandoffStatusV1, operationBytes?: string) => {
          if (ws.readyState === WebSocket.OPEN) respondClientHeld(requestId, {
            kind: 'content-handoff', ackId: ack.ackId, acknowledged: true, status,
            ...(operationBytes === undefined ? {} : { operationBytes }),
          });
        };
        if (delivery.acknowledged) { reply(delivery.handoffAttempt?.state === 'admitting' ? 'busy' : 'attempted'); return; }
        // Independent receipt commit precedes successor validation/admission.
        delivery.acknowledged = true;
        delivery.operationBytes = null;
        const attempt = { requestId, state: 'admitting' as 'admitting' | 'registered' | ContentHandoffStatusV1 };
        delivery.handoffAttempt = attempt;
        const release = () => {
          const sender = delivery.sender; delivery.sender = undefined;
          if (sender?.socket.readyState === WebSocket.OPEN) sender.finish('ok', 'delivered_online');
        };
        const refuse = (status: ContentHandoffStatusV1) => { attempt.state = status; release(); reply(status); };
        const poll = frame.request.poll;
        if (!verifyContentPollRequestV1(poll) || poll.pollId !== requestId
          || poll.channelId !== ack.channelId || poll.relationshipId !== ack.relationshipId
          || poll.relationshipKey !== ack.relationshipKey || now < poll.createdAt || now >= poll.expiresAt) {
          refuse('refused'); return;
        }
        if (delivery.releaseBy === undefined) { refuse('refused'); return; }
        const remaining = delivery.releaseBy - Date.now()
          - CONTENT_HANDOFF_CLOCK_SKEW_MS - CONTENT_HANDOFF_TRANSPORT_MARGIN_MS;
        const admissionWait = Math.min(CONTENT_HANDOFF_ADMISSION_WAIT_MS, remaining,
          poll.expiresAt - Date.now(), delivery.expiresAt - Date.now());
        const busy = () => pendingContentPolls.has(poll.pollId) || pendingContentPolls.size >= 256 || Array.from(pendingContentPolls.values()).some(
          candidate => candidate.channelId === poll.channelId && candidate.relationshipId === poll.relationshipId,
        ) || Array.from(contentDeliveries.values()).some(candidate => !candidate.acknowledged
          && candidate.channelId === poll.channelId && candidate.relationshipId === poll.relationshipId);
        if (admissionWait <= 0) { refuse('expired'); return; }
        if (busy() || handoffAdmissions.size >= MAX_CONTENT_HANDOFF_ADMISSIONS) { refuse('busy'); return; }
        let cancel!: (allowed: boolean) => void;
        const cancelled = new Promise<boolean>(resolve => { cancel = resolve; });
        const disconnected = () => {
          if (attempt.state === 'admitting' || attempt.state === 'registered') {
            attempt.state = 'cancelled';
            const pending = pendingContentPolls.get(poll.pollId);
            if (pending) { clearTimeout(pending.timer); pendingContentPolls.delete(poll.pollId); }
            release();
          }
          cancel(false);
        };
        ws.once('close', disconnected);
        const admissionDeadline = performance.now() + admissionWait;
        const timer = setTimeout(() => cancel(false), admissionWait);
        const verifier = cfg.admissionVerifier;
        const admission = frame.admission;
        const job = Promise.resolve().then(async () => {
          if (!verifier) return true;
          if (verifier.isReady?.() === false || !verifyAdmissionCapabilityV2(admission)) return false;
          const result = await verifier.verifyAndSpend(admission, {
            action: 'mailbox-fetch', requestBinding: createAdmissionRequestBindingV2('mailbox-fetch', poll), now,
          });
          return result.status === 'accepted' || result.status === 'replay';
        }).catch(() => false);
        handoffAdmissions.add(job);
        void job.then(() => handoffAdmissions.delete(job));
        const allowed = await Promise.race([job, cancelled]);
        clearTimeout(timer);
        if (attempt.state !== 'admitting') return;
        if (!allowed || performance.now() >= admissionDeadline || stopping || ws.readyState !== WebSocket.OPEN || contentDeliveries.get(ack.operationId) !== delivery) {
          refuse(ws.readyState !== WebSocket.OPEN ? 'cancelled' : Date.now() >= poll.expiresAt ? 'expired' : 'refused'); return;
        }
        if (Date.now() >= poll.expiresAt || Date.now() >= delivery.expiresAt
          || Date.now() >= (delivery.releaseBy ?? 0) - CONTENT_HANDOFF_CLOCK_SKEW_MS - CONTENT_HANDOFF_TRANSPORT_MARGIN_MS) {
          refuse('expired'); return;
        }
        if (busy()) { refuse('busy'); return; }
        const expiry = setTimeout(() => {
          pendingContentPolls.delete(poll.pollId); attempt.state = 'expired'; reply('expired');
        }, poll.expiresAt - Date.now());
        pendingContentPolls.set(poll.pollId, {
          pollId: poll.pollId, channelId: poll.channelId, relationshipId: poll.relationshipId,
          expiresAt: poll.expiresAt, timer: expiry,
          deliver(raw) { attempt.state = 'delivered'; reply('delivered', raw); },
        });
        attempt.state = 'registered';
        // No await or timer stands between actual registration and M1 release.
        release();
        return;
      }
      if (frame.type === CONTENT_ACK_FRAME_TYPE) {
        const request = frame.request;
        if (now < request.createdAt || now >= request.expiresAt) {
          sendOperationAck(ws, request.ackId, 'error', 'expired'); return;
        }
        const delivery = contentDeliveries.get(request.operationId);
        if (!delivery || delivery.channelId !== request.channelId
          || delivery.relationshipId !== request.relationshipId) {
          sendOperationAck(ws, request.ackId, 'error', 'unknown_operation'); return;
        }
        if (delivery.acknowledged) {
          sendOperationAck(ws, request.ackId, 'ok', 'duplicate_delivery'); return;
        }
        delivery.acknowledged = true;
        delivery.operationBytes = null;
        const sender = delivery.sender;
        delivery.sender = undefined;
        if (sender?.socket.readyState === WebSocket.OPEN) sender.finish('ok', 'delivered_online');
        sendOperationAck(ws, request.ackId, 'ok', 'acknowledged');
        return;
      }
      if (frame.type === CONTENT_SEND_FRAME_TYPE) {
        const operation = parseContentChannelOperationV2(frame.operationBytes);
        if (frame.releaseBy !== undefined && !cfg.experimentalContentHandoff) {
          sendOperationAck(ws, operation.channelId, 'error', 'content_handoff_unsupported'); return;
        }
        if (frame.releaseBy !== undefined && (frame.releaseBy < now - CONTENT_HANDOFF_CLOCK_SKEW_MS
          || frame.releaseBy > now + CONTENT_HANDOFF_MAX_SENDER_BUDGET_MS + CONTENT_HANDOFF_CLOCK_SKEW_MS)) {
          sendOperationAck(ws, operation.channelId, 'error', 'release_budget_invalid'); return;
        }
        if (now < operation.createdAt || now >= operation.expiresAt) {
          sendOperationAck(ws, operation.channelId, 'error', 'expired'); return;
        }
        const digest = createHash('sha256').update(frame.operationBytes).digest('base64url');
        let delivery = contentDeliveries.get(operation.messageId);
        if (delivery?.acknowledged) {
          if (delivery.digest !== digest) sendOperationAck(ws, operation.channelId, 'error', 'conflicting_operation');
          else if (delivery.handoffAttempt?.state === 'admitting') sendOperationAck(ws, operation.channelId, 'error', 'handoff_pending');
          else sendOperationAck(ws, operation.channelId, 'ok', 'delivered_online');
          return;
        }
        if (delivery && delivery.digest !== digest) {
          sendOperationAck(ws, operation.channelId, 'error', 'conflicting_operation'); return;
        }
        if (!delivery && cfg.acceptNewWork?.(Buffer.byteLength(frame.operationBytes)) === false) {
          sendOperationAck(ws, operation.channelId, 'error', 'owner_limited'); return;
        }
        if (!delivery && !await authorizeAdmission(
          ws, operation.channelId, frame.admission, 'mailbox-deposit', operation, now,
        )) return;
        // An awaited admission and a delayed timer callback cannot authorize an
        // expired send or make an expired receiver registration available again.
        const dispatchAt = Date.now();
        if (ws.readyState !== WebSocket.OPEN) return;
        if (dispatchAt < operation.createdAt || dispatchAt >= operation.expiresAt) {
          sendOperationAck(ws, operation.channelId, 'error', 'expired'); return;
        }
        if (delivery?.sender?.socket.readyState === WebSocket.OPEN) {
          sendOperationAck(ws, operation.channelId, 'error', 'operation_inflight'); return;
        }
        const pending = Array.from(pendingContentPolls.values()).find(candidate => (
          candidate.channelId === operation.channelId
          && candidate.relationshipId === operation.recipientRelationshipId
          && candidate.expiresAt > dispatchAt
        ));
        if (!delivery && !pending) {
          sendOperationAck(ws, operation.channelId, 'error', 'counterparty_offline'); return;
        }
        if (!delivery) {
          if (contentDeliveries.size >= 256) {
            const reclaimable = Array.from(contentDeliveries.entries()).find(([, candidate]) => (
              candidate.acknowledged || candidate.expiresAt <= now
            ));
            if (reclaimable) {
              if (reclaimable[1].timer) clearTimeout(reclaimable[1].timer);
              contentDeliveries.delete(reclaimable[0]);
            } else {
              sendOperationAck(ws, operation.channelId, 'error', 'online_capacity'); return;
            }
          }
          contentDeliveries.set(operation.messageId, {
            channelId: operation.channelId,
            relationshipId: operation.recipientRelationshipId,
            sequence: operation.sequence,
            digest,
            operationBytes: frame.operationBytes,
            expiresAt: operation.expiresAt,
            acknowledged: false,
            ...(frame.releaseBy === undefined ? {} : { releaseBy: frame.releaseBy }),
          });
          delivery = contentDeliveries.get(operation.messageId)!;
          const created = delivery;
          created.timer = setTimeout(() => {
            contentDeliveries.delete(operation.messageId);
            const sender = created.sender;
            created.sender = undefined;
            if (sender?.socket.readyState === WebSocket.OPEN) sender.finish(created.acknowledged ? 'ok' : 'error', created.acknowledged ? 'delivered_online' : 'delivery_expired');
          }, Math.max(0, operation.expiresAt - Date.now()));
        }
        const retained = delivery!;
        retained.sender = {
          socket: ws,
          finish(status, message) { sendOperationAck(ws, operation.channelId, status, message); },
        };
        ws.once('close', () => {
          if (retained.sender?.socket === ws) retained.sender = undefined;
        });
        if (pending && pending.expiresAt > Date.now() && retained.expiresAt > Date.now() && retained.operationBytes) {
          clearTimeout(pending.timer);
          pendingContentPolls.delete(pending.pollId);
          pending.deliver(retained.operationBytes);
        }
        return;
      }
    }

    const authTimeout = setTimeout(() => {
      ws.terminate();
    }, cfg.inboundHandshakeTimeoutMs);

    let receivedPrivateForward = false;
    async function handleRawMessage(data: Buffer, isBinary: boolean, internal = false): Promise<void> {
      if (isBinary) { ws.close(4000, 'message_must_be_json'); return; }
      if ((receivedPrivateForward || receivedPrivateEntry) && !internal) {
        ws.close(4000, 'unexpected_private_forward_message');
        return;
      }
      let raw: string;
      try {
        raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
      } catch {
        ws.close(4000, 'invalid_encoding');
        return;
      }
      // Protocol v2 publication operations authenticate themselves. They use
      // a short connection and never send the user's root identity.
      let frameCandidate: unknown;
      try { frameCandidate = JSON.parse(raw); } catch { /* handled by v1 parser below */ }
      if (isObject(frameCandidate) && frameCandidate.type === BRIDGE_LIST) {
        const own = getOwnRelayDescriptor();
        if (linkedRelayId || !bridgeGateway || !own || own.reachability !== 'direct' ||
            !rateLimiter.check(`transport:${ip}`, 'discovery') || cfg.acceptNewWork?.(data.byteLength) === false ||
            typeof frameCandidate.nonce !== 'string' || !/^[0-9a-f-]{36}$/.test(frameCandidate.nonce)) {
          ws.close(4008, 'bridge_directory_unavailable'); return;
        }
        const peers = relayDirectory.select({supportedGroups:[BRIDGE_GROUP], limit: Math.min(256, cfg.relayDiscovery?.maxKnownRelays ?? 256)})
          .filter(p => p.reachability === 'direct' && (cfg.bridge?.peerIds?.includes(p.relayId) || inboundRelayLinks.get(p.relayId)?.directoryMember ||
            outboundRelayLinks?.connectedPeers().some(t => t.descriptor.relayId === p.relayId)))
          .slice(0, 15);
        // A signed relay link periodically disconnects to renew its descriptor.
        // Keep recently proven introductions through that gap, bounded by the signed expiry.
        for (const [id,announcement] of announcedBridges) {
          if (announcement.until <= Date.now()) announcedBridges.delete(id);
          else if (peers.length < 15 && !peers.some(p=>p.relayId === id)) peers.push(announcement.descriptor);
        }
        const entry = (await currentTransportKey(Date.now())).attestation;
        if (ws.readyState === WebSocket.OPEN) ws.send(serializeMessage(createMessage(BRIDGE_CATALOG, {
          nonce:frameCandidate.nonce, peers:[own, ...peers], entry, targets:bridgeGateway.keys(),
        }, relayIdentity)), () => ws.close());
        return;
      }
      if (isObject(frameCandidate) && new Set<string>([
        LEASED_INDEX_OPERATION_FRAME_TYPE, LEASED_INDEX_LOOKUP_FRAME_TYPE, LEASED_INDEX_SEARCH_FRAME_TYPE,
        OFFLINE_DEPOSIT_FRAME_TYPE, OFFLINE_FETCH_FRAME_TYPE, OFFLINE_ACK_FRAME_TYPE, OFFLINE_ACK_FETCH_FRAME_TYPE,
        CLIENT_HELD_REPAIR_FRAME_TYPE, OFFLINE_SYNC_FRAME_TYPE, CONTENT_SEND_FRAME_TYPE, CONTENT_POLL_FRAME_TYPE,
        CONTENT_ACK_FRAME_TYPE, CONTENT_HANDOFF_FRAME_TYPE,
      ]).has(String(frameCandidate.type))) {
        clearTimeout(authTimeout);
        try { await handleClientHeld(parseClientHeldFrameV1(raw)); }
        catch { if (ws.readyState === WebSocket.OPEN) ws.close(4000, 'client_held_request_failed'); }
        return;
      }
      if (isObject(frameCandidate) && (frameCandidate.type === ADMISSION_POLICY_QUERY_TYPE || frameCandidate.type === ADMISSION_POLICY_CHUNK_TYPE || frameCandidate.type === ADMISSION_POLICY_EVIDENCE_TYPE)) {
        clearTimeout(authTimeout);
        const query = frameCandidate.type === ADMISSION_POLICY_QUERY_TYPE;
        const respond = query ? cfg.policyQuery : cfg.policyTransfer;
        if (!internal || !privateReply || linkedRelayId || stopping || !respond
          || data.byteLength > (query ? ADMISSION_POLICY_QUERY_MAX_BYTES : ADMISSION_POLICY_CHUNK_REQUEST_MAX_BYTES)
          || !rateLimiter.check(`transport:${ip}`, 'discovery') || cfg.acceptNewWork?.(data.byteLength) === false) {
          ws.close(4008, 'policy_query_unavailable'); return;
        }
        const controller = new AbortController(), disconnected = () => controller.abort();
        ws.once('close', disconnected);
        try {
          const reply = await respond(frameCandidate, controller.signal);
          if (controller.signal.aborted || stopping || ws.readyState !== WebSocket.OPEN) return;
          if (Buffer.byteLength(JSON.stringify(reply)) > (query ? ADMISSION_POLICY_QUERY_REPLY_MAX_BYTES : ADMISSION_POLICY_CHUNK_REPLY_MAX_BYTES)) throw new Error('Policy metadata reply too large');
          sendClientResponse(serializeMessage(createMessage(query ? ADMISSION_POLICY_QUERY_REPLY_TYPE : frameCandidate.type === ADMISSION_POLICY_EVIDENCE_TYPE ? ADMISSION_POLICY_EVIDENCE_REPLY_TYPE : ADMISSION_POLICY_CHUNK_REPLY_TYPE, reply, relayIdentity)), 'policy_query_complete');
        } catch { if (ws.readyState === WebSocket.OPEN) ws.close(4003, 'policy_query_refused'); }
        finally { ws.removeListener('close', disconnected); controller.abort(); }
        return;
      }
      if (!linkedRelayId && isObject(frameCandidate) && frameCandidate.kind === 'admission-witness-request') {
        clearTimeout(authTimeout);
        if (stopping || isBinary || data.byteLength > 4096 || !cfg.admissionWitness
          || !rateLimiter.check(`witness:${ip}`, 'discovery')) {
          ws.close(4008, 'admission_witness_unavailable'); return;
        }
        try {
          const vote = await cfg.admissionWitness.vote(frameCandidate,
            () => !stopping && ws.readyState === WebSocket.OPEN && cfg.acceptNewWork?.(data.byteLength) !== false);
          if (!stopping && ws.readyState === WebSocket.OPEN) sendClientResponse(JSON.stringify(vote), 'admission_witness_complete');
        }
        catch { ws.close(4003, 'admission_witness_refused'); }
        return;
      }
      if (!linkedRelayId && isObject(frameCandidate) && frameCandidate.stage === 'entry') {
        clearTimeout(authTimeout);
        if (isBinary || !rateLimiter.check(`transport:${ip}`, 'discovery')) {
          ws.close(4008, 'private_request_rejected');
          return;
        }
        try {
          const layer = parsePrivateRequestLayerV1(raw);
          const material = transportKeys.get(layer.keyId);
          if (!material || layer.relayId !== relayIdentity.did) throw new Error('Unknown entry key');
          receivedPrivateEntry = true;
          void openPrivateEntryRequestV1(layer, material, privateReplay, Date.now())
            .then(destination => queuePrivateForward(ws, destination))
            .catch(() => ws.close(4003, 'invalid_private_entry'));
        } catch { ws.close(4000, 'invalid_private_entry'); }
        return;
      }
      if (!linkedRelayId && isObject(frameCandidate)
        && frameCandidate.type === RELAY_PRIVATE_FORWARD_FRAME_TYPE) {
        clearTimeout(authTimeout);
        if (isBinary || !rateLimiter.check(`transport:${ip}`, 'discovery')) {
          ws.close(4008, 'private_forward_rejected');
          if (cfg.privateDestinationDiagnostic) {
            try {
              cfg.privateDestinationDiagnostic({
                gate: 'private-forward-discovery', outcome: 'refused',
                cause: isBinary ? 'binary-frame' : 'discovery-capacity',
                ...(isBinary ? {} : { retryAfterMs: rateLimiter.retryAfterMs(`transport:${ip}`, 'discovery') }),
                ...(diagnostics ? { localSocketId: diagnostics.observerId } : {}),
              });
            } catch { /* Disposable diagnostics must not prevent refusal cleanup. */ }
          }
          return;
        }
        try {
          const frame = parseRelayPrivateForwardV1(raw);
          if (!isRelayPrivateForwardActiveV1(frame, Date.now())
            || frame.destination.relayId !== relayIdentity.did) {
            throw new Error('Invalid or wrongly addressed private forward');
          }
          const material = transportKeys.get(frame.destination.keyId);
          if (!material) throw new Error('Unknown destination key');
          receivedPrivateForward = true;
          await openPrivateDestinationRequestV1(
            frame.destination, material, privateReplay, Date.now(),
          ).then(async opened => {
            if (stopping || ws.readyState !== WebSocket.OPEN) throw new Error('Private destination stopped');
            const payload = Buffer.from(opened.data);
            if (payload.length > MAX_PRIVATE_FRAME_BYTES) throw new Error('Private payload too large');
            let operation: unknown;
            try { operation = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(payload)); } catch { /* rejected below */ }
            if (!isObject(operation) || !new Set<string>([
              PUBLICATION_OPERATION_FRAME_TYPE,
              SEARCH_REQUEST_FRAME_TYPE,
              MAILBOX_REQUEST_FRAME_TYPE,
              MAILBOX_DEPOSIT_FRAME_TYPE,
              RELATIONSHIP_MAILBOX_REQUEST_FRAME_TYPE,
              RELATIONSHIP_MAILBOX_DEPOSIT_FRAME_TYPE,
              ADMISSION_POLICY_QUERY_TYPE,
              ADMISSION_POLICY_CHUNK_TYPE,
              ADMISSION_POLICY_EVIDENCE_TYPE,
              LEASED_INDEX_OPERATION_FRAME_TYPE,
              LEASED_INDEX_LOOKUP_FRAME_TYPE,
              LEASED_INDEX_SEARCH_FRAME_TYPE,
              OFFLINE_DEPOSIT_FRAME_TYPE,
              OFFLINE_FETCH_FRAME_TYPE,
              OFFLINE_ACK_FRAME_TYPE,
              OFFLINE_ACK_FETCH_FRAME_TYPE,
              CONTENT_SEND_FRAME_TYPE,
              CONTENT_POLL_FRAME_TYPE,
              CONTENT_ACK_FRAME_TYPE, CONTENT_HANDOFF_FRAME_TYPE,
            ]).has(operation.type as string)) throw new Error('Unsupported private operation');
            privateReply = {
              entryId: frame.entryDescriptor.relayId,
              responseKey: opened.responseKey,
              requestId: frame.destination.requestId,
            };
            diagnostics?.inner(payload, 'application-request', 'received', frame.destination.requestId);
            await handleRawMessage(payload, false, true).catch(() => ws.close(4000, 'private_operation_failed'));
          }).catch(() => ws.close(4000, 'invalid_private_destination'));
        } catch { ws.close(4000, 'invalid_private_forward'); }
        return;
      }
      if (linkedRelayId) {
        if (isBinary) {
          ws.close(4000, 'relay_message_must_be_json');
          return;
        }
        if (isObject(frameCandidate) && frameCandidate.type === HISTORY_LINK_FRAME_TYPE) {
          if (!cfg.historyLinks) ws.close(4003, 'history_link_disabled');
          else cfg.historyLinks.handle(raw, linkedRelayId, ws);
          return;
        }
        if (isObject(frameCandidate) && frameCandidate.type === 'bridge_announce_v1') {
          const key = cfg.bridge?.directoryKey;
          const link = inboundRelayLinks.get(linkedRelayId);
          if (!link || link.socket !== ws || link.checkedBridgeAnnouncement) return;
          link.checkedBridgeAnnouncement = true;
          if (key && link.descriptor.reachability === 'direct' &&
              link.descriptor.supportedGroups.includes(BRIDGE_GROUP) &&
              matchesBridgeAnnouncement(bridgeAnnouncement(key, link.linkId, linkedRelayId, relayIdentity.did), frameCandidate.proof)) {
            link.directoryMember = true;
            if (announcedBridges.size < 16 || announcedBridges.has(linkedRelayId)) {
              announcedBridges.set(linkedRelayId,{descriptor:link.descriptor,
                until:Math.min(link.descriptor.expiresAt,Date.now()+120000)});
            }
          }
          return;
        }
        if (isObject(frameCandidate) && frameCandidate.type === RELAY_REPLICA_HANDOFF_REQUEST_FRAME_TYPE) {
          const {request} = parseRelayReplicaHandoffRequestFrameV1(raw);
          if (!isRelayReplicaHandoffRequestActiveV1(request, Date.now()) || request.retiringRelayId !== linkedRelayId
            || request.controllerRelayId !== relayIdentity.did || inboundRelayLinks.get(linkedRelayId)?.socket !== ws) {
            ws.close(4003,'invalid_replica_handoff_request'); return;
          }
          const result = await acceptReplicaHandoffRequest(request);
          if (ws.readyState === WebSocket.OPEN) ws.send(serializeRelayReplicaHandoffResponseFrameV1(
            createRelayReplicaHandoffResponseFrameV1(createRelayReplicaHandoffResponseV1(request,relayIdentity,result.accepted,result.safeElsewhere,Date.now()))));
          return;
        }
        if (reverseReplicaRequests.handleResponse(raw, linkedRelayId, ws)) return;
        if (isObject(frameCandidate) && frameCandidate.type === RELAY_QUERY_REQUEST_FRAME_TYPE) {
          handleRelayQueryRequest(raw, linkedRelayId, ws);
        } else if (isObject(frameCandidate) && frameCandidate.type === RELAY_QUERY_RESPONSE_FRAME_TYPE) {
          handleRelayQueryResponse(raw, linkedRelayId, ws);
        } else if (isObject(frameCandidate) && frameCandidate.type === RELAY_MAILBOX_SYNC_REQUEST_FRAME_TYPE) {
          handleRelayMailboxSyncRequest(raw, linkedRelayId, ws);
        } else if (isObject(frameCandidate)
          && frameCandidate.type === RELAY_RELATIONSHIP_MAILBOX_SYNC_REQUEST_FRAME_TYPE) {
          handleRelayRelationshipMailboxSyncRequest(raw, linkedRelayId, ws);
        } else if (isObject(frameCandidate) && frameCandidate.type === RELAY_REPLICA_PUT_FRAME_TYPE) {
          handleReplicaPlacement(ws, raw, linkedRelayId);
        } else if (isObject(frameCandidate)
          && frameCandidate.type === RELAY_REPLICA_HANDOFF_RESPONSE_FRAME_TYPE) {
          handleReplicaHandoffResponse(ws, raw, linkedRelayId);
        } else if (isObject(frameCandidate)
          && frameCandidate.type === RELAY_REPLICA_INVENTORY_BATCH_REQUEST_FRAME_TYPE) {
          handleReplicaInventoryBatch(ws, raw, linkedRelayId);
        } else if (isObject(frameCandidate)
          && frameCandidate.type === RELAY_REPLICA_INVENTORY_REQUEST_FRAME_TYPE) {
          handleReplicaInventory(ws, raw, linkedRelayId);
        } else if (isObject(frameCandidate)
          && frameCandidate.type === RELAY_REPLICA_RECONCILIATION_REQUEST_FRAME_TYPE) {
          handleReplicaReconciliation(ws, raw, linkedRelayId);
        } else {
          ws.close(4000, 'unexpected_link_message');
        }
        return;
      }
      if (isObject(frameCandidate) && frameCandidate.type === RELAY_LINK_CHALLENGE_REQUEST_FRAME_TYPE) {
        if (!cfg.relayDiscovery || pendingLinkChallenge
          || !rateLimiter.check(`transport:${ip}`, 'discovery')) {
          ws.close(4008, 'relay_link_challenge_rejected');
          return;
        }
        try { parseRelayLinkChallengeRequestV1(raw); }
        catch { ws.close(4000, 'invalid_relay_link_challenge'); return; }
        pendingLinkChallenge = createRelayLinkChallengeV1();
        ws.send(JSON.stringify(pendingLinkChallenge));
        return;
      }
      if (isObject(frameCandidate) && frameCandidate.type === RELAY_LINK_OPEN_FRAME_TYPE) {
        clearTimeout(authTimeout);
        if (!cfg.relayDiscovery) {
          ws.close(4004, 'relay_discovery_disabled');
          return;
        }
        let frame: ReturnType<typeof parseRelayLinkOpenFrameV1>;
        try {
          frame = parseRelayLinkOpenFrameV1(raw);
        } catch {
          ws.close(4000, 'invalid_relay_link');
          return;
        }
        const request = frame.request;
        const now = Date.now();
        if (!pendingLinkChallenge || pendingLinkChallenge.expiresAt <= now
          || request.serverNonce !== pendingLinkChallenge.nonce) {
          ws.close(4003, 'relay_link_challenge_mismatch');
          return;
        }
        pendingLinkChallenge = null;
        if (!isRelayLinkOpenActiveV1(request, now)) {
          ws.close(4003, 'expired_relay_link');
          return;
        }
        if (seenRelayLinks.has(request.linkId)) {
          ws.close(4003, 'replayed_relay_link');
          return;
        }
        seenRelayLinks.set(request.linkId, request.expiresAt);
        if (!rateLimiter.check(`transport:${ip}`, 'discovery')) {
          ws.close(4008, `rate_limited:${rateLimiter.retryAfterMs(`transport:${ip}`, 'discovery')}`);
          return;
        }
        const remoteRelayId = request.descriptor.relayId;
        if (inboundRelayLinks.has(remoteRelayId)) {
          ws.close(4009, 'relay_link_already_connected');
          return;
        }
        if (inboundRelayLinks.size >= cfg.maxInboundRelayLinks) {
          ws.close(4010, 'relay_link_capacity_reached');
          return;
        }
        const observation = relayDirectory.observe(request.descriptor, now);
        if (observation !== 'accepted' && observation !== 'updated' && observation !== 'unchanged') {
          ws.close(4003, `relay_descriptor_${observation}`);
          return;
        }
        const ownDescriptor = getOwnRelayDescriptor(now);
        if (!ownDescriptor || ownDescriptor.reachability !== 'direct') {
          ws.close(4004, 'relay_not_directly_reachable');
          return;
        }
        const acceptance = createRelayLinkAcceptV1(
          request,
          ownDescriptor,
          relayIdentity,
          now,
        );
        const response = serializeRelayLinkAcceptFrameV1(
          createRelayLinkAcceptFrameV1(acceptance),
        );
        linkedRelayId = remoteRelayId;
        cfg.historyLinks?.attach(remoteRelayId, ws);
        inboundRelayLinks.set(remoteRelayId, {
          linkId: request.linkId,
          socket: ws,
          descriptor: request.descriptor,
          observedEndpoint: `ws://${ip.includes(':') ? `[${ip}]` : ip}/`,
          lastPongAt: now,
        });
        directReachability.observe(ownDescriptor, remoteRelayId, request.dialedEndpoint, ip, now);
        ws.on('pong', () => {
          const link = inboundRelayLinks.get(remoteRelayId);
          if (link?.socket === ws) link.lastPongAt = Date.now();
        });
        ws.send(response, error => {
          if (error) ws.terminate();
        });
        log('info', 'relay_link_accepted', { relayId: remoteRelayId, reachability: request.descriptor.reachability });
        if (approvedInboundTargets.has(remoteRelayId)) markReplicaPeerConnected(remoteRelayId);
        else replicaTargetOfflineSince.delete(remoteRelayId);
        queueReplicaRepair();
        return;
      }
      if (isObject(frameCandidate) && frameCandidate.type === PRIVATE_DISCOVERY_REQUEST_TYPE) {
        clearTimeout(authTimeout);
        if (!cfg.relayDiscovery || isBinary) {
          ws.close(4008, 'private_discovery_unavailable');
          return;
        }
        if (!rateLimiter.check(`transport:${ip}`, 'discovery')) {
          ws.close(4008, `rate_limited:${rateLimiter.retryAfterMs(`transport:${ip}`, 'discovery')}`);
          return;
        }
        let request: ReturnType<typeof parsePrivateDiscoveryRequestV1>;
        try { request = parsePrivateDiscoveryRequestV1(raw); }
        catch { ws.close(4000, 'invalid_private_discovery'); return; }
        if (seenPrivateDiscoveryRequests.size >= 65_536
          || seenPrivateDiscoveryRequests.has(request.requestId)) {
          ws.close(4003, 'replayed_private_discovery');
          return;
        }
        const candidates = relayDirectory.select({
          limit: cfg.relayDiscovery.maxKnownRelays ?? 256, now: Date.now(),
        }).filter(descriptor => descriptor.reachability === 'direct'
          && descriptor.relayId !== relayIdentity.did
          // Forwarding uses the first signed endpoint, so the preflight must
          // observe that same socket destination.
          && descriptor.endpoints[0] === request.targetEndpoint);
        if (candidates.length !== 1) {
          ws.close(4004, 'private_destination_unavailable');
          return;
        }
        seenPrivateDiscoveryRequests.set(request.requestId, request.expiresAt);
        let remoteAddress = '';
        const controller = new AbortController();
        const cancel = () => controller.abort(new Error('Indirect discovery upstream closed'));
        privateDiscoveryControllers.add(controller);
        ws.once('close', cancel);
        const discovery = discoverRelayContactV1(
          createRelayContactHintV1('peer-exchange', request.targetEndpoint, candidates[0].relayId),
          { request: request.peerRequest, timeoutMs: 5_000, signal: controller.signal,
            onTransportSocket: socket => { remoteAddress = socket.remoteAddress ?? ''; } },
        ).then(contact => {
          if (controller.signal.aborted || stopping || ws.readyState !== WebSocket.OPEN) return;
          const response = createPrivateDiscoveryResponseV1(
            request, remoteAddress, contact.response, relayIdentity,
          );
          ws.send(response, error => {
            if (error) ws.terminate();
            else ws.close(1000, 'private_discovery_complete');
          });
        }).catch((error: unknown) => {
          if (controller.signal.aborted || stopping || ws.readyState !== WebSocket.OPEN) return;
          if (error instanceof RelayContactDiscoveryError && error.rateLimited) {
            ws.close(4008, error.retryAfterMs === undefined ? 'rate_limited' : `rate_limited:${error.retryAfterMs}`);
          } else ws.close(4004, 'private_destination_unavailable');
        }).finally(() => {
          ws.off('close', cancel);
          privateDiscoveryControllers.delete(controller);
          inboundOperations.delete(discovery);
        });
        inboundOperations.add(discovery);
        return;
      }
      if (isObject(frameCandidate) && frameCandidate.type === RELAY_PEER_REQUEST_FRAME_TYPE) {
        clearTimeout(authTimeout);
        if (!cfg.relayDiscovery) {
          ws.close(4004, 'relay_discovery_disabled');
          return;
        }
        let frame: ReturnType<typeof parseRelayPeerRequestFrameV1>;
        try {
          frame = parseRelayPeerRequestFrameV1(raw);
        } catch {
          ws.close(4000, 'invalid_peer_request');
          return;
        }
        const request = frame.request;
        const now = Date.now();
        if (!isRelayPeerRequestActiveV1(request, now)) {
          ws.close(4003, 'expired_peer_request');
          return;
        }
        if (seenPeerRequests.has(request.requestId)) {
          ws.close(4003, 'replayed_peer_request');
          return;
        }
        if (!rateLimiter.check(`transport:${ip}`, 'discovery')) {
          ws.close(4008, `rate_limited:${rateLimiter.retryAfterMs(`transport:${ip}`, 'discovery')}`);
          return;
        }
        seenPeerRequests.set(request.requestId, request.expiresAt);

        const descriptors: RelayDescriptorV1[] = [];
        const ownDescriptor = getOwnRelayDescriptor(now);
        if (ownDescriptor && supportsAnyGroup(ownDescriptor, request.supportedGroups)) {
          descriptors.push(ownDescriptor);
        }
        descriptors.push(...relayDirectory.select({
          supportedGroups: request.supportedGroups,
          limit: Math.min(
            request.maxPeers - descriptors.length,
            cfg.relayDiscovery?.maxKnownRelays ?? 256,
          ),
          now,
        }));
        void currentTransportKey(now).then(material => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const response = createRelayPeerResponseV1(
            request, descriptors, relayIdentity, now, material.attestation,
          );
          const responseFrame = createRelayPeerResponseFrameV1(response);
          ws.send(serializeRelayPeerResponseFrameV1(responseFrame), () => {
            ws.close(1000, 'peer_exchange_complete');
          });
          log('info', 'relay_peer_exchange', { resultCount: descriptors.length });
        }).catch(error => {
          log('warn', 'relay_peer_exchange_failed', { error: String(error) });
          ws.close(4000, 'peer_exchange_failed');
        });
        return;
      }
      if (isObject(frameCandidate) && frameCandidate.type === SEARCH_REQUEST_FRAME_TYPE) {
        clearTimeout(authTimeout);
        let frame: ReturnType<typeof parseSearchRequestFrameV2>;
        try {
          frame = parseSearchRequestFrameV2(raw);
        } catch {
          ws.close(4000, 'invalid_search_request');
          return;
        }
        const request = frame.request;
        const now = Date.now();
        if (!isSearchRequestActiveV2(request, now)
          || Math.abs(now - request.createdAt) > cfg.authWindowMs) {
          sendOperationAck(ws, request.searchId, 'error', 'expired_search');
          return;
        }
        if (seenSearches.has(request.searchId)) {
          sendOperationAck(ws, request.searchId, 'error', 'replayed_search');
          return;
        }
        if (!await authorizeAdmission(ws, request.searchId, frame.admission, 'search', request, now)) return;
        if (cfg.acceptNewWork?.(Buffer.byteLength(raw, 'utf8')) === false) {
          sendOperationAck(ws, request.searchId, 'error', 'owner_limited');
          return;
        }
        if (!rateLimiter.check(`transport:${ip}`, 'search')) {
          sendOperationAck(ws, request.searchId, 'error', 'rate_limited');
          return;
        }
        if (!rememberSearch(request.searchId, request.expiresAt, now)) {
          sendOperationAck(ws, request.searchId, 'error', 'rate_limited');
          return;
        }
        void routeSearch(
          request, frame.admission, MAX_RELAY_QUERY_HOPS, undefined,
          Math.min(request.expiresAt, now + MAX_QUERY_WAIT_MS),
        ).then(results => {
          if (ws.readyState !== WebSocket.OPEN) return;
          const response = createMessage(
            SEARCH_RESPONSE_MESSAGE_TYPE,
            createSearchResponsePayloadV2(request.searchId, results),
            relayIdentity,
          );
          sendClientResponse(serializeMessage(response), 'search_complete');
          log('info', 'search_v2', { resultCount: results.length });
        }).catch(error => {
          log('error', 'search_v2_failed', { error: String(error) });
          if (ws.readyState === WebSocket.OPEN) {
            sendOperationAck(ws, request.searchId, 'error', 'search_unavailable');
          }
        });
        return;
      }

      if (isObject(frameCandidate)
        && frameCandidate.type === PUBLICATION_OPERATION_FRAME_TYPE) {
        clearTimeout(authTimeout);
        let frame: ReturnType<typeof parsePublicationOperationFrame>;
        try {
          frame = parsePublicationOperationFrame(raw);
        } catch {
          ws.close(4000, 'invalid_publication_operation');
          return;
        }
        const operation: PublicationOperation = frame.operation;

        if (operation.kind === 'publication' && !isPublicationActive(operation, Date.now())) {
          sendOperationAck(ws, operation.publicationId, 'error', 'expired');
          return;
        }
        if (!await authorizeAdmission(
          ws, operation.publicationId, frame.admission, 'publication-write', operation,
        )) return;
        if (operation.kind === 'publication'
          && !publicationStore.get(operation.publicationId)
          && cfg.acceptNewWork?.(Buffer.byteLength(raw, 'utf8')) === false) {
          sendOperationAck(ws, operation.publicationId, 'error', 'owner_limited');
          return;
        }
        if (!rateLimiter.check(`transport:${ip}`, 'publish')) {
          sendOperationAck(ws, operation.publicationId, 'error', 'rate_limited');
          return;
        }

        let result: PublicationCommitStatus;
        try {
          result = commitLocalPublicationOperation(operation);
        } catch (err) {
          log('error', 'operation_commit_failed', { error: String(err) });
          sendOperationAck(ws, operation.publicationId, 'error', 'persistence_failed');
          return;
        }
        const accepted = result === 'accepted' || result === 'duplicate';
        sendOperationAck(
          ws,
          operation.publicationId,
          accepted ? 'ok' : 'error',
          result,
        );
        log('info', 'publication_operation', {
          publicationId: operation.publicationId,
          kind: operation.kind,
          result,
        });
        return;
      }

      if (isObject(frameCandidate) && frameCandidate.type === RELATIONSHIP_MAILBOX_REQUEST_FRAME_TYPE) {
        clearTimeout(authTimeout);
        let frame: ReturnType<typeof parseRelationshipMailboxRequestFrameV2>;
        try {
          frame = parseRelationshipMailboxRequestFrameV2(raw);
        } catch {
          ws.close(4000, 'invalid_relationship_mailbox_request');
          return;
        }
        const request = frame.request;
        if (Math.abs(Date.now() - request.timestamp) > cfg.authWindowMs) {
          sendOperationAck(ws, request.requestId, 'error', 'stale_timestamp');
          return;
        }
        // Owner-signed ACKs only retire accepted envelopes. Their complete journal
        // proof must fit the space prepaid by the IDs actually present here.
        // Keep this maintenance available when admission histories are offline.
        if (request.action === 'fetch' && !await authorizeAdmission(
          ws, request.requestId, frame.admission, 'mailbox-fetch', request,
        )) return;
        if (!rateLimiter.check(`transport:${ip}`, 'search')) {
          sendOperationAck(ws, request.requestId, 'error', 'rate_limited');
          return;
        }
        if (request.action === 'fetch') {
          const response = createMessage<MailboxResponsePayload>(MAILBOX_RESPONSE_MESSAGE_TYPE, {
            requestId: request.requestId,
            mailboxId: request.mailboxId,
            envelopes: mailboxStore.fetch(request.mailboxId),
          }, relayIdentity);
          sendClientResponse(serializeMessage(response), 'relationship_mailbox_fetch_complete');
          return;
        }
        // Fresh proofs must remain portable to a replica with just one ID
        // present. Historical repair proofs retain their original parser and
        // independent per-present-envelope byte guard in the commit helper.
        if (request.envelopeIds.length > MAX_FRESH_MAILBOX_ACK_IDS
          && mailboxStore.presentEnvelopeIds(request.mailboxId, request.envelopeIds).length > 0) {
          sendOperationAck(ws, request.requestId, 'error', 'acknowledgement_batch_too_large');
          return;
        }
        let acknowledged: number;
        try {
          acknowledged = commitMailboxAcknowledgement(request);
        } catch (err) {
          if (err instanceof RelayJournalRecordSizeError) {
            sendOperationAck(ws, request.requestId, 'error', 'acknowledgement_batch_too_large');
            return;
          }
          log('error', 'operation_commit_failed', { error: String(err) });
          sendOperationAck(ws, request.requestId, 'error', 'persistence_failed');
          return;
        }
        sendOperationAck(ws, request.requestId, 'ok', `acknowledged:${acknowledged}`);
        return;
      }

      if (isObject(frameCandidate) && frameCandidate.type === RELATIONSHIP_MAILBOX_DEPOSIT_FRAME_TYPE) {
        clearTimeout(authTimeout);
        let frame: ReturnType<typeof parseRelationshipMailboxDepositFrameV2>;
        try {
          frame = parseRelationshipMailboxDepositFrameV2(raw);
        } catch {
          ws.close(4000, 'invalid_relationship_mailbox_deposit');
          return;
        }
        const request = frame.request;
        if (Math.abs(Date.now() - request.timestamp) > cfg.authWindowMs) {
          sendOperationAck(ws, request.requestId, 'error', 'stale_timestamp');
          return;
        }
        if (!await authorizeAdmission(
          ws, request.requestId, frame.admission, 'mailbox-deposit', request,
        )) return;
        if (!rateLimiter.check(`transport:${ip}`, 'publish')) {
          sendOperationAck(ws, request.requestId, 'error', 'rate_limited');
          return;
        }
        let result: 'accepted' | 'duplicate' | 'expired' | 'capacity-exhausted';
        try {
          result = commitMailboxDeposit(request);
        } catch (err) {
          log('error', 'operation_commit_failed', { error: String(err) });
          sendOperationAck(ws, request.requestId, 'error', 'persistence_failed');
          return;
        }
        sendOperationAck(
          ws, request.requestId,
          result === 'accepted' || result === 'duplicate' ? 'ok' : 'error', result,
        );
        log('info', 'relationship_mailbox_deposit', {
          senderRelationshipId: request.senderRelationshipId,
          recipientRelationshipId: request.recipientRelationshipId,
          result,
        });
        return;
      }

      if (isObject(frameCandidate) && frameCandidate.type === MAILBOX_REQUEST_FRAME_TYPE) {
        clearTimeout(authTimeout);
        let frame: ReturnType<typeof parseMailboxRequestFrame>;
        try {
          frame = parseMailboxRequestFrame(raw);
        } catch {
          ws.close(4000, 'invalid_mailbox_request');
          return;
        }
        const request = frame.request;
        if (Math.abs(Date.now() - request.timestamp) > cfg.authWindowMs) {
          sendOperationAck(ws, request.requestId, 'error', 'stale_timestamp');
          return;
        }
        // Owner-signed ACKs only retire accepted envelopes. Their complete journal
        // proof must fit the space prepaid by the IDs actually present here.
        // Keep this maintenance available when admission histories are offline.
        if (request.action === 'fetch' && !await authorizeAdmission(
          ws, request.requestId, frame.admission, 'mailbox-fetch', request,
        )) return;
        if (!rateLimiter.check(`transport:${ip}`, 'search')) {
          sendOperationAck(ws, request.requestId, 'error', 'rate_limited');
          return;
        }

        const record = publicationStore.getRecord(request.publicationId);
        if (!record
          || record.publicationKey !== request.publicationKey
          || record.mailbox.id !== request.mailboxId) {
          sendOperationAck(ws, request.requestId, 'error', 'unknown_mailbox');
          return;
        }

        if (request.action === 'fetch') {
          const response = createMessage<MailboxResponsePayload>(MAILBOX_RESPONSE_MESSAGE_TYPE, {
            requestId: request.requestId,
            mailboxId: request.mailboxId,
            envelopes: mailboxStore.fetch(request.mailboxId),
            ...(wakes && record.groupId === 'public' && record.sequence === 0 && publicationStore.get(record.publicationId) === record ? {mobileWake: true} : {}),
            ...(privateReply && learnedBridges.has(privateReply.entryId) && record.groupId === 'public'
              ? {publicRelayTicket:publicRelayTicket(privateReply.entryId,relayIdentity)} : {}),
            replicaRelayIds: placementTracker.getIntent(request.publicationId)?.targetRelayIds,
          }, relayIdentity);
          if (!stopping && wakes && publicationStore.get(record.publicationId) === record) {
            wakes.register(request, record, Date.now());
          }
          sendClientResponse(serializeMessage(response), 'mailbox_fetch_complete');
          return;
        }

        // Enforce the same fresh-proof limit for publication mailboxes. A
        // fully acknowledged/unknown retry still returns zero without writing.
        if (request.envelopeIds.length > MAX_FRESH_MAILBOX_ACK_IDS
          && mailboxStore.presentEnvelopeIds(request.mailboxId, request.envelopeIds).length > 0) {
          sendOperationAck(ws, request.requestId, 'error', 'acknowledgement_batch_too_large');
          return;
        }
        let acknowledged: number;
        try {
          acknowledged = commitMailboxAcknowledgement(request);
        } catch (err) {
          if (err instanceof RelayJournalRecordSizeError) {
            sendOperationAck(ws, request.requestId, 'error', 'acknowledgement_batch_too_large');
            return;
          }
          log('error', 'operation_commit_failed', { error: String(err) });
          sendOperationAck(ws, request.requestId, 'error', 'persistence_failed');
          return;
        }
        sendOperationAck(ws, request.requestId, 'ok', `acknowledged:${acknowledged}`);
        return;
      }

      if (isObject(frameCandidate) && frameCandidate.type === MAILBOX_DEPOSIT_FRAME_TYPE) {
        clearTimeout(authTimeout);
        let frame: ReturnType<typeof parseMailboxDepositFrame>;
        try {
          frame = parseMailboxDepositFrame(raw);
        } catch {
          ws.close(4000, 'invalid_mailbox_deposit');
          return;
        }
        const request = frame.request;
        if (Math.abs(Date.now() - request.timestamp) > cfg.authWindowMs) {
          sendOperationAck(ws, request.requestId, 'error', 'stale_timestamp');
          return;
        }
        if (!await authorizeAdmission(
          ws, request.requestId, frame.admission, 'mailbox-deposit', request,
        )) return;
        if (!rateLimiter.check(`transport:${ip}`, 'publish')) {
          sendOperationAck(ws, request.requestId, 'error', 'rate_limited');
          return;
        }

        const sender = publicationStore.get(request.senderPublicationId);
        const recipient = publicationStore.get(request.recipientPublicationId);
        if (!sender || sender.kind !== 'publication' || !isPublicationActive(sender, Date.now())
          || sender.publicationKey !== request.senderPublicationKey) {
          sendOperationAck(ws, request.requestId, 'error', 'unknown_sender_publication');
          return;
        }
        if (!recipient || recipient.kind !== 'publication' || !isPublicationActive(recipient, Date.now())
          || recipient.mailbox.id !== request.recipientMailboxId) {
          sendOperationAck(ws, request.requestId, 'error', 'unknown_recipient_mailbox');
          return;
        }
        if (sender.itemType === recipient.itemType
          || sender.groupId !== recipient.groupId
          || sender.fingerprint.epoch !== recipient.fingerprint.epoch
          || sender.fingerprint.bits !== recipient.fingerprint.bits
          || hammingSimilarity(
            decodeBase64(sender.fingerprint.value),
            decodeBase64(recipient.fingerprint.value),
          ) < cfg.matchThreshold) {
          sendOperationAck(ws, request.requestId, 'error', 'match_not_authorized');
          return;
        }
        if (request.envelope.payloadType !== 'relationship-message') {
          sendOperationAck(ws, request.requestId, 'error', 'unsupported_deposit_payload');
          return;
        }

        let result: 'accepted' | 'duplicate' | 'expired' | 'capacity-exhausted';
        try {
          result = commitMailboxDeposit(request);
        } catch (err) {
          log('error', 'operation_commit_failed', { error: String(err) });
          sendOperationAck(ws, request.requestId, 'error', 'persistence_failed');
          return;
        }
        sendOperationAck(
          ws, request.requestId,
          result === 'accepted' || result === 'duplicate' ? 'ok' : 'error', result,
        );
        log('info', 'mailbox_deposit', {
          matchId: request.matchId,
          senderPublicationId: request.senderPublicationId,
          recipientPublicationId: request.recipientPublicationId,
          result,
        });
        return;
      }

      let msg;
      try {
        msg = parseMessage(raw);
      } catch {
        ws.close(4000, 'invalid_message');
        return;
      }

      // Verify signature
      if (!verifyMessage(msg)) {
        ws.close(4002, 'invalid_signature');
        return;
      }

      // Protocol v1 used a long-lived root-DID authenticated session. There is
      // no deployed network to migrate, so accepting it would only recreate a
      // stable cross-activity identifier.
      if (msg.type === MessageTypes.AUTH) {
        clearTimeout(authTimeout);
        sendOperationAck(ws, 'auth', 'error', 'legacy_auth_disabled');
        return;
      }
      clearTimeout(authTimeout);
      sendOperationAck(ws, msg.type, 'error', 'unknown_message_type');
    }
    let clientMessageInFlight = false;
    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== WebSocket.OPEN || (stopping && !linkedRelayId)) { ws.terminate(); return; }
      const clientMessage = !linkedRelayId;
      if (clientMessage && clientMessageInFlight) {
        ws.close(4008, 'concurrent_client_message');
        return;
      }
      if (clientMessage) clientMessageInFlight = true;
      const operation = handleRawMessage(data as Buffer, isBinary)
        .catch(() => ws.close(4000, 'request_failed'))
        .finally(() => { if (clientMessage) clientMessageInFlight = false; inboundOperations.delete(operation); });
      inboundOperations.add(operation);
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (linkedRelayId) {
        const link = inboundRelayLinks.get(linkedRelayId);
        if (link?.socket === ws) inboundRelayLinks.delete(linkedRelayId);
        reverseReplicaRequests.failSocket(ws);
        if (!replicaTargetOfflineSince.has(linkedRelayId)) {
          replicaTargetOfflineSince.set(linkedRelayId, Date.now());
        }
        queueReplicaRepair();
        for (const [requestId, pending] of pendingInboundQueries) {
          if (pending.socket !== ws) continue;
          clearTimeout(pending.timer);
          pendingInboundQueries.delete(requestId);
          pending.reject(new Error('Inbound relay link closed before query response'));
        }
      }
    });

    ws.on('error', (err) => {
      log('error', 'ws_error', { error: String(err) });
    });

    async function authorizeAdmission(
      socket: WebSocket,
      ref: string,
      capability: AdmissionCapabilityV2 | undefined,
      action: RelayAdmissionActionV2,
      request: unknown,
      now = Date.now(),
    ): Promise<boolean> {
      if (!cfg.admissionVerifier) return true;
      if (cfg.admissionVerifier.isReady?.() === false) {
        sendOperationAck(socket, ref, 'error', 'admission_unavailable'); return false;
      }
      if (!capability) {
        sendOperationAck(socket, ref, 'error', 'admission_required');
        return false;
      }
      try {
        const decision = await cfg.admissionVerifier.verifyAndSpend(capability, {
          action,
          requestBinding: createAdmissionRequestBindingV2(action, request),
          now,
        });
        if (decision.status === 'accepted' || decision.status === 'replay') return true;
        log('warn', 'admission_rejected', { action, reason: decision.reason ?? 'rejected' });
        sendOperationAck(socket, ref, 'error', 'admission_rejected');
        return false;
      } catch (error) {
        log('error', 'admission_verifier_failed', { action, error: String(error) });
        sendOperationAck(socket, ref, 'error', 'admission_unavailable');
        return false;
      }
    }

    function sendOperationAck(
      socket: WebSocket,
      ref: string,
      status: 'ok' | 'error',
      message: string,
      retryAfterMs?: number,
    ): void {
      const ack = createMessage<AckPayload>(MessageTypes.ACK, {
        ref, status, message,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      }, relayIdentity);
      if (socket === ws) sendClientResponse(serializeMessage(ack), 'operation_complete');
      else socket.send(serializeMessage(ack), () => socket.close(1000, 'operation_complete'));
    }

  }

  return {
    async start(): Promise<void> {
      if (stopPromise) { await stopPromise; stopPromise = undefined; }
      stopping = false;
      privateReplay = new PrivateRequestReplayCacheV1(
        4096, privateReplayLog.load(), record => privateReplayLog.append(record),
      );
      const records = operationLog.load();
      for (const record of records) replayOperation(record.entry);
      for (const record of records) replayPlacementOperation(record.entry);
      mailboxStore.purgeExpired();
      maybeCompactJournal(1);
      if (replicaStorageLedger.legacyUnattributedReservedBytes > 0) {
        log('warn', 'legacy_replica_storage_accounted', {
          reservedBytes: replicaStorageLedger.legacyUnattributedReservedBytes,
          message: 'Unmarked and legacy publication journal rows share one conservative per-relay allocation bucket',
        });
      }
      // A descriptor may have been validated before journal replay while the
      // ledger was empty. Reissue it with the rebuilt allocation before any
      // socket or descriptor endpoint can expose a capacity claim.
      relayDescriptor = null;
      await currentTransportKey(Date.now());

      // The search index is a derived cache. Rebuilding it from authoritative
      // signed operations also repairs a publication whose match commit was
      // interrupted after its own journal record reached disk.
      const now = Date.now();
      for (const operation of publicationStore.activeRecords(now)) applyToMatchingIndex(operation, false);
      enforcePublicationExpiries();
      const floor = resourceMetrics();
      if (publicationStorageQuotaBytes < floor.publication_commitment_floor_bytes
        || maxMailboxStorageBytes < floor.mailbox_commitment_floor_bytes
        || maxJournalStorageBytes < floor.journal_commitment_floor_bytes) {
        throw new Error('Configured storage quota is below existing relay commitments');
      }
      scheduleNextPublicationExpiry(now);
      log('info', 'journal_replayed', { dir: cfg.persistDir, entries: operationLog.length });

      const httpBounds = { maxHeaderSize: 8192, headersTimeout: cfg.inboundHandshakeTimeoutMs,
        requestTimeout: cfg.inboundHandshakeTimeoutMs, connectionsCheckingInterval: Math.min(1000, cfg.inboundHandshakeTimeoutMs) };
      httpServer = cfg.tls
        ? createHttpsServer({ ...cfg.tls, ...relayTlsOptions, ...httpBounds, handshakeTimeout: cfg.inboundHandshakeTimeoutMs }, handleHttpRequest)
        : createHttpServer(httpBounds, handleHttpRequest);
      protocolDiagnostics = observeServerProtocol(httpServer, !!cfg.tls, cfg.diagnosticObserver, cfg.diagnosticObserverError);
      httpServer.maxConnections = cfg.maxInboundConnections;
      // ws clears this HTTP idle timeout when it takes ownership of an upgraded
      // socket; its first-frame deadline and authenticated heartbeat then apply.
      httpServer.setTimeout(cfg.inboundHandshakeTimeoutMs, socket => socket.destroy());
      httpServer.on('connection', socket => {
        inboundSockets.add(socket);
        socket.once('close', () => inboundSockets.delete(socket));
        // A wildcard-bound development/LAN listener must not become a public
        // cleartext relay if a port is forwarded or a firewall is relaxed.
        if (!cfg.tls && !isPrivateRelayAddress(socket.remoteAddress)) {
          socket.destroy();
          return;
        }
        try { trafficMeter.observe(socket); }
        catch { socket.destroy(); }
      });
      wss = new WebSocketServer({
        server: httpServer,
        ...(cfg.diagnosticObserver ? { WebSocket: class extends WebSocket {
          constructor(address: any, protocols?: any, options?: any) {
            super(address, protocols, options);
            prepareDiagnosticWire(this);
          }
        } as typeof WebSocket } : {}),
        maxPayload: MAX_RELAY_DISCOVERY_FRAME_BYTES,
        perMessageDeflate: false,
      });
      wss.on('connection', handleConnection);

      await new Promise<void>((resolve, reject) => {
        // ws forwards HTTP listener errors. Handle both emitters so a bind
        // failure rejects startup instead of crashing or leaving it pending.
        const failed = (error: Error) => reject(error);
        httpServer.once('error', failed);
        wss.once('error', failed);
        httpServer.listen(cfg.port, cfg.host, () => {
          httpServer.removeListener('error', failed);
          wss.removeListener('error', failed);
          const address = httpServer.address();
          const boundPort = address && typeof address !== 'string' ? address.port : cfg.port;
          if (cfg.port === 0 && cfg.relayDiscovery) {
            // A port-zero listener lets the OS reserve the port atomically. Resolve
            // matching advertised placeholders only after that listener is bound.
            cfg.relayDiscovery = { ...cfg.relayDiscovery, endpoints: advertisedEndpoints.map(endpoint => {
              const url = new URL(endpoint);
              if (url.port === '0') url.port = String(boundPort);
              return url.href;
            }) };
            relayDescriptor = null;
          }
          log('info', 'started', { port: boundPort, host: cfg.host, did: relayIdentity.did });
          resolve();
        });
      }).catch(async error => {
        await this.stop({ graceful: false });
        throw error;
      });

      // Periodic cleanup
      cleanupTimer = setInterval(() => {
        rateLimiter.cleanup();
        for (const [searchId, expiresAt] of seenSearches) {
          if (expiresAt <= Date.now()) seenSearches.delete(searchId);
        }
        for (const [requestId, expiresAt] of seenPeerRequests) {
          if (expiresAt <= Date.now()) seenPeerRequests.delete(requestId);
        }
        for (const [requestId, expiresAt] of seenPrivateDiscoveryRequests) {
          if (expiresAt <= Date.now()) seenPrivateDiscoveryRequests.delete(requestId);
        }
        for (const [linkId, expiresAt] of seenRelayLinks) {
          if (expiresAt <= Date.now()) seenRelayLinks.delete(linkId);
        }
        pruneSeenRelayReplicaRequests();
        relayDirectory.prune();
        enforcePublicationExpiries();
        try {
          maybeCompactJournal(128);
        } catch (error) {
          log('error', 'journal_compaction_failed', { error: String(error) });
        }
      }, 5 * 60_000);
      resourceCheckpointTimer = setInterval(() => {
        try { trafficMeter.checkpoint(); }
        catch (error) { log('warn', 'resource_checkpoint_failed', { error: String(error) }); }
      }, 30_000);
      resourceCheckpointTimer.unref?.();

      relayLinkHeartbeatTimer = setInterval(() => {
        const now = Date.now();
        if (now - lastHoursSample >= 60_000) {
          lastHoursSample = now;
          const ids = [...(outboundRelayLinks?.status().connectedRelayIds ?? []),
            ...[...inboundRelayLinks.keys()].filter(id => approvedInboundTargets.has(id))];
          try { replicaHours.observe(ids, now); }
          catch { log('warn', 'replica_hours_checkpoint_failed', {}); }
        }
        for (const link of inboundRelayLinks.values()) {
          if (link.descriptor.expiresAt <= now
            || now - link.lastPongAt > cfg.relayLinkHeartbeatTimeoutMs) {
            link.socket.terminate();
          } else if (link.socket.readyState === WebSocket.OPEN) {
            link.socket.ping();
          }
        }
      }, cfg.relayLinkHeartbeatIntervalMs);
      relayLinkHeartbeatTimer.unref?.();
      outboundRelayLinks?.start();
      if (cfg.bridgeSeeds?.length) {
        const address = httpServer.address();
        if (!address || typeof address === 'string') throw new Error('Bridge backend has no port');
        stopBridgeVolunteer = startBridgeVolunteer(cfg.bridgeSeeds, cfg.persistDir, address.port, relayIdentity,
          async () => (await currentTransportKey(Date.now())).attestation, bytes => cfg.acceptNewWork?.(bytes) !== false, socket => trafficMeter.observe(socket), (hint,custody) => {
            if (!outboundRelayLinks || !hint.relayId || (!learnedBridges.has(hint.relayId) && learnedBridges.size >= 16) ||
                cfg.relayLinks?.targets.some(t => t.endpoint === hint.endpoint)) return;
            if (custody) custodyBridges.add(hint.relayId);
            else custodyBridges.delete(hint.relayId);
            learnedBridges.add(hint.relayId);
            outboundRelayLinks.addBridge(createRelayContactHintV1('configured',hint.endpoint,hint.relayId));
          });
      }
      if (outboundRelayLinks || approvedInboundTargets.size > 0 || bridgeGateway) {
        // Each instance picks its own phase; event-triggered foreground commits are already durable.
        replicaRepairTimer = setTimeout(() => {
          if (stopping) return;
          queueReplicaRepair();
          replicaRepairTimer = setInterval(queueReplicaRepair, cfg.replicaRepairIntervalMs);
          replicaRepairTimer.unref?.();
        }, Math.floor(Math.random() * cfg.replicaRepairIntervalMs));
        replicaRepairTimer.unref?.();
      }
    },

    async stop(options = {}): Promise<void> {
      if (stopPromise) return stopPromise;
      stopPromise = (async () => {
        stopping = true;
        wakes?.clear();
        stopBridgeVolunteer?.();
        privateEntryMix?.cancelAll();
        privateReplyMix?.cancelAll();
        for (const controller of privateForwardControllers) controller.abort();
        for (const controller of privateDiscoveryControllers) controller.abort(new Error('Relay stopped during indirect discovery'));
        for (const pending of pendingContentPolls.values()) clearTimeout(pending.timer);
        pendingContentPolls.clear();
        for (const delivery of contentDeliveries.values()) {
          if (delivery.timer) clearTimeout(delivery.timer);
        }
        contentDeliveries.clear();
        if (publicationExpiryTimer) clearTimeout(publicationExpiryTimer);
        if (cleanupTimer) clearInterval(cleanupTimer);
        if (resourceCheckpointTimer) clearInterval(resourceCheckpointTimer);
        if (relayLinkHeartbeatTimer) clearInterval(relayLinkHeartbeatTimer);
        if (replicaRepairTimer) clearInterval(replicaRepairTimer);
        if (replicaRepairWakeupTimer) clearTimeout(replicaRepairWakeupTimer);
        replicaRepairTimer = null;
        replicaRepairWakeupTimer = null;
        replicaRepairQueued = false;
        if (options.graceful !== false) await handoffHostedReplicas();
        for (const pending of pendingReplicaHandoffs.values()) {
          clearTimeout(pending.timer);
          pending.reject(new Error('Relay stopped before replica handoff completed'));
        }
        pendingReplicaHandoffs.clear();
        for (const pending of pendingInboundQueries.values()) {
          clearTimeout(pending.timer);
          pending.reject(new Error('Relay stopped before query response'));
        }
        pendingInboundQueries.clear();
        outboundRelayLinks?.stop();
        for (const link of inboundRelayLinks.values()) link.socket.close(1001, 'relay_stopping');
        inboundRelayLinks.clear();

        wss?.close();
        // Admission/persistence already in progress must finish before the owner
        // closes its stores. Socket closure cannot roll back an accepted decision.
        for (const socket of wss?.clients ?? []) socket.terminate();
        for (const socket of inboundSockets) socket.destroy();
        await Promise.allSettled([...inboundOperations]);
        // Group startup can fail before this relay reaches listen(). Cleanup must
        // still settle for members that were constructed but never started.
        if (httpServer) await new Promise<void>((resolve) => {
          httpServer.close(() => resolve());
        });

        trafficMeter.checkpoint();

        log('info', 'stopped');
      })();
      return stopPromise;
    },

    getListeningPort(): number | null {
      const address = httpServer?.address();
      return address && typeof address !== 'string' ? address.port : null;
    },

    getStats(): RelayStats {
      enforcePublicationExpiries();
      const stats = engine.getStats();
      const placement = replicaPlacementMetrics();
      return {
        relay_id: relayIdentity.did,
        admission_ready: !stopping && cfg.admissionVerifier?.isReady?.() !== false,
        history: cfg.historyHealth?.() ?? null,
        ...resourceMetrics(),
        indexed_embeddings: stats.total,
        stored_publications: publicationStore.size,
        active_publications: publicationStore.activeRecords().length,
        leased_active_publications: leasedIndexes.activeRecords(Date.now()).length,
        retained_tombstones: publicationStore.tombstoneCount,
        publication_storage_quota_bytes: publicationStorageQuotaBytes,
        publication_storage_withdrawal_reserve_bytes: Math.min(
          FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
          publicationStorageQuotaBytes,
        ),
        publication_storage_reserved_bytes: replicaStorageLedger.reservedBytes,
        publication_storage_available_bytes: Math.max(
          0,
          allocatablePublicationStorageBytes - replicaStorageLedger.reservedBytes,
        ),
        replica_storage_reserved_bytes: replicaStorageLedger.replicaReservedBytes,
        replica_storage_relays: replicaStorageLedger.replicaRelayCount,
        legacy_unattributed_storage_reserved_bytes:
          replicaStorageLedger.legacyUnattributedReservedBytes,
        mailbox_envelopes: mailboxStore.envelopeCount,
        mailbox_storage_quota_bytes: maxMailboxStorageBytes,
        mailbox_storage_reserved_bytes: mailboxStore.retainedBytes,
        journal_storage_quota_bytes: maxJournalStorageBytes,
        journal_bytes: operationLog.byteLength,
        stored_matches: matchStore.size,
        journal_entries: operationLog.length,
        connected_nodes: 0,
        matches_today: stats.matchesToday,
        known_relays: relayDirectory.size(),
        ...liveLinkMetrics(),
        durability_receipts: placement.receiptCount,
        placement_intents: placement.intentCount,
        minimum_confirmed_placements: placement.minimumConfirmedCount,
        uptime: Math.floor((Date.now() - startTime) / 1000),
      };
    },

    getRelayDescriptor(now = Date.now()): RelayDescriptorV1 | null {
      const descriptor = getOwnRelayDescriptor(now);
      return descriptor ? copyRelayDescriptor(descriptor) : null;
    },

    observeRelayDescriptor(value: unknown, now = Date.now()): RelayDescriptorObservation {
      return relayDirectory.observe(value, now);
    },

    getKnownRelayDescriptors(now = Date.now()): RelayDescriptorV1[] {
      return relayDirectory.select({ limit: cfg.relayDiscovery?.maxKnownRelays ?? 256, now });
    },

    async discoverRelay(
      hint: RelayContactHintV1,
      options: RelayContactDiscoveryOptions = {},
    ): Promise<RelayDiscoveryIngestResult> {
      const result = await discoverRelayContactV1(hint, {
        supportedGroups: cfg.relayDiscovery?.supportedGroups ?? [],
        ...options,
        onTransportSocket: socket => trafficMeter.observe(socket),
      });
      const now = Date.now();
      const observations = result.descriptors.map(descriptor => ({
        relayId: descriptor.relayId,
        status: relayDirectory.observe(descriptor, now),
      }));
      return { ...result, observations };
    },

    getRelayLinkStatus(): RelayLinkManagerStatus & { inboundRelayIds: string[] } {
      const outbound = outboundRelayLinks?.status() ?? {
        running: false,
        targetCount: 0,
        connectedRelayIds: [],
        durabilityReceiptCount: 0,
      };
      return {
        ...outbound,
        durabilityReceiptCount: replicaPlacementMetrics().receiptCount,
        inboundRelayIds: [...inboundRelayLinks.keys()].sort(),
      };
    },

    getReplicaReceipts(publicationId: string): RelayReplicaReceiptV1[] {
      return placementTracker.receiptsFor(publicationId);
    },

    getReplicaPlacementStatus(publicationId: string): ReplicaPlacementStatus | undefined {
      return placementTracker.statusFor(publicationId);
    },
  };
}

function replicaRejectionReason(status: PublicationCommitStatus): RelayReplicaRejectionReasonV1 {
  if (status === 'capacity-exhausted') return status;
  if (status === 'stale' || status === 'conflict' || status === 'terminal' || status === 'invalid') {
    return status;
  }
  return 'invalid';
}

function supportsAnyGroup(descriptor: RelayDescriptorV1, groups: string[]): boolean {
  return groups.length === 0 || groups.some(group => descriptor.supportedGroups.includes(group));
}

function replicaTargetScore(publicationId: string, relayId: string): string {
  return createHash('sha256')
    .update(publicationId)
    .update('\u0000')
    .update(relayId)
    .digest('hex');
}

function copyRelayDescriptor(value: RelayDescriptorV1): RelayDescriptorV1 {
  return {
    ...value,
    endpoints: [...value.endpoints],
    capabilities: { ...value.capabilities },
    supportedGroups: [...value.supportedGroups],
    storage: { ...value.storage },
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

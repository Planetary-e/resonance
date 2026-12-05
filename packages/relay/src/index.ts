export { HammingIndex, ComplementaryHammingIndex, type HashMetadata, type HammingMatch } from './hamming-index.js';
export { MatchingEngine, type MatchNotification, type LeasedMatchNotification, type SearchResult, type MatchingEngineConfig } from './matching-engine.js';
export {
  LeasedIndexStore,
  type LeasedIndexApplyResult,
  type LeasedIndexApplyStatus,
} from './leased-index-store.js';
export {
  MailboxGenerationStore,
  type MailboxGenerationStoreOptions,
  type GenerationMailboxDepositResult,
  type GenerationMailboxDepositStatus,
  type GenerationMailboxAckResult,
} from './mailbox-generation-store.js';
export { RateLimiter, type RateLimiterConfig } from './rate-limiter.js';
export {
  createRelayServer,
  type RelayConfig,
  type PrivateForwardDiagnosticEvent,
  type PrivateDestinationDiagnosticEvent,
  type RelayDiscoveryConfig,
  type RelayDiscoveryIngestResult,
  type RelayServer,
  type RelayStats,
} from './server.js';
export {
  RelayDirectory,
  type RelayDescriptorObservation,
  type RelayDirectorySelection,
} from './relay-directory.js';
export {
  discoverRelayContactV1,
  type RelayContactDiscoveryOptions,
  type RelayContactDiscoveryResult,
} from './relay-discovery-client.js';
export {
  connectRelayLinkV1,
  RelayLinkManager,
  type RelayLinkClientOptions,
  type RelayLinkClose,
  type RelayLinkConnection,
  type ConnectedRelayPeer,
  type RelayLinkManagerEvent,
  type RelayLinkManagerOptions,
  type RelayLinkManagerStatus,
} from './relay-link-client.js';
export {
  DEFAULT_DESIRED_REPLICA_COUNT,
  DEFAULT_MINIMUM_HEALTHY_REPLICA_COUNT,
  MAX_PERMANENTLY_REJECTED_REPLICA_TARGETS,
  MAX_RECONCILIATION_REQUIRED_REPLICA_TARGETS,
  MAX_REPLICA_TARGETS,
  createReplicaPlacementIntent,
  isPermanentReplicaRejection,
  isReconciliationRequiredReplicaRejection,
  verifyReplicaPlacementIntent,
  placementMatchesOperation,
  ReplicaPlacementTracker,
  ReplicaReconciliationScheduler,
  type ReplicaPlacementPolicy,
  type ReplicaPlacementIntentV1,
  type ReplicaReconciliationRequirementV1,
  type ReplicaPlacementStatus,
} from './replica-placement.js';
export {
  observedReplicaFailureDomain,
  prioritizeReplicaDiversity,
  type ReplicaDiversityCandidate,
} from './replica-diversity.js';
export {
  PublicationOperationStore,
  type PublicationApplyResult,
  type PublicationApplyStatus,
} from './publication-store.js';
export {
  FIRST_SEEN_TOMBSTONE_RESERVE_BYTES,
  ReplicaStorageLedger,
  TOMBSTONE_HEADROOM_BYTES,
  publicationStorageAllocatableBytes,
  publicationStorageReservationBytes,
  type ReplicaStorageAllocation,
  type PublicationStorageAllocationOrigin,
  type PublicationStorageAllocationPrincipal,
} from './replica-storage-ledger.js';
export { MailboxStore } from './mailbox-store.js';
export {
  MatchOperationStore,
  type MatchOperationApplyResult,
  type MatchOperationApplyStatus,
} from './match-operation-store.js';
export {
  RelayOperationLog,
  RELAY_OPERATION_LOG_FILENAME,
  type RelayOperationLogEntry,
  type RelayOperationLogRecord,
} from './operation-log.js';
export {
  loadOrCreateRelayIdentity,
  RELAY_IDENTITY_FILENAME,
} from './relay-identity-store.js';
export {
  type AdmissionCapabilityVerifierV2,
  type AdmissionDecisionV2,
  type AdmissionVerificationContextV2,
} from './admission.js';
export { createLocalBlindAdmissionVerifierV2 } from './blind-admission-verifier.js';
export { openAdmissionSpendHistory } from './admission-spend-history.js';
export { openProtectedAdmissionSpendHistory, inspectProtectedAdmissionSpendHistory, type AdmissionHistoryProtection } from './protected-admission-history.js';
export { replayAdmissionHistory } from './admission-history-replay.js';
export { prepareAdmissionHistoryRestore, type PreparedAdmissionHistoryRestore } from './admission-history-restore.js';
export { loadAdmissionHistoryProtectionFile } from './admission-history-config.js';
export type { AdmissionLegacySpendProof, AdmissionLegacyRecoveryPlan } from './admission-legacy-recovery.js';
export type { PrivateEntryMixOptions } from './private-entry-mix.js';
export { type ClientState, type HandlerContext } from './handler.js';
export { log } from './logger.js';

// Legacy exports (kept for eval benchmarks that still use HNSW)
export { HnswIndex, MatchingIndex, type HnswIndexConfig, type VectorMetadata } from './hnsw.js';

export { createConfiguredAdmissionVerifier } from './configured-admission-verifier.js';
export { createAdmissionWitness, createAdmissionQuorumGate, type AdmissionWitness, type AdmissionWitnessTransport } from './admission-witness.js';
export { openHistoryCheckpointStore, type HistoryCheckpointStoreOptions } from './history-checkpoint-store.js';
export { createHistoryCheckpointReplica, listenHistoryCheckpointReplica, exchangeHistoryCheckpoint,
  readHistoryCheckpoint, type HistoryCheckpointTransport, type HistoryReplicaEndpoint } from './history-checkpoint-exchange.js';
export { createHistoryCheckpointWriter, type HistoryCheckpointWriterState } from './history-checkpoint-quorum.js';
export { createRetainedHistoryCheckpointWriter } from './history-retained-writer.js';
export { createHistoryCheckpointRecovery } from './history-checkpoint-recovery.js';
export { createHistoryCheckpointSuccessor } from './history-checkpoint-successor.js';
export { createHistoryAgreementReplica } from './history-checkpoint-agreement.js';
export { listenHistoryAgreementReplica, exchangeHistoryAgreement, exchangeHistoryAgreementData, exchangeHistoryProvision, exchangeHistoryCompaction, exchangeHistoryCompactionControl,
  type HistoryAgreementDataTransport, type HistoryAgreementTransport, type HistoryProvisionTransport, type HistoryCompactionTransport, type HistoryCompactionControlTransport } from './history-agreement-exchange.js';
export { collectHistoryCompactionCertificate, retainHistoryCompactionCertificate, requestHistoryCompactionControl } from './history-compaction-coordinator.js';
export { discoverHistoryCompactionFrontier } from './history-frontier-discovery.js';
export { createHistoryAgreementCoordinator, type HistoryAgreementSelection } from './history-agreement-coordinator.js';
export { openHistoryGenerationProvisioner, createHistoryGenerationReplica } from './history-generation-provisioner.js';
export { createHistoryProvisionCoordinator } from './history-provision-coordinator.js';
export { createHistoryAncestryDownload } from './history-ancestry-download.js';
export { openHistoryVolunteerService } from './history-volunteer-service.js';
export { HistoryRelayRouter } from './history-relay-router.js';
export { readHistoryBridgeConfigurationFile } from './history-bridge-config.js';
export type { RelayHistoryHealth, HistoryOwnerHealth, PolicyObserverHealth, HistoryVolunteerHealth, HistoryTransportHealth, HistoryRoleHealth } from './history-health.js';
export { parseRelayHistoryHealth } from './history-health.js';
export type { HistoryRelayMemberRoute, HistoryRelayBridgeRoute } from './history-relay-bridge.js';
export { readHistoryVolunteerConfigurationFile, openConfiguredHistoryVolunteer } from './history-volunteer-config.js';
export { readHistoryVolunteerCollectionFile, parseHistoryVolunteerCollection, openConfiguredHistoryVolunteerCollection } from './history-volunteer-collection.js';
export { discoverHistoryContinuations, type HistoryContinuationDiscovery } from './history-continuation-discovery.js';
export { prepareAdmissionHistoryRecovery, openAdmissionHistoryRecovery, type AdmissionRecoveryReview } from './admission-history-recovery.js';

export { runAdmissionHistoryCommand, readHistoryEnrollmentFile, type AdmissionHistoryCommandOptions } from './admission-history-command.js';
export { openAdmissionHistoryActivation, type AdmissionHistoryActivationOptions, type AdmissionHistoryActivationReview } from './admission-history-activation.js';
export { openAdmissionRestorationReadiness, openAdmissionInitialReadiness, type AdmissionRestorationReadinessReview, type AdmissionInitialReadinessReview } from './admission-history-readiness.js';
export { beginRelayMaintenance, readRelayMaintenance, assertRelayNotInMaintenance, acquireStoppedRelayMaintenance, finishRelayMaintenance, RELAY_MAINTENANCE_FILENAME, type RelayMaintenanceState } from './relay-maintenance.js';
export { readOperatorJson, writeOperatorJsonNew, writeOperatorJsonAtomic, writeOperatorTextAtomic, reserveOperatorAtomicOutput } from './admission-operator-files.js';
export { reviewAdmissionOwnerConfiguration, openAdmissionOwnerSetup, canonicalHistorySetupPath, historySetupContains } from './admission-history-setup.js';
export type { AdmissionOwnerConfigurationInput, AdmissionOwnerSetupInput, AdmissionOwnerSetupMode } from './admission-history-setup.js';

export { openHistoryVolunteerEnrollmentResume } from './history-volunteer-enrollment.js';
export { openAdmissionOwnerLimits, type AdmissionOwnerLimitsInput } from './admission-history-limits.js';

export { measureStorageDirectories, parseStorageDirectories, parseStorageFiles } from "./storage-inventory.js";
export type { StorageInventory } from "./storage-inventory.js";

export { relayPortClosed } from './relay-listener.js';
export { readRelayStorageSnapshot, readRelayStorageConfiguration, type RelayStorageConfiguration } from './relay-storage-selection.js';
export { openSelectedRelayStorageOwner } from './selected-relay-storage.js';
export { openRelayStorageOwner, withRelayStorageControls, assertStoppedRelayStorageOwner, type RelayStorageOwner, type RelayStorageSelection, type RelayStorageRuntimeBinding } from './relay-storage-owner.js';

export { UnparseableRelayStorageSelectionError, parseRelayStorageConfiguration, RELAY_STORAGE_SELECTION_MAX_BYTES } from './relay-storage-selection.js';

export { createPolicyObserverHistoryRoot, openProtectedPolicyObserver } from './protected-policy-observer.js';
export { preparePolicyObserverRecovery, openPolicyObserverRecovery } from './policy-observer-recovery.js';
export { openPolicyObserverRestoreResumption, openPolicyObserverInitialSetup } from './policy-observer-restore-resumption.js';
export { openPolicyObserverSetup, policyObserverEnrollment, readPolicyObserverEnrollment } from './policy-observer-setup.js';
export { runPolicyObserverSetupCommand } from './policy-observer-setup-command.js';
export { parsePolicyObserverConfiguration, readPolicyObserverConfigurationFile, openConfiguredPolicyObserver, serveConfiguredPolicyObserver } from './policy-observer-config.js';
export type { PolicyObserverConfiguration } from './policy-observer-config.js';
export { runPolicyObserverCommand } from './policy-observer-command.js';
export { collectAdmissionPolicyObservation } from './admission-policy-observation.js';

export { downloadPolicyObserverArchivePage, parsePolicyArchivePageRequest, POLICY_ARCHIVE_PAGE_TYPE, POLICY_ARCHIVE_PAGE_REPLY_MAX_BYTES } from './policy-observer-page-transfer.js';
export { exchangeAdmissionPolicyObserverFrame } from './admission-policy-observation-transport.js';

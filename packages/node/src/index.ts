export { ExperimentalPublicationDispatchPlan, type PublicationSourceUnits } from './experimental-publication-dispatch-plan.js';
export { ExperimentalPublicationContactScope } from './experimental-publication-contact-scope.js';
export {
  openStore,
  openStoreAsync,
  type LocalStore,
  type StoredItem,
  type CreateItemInput,
  type StoredPublication,
  type StoredMailboxMatch,
  type InvitationPolicy,
  type StoredInvitation,
  type LocalMatchNotification,
  MAX_APPLICATION_HANDOFFS_V2,
  type ApplicationPolicyV2,
  type StoredApplicationMessageV2,
  type StoredPairwiseChannel,
  type StoredPairwiseMessage,
  type StoredMatch,
  type CreateMatchInput,
  type StoredChannel,
  type CreateChannelInput,
} from './store.js';
export { createIdentityManager, type IdentityManager } from './identity.js';
export { openBlindAdmissionWalletV2, type BlindAdmissionWalletV2, type AdmissionWalletRetirementPlan } from './blind-admission-wallet.js';
export { openManagedAdmissionWallet, type ManagedAdmissionWallet, type AdmissionWalletProfileV1, type AdmissionWalletStatus } from './managed-admission-wallet.js';
export { deriveAdmissionWalletKey } from './config.js';
export type { PrivateTrafficScheduleOptions } from './private-traffic-scheduler.js';
export { IntegratedSemanticEventSink } from './client-held-semantic-event-sink.js';
export { IntegratedLocalHttpTelemetry } from './client-held-local-http-telemetry.js';
export { runWithDiagnosticTrafficClass, waitForDiagnosticSocketCloses } from './client-held-diagnostic-socket.js';
export { PrivateOperationError, PRIVATE_OPERATION_DEADLINE_MS } from './private-operation.js';
export { MAX_RELAY_RETRY_AFTER_MS, RelayOperationError, relayRetryAfterMs } from './relay-response.js';
export { openPublicationOutbox, MAX_PUBLICATION_OUTBOX_BYTES, MAX_PUBLICATION_OUTBOX_ENTRIES,
  type PublicationOutbox, type HeldPublicationSummary, type PrivatePublicationRoute } from './publication-outbox.js';
export { getDataDir, getDbPath, getIdentityPath, ensureDataDir, deriveStoreKey, derivePublicationOutboxKey, derivePrivateRequestOutboxKey,
  deriveClientHeldRegistryKey, deriveClientHeldOfflineStoreKey, deriveClientHeldContentStoreKey } from './config.js';
export {
  createRelayClient,
  type RelayClient,
  type ClientHeldRelayClient,
  type OfflineDepositNetworkResult,
  type OfflineSyncNetworkResult,
  type RelayClientConfig,
  type AdmissionCapabilityProviderV2,
  type AdmissionCapabilityRequestContextV2,
  type RelayClientEvents,
  type MailboxFetchResult,
  type RelationshipMailboxFetchResult,
} from './relay-client.js';
export { createChannelManager, type ChannelManager, type ChannelManagerConfig, type ChannelInfo, type ChannelState } from './channel.js';
export type { IceConfig } from './ice-signaling.js';
export type { DirectPath } from './direct-channel.js';
export {
  createPairwiseChannelManagerV2,
  type PairwiseChannelManagerV2,
  type PairwiseChannelSyncResult,
  type MailboxSyncScope,
  type PendingInvitation,
} from './pairwise-channel-v2.js';
export type { PairwiseDirectTransportV2, PairwiseTransportQuality } from './pairwise-transport-v2.js';
export {
  upgradeLegacyItemsToV2,
  type UpgradeV2Options,
  type UpgradeV2Report,
} from './upgrade-v2.js';

export { openPrivateRequestOutbox, guardRelayClient, PRIVATE_REQUEST_HOLD_LIFETIME_MS,
  type PrivateRequestOutbox, type PrivateRequestIntent, type PrivateRequestResult, type HeldRequest } from './private-request-outbox.js';

export { issueAdmissionBatch, type AdmissionIssuanceRequest, type AdmissionIssuanceResponse } from './blind-admission-issuance.js';

export { openAdmissionIssuerLedger, type AdmissionIssuerLedger, type AdmissionIssuerPolicy, type AdmissionIssuancePermit } from './admission-issuer-ledger.js';

export { openProtectedAdmissionIssuerLedger, readProtectedIssuerRecoverySource, fenceProtectedIssuerRecoverySource, type ProtectedIssuerRecoverySource, type ProtectedIssuerRecoveryEvidence, type ProtectedAdmissionIssuerLedger, type ProtectedAdmissionIssuerLedgerOptions } from './protected-admission-issuer-ledger.js';

export { openProtectedIssuerRestoreResumption, type ProtectedIssuerRestoreResumptionOptions } from './admission-issuer-restore-resumption.js';

export { openProtectedAdmissionAllocationAuthority, type ProtectedAdmissionAllocationAuthorityOptions, type ProtectedAdmissionAllocationAuthority } from './protected-admission-allocation-authority.js';

export { readProtectedAllocationAuthorityRecoverySource, fenceProtectedAllocationAuthorityRecoverySource, type ProtectedAllocationAuthorityRecoverySource, type ProtectedAllocationAuthorityRecoveryEvidence } from './protected-admission-allocation-authority.js';
export { replayProtectedAllocationAuthorityHistory, type ProtectedAllocationAuthorityReplayOptions } from './admission-allocation-authority-history-replay.js';
export { prepareProtectedAllocationAuthorityRestore, type PreparedProtectedAllocationAuthorityRestore, type ProtectedAllocationAuthorityRestoration } from './admission-allocation-authority-history-restore.js';
export { PROTECTED_ALLOCATION_AUTHORITY_RECOVERY_FILENAME, prepareProtectedAllocationAuthorityRecovery, openProtectedAllocationAuthorityRecovery,
  type ProtectedAllocationAuthorityRecoveryOptions, type ProtectedAllocationAuthorityRecoveryReview, type ProtectedAllocationAuthorityRecoveryStatus,
  type ProtectedAllocationAuthorityRecoveryResumptionOptions, type ProtectedAllocationAuthorityRecovery } from './admission-allocation-authority-recovery.js';
export { openProtectedAllocationAuthorityRestoreResumption, type ProtectedAllocationAuthorityRestoreResumptionOptions,
  type ProtectedAllocationAuthorityRestoreResumptionReview, type ProtectedAllocationAuthorityRestoreResumptionResult,
  type ProtectedAllocationAuthorityRestoreResumption } from './admission-allocation-authority-restore-resumption.js';

export {
  LeasedIndexLocalStore,
  type LeasedIndexOriginalStateV1,
  type LeasedIndexLocalStateV1,
  type CreateLeasedIndexLocalStoreOptionsV1,
  type OpenLeasedIndexLocalStoreOptionsV1,
  type ReviseLeasedIndexInputV1,
  type LeaseWriterReconciliationResultV1,
} from './leased-index-store.js';

export {
  OfflineRequestStore,
  type OfflineRequestDeliveryState,
  type OfflineRequestGenerationStateV1,
  type OfflineRequestOutboxStateV1,
  type OfflineInboxStateV1,
  type OfflineMailboxGenerationStateV1,
  type OfflineRequestLocalStateV1,
  type OfflineRequestDepositResultV1,
  type OfflineRequestReceiveResultV1,
} from './offline-request-store.js';

export {
  ContentGrantStore,
  type ContentChannelContextV1,
  type ContentChannelSummaryV1,
  type ContentRequestSummaryV1,
  type ContentGrantSummaryV1,
  type ContentPendingOperationSummaryV1,
  type ContentDeliveryStateV1,
  type ContentGrantStateV1,
  type ContentOperationPreparationV1,
  type ContentGrantResultV1,
  type ContentReceiptResultV1,
} from './content-grant-store.js';

export {
  ClientHeldRuntime,
  WithdrawalPreflightError,
  openClientHeldRuntime,
  CLIENT_HELD_MIN_REFRESH_INTERVAL_MS,
  CLIENT_HELD_MAX_SELECTED_RELAYS,
  CLIENT_HELD_MAX_CONTENT_POLLS_PER_RUN,
  type ClientHeldRuntimeOptions,
  type ClientHeldTransportFactory,
  type ClientHeldScheduler,
  type ClientHeldRelayDestination,
  type ClientHeldPublicationInput,
  type ClientHeldPublicationSummary,
  type ClientHeldOfflineRequestInput,
  type ClientHeldOfflineRequestIdentity,
  type ClientHeldOfflineRequestSummary,
  type ClientHeldOfflineGenerationSummary,
  type ClientHeldSearchInput,
  type ClientHeldSearchResult,
  type ClientHeldRejectedRoute,
  type ClientHeldChannelRegistration,
  type ClientHeldRunReport,
} from './client-held-runtime.js';

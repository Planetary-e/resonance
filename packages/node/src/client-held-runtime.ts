import { PublicationEntryFanout } from './publication-entry-fanout.js';
import { OWNER_REPLY_BUDGET_ERROR, type AdmissionCapacityLease } from './admission-capacity-holds.js';
import type { ExperimentalPublicationDispatchPlan } from './experimental-publication-dispatch-plan.js';
import { ExperimentalPublicationContactScope } from './experimental-publication-contact-scope.js';
import { createHash, randomBytes } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import {
  MAX_LEASE_DURATION_MS,
  OFFLINE_FETCH_PAGE_LIMIT,
  createContentDeliveryAckV1,
  createContentPollRequestV1,
  createAdmissionRequestBindingV2,
  createLeasedIndexGenerationIdV1,
  createLeasedIndexLookupRequestV1,
  createLeasedIndexSearchRequestV1,
  createOfflineAckFetchRequestV1,
  createOfflineFetchRequestV1,
  didToPublicKey,
  encodeBase64,
  generateLeasedIndexKeyMaterialV1,
  generateSigningKeyPair,
  parseContentChannelOperationV2,
  parseLeasedIndexOperationV1,
  parseOfflineDiscoveryAckV1,
  parseOfflineDiscoveryDepositV1,
  type OfflineFetchRequestV1,
  verifyLeasedIndexV1,
  type Identity,
  type LeasedIndexKeyMaterialV1,
  type LeasedIndexV1,
  type OfflineDiscoveryRequestV1,
} from '@resonance/core';
import { normalizeAdmissionRelay } from '@resonance/core/admission-policy';
import {
  deriveClientHeldContentStoreKey,
  deriveClientHeldOfflineStoreKey,
  deriveClientHeldRegistryKey,
} from './config.js';
import {
  ContentGrantStore,
  type ContentChannelContextV1,
  type ContentChannelSummaryV1,
  type ContentGrantResultV1,
  type ContentGrantSummaryV1,
  type ContentPendingOperationSummaryV1,
  type ContentRequestSummaryV1,
} from './content-grant-store.js';
import { openEncryptedLocalState } from './encrypted-local-state.js';
import {
  LeasedIndexLocalStore,
  WithdrawalReplicaEvidenceError,
  type LeaseWriterReconciliationResultV1,
  type ReviseLeasedIndexInputV1,
} from './leased-index-store.js';
import type { ManagedAdmissionWallet } from './managed-admission-wallet.js';
import {
  OfflineRequestStore,
  type OfflineRequestDeliveryState,
  type OfflineRequestDestinationV1,
  type OfflineRequestOutboxStateV1,
} from './offline-request-store.js';
import { PRIVATE_OPERATION_DEADLINE_MS } from './private-operation.js';
import { failDiagnosticObserver } from '@resonance/core';
import { runWithDiagnosticTrafficClass } from './client-held-diagnostic-socket.js';
import { PublicationOwnerRefusal, relayRetryAfterMs } from './relay-response.js';
import {
  createRelayClient,
  type AdmissionCapabilityProviderV2,
  type ClientHeldRelayClient,
  type RelayClientConfig,
} from './relay-client.js';

export const CLIENT_HELD_MIN_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const CLIENT_HELD_MAX_SELECTED_RELAYS = 5;
export const CLIENT_HELD_MAX_CONTENT_POLLS_PER_RUN = 8;

const REGISTRY_BYTES = 16 * 1024 * 1024;
const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 30_000;
const DEFAULT_CONTENT_POLL_MS = 1_000;
const DEFAULT_CONTENT_POLL_INTERVAL_MS = 5_000;
const OFFLINE_INBOX_MAINTENANCE_INTERVAL_MS = 60_000;
const DISCOVERY_FAILURE_COOLDOWN_MS = 60_000;

// A selected replica without the signed target index cannot verify or store this
// generation. Its refusal is distinct from a withdrawal, conflict or invalid receipt.
class OfflineIndexUnavailable extends Error {}
const rejectedDepositStatuses = new Set([
  'conflicting_request', 'drain_required', 'stale_index', 'withdrawn', 'expired', 'invalid', 'invalid_link',
  'admission_rejected', 'admission_required', 'request_limit', 'byte_limit', 'owner_limited',
]);

export class WithdrawalPreflightError extends Error {
  constructor(message: string, readonly conflict = false) { super(message); }
}

export interface ClientHeldRelayDestination extends OfflineRequestDestinationV1 {}

export interface ClientHeldPublicationInput {
  originalBytes: Uint8Array;
  groupId: string;
  itemType: 'need' | 'offer';
  derivationId: string;
  fingerprintEpoch: string;
  fingerprint: Uint8Array;
  selectedRelays?: readonly ClientHeldRelayDestination[];
  createdAt?: number;
  expiresAt?: number;
}

export interface ClientHeldPublicationSummary {
  publicationId: string;
  clientLeaseId: string;
  state: LeaseWriterReconciliationResultV1['status'];
  generationId: string | null;
  semanticRevision: number;
  createdAt: number;
  expiresAt: number | null;
  selectedRelays: ClientHeldRelayDestination[];
  pending: boolean;
  locallyWithdrawn: boolean;
  propagationPending: boolean;
  errors: string[];
}

export interface ClientHeldOfflineRequestInput {
  index: LeasedIndexV1;
  destinations: readonly ClientHeldRelayDestination[];
  payload: string;
  replyCapability: string;
  createdAt?: number;
  expiresAt: number;
  requestNonce?: Uint8Array;
}

export interface ClientHeldOfflineGenerationSummary {
  generationId: string;
  receiptCount: number;
  acknowledged: boolean;
}

export interface ClientHeldOfflineRequestSummary {
  requestId: string;
  clientLeaseId: string;
  publicationId: string;
  payload: string;
  replyCapability: string;
  state: OfflineRequestDeliveryState | 'drain_required';
  activeGenerationId: string | null;
  selectedRelayIds: string[];
  generations: ClientHeldOfflineGenerationSummary[];
}

export interface ClientHeldOfflineRequestIdentity {
  requestId: string | null;
  generationIds?: readonly string[];
  index: LeasedIndexV1 | null;
  payload: string;
  replyCapability: string;
  createdAt: number;
  expiresAt: number;
}

export interface ClientHeldSearchInput {
  groupId: string;
  itemType: 'need' | 'offer';
  fingerprintEpoch: string;
  fingerprint: Uint8Array;
  limit?: number;
  destinations?: readonly ClientHeldRelayDestination[];
}

export interface ClientHeldRejectedRoute {
  relayId: string;
  error: string;
}

export interface ClientHeldSearchResult {
  operations: LeasedIndexV1[];
  rejectedRoutes: ClientHeldRejectedRoute[];
}

export type ClientHeldChannelRegistration = Omit<
  ContentChannelContextV1,
  'localPublicationId' | 'publicationKeys'
> & { localPublicationId: string };

export interface ClientHeldRunReport {
  publications: ClientHeldPublicationSummary[];
  offlineRequests: ClientHeldOfflineRequestSummary[];
  contentRequests: readonly ContentRequestSummaryV1[];
  contentGrants: readonly ContentGrantSummaryV1[];
  errors: string[];
}

interface ContentRecovery {
  closed: boolean;
  readers: Set<Promise<void>>;
  attempts: Map<string, Promise<void>>;
  errors: string[];
}

interface OwnerInboxSweep {
  started: boolean;
  due: Set<string>;
  covered: Map<string, { bytes: string; observedAt: number; mailboxId: string; relays: Set<string> }>;
  ackSources: Map<string, ClientHeldRelayDestination[]>;
}

interface OwnerInboxPage {
  bytes: string;
  observedAt: number;
  mailboxId: string;
  observations: Map<string, string>;
  deposits: Map<string, ClientHeldRelayDestination[]>;
  coveredRelays: Set<string>;
}

type MailboxPublicationPreparation = (sweep: OwnerInboxSweep, errors: string[]) => Promise<void>;

interface MailboxInboxObservation {
  bytes: string;
  observedAt: number;
  coverage: Map<string, Set<string>>;
}

interface MailboxPass {
  maintenance: boolean;
  inboxTargets?: Set<string>;
  startedInboxes: Set<string>;
  completedInboxes: Set<string>;
  ownerSweep?: OwnerInboxSweep;
  ignorePrefetchCoverage?: boolean;
  usedPriorInboxes: Set<string>;
  inboxObservations: Map<string, MailboxInboxObservation>;
  inheritedInboxes?: ReadonlyMap<string, MailboxInboxObservation>;
  preparePublications?: MailboxPublicationPreparation;
  forceInbox: boolean;
  manual: boolean;
  completion: Promise<Pick<ClientHeldRunReport, 'errors'>>;
  next?: Promise<Pick<ClientHeldRunReport, 'errors'>>;
  nextMaintenance?: boolean;
  nextPreparation?: MailboxPublicationPreparation;
  nextExcludedInboxes?: Set<string>;
}

interface ClientHeldRunFlight {
  maintenance: boolean;
  maintenanceNext?: { scheduled: boolean; manual: boolean; completion: Promise<ClientHeldRunReport> };
  recovery: ContentRecovery;
  epoch: number;
  contentPolled: Promise<void>;
  completion: Promise<ClientHeldRunReport>;
}

export interface ClientHeldRuntimeOptions {
  /** Diagnostic opt-in: one publication call, public contacts only, ten-second total ceiling. */
  experimentalPublicationContactReuse?: boolean;
  /** Local application replay policy; never changes the signed request or reservations. */
  offlineReplayGuard?: (request: ClientHeldOfflineRequestIdentity, retained: readonly ClientHeldOfflineRequestIdentity[]) => { consentChannelId: string; freezeOriginalGeneration?: boolean; completedIntroduction?: boolean } | void;
  directory: string;
  identity: Identity;
  admissionWallet: Pick<ManagedAdmissionWallet, 'provider'> & Partial<Pick<ManagedAdmissionWallet, 'reserveReplyCapacity'>>;
  /** Owner-only diagnostic: protect one independently paid response per admitted receive. */
  experimentalOwnerReplyBudget?: boolean;
  now?: () => number;
  random?: () => number;
  transportFactory?: ClientHeldTransportFactory;
  /** Previously authenticated, still-configured private replica identities for unbound send intents. */
  restoredPrivateDestinations?: readonly ClientHeldRelayDestination[];
  /** Keep durable work local while the application's required private route is absent. */
  networkEnabled?: boolean | (() => boolean);
  transport?: Omit<RelayClientConfig, 'relayUrl' | 'identity' | 'admissionCapabilityProvider'>;
  autoSchedule?: boolean;
  contentPollMs?: number;
  contentPollIntervalMs?: number;
  contentPollLimit?: number;
  /** Retained for compatibility; content status reads always exclude mailbox maintenance. */
  experimentalScopedContentStatus?: boolean;
  /** Opt-in one-shot ACK/successor-poll experiment; no persistent session. */
  experimentalContentHandoff?: boolean;
  scheduler?: ClientHeldScheduler;
}

export type ClientHeldTransportFactory = (
  destination: ClientHeldRelayDestination,
  admissionCapabilityProvider: AdmissionCapabilityProviderV2,
) => ClientHeldRelayClient;

export interface ClientHeldScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface RegistryPublication {
  publicationId: string;
  clientLeaseId: string;
  storePath: string;
  leaseDurationMs: number;
  selectedRelays: ClientHeldRelayDestination[];
}

interface RegistryChannel {
  channelId: string;
  context: string;
}

interface ClientHeldRegistryState {
  version: 1;
  publications: RegistryPublication[];
  channels: RegistryChannel[];
}

interface RegistrySnapshot {
  read(): ClientHeldRegistryState;
  write(value: ClientHeldRegistryState): void;
  close(): void;
}

interface OpenedPublication {
  record: RegistryPublication;
  store: LeasedIndexLocalStore;
}

export class ClientHeldRuntime {
  private readonly directory: string;
  private readonly provider: AdmissionCapabilityProviderV2;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly transportFactory: ClientHeldTransportFactory;
  private readonly autoSchedule: boolean;
  private readonly contentPollMs: number;
  private readonly contentPollIntervalMs: number;
  private readonly contentPollLimit: number;
  private readonly scheduler: ClientHeldScheduler;
  private registry?: RegistrySnapshot;
  private offline?: OfflineRequestStore;
  private content?: ContentGrantStore;
  private readonly undispatchedGenesis = new WeakMap<OpenedPublication, string>();
  private readonly publications = new Map<string, OpenedPublication>();
  private readonly clients = new Map<string, ClientHeldRelayClient>();
  private readonly publicationStates = new Map<string, ClientHeldPublicationSummary['state']>();
  private readonly errors = new Map<string, string[]>();
  private readonly locks = new Map<string, Promise<void>>();
  private readonly tasks = new Set<Promise<unknown>>();
  private readonly diagnosticRetries = new Set<string>();
  private readonly retryCounts = new Map<string, number>();
  private readonly lastPublicationAttempts = new Map<string, number>();
  private readonly forceSubmit = new Set<string>();
  private readonly lookupOutages = new Set<string>();
  private publicationMaintenancePriority?: string;
  private channelCursor = 0;
  private nextContentPollAt = 0;
  private readonly contentHandoffs = new Map<string, AbortController>();
  private readonly ownerReplyBudgets = new Map<string, AdmissionCapacityLease>();
  private readonly ownerReplyLeases = new Set<AdmissionCapacityLease>();
  private readonly settledTargetCheckAt = new Map<string, number>();
  private readonly inboxCheckAt = new Map<string, { manual: number; scheduled: number }>();
  private discoveryCooldownUntil = 0;
  private epoch = 0;
  private accepting = false;
  private stopped = false;
  private opened = false;
  private runFlight?: ClientHeldRunFlight;
  private mailboxPass?: MailboxPass;
  private rebindFlight?: Promise<void>;
  private rebindTarget?: string;
  private stopFlight?: Promise<void>;
  private scheduled?: unknown;
  private scheduledAt?: number;
  private networkWasAvailable: boolean;

  private constructor(private readonly options: ClientHeldRuntimeOptions) {
    this.directory = resolve(options.directory);
    if (options.experimentalOwnerReplyBudget && !options.admissionWallet.reserveReplyCapacity) throw new Error(OWNER_REPLY_BUDGET_ERROR);
    this.provider = options.admissionWallet.provider();
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.transportFactory = options.transportFactory ?? (destination => createRelayClient({
      ...options.transport,
      relayUrl: destination.relayUrl,
      privateDestinationRelayId: destination.relayId,
      identity: options.identity,
      admissionCapabilityProvider: this.provider,
    }));
    this.autoSchedule = options.autoSchedule ?? true;
    this.networkWasAvailable = this.networkAvailable();
    this.contentPollMs = boundedInteger(options.contentPollMs ?? DEFAULT_CONTENT_POLL_MS, 1, PRIVATE_OPERATION_DEADLINE_MS, 'content poll');
    this.contentPollIntervalMs = boundedInteger(options.contentPollIntervalMs ?? DEFAULT_CONTENT_POLL_INTERVAL_MS, 1, 60_000, 'content poll interval');
    this.contentPollLimit = boundedInteger(options.contentPollLimit ?? CLIENT_HELD_MAX_CONTENT_POLLS_PER_RUN, 1, 64, 'content poll limit');
    this.scheduler = options.scheduler ?? {
      setTimeout: (callback, delay) => {
        const timer = setTimeout(callback, delay);
        timer.unref();
        return timer;
      },
      clearTimeout: handle => clearTimeout(handle as NodeJS.Timeout),
    };
  }

  static async start(options: ClientHeldRuntimeOptions): Promise<ClientHeldRuntime> {
    const runtime = new ClientHeldRuntime(options);
    await runtime.open();
    return runtime;
  }

  private networkAvailable(): boolean {
    return typeof this.options.networkEnabled === 'function' ? this.options.networkEnabled() : this.options.networkEnabled !== false;
  }

  /** Refresh availability/transport selection, retaining real relay cooldowns. */
  networkConfigurationChanged(options: { refreshTransports?: boolean } = {}): void {
    this.assertOpened();
    const available = this.networkAvailable();
    if (available === this.networkWasAvailable && options.refreshTransports === false) return;
    this.networkWasAvailable = available;
    this.clearSchedule();
    this.disconnectClients();
    this.schedule();
  }

  runOnce(options: { scheduled?: boolean; manual?: boolean } = {}): Promise<ClientHeldRunReport> {
    this.assertUsable();
    const scheduled = options.scheduled ?? false, manual = options.manual ?? false;
    const active = this.runFlight;
    if (active && !active.recovery.closed && !active.maintenance) {
      if (active.maintenanceNext) {
        active.maintenanceNext.scheduled &&= scheduled;
        active.maintenanceNext.manual ||= manual;
        return active.maintenanceNext.completion;
      }
      // A foreground content read cannot satisfy a full maintenance request.
      // Preserve one owned follow-up, including explicit mailbox-read intent.
      const next = { scheduled, manual, completion: undefined as unknown as Promise<ClientHeldRunReport> };
      next.completion = this.track(async epoch => {
        await active.completion;
        this.assertActive(epoch);
        return this.runOnce({ scheduled: next.scheduled, manual: next.manual });
      });
      active.maintenanceNext = next;
      return next.completion;
    }
    return this.startRun(scheduled, manual).completion;
  }

  runThroughContentPolls(): { contentPolled: Promise<void>; completion: Promise<ClientHeldRunReport> } {
    const joined = this.runFlight;
    const run = this.startRun(true, false, false);
    // A request or an explicitly granted response may have become durable after
    // this run scanned its outbox. Concurrent readers share the same exact retry.
    const recovery = joined === run ? this.track(async epoch => {
      for (const operation of this.contentStore().listPendingOperations()) {
        await this.retryPendingContent(operation, epoch, run.recovery);
      }
    }) : Promise.resolve();
    if (joined === run) {
      run.recovery.readers.add(recovery);
      const done = () => { run.recovery.readers.delete(recovery); };
      void recovery.then(done, done);
    }
    return {
      contentPolled: Promise.all([Promise.race([run.contentPolled, run.completion]), recovery])
        .then(() => this.assertActive(run.epoch)),
      completion: run.completion,
    };
  }

  private startRun(scheduled: boolean, manual = false, maintenance = true, receiveFirst = false): ClientHeldRunFlight {
    this.assertUsable();
    if (this.runFlight && !this.runFlight.recovery.closed) return this.runFlight;
    const trafficClass = scheduled ? 'background' : 'cold';
    let resolveContentPolls!: () => void;
    const contentPolled = new Promise<void>(resolve => { resolveContentPolls = resolve; });
    const recovery: ContentRecovery = { closed: false, readers: new Set(), attempts: new Map(), errors: [] };
    const completion = this.track(epoch => runWithDiagnosticTrafficClass(trafficClass,
      () => this.run(epoch, scheduled, manual, resolveContentPolls, recovery, maintenance, receiveFirst)));
    const flight = { epoch: this.epoch, contentPolled, completion, recovery, maintenance };
    this.runFlight = flight;
    const settled = () => {
      if (this.runFlight === flight) this.runFlight = undefined;
      this.schedule(!flight.maintenance);
    };
    void completion.then(settled, settled);
    return flight;
  }

  publish(input: ClientHeldPublicationInput): Promise<ClientHeldPublicationSummary> {
    return this.track(epoch => this.serial('publication:create', epoch, async () => {
      const createdAt = input.createdAt ?? this.now();
      const expiresAt = input.expiresAt ?? createdAt + MAX_LEASE_DURATION_MS;
      const selectedRelays = input.selectedRelays === undefined || input.selectedRelays.length === 0
        ? []
        : destinations(input.selectedRelays);
      const leaseDurationMs = expiresAt - createdAt;
      if (leaseDurationMs <= 0 || leaseDurationMs > MAX_LEASE_DURATION_MS) throw new Error('Invalid client-held lease duration');
      const keys = generateLeasedIndexKeyMaterialV1();
      const storePath = join(this.directory, 'publications', `${keys.publicationId}.json`);
      const store = LeasedIndexLocalStore.create({
        path: storePath,
        encryptionKey: publicationEncryptionKey(this.options.identity, keys.publicationId),
        keys,
        localOnlyGenesis: selectedRelays.length === 0 && !this.networkAvailable(),
        originalBytes: input.originalBytes,
        input: {
          groupId: input.groupId,
          itemType: input.itemType,
          derivationId: input.derivationId,
          fingerprintEpoch: input.fingerprintEpoch,
          fingerprint: input.fingerprint,
          createdAt,
          expiresAt,
        },
      });
      const record: RegistryPublication = {
        publicationId: keys.publicationId,
        clientLeaseId: keys.clientLeaseId,
        storePath,
        leaseDurationMs,
        selectedRelays,
      };
      const registry = this.registryStore();
      const state = registry.read();
      try {
        registry.write({ ...state, publications: [...state.publications, record] });
      } catch (error) {
        store.close();
        throw error;
      }
      const opened = { record, store };
      this.publications.set(record.publicationId, opened);
      // The publication snapshot preserves local-only authority across restart;
      // its durable dispatch barrier precedes every first transport attempt.
      if (!selectedRelays.length) this.undispatchedGenesis.set(opened, store.read().currentBytes);
      this.publicationStates.set(record.publicationId, 'waiting');
      this.retainPublication({ record, store });
      if (selectedRelays.length === 0) return this.publicationSummary(record.publicationId);
      return await this.processPublication(record.publicationId, epoch);
    })).finally(() => this.schedule());
  }

  capturePublicationDispatchGuard(): () => void {
    this.assertUsable(); const epoch = this.epoch;
    return () => { this.assertUsable(); this.assertActive(epoch); };
  }

  resumePublication(publicationId: string, dispatchPlan?: ExperimentalPublicationDispatchPlan): Promise<ClientHeldPublicationSummary> {
    return this.track(epoch => this.serial(`publication:${publicationId}`, epoch, async () => {
      try {
        if (dispatchPlan) {
          if (!this.options.experimentalPublicationContactReuse) throw new Error('Publication vector requires explicit contact scope');
          const opened = this.publication(publicationId);
          dispatchPlan.bind(publicationId, opened.store.read().currentBytes, opened.record.selectedRelays.map(row => row.relayUrl));
        }
        return await this.processPublication(publicationId, epoch, false, dispatchPlan);
      }
      catch (error) {
        this.rememberError(publicationId, errorMessage(error));
        return this.publicationSummary(publicationId);
      }
    })).finally(() => this.schedule());
  }

  revise(
    publicationId: string,
    input: Omit<ReviseLeasedIndexInputV1, 'createdAt' | 'expiresAt'> & { createdAt?: number; expiresAt?: number },
  ): Promise<ClientHeldPublicationSummary> {
    return this.track(epoch => this.serial(`publication:${publicationId}`, epoch, async () => {
      const opened = this.publication(publicationId);
      if (this.isLocallyWithdrawn(publicationId)) return this.publicationSummary(publicationId);
      await this.reconcilePublication(opened, epoch);
      const state = opened.store.read();
      if (this.publicationStates.get(publicationId) !== 'ready' || !state.writerLeaseId) {
        return this.publicationSummary(publicationId);
      }
      const createdAt = input.createdAt ?? this.now();
      const expiresAt = input.expiresAt ?? createdAt + opened.record.leaseDurationMs;
      opened.store.revise(state.writerLeaseId, { ...input, createdAt, expiresAt });
      this.retainPublication(opened);
      return await this.processPublication(publicationId, epoch);
    })).finally(() => this.schedule());
  }

  withdraw(publicationId: string): Promise<ClientHeldPublicationSummary> {
    return this.track(epoch => this.serial(`publication:${publicationId}`, epoch, async () => {
      const opened = this.publication(publicationId);
      opened.store.requestWithdrawal();
      this.offlineStore().withdraw(opened.record.clientLeaseId);
      this.contentStore().withdrawPublication(publicationId);
      this.reconcileOwnerReplyBudgets();
      const signed = await this.prepareWithdrawal(opened, epoch);
      if (signed !== undefined && !this.options.experimentalPublicationContactReuse) {
        // This call read every front before signing. Send the resulting immutable
        // tombstone directly and establish its placement from post-write evidence.
        this.lastPublicationAttempts.set(publicationId, this.now());
        await this.submitAndVerifyPublication(opened, epoch, signed);
        if (!this.forceSubmit.has(publicationId) && !this.lookupOutages.has(publicationId)) this.retryCounts.delete(publicationId);
        return this.publicationSummary(publicationId);
      }
      return await this.processPublication(publicationId, epoch);
    })).finally(() => this.schedule());
  }

  isLocallyWithdrawn(publicationId: string): boolean {
    this.assertOpened();
    const state = this.publications.get(publicationId)?.store.read();
    return !!state && (state.withdrawn || state.withdrawalRequested === true);
  }

  currentIndex(publicationId: string): LeasedIndexV1 | null {
    this.assertOpened();
    if (this.isLocallyWithdrawn(publicationId)) return null;
    const operation = this.publication(publicationId).store.currentOperation();
    return operation.kind === 'leased-discovery-index' ? operation : null;
  }

  async search(input: ClientHeldSearchInput): Promise<LeasedIndexV1[]> {
    return (await this.searchDetailed(input)).operations;
  }

  async searchDetailed(input: ClientHeldSearchInput): Promise<ClientHeldSearchResult> {
    return this.track(async epoch => {
      const selected = destinations(input.destinations ?? this.defaultDestinations());
      const limit = boundedInteger(input.limit ?? 10, 1, 10, 'search limit');
      const now = this.now();
      const request = createLeasedIndexSearchRequestV1({
        groupId: input.groupId,
        itemType: input.itemType,
        fingerprintEpoch: input.fingerprintEpoch,
        fingerprint: input.fingerprint,
        limit,
        createdAt: now,
        expiresAt: now + PRIVATE_OPERATION_DEADLINE_MS,
      }, generateSigningKeyPair());
      const fanout = this.sameRequestEntryFanout(request.requestId, selected);
      const responses = await Promise.allSettled(selected.map(destination => (
        this.request(destination, epoch, client => client.searchLeasedIndexes(request, fanout), `search:${request.requestId}`)
      )));
      this.assertActive(epoch);
      const rejectedRoutes = responses.flatMap((response, index) => response.status === 'rejected'
        ? [{ relayId: selected[index].relayId, error: errorMessage(response.reason) }]
        : []);
      const operations = new Map<string, LeasedIndexV1>();
      for (const response of responses) {
        if (response.status !== 'fulfilled') continue;
        for (const bytes of response.value) {
          const operation = parseLeasedIndexOperationV1(bytes);
          if (operation.kind !== 'leased-discovery-index' || !verifyLeasedIndexV1(operation)
            || operation.groupId !== input.groupId
            || operation.itemType !== (input.itemType === 'need' ? 'offer' : 'need')
            || operation.fingerprint.epoch !== input.fingerprintEpoch
            || this.isLocallyWithdrawn(operation.publicationId)) continue;
          operations.set(bytes, operation);
        }
      }
      return {
        operations: Array.from(operations.entries()).sort(([a], [b]) => a.localeCompare(b))
          .map(([, operation]) => operation),
        rejectedRoutes,
      };
    });
  }

  requestOfflineDiscovery(input: ClientHeldOfflineRequestInput): Promise<ClientHeldOfflineRequestSummary> {
    return this.track(async epoch => {
      const selected = destinations(input.destinations);
      const createdAt = input.createdAt ?? this.now();
      this.assertOfflineReplay({ requestId: null, index: input.index, payload: input.payload, replyCapability: input.replyCapability, createdAt, expiresAt: input.expiresAt });
      const created = this.offlineStore().createDeposit({
        index: input.index,
        requestNonce: input.requestNonce ?? randomBytes(16),
        payload: input.payload,
        replyCapability: input.replyCapability,
        createdAt,
        expiresAt: input.expiresAt,
        destinations: selected,
        reserveAdmission: reservation => this.provider({
          relayUrl: reservation.relayUrl,
          action: 'mailbox-deposit',
          requestBinding: reservation.requestBinding,
        }),
      });
      return await this.serial(`offline:${created.requestId}`, epoch, async () => {
        // A newly prepared request cannot have a sender ACK. Initial delivery
        // ends at the durable deposit; maintenance handles ACKs and refresh.
        await this.sendOfflineGeneration(created.requestId, created.generationId, epoch);
        return this.offlineSummary(created.requestId);
      });
    }).finally(() => this.schedule());
  }

  listPublications(): ClientHeldPublicationSummary[] {
    this.assertOpened();
    return Array.from(this.publications.keys()).sort().map(publicationId => this.publicationSummary(publicationId));
  }

  listOfflineRequests(): ClientHeldOfflineRequestSummary[] {
    this.assertOpened();
    return this.offlineStore().listOutbox().map(entry => this.offlineSummary(entry.requestId));
  }

  offlineRequestIdentity(requestId: string): ClientHeldOfflineRequestIdentity {
    const entry = this.offlineStore().listOutbox().find(candidate => candidate.requestId === requestId);
    if (!entry) throw new Error('Offline request not found');
    return this.offlineIdentity(entry);
  }

  private offlineIdentity(entry: OfflineRequestOutboxStateV1): ClientHeldOfflineRequestIdentity {
    const requestId = entry.requestId;
    const original = JSON.parse(entry.originalRequestBytes) as OfflineDiscoveryRequestV1;
    const bytes = entry.generations[0]?.indexBytes;
    const parsed = bytes ? parseLeasedIndexOperationV1(bytes) : undefined;
    return { requestId, generationIds: entry.generations.map(generation => generation.generationId), index: parsed?.kind === 'leased-discovery-index' ? parsed : null,
      payload: original.payload, replyCapability: original.replyCapability, createdAt: original.createdAt, expiresAt: original.expiresAt };
  }

  retryOfflineDiscovery(requestId: string): Promise<ClientHeldOfflineRequestSummary> {
    return this.track(epoch => this.serial(`offline:${requestId}`, epoch, async () => {
      try { await this.processOfflineRequest(requestId, epoch); }
      catch (error) {
        this.assertActive(epoch);
        this.offlineStore().markMaintenanceUncertain(requestId, true);
        throw error;
      }
      this.assertActive(epoch);
      return this.offlineSummary(requestId);
    })).finally(() => this.schedule());
  }

  private assertOfflineReplay(request: ClientHeldOfflineRequestIdentity): { consentChannelId: string; freezeOriginalGeneration?: boolean; completedIntroduction?: boolean } | void {
    const guard = this.options.offlineReplayGuard;
    if (!guard) return;
    const retained = this.offlineStore().listOutbox().map(entry => this.offlineIdentity(entry));
    const scope = guard(request, retained);
    if (scope) this.assertContentConsent(scope.consentChannelId);
    return scope;
  }

  listOfflineInbox(): OfflineDiscoveryRequestV1[] {
    this.assertOpened();
    return this.offlineStore().listInbox().map(entry => JSON.parse(entry.requestBytes) as OfflineDiscoveryRequestV1);
  }

  listContentChannels(): readonly ContentChannelSummaryV1[] {
    this.assertOpened();
    return this.contentStore().listChannels();
  }

  listContentRequests(): readonly ContentRequestSummaryV1[] {
    this.assertOpened();
    return this.contentStore().listRequests();
  }

  listContentGrants(): readonly ContentGrantSummaryV1[] {
    this.assertOpened();
    return this.contentStore().listGrants();
  }

  listContentPendingOperations(): readonly ContentPendingOperationSummaryV1[] {
    this.assertOpened();
    return this.contentStore().listPendingOperations();
  }

  original(publicationId: string, semanticRevision: number): Uint8Array | undefined {
    this.assertOpened();
    return this.publication(publicationId).store.original(semanticRevision);
  }

  receivedContent(requestId: string): Uint8Array | undefined {
    this.assertOpened();
    return this.contentStore().receivedContent(requestId);
  }

  registerContentChannel(input: ClientHeldChannelRegistration): Promise<void> {
    return this.track(epoch => this.serial(`content:channel:${input.channelId}`, epoch, async () => {
      const opened = this.publication(input.localPublicationId);
      const context: ContentChannelContextV1 = {
        ...input,
        publicationKeys: keysFromStore(opened.store),
      };
      const registry = this.registryStore();
      const state = registry.read();
      const encoded = encodeChannelContext(context);
      const existing = state.channels.find(channel => channel.channelId === input.channelId);
      if (existing && existing.context !== encoded) throw new Error('Content channel registry conflict');
      if (!existing) registry.write({ ...state, channels: [...state.channels, { channelId: input.channelId, context: encoded }] });
      this.contentStore().registerChannel(context);
    }));
  }

  setContentConsent(channelId: string, active: boolean): Promise<void> {
    return this.track(epoch => this.serial(`content:channel:${channelId}`, epoch, async () => {
      this.contentStore().setConsent(channelId, active);
      if (!active) {
        this.contentHandoffs.get(channelId)?.abort(new Error('Content consent withdrawn'));
        this.reconcileOwnerReplyBudgets();
      }
    }));
  }

  requestContent(input: {
    channelId: string;
    index: LeasedIndexV1;
    createdAt?: number;
    expiresAt: number;
  }): Promise<string> {
    return this.track(epoch => this.serial(`content:channel:${input.channelId}`, epoch, async () => {
      const requestId = this.contentStore().createRequest({
        channelId: input.channelId,
        index: input.index,
        createdAt: input.createdAt ?? this.now(),
        expiresAt: input.expiresAt,
      });
      try { await this.sendContentRequest(requestId, epoch); }
      catch (error) {
        this.rememberError(`content:channel:${input.channelId}`, errorMessage(error));
        throw error;
      }
      return requestId;
    })).finally(() => this.schedule());
  }

  grantContent(input: {
    requestId: string;
    createdAt?: number;
    expiresAt: number;
    allowSuperseded?: boolean;
  }): Promise<ContentGrantResultV1> {
    return this.track(async epoch => {
      const request = this.contentStore().listRequests().find(candidate => candidate.requestId === input.requestId);
      if (!request) throw new Error('Content request not found');
      return await this.serial(`content:channel:${request.channelId}`, epoch, async () => {
        const result = this.contentStore().grantRequest({
          requestId: input.requestId,
          createdAt: input.createdAt ?? this.now(),
          expiresAt: input.expiresAt,
          allowSuperseded: input.allowSuperseded,
        });
        if (result.grantId && !(result.status === 'duplicate'
          && ['used', 'denied'].includes(this.contentStore().grantState(result.grantId)))) {
          try { await this.sendContentResponse(result.grantId, epoch); }
          catch (error) {
            this.rememberError(`content:channel:${request.channelId}`, errorMessage(error));
            throw error;
          }
        }
        return result;
      });
    }).finally(() => this.schedule());
  }

  denyContent(requestId: string): Promise<void> {
    return this.track(async epoch => {
      const request = this.contentStore().listRequests().find(candidate => candidate.requestId === requestId);
      if (!request) throw new Error('Content request not found');
      await this.serial(`content:channel:${request.channelId}`, epoch, async () => {
        this.contentStore().denyRequest(requestId);
        this.reconcileOwnerReplyBudgets();
      });
    }).finally(() => this.schedule());
  }

  /** Attach authenticated destinations to a locally committed, previously unbound item.
   * Existing routes stay live only if every other publication already has this binding.
   * A real route transition still fences and drains the whole runtime through rebind().
   */
  bindInitialPublication(publicationId: string, selectedRelays: readonly ClientHeldRelayDestination[]): Promise<void> {
    const selected = destinations(selectedRelays);
    if (this.rebindFlight) return this.rebind(selected);
    this.assertUsable();
    const opened = this.publication(publicationId);
    const registry = this.registryStore();
    const state = registry.read();
    const target = JSON.stringify(selected);
    if (opened.record.selectedRelays.length || opened.store.currentOperation().kind !== 'leased-discovery-index'
      || this.locks.has(`publication:${publicationId}`)
      || this.locks.has(`offline:inbox:${publicationId}`)
      || state.publications.some(record => record.publicationId !== publicationId && JSON.stringify(record.selectedRelays) !== target)) {
      return this.rebind(selected);
    }
    const record = { ...opened.record, selectedRelays: selected };
    // Persist before exposing the new binding to foreground or maintenance work. This
    // synchronous section cannot interleave with another registry mutation.
    registry.write({ ...state, publications: state.publications.map(item => item.publicationId === publicationId ? record : item) });
    opened.record = record;
    this.forceSubmit.add(publicationId);
    this.schedule();
    return Promise.resolve();
  }

  rebind(selectedRelays: readonly ClientHeldRelayDestination[]): Promise<void> {
    const selected = destinations(selectedRelays);
    const target = JSON.stringify(selected);
    const previous = this.rebindFlight;
    if (previous && this.rebindTarget === target) return previous;
    // Queue a distinct requested target behind the previous transition. Joining
    // a different older target would silently lose recovered destinations.
    const pending = previous ? previous.then(() => this.applyRebind(selected)) : this.applyRebind(selected);
    this.rebindTarget = target;
    this.rebindFlight = pending;
    const settled = () => { if (this.rebindFlight === pending) this.rebindFlight = undefined; };
    void pending.then(settled, settled);
    return pending;
  }

  private applyRebind(selected: ClientHeldRelayDestination[]): Promise<void> {
    this.assertUsable();
    this.accepting = false;
    this.epoch++;
    this.clearSchedule();
    this.disconnectClients();
    this.settledTargetCheckAt.clear();
    return (async () => {
      try {
        await this.awaitTasks();
        if (this.stopped) return;
        this.inboxCheckAt.clear();
        const registry = this.registryStore();
        const state = registry.read();
        const records = state.publications.map(record => ({ ...record, selectedRelays: selected }));
        registry.write({ ...state, publications: records });
        for (const record of records) {
          const opened = this.publications.get(record.publicationId);
          if (opened) opened.record = record;
          const previous = state.publications.find(candidate => candidate.publicationId === record.publicationId);
          if (!previous || JSON.stringify(previous.selectedRelays) !== JSON.stringify(record.selectedRelays)) {
            this.forceSubmit.add(record.publicationId);
          }
        }
      } finally {
        if (!this.stopped) {
          this.accepting = true;
          this.schedule();
        }
      }
    })();
  }

  stop(): Promise<void> {
    if (this.stopFlight) return this.stopFlight;
    this.stopped = true;
    this.accepting = false;
    this.releaseOwnerReplyBudgets();
    this.epoch++;
    this.clearSchedule();
    this.disconnectClients();
    const pending = (async () => {
      await this.awaitTasks();
      this.closeStores();
    })();
    this.stopFlight = pending;
    return pending;
  }

  private async open(): Promise<void> {
    try {
      this.registry = openEncryptedLocalState<ClientHeldRegistryState>({
        path: join(this.directory, 'client-held-registry.json'),
        key: deriveClientHeldRegistryKey(this.options.identity),
        domain: 'resonance:client-held-runtime-registry:v1',
        maxBytes: REGISTRY_BYTES,
        initial: { version: 1, publications: [], channels: [] },
        validate: value => isRegistryState(value, this.directory),
      });
      this.offline = OfflineRequestStore.open({
        path: join(this.directory, 'client-held-offline.json'),
        encryptionKey: deriveClientHeldOfflineStoreKey(this.options.identity),
        now: this.now,
      });
      this.content = ContentGrantStore.open({
        path: join(this.directory, 'client-held-content.json'),
        encryptionKey: deriveClientHeldContentStoreKey(this.options.identity),
        now: this.now,
      });
      this.opened = true;
      for (const entry of this.offline.listOutbox()) {
        if (entry.maintenanceUncertain === true && entry.state !== 'expired') this.retryCounts.set(entry.requestId, 1);
      }
      const registryState = this.registry.read();
      let records = registryState.publications;
      const saved = this.options.restoredPrivateDestinations;
      if (saved?.length && records.some(record => !record.selectedRelays.length)) {
        const selected = destinations(saved);
        const binding = JSON.stringify(selected);
        if (records.every(record => !record.selectedRelays.length || JSON.stringify(record.selectedRelays) === binding)) {
          records = records.map(record => record.selectedRelays.length ? record : { ...record, selectedRelays: selected });
          this.registry.write({ ...registryState, publications: records });
        }
      }
      for (const record of records) {
        const store = LeasedIndexLocalStore.open({ path: record.storePath, encryptionKey: publicationEncryptionKey(this.options.identity, record.publicationId) });
        const opened = { record, store };
        this.publications.set(record.publicationId, opened);
        const genesis = store.undispatchedGenesis();
        if (genesis !== null) this.undispatchedGenesis.set(opened, genesis);
        this.retainPublication(opened);
      }
      for (const channel of this.registry.read().channels) {
        this.content.registerChannel(decodeChannelContext(channel.context));
      }
      this.accepting = true;
      if (this.networkAvailable()) await this.startRun(false, false, true, true).completion;
      this.schedule();
    } catch (error) {
      this.stopped = true;
      this.accepting = false;
      this.disconnectClients();
      this.closeStores();
      throw error;
    }
  }

  private async run(epoch: number, scheduled: boolean, manual: boolean, contentPolled: () => void, recovery: ContentRecovery, maintenance: boolean, receiveFirst: boolean): Promise<ClientHeldRunReport> {
    const errors: string[] = [...this.reconcileOwnerReplyBudgets()];
    const contentPollDue = !scheduled || this.now() >= this.nextContentPollAt;
    const channels = contentPollDue ? this.contentStore().listChannels().filter(channel => channel.consentActive) : [];
    if (channels.length) this.nextContentPollAt = this.now() + this.contentPollIntervalMs;
    const start = channels.length === 0 ? 0 : this.channelCursor % channels.length;
    const selected = channels.slice(start, start + this.contentPollLimit);
    if (contentPollDue) this.channelCursor = channels.length === 0 ? 0 : (start + selected.length) % channels.length;
    const handoff = this.options.experimentalContentHandoff
      ? { remaining: this.contentPollLimit - selected.length } : undefined;
    let receiptsRemaining = selected.length;
    if (!receiptsRemaining) contentPolled();
    const polling = Promise.all(selected.map(async channel => {
      let visible = false;
      const receiptVisible = () => {
        if (visible) return;
        visible = true;
        if (--receiptsRemaining === 0) contentPolled();
      };
      try {
        await this.pollContentChannel(channel.channelId, epoch, handoff, receiptVisible);
        this.assertActive(epoch);
        this.assertContentConsent(channel.channelId);
        this.errors.delete(channel.channelId);
        this.retryCounts.delete(channel.channelId);
      }
      catch (error) {
        const message = errorMessage(error);
        errors.push(`${channel.channelId}: ${message}`);
        this.rememberError(channel.channelId, message);
      } finally { receiptVisible(); }
    }));
    // A restored incoming delivery must not lose its receive/ACK opportunity
    // to the startup publication and mailbox wave. Reconcile everything once
    // afterwards; outbound retries still wait for withdrawal/conflict recovery.
    if (receiveFirst) await polling;
    if (maintenance) {
      // Own mailbox work before renewal begins, so foreground readers can join
      // the upcoming post-renewal scan rather than launch an independent pass.
      const mailbox = await this.startMailboxPass(epoch, !scheduled, manual, 'maintenance', async (sweep, preparationErrors) => {
        const ids = Array.from(this.publications.keys()).sort();
        // Startup receive/ACK still runs first. Keep one offline-saved item's
        // maintenance priority through failed dispatch and cooldown until every
        // selected front is ready; consuming dispatch authority is not readiness.
        const prior = this.publicationMaintenancePriority;
        if (prior && (!ids.includes(prior) || this.isLocallyWithdrawn(prior)
          || ['ready', 'withdrawn', 'conflict'].includes(this.publicationSummary(prior).state))) {
          this.publicationMaintenancePriority = undefined;
        }
        this.publicationMaintenancePriority ??= ids.find(id => !this.isLocallyWithdrawn(id)
          && this.publicationSummary(id).state === 'waiting' && this.publication(id).store.undispatchedGenesis() !== null);
        const priority = this.publicationMaintenancePriority;
        const ordered = priority ? [priority, ...ids.filter(id => id !== priority)] : ids;
        const reports = await this.processPublications(epoch, scheduled, preparationErrors, sweep, ordered);
        preparationErrors.push(...reports.flatMap(report => report.errors));
      });
      errors.push(...mailbox.errors);
    }
    for (const operation of this.contentStore().listPendingOperations()) {
      await this.retryPendingContent(operation, epoch, recovery);
    }
    await polling;
    errors.push(...this.reconcileOwnerReplyBudgets());
    while (recovery.readers.size) await Promise.all(recovery.readers);
    recovery.closed = true;
    this.schedule();
    return {
      publications: this.listPublications(),
      offlineRequests: this.listOfflineRequests(),
      contentRequests: this.contentStore().listRequests(),
      contentGrants: this.contentStore().listGrants(),
      errors: [...errors, ...recovery.errors],
    };
  }

  private async processPublications(epoch: number, scheduled: boolean, errors: string[], ownerSweep?: OwnerInboxSweep,
    publicationIds = Array.from(this.publications.keys()).sort()): Promise<ClientHeldPublicationSummary[]> {
    const publicationReports: ClientHeldPublicationSummary[] = [];
    for (const publicationId of publicationIds) {
      await this.serial(`publication:${publicationId}`, epoch, async () => {
        try { publicationReports.push(await this.processPublication(publicationId, epoch, scheduled, undefined, ownerSweep)); }
        catch (error) {
          const message = errorMessage(error);
          errors.push(`${publicationId}: ${message}`);
          this.rememberError(publicationId, message);
          publicationReports.push(this.publicationSummary(publicationId));
        }
      });
    }
    return publicationReports;
  }

  // Match reads and unresolved channel introductions require fresh inbox
  // coverage. A settled channel list still runs due renewal/inbox/ACK work.
  refreshMailboxes(options: { forceInbox?: boolean } = {}): Promise<Pick<ClientHeldRunReport, 'errors'>> {
    this.assertUsable();
    const forceInbox = options.forceInbox ?? true;
    return this.startMailboxPass(this.epoch, forceInbox, forceInbox, 'status');
  }

  private startMailboxPass(epoch: number, forceInbox: boolean, manual: boolean, purpose: 'status' | 'maintenance' = 'maintenance', preparePublications?: MailboxPublicationPreparation,
    inheritedInboxes?: ReadonlyMap<string, MailboxInboxObservation>): Promise<Pick<ClientHeldRunReport, 'errors'>> {
    this.assertActive(epoch);
    const current = this.mailboxPass;
    if (current) {
      current.forceInbox ||= forceInbox;
      current.manual ||= manual;
      const followup = () => {
        current.nextMaintenance ||= purpose === 'maintenance';
        current.nextPreparation ??= preparePublications;
        // Only this shared flight may transfer observations to its continuation.
        // A dispatched multi-front read may already have sampled some fronts.
        // A later foreground caller cannot inherit it, even while others wait.
        const excluded = current.nextExcludedInboxes ??= new Set();
        if (forceInbox) {
          for (const id of current.startedInboxes) excluded.add(id);
          for (const id of current.completedInboxes) excluded.add(id);
          for (const id of current.usedPriorInboxes) excluded.add(id);
        }
        return current.next ??= current.completion.then(() => this.startMailboxPass(
          epoch, true, true, current.nextMaintenance ? 'maintenance' : 'status', current.nextPreparation,
          new Map([...current.inboxObservations].filter(([id, observation]) => !excluded.has(id)
            && [...observation.coverage.values()].some(fronts => fronts.size > 0))),
        ));
      };
      if (forceInbox && (current.ownerSweep?.started || current.inheritedInboxes?.size)) current.ignorePrefetchCoverage = true;
      // A full pass cannot inherit the status-only exemption for already ACKed
      // generations. Its single shared follow-up retains generation maintenance,
      // even if the foreground pass has already finished scanning its outbox.
      if (purpose === 'maintenance' && !current.maintenance) {
        return followup();
      }
      // A user read can arrive after a maintenance pass skipped inbox polling.
      // Share a single follow-up after the current ACK writes have settled.
      // A caller after the prefetch started needs a later observation. The
      // ordinary inbox scan can supply it without repeating the entire pass.
      if ((forceInbox && (current.usedPriorInboxes.size > 0 || current.startedInboxes.size > 0)) || (current.inboxTargets
        && this.dueInboxes(forceInbox, manual).some(id => !current.inboxTargets!.has(id)))) {
        return followup();
      }
      return current.completion;
    }
    const pass: MailboxPass = {
      forceInbox, manual, maintenance: purpose === 'maintenance', preparePublications, completedInboxes: new Set(),
      startedInboxes: new Set(), usedPriorInboxes: new Set(), inboxObservations: new Map(), inheritedInboxes,
      completion: this.track(activeEpoch => this.processMailboxes(activeEpoch, pass)),
    };
    this.mailboxPass = pass;
    const finished = () => { if (this.mailboxPass === pass) this.mailboxPass = undefined; };
    void pass.completion.then(finished, finished);
    return pass.completion;
  }

  private dueInboxes(force: boolean, manual: boolean): string[] {
    const now = this.now();
    return [...this.publications.keys()].filter(id => {
      const due = this.inboxCheckAt.get(id);
      return force || !due || now >= due.scheduled || (manual && now >= due.manual);
    }).sort();
  }

  private ownerInboxSweep(force: boolean, manual: boolean): OwnerInboxSweep {
    return { started: false, due: new Set(this.dueInboxes(force, manual)), covered: new Map(), ackSources: new Map() };
  }

  private currentInboxObservation(publicationId: string, observation?: MailboxInboxObservation): MailboxInboxObservation | undefined {
    if (!observation) return;
    const age = this.now() - observation.observedAt;
    if (age >= 0 && age < OFFLINE_INBOX_MAINTENANCE_INTERVAL_MS
      && this.publication(publicationId).store.read().currentBytes === observation.bytes) return observation;
  }

  private async processMailboxes(epoch: number, pass: MailboxPass): Promise<Pick<ClientHeldRunReport, 'errors'>> {
    const errors: string[] = [];
    if (pass.preparePublications || !pass.maintenance) {
      pass.ownerSweep = this.ownerInboxSweep(pass.forceInbox, pass.manual);
      // Inherited mail was already durably received in the preceding portion of
      // this flight. It supplies no publication evidence: reconciliation still
      // executes normally, and a changed generation invalidates inbox coverage.
      if (!pass.ignorePrefetchCoverage) for (const [id, observation] of pass.inheritedInboxes ?? []) {
        if (this.currentInboxObservation(id, observation)) pass.ownerSweep.due.delete(id);
      }
      if (pass.preparePublications) await pass.preparePublications(pass.ownerSweep, errors);
      else {
        const publications = await this.processPublications(epoch, true, errors, pass.ownerSweep);
        errors.push(...publications.flatMap(publication => publication.errors));
      }
    }
    const requestIds = this.offlineStore().listOutbox().map(entry => entry.requestId).sort();
    for (const requestId of requestIds) {
      await this.serial(`offline:${requestId}`, epoch, async () => {
        try { await this.processOfflineRequest(requestId, epoch, !pass.maintenance, pass.maintenance && !pass.forceInbox); }
        catch (error) {
          this.assertActive(epoch);
          const message = errorMessage(error);
          errors.push(`${requestId}: ${message}`);
          this.rememberError(requestId, message);
        }
      });
    }
    const targets = this.dueInboxes(pass.forceInbox, pass.manual);
    pass.inboxTargets = new Set(targets);
    const observedAckSources = pass.ownerSweep?.ackSources ?? new Map<string, ClientHeldRelayDestination[]>();
    for (const publicationId of targets) {
      await this.serial(`offline:inbox:${publicationId}`, epoch, async () => {
        let failed = false;
        let observedAt = this.now();
        try {
          const bytes = this.publication(publicationId).store.read().currentBytes;
          const inherited = pass.ignorePrefetchCoverage ? undefined
            : this.currentInboxObservation(publicationId, pass.inheritedInboxes?.get(publicationId));
          const covered = pass.ignorePrefetchCoverage ? undefined : pass.ownerSweep?.covered.get(publicationId);
          const coverage = inherited ? new Map([...inherited.coverage].map(([mailbox, fronts]) => [mailbox, new Set(fronts)]))
            : covered && observedAt - covered.observedAt < OFFLINE_INBOX_MAINTENANCE_INTERVAL_MS && bytes === covered.bytes
            ? new Map([[covered.mailboxId, covered.relays]]) : undefined;
          if (inherited) observedAt = inherited.observedAt;
          else if (coverage && covered) observedAt = covered.observedAt;
          if (coverage) pass.usedPriorInboxes.add(publicationId);
          const scanned = coverage ?? new Map<string, Set<string>>();
          pass.startedInboxes.add(publicationId);
          if (await this.receiveOffline(publicationId, epoch, observedAckSources, scanned)) {
            this.errors.delete(`inbox:${publicationId}`);
            this.retryCounts.delete(`inbox:${publicationId}`);
          } else failed = true;
          pass.inboxObservations.set(publicationId, { bytes, observedAt, coverage: scanned });
        } catch (error) {
          this.assertActive(epoch);
          failed = true;
          const message = errorMessage(error);
          errors.push(`${publicationId}: ${message}`);
          this.rememberError(`inbox:${publicationId}`, message);
        }
        this.assertActive(epoch);
        pass.completedInboxes.add(publicationId);
        this.inboxCheckAt.set(publicationId, {
          scheduled: observedAt + (failed ? DEFAULT_RETRY_DELAY_MS : OFFLINE_INBOX_MAINTENANCE_INTERVAL_MS),
          manual: observedAt + (failed ? DEFAULT_RETRY_DELAY_MS : this.contentPollIntervalMs),
        });
      });
    }
    this.assertActive(epoch);
    await this.submitPendingOfflineAcks(epoch, errors, observedAckSources);
    this.assertActive(epoch);
    return { errors };
  }

  private retryPendingContent(operation: ContentPendingOperationSummaryV1, epoch: number, recovery: ContentRecovery): Promise<void> {
    const id = operation.kind === 'request' ? operation.requestId : operation.grantId;
    const existing = recovery.attempts.get(id);
    if (existing) return existing;
    const key = `content:channel:${operation.channelId}`;
    const attempt = this.serial(key, epoch, async () => {
      // Another send, consent change or expiry can invalidate the original snapshot.
      if (!this.contentStore().listPendingOperations().some(current => current.operationBytes === operation.operationBytes)) return;
      try {
        if (operation.kind === 'request') await this.sendContentRequest(operation.requestId, epoch);
        else await this.sendContentResponse(operation.grantId, epoch);
      } catch (error) {
        const message = errorMessage(error);
        recovery.errors.push(`${key}: ${message}`);
        this.rememberError(key, message);
      }
    });
    recovery.attempts.set(id, attempt);
    return attempt;
  }

  private async prepareWithdrawal(opened: OpenedPublication, epoch: number): Promise<string | undefined> {
    if (opened.store.read().withdrawn) return;
    const observed = new Map<string, string>(), answered = new Set<string>();
    try {
      const result = await this.reconcileFromRelays(opened, epoch, observed, undefined, undefined, answered);
      if (opened.store.read().withdrawn) return;
      if (answered.size !== opened.record.selectedRelays.length || !answered.size || result.status === 'conflict') {
        this.forceSubmit.add(opened.record.publicationId);
        throw new WithdrawalPreflightError('Publication must reconcile ready on every selected relay before withdrawal', result.status === 'conflict');
      }
      // Authenticated absence/known predecessors permit a terminal tombstone;
      // never publish an active index again after local consent was revoked.
      const signed = opened.store.withdrawAfterReplicaRead(opened.record.selectedRelays.map(relay => {
        const bytes = observed.get(relay.relayId); return bytes ? [bytes] : [];
      }), this.now());
      this.forceSubmit.delete(opened.record.publicationId);
      return signed;
    } catch (error) {
      if (error instanceof WithdrawalReplicaEvidenceError) throw new WithdrawalPreflightError(error.message);
      throw error;
    }
  }

  private async processPublication(publicationId: string, epoch: number, scheduled = false, dispatchPlan?: ExperimentalPublicationDispatchPlan, ownerSweep?: OwnerInboxSweep): Promise<ClientHeldPublicationSummary> {
    if (!this.networkAvailable()) return this.publicationSummary(publicationId);
    const scope = this.options.experimentalPublicationContactReuse
      ? new ExperimentalPublicationContactScope(publicationId, () => this.assertActive(epoch), dispatchPlan) : undefined;
    try { return await this.processPublicationWithContacts(publicationId, epoch, scheduled, scope, ownerSweep); }
    finally { scope?.close(); }
  }

  private async processPublicationWithContacts(publicationId: string, epoch: number, scheduled: boolean,
    scope?: ExperimentalPublicationContactScope, ownerSweep?: OwnerInboxSweep): Promise<ClientHeldPublicationSummary> {
    const opened = this.publication(publicationId);
    if (opened.store.read().withdrawalRequested && !opened.store.read().withdrawn) await this.prepareWithdrawal(opened, epoch);
    const state = opened.store.read();
    const current = opened.store.currentOperation();
    const failures = this.retryCounts.get(publicationId) ?? 0;
    const backoff = failures === 0 ? DEFAULT_RETRY_DELAY_MS
      : Math.min(MAX_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS * 2 ** Math.min(failures - 1, 5));
    const lastAttempt = this.lastPublicationAttempts.get(publicationId);
    if (scheduled && lastAttempt !== undefined && this.now() - lastAttempt < backoff) {
      return this.publicationSummary(publicationId);
    }
    if (scheduled && current.kind === 'leased-discovery-withdrawal' && state.pendingBytes === null
      && this.publicationStates.get(publicationId) === 'withdrawn' && lastAttempt !== undefined
      && !failures && !this.lookupOutages.has(publicationId) && !this.forceSubmit.has(publicationId)
      && this.now() - lastAttempt < OFFLINE_INBOX_MAINTENANCE_INTERVAL_MS) {
      return this.publicationSummary(publicationId);
    }
    if (scheduled && state.pendingBytes === null && this.publicationStates.get(publicationId) === 'ready'
      && !this.retryCounts.has(publicationId) && !this.forceSubmit.has(publicationId)
      && (current.kind !== 'leased-discovery-index'
        || this.now() - current.createdAt < CLIENT_HELD_MIN_REFRESH_INTERVAL_MS)) {
      return this.publicationSummary(publicationId);
    }
    this.lastPublicationAttempts.set(publicationId, this.now());
    this.retainPublication(opened);
    const page = ownerSweep?.due.has(publicationId) && !scope && !this.options.experimentalOwnerReplyBudget
      && current.kind === 'leased-discovery-index' && state.pendingBytes === null && current.createdAt <= this.now() && this.now() < current.expiresAt
      ? await this.readOwnedInbox(opened, current, epoch, ownerSweep) : undefined;
    let result = await this.reconcilePublication(opened, epoch, scope, true, page?.observations);
    if (result.status === 'withdrawn') {
      this.offlineStore().withdraw(opened.record.clientLeaseId);
      this.contentStore().withdrawPublication(publicationId);
    }
    if (result.status === 'ready' && !this.lookupOutages.has(publicationId)) {
      const operation = opened.store.currentOperation();
      if (operation.kind === 'leased-discovery-index') {
        const now = this.now();
        if (now >= operation.expiresAt) throw new Error('Client-held lease expired');
        if (now - operation.createdAt >= CLIENT_HELD_MIN_REFRESH_INTERVAL_MS) {
          const writerLeaseId = opened.store.read().writerLeaseId!;
          const successor = opened.store.refresh(writerLeaseId, now, now + opened.record.leaseDurationMs);
          this.publicationStates.set(publicationId, 'waiting');
          this.retainPublication(opened);
          result = await this.submitAndVerifyPublication(opened, epoch, successor, undefined, scope);
          this.retainPublication(opened);
        }
      }
    }
    if (page && ownerSweep && result.status === 'ready' && !this.lookupOutages.has(publicationId) && !this.forceSubmit.has(publicationId)) {
      this.assertActive(epoch);
      for (const [bytes, sources] of page.deposits) {
        const received = this.offlineStore().receive(bytes, this.now(), sources);
        ownerSweep.ackSources.set(received.ackBytes, sources);
      }
      ownerSweep.covered.set(publicationId, { bytes: page.bytes, observedAt: page.observedAt, mailboxId: page.mailboxId, relays: page.coveredRelays });
    }
    if ((result.status === 'ready' || result.status === 'withdrawn')
      && !this.lookupOutages.has(publicationId) && !this.forceSubmit.has(publicationId)) {
      this.retryCounts.delete(publicationId);
      if (result.status === 'ready') this.lastPublicationAttempts.delete(publicationId);
    }
    return this.publicationSummary(publicationId);
  }

  private async reconcilePublication(
    opened: OpenedPublication,
    epoch: number,
    scope?: ExperimentalPublicationContactScope,
    initialDispatch = false,
    observations?: ReadonlyMap<string, string>,
  ): Promise<LeaseWriterReconciliationResultV1> {
    if (opened.store.read().withdrawalRequested && !opened.store.read().withdrawn) await this.prepareWithdrawal(opened, epoch);
    const genesis = this.undispatchedGenesis.get(opened);
    if (opened.record.selectedRelays.length && genesis !== undefined) {
      // A local capacity fence prevented even a transport attempt. Preserve
      // the first-dispatch barrier until a write can actually be scheduled.
      if (this.now() < this.discoveryCooldownUntil) {
        return { status: 'waiting', observedGenerationIds: opened.store.read().observedGenerationIds };
      }
      if (opened.store.undispatchedGenesis() === genesis) opened.store.beginInitialDispatch(genesis);
      this.undispatchedGenesis.delete(opened);
      const state = opened.store.read();
      if (initialDispatch && !scope && state.pendingBytes === genesis && state.currentBytes === genesis) {
        return this.submitAndVerifyPublication(opened, epoch, genesis, opened.record.selectedRelays, undefined, true);
      }
    }
    const observed = new Map<string, string>();
    const before = await this.reconcileFromRelays(opened, epoch, observed, scope, observations);
    if (this.lookupOutages.has(opened.record.publicationId)) return before;
    if (before.status !== 'conflict') {
      // Reconciliation can adopt a terminal withdrawal. Never replay a
      // superseded pending index after observing that signed terminal state.
      const bytes = opened.store.read().currentBytes;
      const missing = opened.record.selectedRelays.filter(destination => observed.get(destination.relayId) !== bytes);
      if (missing.length) return this.submitAndVerifyPublication(opened, epoch, bytes, missing, scope, false,
        opened.store.read().withdrawn ? observed : undefined);
    }
    if (before.status !== 'waiting') this.forceSubmit.delete(opened.record.publicationId);
    if (before.status === 'ready' || before.status === 'withdrawn') this.errors.delete(opened.record.publicationId);
    return before;
  }

  private async submitAndVerifyPublication(
    opened: OpenedPublication, epoch: number, exactBytes: string, destinations = opened.record.selectedRelays, scope?: ExperimentalPublicationContactScope,
    firstDispatch = false, terminalObservations?: ReadonlyMap<string, string>,
  ): Promise<LeaseWriterReconciliationResultV1> {
    // One pass may combine its freshly authenticated unchanged terminal fronts
    // with the repair's fresh write proof. No active index or contact is reused.
    const written = new Set(destinations.map(destination => destination.relayId));
    const writeObservations = new Map([...terminalObservations ?? []].filter(([id, bytes]) =>
      !written.has(id) && bytes === exactBytes && parseLeasedIndexOperationV1(bytes).kind === 'leased-discovery-withdrawal'));
    const fanout = !scope && !this.options.experimentalOwnerReplyBudget && destinations.length > 1 ? new PublicationEntryFanout(this.options.identity.did, exactBytes, destinations) : undefined;
    const submissions = await Promise.allSettled(destinations.map(async destination => {
      const submitted = await this.request(destination, epoch, async client => {
        if (!scope && client.submitLeasedIndexOperationObserved) return client.submitLeasedIndexOperationObserved(exactBytes, destination.relayId, fanout);
        return { ack: await client.submitLeasedIndexOperation(exactBytes, scope), currentOperationBytes: null, relayId: destination.relayId };
      }, `publication-submit:${opened.record.publicationId}`);
      const { ack, currentOperationBytes } = submitted;
      this.assertActive(epoch);
      if (ack.status !== 'ok' || ack.ref !== opened.record.publicationId) {
        throw new Error(ack.message ?? 'Selected relay rejected the exact leased operation');
      }
      if (currentOperationBytes !== null) {
        if (submitted.relayId !== destination.relayId) throw new Error('Write observation relay identity changed');
        if (currentOperationBytes !== exactBytes) throw new Error('Write observation does not match submitted publication');
        writeObservations.set(destination.relayId, currentOperationBytes);
      }
    }));
    const messages = submissions.flatMap((result, index) => result.status === 'rejected'
      ? [`${destinations[index].relayId}: ${errorMessage(result.reason)}`]
      : []);
    if (messages.length) {
      this.errors.set(opened.record.publicationId, messages);
      this.retryCounts.set(opened.record.publicationId, Math.min(6, (this.retryCounts.get(opened.record.publicationId) ?? 0) + 1));
    }
    this.assertActive(epoch);
    if (firstDispatch && submissions.length && submissions.every((result, index) => result.status === 'rejected'
      && result.reason instanceof PublicationOwnerRefusal && result.reason.publicationId === opened.record.publicationId
      && result.reason.relayId === destinations[index].relayId)) {
      // Every destination refused before applying this new operation. Keep its exact bytes
      // pending. A retry or restart must still reconcile the independently observed state.
      // No selected relay admitted this new inbox. Keep ordinary polling on
      // its maintenance cadence; an explicit owner refresh still reads it now.
      const now = this.now();
      this.inboxCheckAt.set(opened.record.publicationId, {
        scheduled: now + OFFLINE_INBOX_MAINTENANCE_INTERVAL_MS, manual: now + this.contentPollIntervalMs,
      });
      this.forceSubmit.add(opened.record.publicationId);
      return { status: 'waiting', observedGenerationIds: opened.store.read().observedGenerationIds };
    }
    const observed = new Map<string, string>();
    const result = await this.reconcileFromRelays(opened, epoch, observed, scope, writeObservations);
    const publicationId = opened.record.publicationId;
    this.publicationStates.set(publicationId, result.status);
    const currentBytes = opened.store.read().currentBytes;
    // A single valid read can restore the writer. Completion of its placement
    // requires every selected replica to return the same signed bytes after the writes.
    const allPlaced = opened.record.selectedRelays.every(relay => observed.get(relay.relayId) === currentBytes);
    if (result.status === 'conflict' || allPlaced) {
      this.forceSubmit.delete(publicationId);
      if (allPlaced) this.errors.delete(publicationId);
    } else {
      this.forceSubmit.add(publicationId);
      if (!this.retryCounts.has(publicationId)) this.retryCounts.set(publicationId, 1);
      if (!this.errors.has(publicationId)) this.errors.set(publicationId, ['Selected relay placement remains unverified']);
    }
    return result;
  }

  private async reconcileFromRelays(opened: OpenedPublication, epoch: number, observed?: Map<string, string>, scope?: ExperimentalPublicationContactScope,
    writeObservations?: ReadonlyMap<string, string>, answered?: Set<string>): Promise<LeaseWriterReconciliationResultV1> {
    const now = this.now();
    const request = createLeasedIndexLookupRequestV1({
      publicationId: opened.record.publicationId,
      createdAt: now,
      expiresAt: now + PRIVATE_OPERATION_DEADLINE_MS,
    }, generateSigningKeyPair());
    const missing = opened.record.selectedRelays.filter(destination => !writeObservations?.has(destination.relayId));
    const fanout = !scope && !this.options.experimentalOwnerReplyBudget && missing.length > 1 ? new PublicationEntryFanout(this.options.identity.did, request.requestId, missing) : undefined;
    const lookups = await Promise.allSettled(opened.record.selectedRelays.map(destination => (
      writeObservations?.has(destination.relayId) ? Promise.resolve(writeObservations.get(destination.relayId)!)
        : this.request(destination, epoch, client => client.lookupLeasedIndex(request, scope, fanout), `publication-lookup:${opened.record.publicationId}`)
    )));
    this.assertActive(epoch);
    const evidence: string[][] = [];
    const messages: string[] = [];
    for (const [index, lookup] of lookups.entries()) {
      if (lookup.status === 'fulfilled') {
        answered?.add(opened.record.selectedRelays[index].relayId);
        evidence.push(lookup.value ? [lookup.value] : []);
        if (lookup.value) observed?.set(opened.record.selectedRelays[index].relayId, lookup.value);
      } else {
        evidence.push([]);
        messages.push(`${opened.record.selectedRelays[index].relayId}: ${errorMessage(lookup.reason)}`);
      }
    }
    if (messages.length) {
      this.errors.set(opened.record.publicationId, messages);
      this.retryCounts.set(opened.record.publicationId, Math.min(6, (this.retryCounts.get(opened.record.publicationId) ?? 0) + 1));
    }
    if (lookups.every(lookup => lookup.status === 'rejected')) {
      this.lookupOutages.add(opened.record.publicationId);
      const state = opened.store.read();
      const operation = opened.store.currentOperation();
      return {
        status: this.publicationStates.get(opened.record.publicationId) ?? 'waiting',
        ...(state.writerLeaseId ? { writerLeaseId: state.writerLeaseId } : {}),
        ...(operation.kind === 'leased-discovery-index'
          ? { generationId: createLeasedIndexGenerationIdV1(operation) } : {}),
        observedGenerationIds: state.observedGenerationIds,
      };
    }
    this.lookupOutages.delete(opened.record.publicationId);
    const result = opened.store.reconcile(evidence);
    const state = opened.store.read();
    if (state.withdrawn) opened.store.recordWithdrawalPlacement(opened.record.selectedRelays.map(relay => JSON.stringify([relay.relayId, normalizeAdmissionRelay(relay.relayUrl)])),
      evidence.every(replica => replica.length === 1 && replica[0] === state.currentBytes));
    this.publicationStates.set(opened.record.publicationId, result.status);
    return result;
  }

  private retainPublication(opened: OpenedPublication): void {
    const state = opened.store.read();
    const keys = keysFromState(state);
    for (const bytes of state.operationBytes) {
      const operation = parseLeasedIndexOperationV1(bytes);
      if (operation.kind !== 'leased-discovery-index') continue;
      this.offlineStore().retainGeneration(operation, keys);
      const original = state.originals.find(candidate => candidate.semanticRevision === operation.semanticRevision);
      if (!original) throw new Error('Client-held original is missing');
      this.contentStore().retainOriginal(
        operation,
        decodeUrlBytes(original.bytes),
        decodeUrlBytes(original.commitmentKey),
      );
    }
    if (state.withdrawn || state.withdrawalRequested) {
      this.offlineStore().withdraw(state.clientLeaseId);
      this.contentStore().withdrawPublication(state.publicationId);
    }
  }

  private async processOfflineRequest(requestId: string, epoch: number, statusOnly = false, routine = false): Promise<void> {
    const identity = this.options.offlineReplayGuard ? this.offlineRequestIdentity(requestId) : undefined;
    // Expired requests start no transport, including local policy-error retry work.
    if (identity && identity.expiresAt <= this.now()) {
      this.clearRetry(`sender-ack:${requestId}`);
      this.clearRetry(requestId);
      return;
    }
    const replayScope = identity ? this.assertOfflineReplay(identity) : undefined;
    const retained = this.offlineStore().listOutbox().find(candidate => candidate.requestId === requestId);
    // Only application-bound accepted reply evidence can retire an introduction.
    // Generic channels or ACKs alone still reconcile the current target generation.
    if (replayScope?.completedIntroduction && retained?.state === 'acknowledged'
      && retained.maintenanceUncertain === false
      && retained.generations.length > 0 && retained.generations.every(generation => Boolean(generation.ackBytes))
      && !this.retryCounts.has(requestId) && !this.retryCounts.has(`sender-ack:${requestId}`)) return;
    await this.fetchSenderAcks(requestId, epoch);
    let entry = this.offlineStore().listOutbox().find(candidate => candidate.requestId === requestId);
    if (!entry) throw new Error('Offline request not found');
    const original = JSON.parse(entry.originalRequestBytes) as OfflineDiscoveryRequestV1;
    if (original.expiresAt <= this.now() || entry.state === 'expired') {
      this.clearRetry(`sender-ack:${requestId}`);
      this.clearRetry(requestId);
      return;
    }
    // Status displays an authenticated durable receipt, not current placement.
    // Never use an older generation's ACK to skip unresolved newer/older work.
    // Full maintenance still checks target refresh/withdrawal and redeposit/drain.
    const fullyAcknowledged = entry.state === 'acknowledged' && entry.generations.length > 0
      && entry.generations.every(generation => Boolean(generation.ackBytes));
    if (fullyAcknowledged && (statusOnly || (routine && !this.retryCounts.has(requestId)
      && entry.maintenanceUncertain === false && this.now() < (this.settledTargetCheckAt.get(requestId) ?? 0)))) return;
    this.settledTargetCheckAt.delete(requestId);
    const latest = entry.generations.at(-1)!;
    if (latest.admission === null && latest.reservations.length < latest.destinations.length) {
      this.offlineStore().resumeReservations(requestId, latest.generationId, reservation => this.provider({
        relayUrl: reservation.relayUrl,
        action: 'mailbox-deposit',
        requestBinding: reservation.requestBinding,
      }));
      entry = this.offlineStore().listOutbox().find(candidate => candidate.requestId === requestId)!;
    }
    const generation = entry.generations.at(-1)!;
    if (!['queued', 'acknowledged'].includes(entry.state) && generation.admission !== null) {
      throw new Error('Exact destination reservations are required');
    }
    const receipted = new Set(generation.receipts.map(receipt => receipt.relayId));
    if (!['queued', 'acknowledged'].includes(entry.state)
      && entry.selectedRelayIds.some(relayId => !receipted.has(relayId))) {
      await this.sendOfflineGeneration(requestId, generation.generationId, epoch, receipted);
      await this.fetchSenderAcks(requestId, epoch);
      entry = this.offlineStore().listOutbox().find(candidate => candidate.requestId === requestId)!;
    }
    if (replayScope?.freezeOriginalGeneration) return;
    const target = await this.currentTargetIndex(original, entry.generations.at(-1)!.reservations, epoch);
    const current = target.index;
    if (!target.complete) this.offlineStore().markMaintenanceUncertain(requestId, true);
    if (!current || createLeasedIndexGenerationIdV1(current) === entry.generations.at(-1)!.generationId) {
      // A settled ACK does not prove a previous target/replay/drain problem has
      // recovered. Require the full selected front set to agree on this exact
      // current generation, with every older/newer retained generation ACKed.
      if (current && target.complete && entry.generations.length > 0
        && entry.generations.every(generation => Boolean(generation.ackBytes))) {
        this.clearRetry(requestId);
        this.settledTargetCheckAt.set(requestId, Math.min(current.expiresAt, this.now() + OFFLINE_INBOX_MAINTENANCE_INTERVAL_MS));
      }
      return;
    }
    const active = entry.generations.filter(generation => !generation.ackBytes
      && parseExpiry(generation.depositBytes) > this.now());
    if (active.length >= 2) {
      this.rememberError(requestId, 'drain_required');
      return;
    }
    const refreshed = this.offlineStore().redeposit({
      requestId,
      index: current,
      reserveAdmission: reservation => this.provider({
        relayUrl: reservation.relayUrl,
        action: 'mailbox-deposit',
        requestBinding: reservation.requestBinding,
      }),
    });
    await this.sendOfflineGeneration(requestId, refreshed.generationId, epoch);
    await this.fetchSenderAcks(requestId, epoch);
  }

  private async sendOfflineGeneration(requestId: string, generationId: string, epoch: number, receipted?: ReadonlySet<string>): Promise<void> {
    if (this.options.offlineReplayGuard) this.assertOfflineReplay(this.offlineRequestIdentity(requestId));
    const prepared = this.offlineStore().beginSend(requestId, generationId);
    if (prepared.reservations.length === 0) throw new Error('Exact destination reservations are required');
    const outstanding = prepared.reservations.filter(reservation => !receipted?.has(reservation.relayId));
    const fanout = this.sameRequestEntryFanout(prepared.depositBytes, outstanding);
    const results = await Promise.allSettled(outstanding.map(async reservation => {
      const valid = () => { this.assertActive(epoch); if (this.options.offlineReplayGuard) this.assertOfflineReplay(this.offlineRequestIdentity(requestId)); };
      const result = await this.request(reservation, epoch, client => {
        valid();
        return client.depositOfflineDiscoveryReserved(
          prepared.depositBytes,
          this.offlineStore().reservationFor(requestId, generationId, reservation.relayId, reservation.relayUrl), valid, fanout,
        );
      }, `offline-deposit:${requestId}:${generationId}`);
      this.assertActive(epoch);
      if (result.status === 'verification_unavailable') {
        throw new OfflineIndexUnavailable('Selected relay did not return its exact deposit receipt (verification_unavailable)');
      }
      if (!['stored', 'duplicate'].includes(result.status)) {
        const status = rejectedDepositStatuses.has(result.status) ? result.status : 'unrecognized_status';
        throw new Error(`Selected relay did not return its exact deposit receipt (${status})`);
      }
      if (!result.receipt || result.receipt.relayId !== reservation.relayId
        || result.receipt.generationId !== generationId || result.receipt.requestId !== requestId) {
        throw new Error('Selected relay did not return its exact deposit receipt');
      }
      return result.receipt;
    }));
    if (results.some(result => result.status === 'rejected')) this.offlineStore().markOutcomeUnknown(requestId);
    let queued = false;
    for (const result of results) {
      if (result.status === 'fulfilled') queued = this.offlineStore().recordReceipt(requestId, result.value) === 'queued';
    }
    const failures = results.filter(result => result.status === 'rejected');
    if (queued && failures.every(result => result.reason instanceof OfflineIndexUnavailable)) return;
    if (failures.length) throw new Error(failures.map(result => errorMessage(result.reason)).join('; '));
  }

  private async fetchSenderAcks(requestId: string, epoch: number): Promise<void> {
    const entry = this.offlineStore().listOutbox().find(candidate => candidate.requestId === requestId);
    if (!entry) return;
    const original = JSON.parse(entry.originalRequestBytes) as OfflineDiscoveryRequestV1;
    if (original.expiresAt <= this.now()) return;
    const retryKey = `sender-ack:${requestId}`;
    let outstanding = entry.generations.filter(generation => !generation.ackBytes).length;
    const secretKey = decodeUrlBytes(entry.senderSecretKey);
    const sender = { secretKey, publicKey: secretKey.slice(32) };
    for (const generation of entry.generations) {
      if (generation.ackBytes) continue;
      const results = await Promise.allSettled(generation.reservations.slice(0, 5).map(async destination => {
        const now = this.now();
        const request = createOfflineAckFetchRequestV1({
          offlineRequestId: requestId,
          clientLeaseId: entry.clientLeaseId,
          generationId: generation.generationId,
          createdAt: now,
          expiresAt: Math.min(original.expiresAt, now + PRIVATE_OPERATION_DEADLINE_MS),
        }, sender);
        const result = await this.request(destination, epoch, client => client.fetchOfflineDiscoveryAck(request), `offline-ack-fetch:${requestId}`);
        this.assertActive(epoch);
        return result;
      }));
      for (const result of results) {
        if (result.status === 'rejected') this.rememberError(retryKey, errorMessage(result.reason));
      }
      const acknowledged = results.flatMap(result => result.status === 'fulfilled' && result.value.status === 'acknowledged'
        ? [result.value.ackBytes]
        : []);
      if (new Set(acknowledged).size > 1) {
        this.rememberError(retryKey, 'Conflicting generation ACK');
        continue;
      }
      if (acknowledged.length > 0) {
        try {
          this.offlineStore().recordGenerationAck(requestId, acknowledged[0]);
          outstanding--;
        }
        catch (error) { this.rememberError(retryKey, errorMessage(error)); }
      }
    }
    if (outstanding === 0) this.clearRetry(retryKey);
  }

  private async currentTargetIndex(
    original: OfflineDiscoveryRequestV1,
    retainedDestinations: readonly ClientHeldRelayDestination[],
    epoch: number,
  ): Promise<{ index: LeasedIndexV1 | undefined; complete: boolean }> {
    for (const opened of this.publications.values()) {
      if (opened.record.publicationId !== original.publicationId) continue;
      const operation = opened.store.currentOperation();
      return { index: operation.kind === 'leased-discovery-index' ? operation : undefined, complete: false };
    }
    const selected = retainedDestinations.length ? retainedDestinations : this.defaultDestinations();
    const now = this.now();
    const request = createLeasedIndexLookupRequestV1({
      publicationId: original.publicationId,
      createdAt: now,
      expiresAt: Math.min(original.expiresAt, now + PRIVATE_OPERATION_DEADLINE_MS),
    }, generateSigningKeyPair());
    const fanout = this.sameRequestEntryFanout(request.requestId, selected);
    const responses = await Promise.allSettled(selected.map(destination => (
      this.request(destination, epoch, client => client.lookupLeasedIndex(request, undefined, fanout), `offline-target:${original.requestId}`)
    )));
    this.assertActive(epoch);
    const operations = new Map<string, LeasedIndexV1>();
    for (const response of responses) {
      if (response.status !== 'fulfilled' || !response.value) continue;
      // Each front has already answered this lookup. Identical signed bytes
      // need one verification within the response set.
      if (operations.has(response.value)) continue;
      const operation = parseLeasedIndexOperationV1(response.value);
      if (operation.kind === 'leased-discovery-index' && operation.clientLeaseId === original.clientLeaseId) {
        operations.set(response.value, operation);
      }
    }
    const highestSequence = Math.max(-1, ...Array.from(operations.values()).map(operation => operation.leaseSequence));
    const highest = Array.from(operations.values()).filter(operation => operation.leaseSequence === highestSequence);
    if (new Set(highest.map(operation => JSON.stringify(operation))).size > 1) {
      throw new Error('Conflicting current generations for offline request');
    }
    const index = highest[0];
    // Only unanimous fresh evidence can retire a retry and schedule the next
    // routine target check for a fully acknowledged generation.
    const complete = selected.length > 0 && operations.size === 1 && Boolean(index
      && index.publicationId === original.publicationId
      && index.createdAt <= this.now() && index.expiresAt > this.now())
      && responses.every(response => response.status === 'fulfilled'
        && Boolean(response.value && operations.has(response.value)));
    return { index, complete };
  }

  private sameRequestEntryFanout(binding: string, selected: readonly ClientHeldRelayDestination[]): PublicationEntryFanout | undefined {
    if (selected.length < 2 || this.options.experimentalOwnerReplyBudget || this.options.experimentalPublicationContactReuse) return;
    return new PublicationEntryFanout(this.options.identity.did, binding, selected);
  }

  private ownerFetchFanout(request: OfflineFetchRequestV1, selected: readonly ClientHeldRelayDestination[]): PublicationEntryFanout | undefined {
    if (selected.length < 2 || this.options.experimentalOwnerReplyBudget || this.options.experimentalPublicationContactReuse) return;
    return new PublicationEntryFanout(this.options.identity.did, request.signature, selected);
  }

  private async readOwnedInbox(opened: OpenedPublication, index: LeasedIndexV1, epoch: number, sweep: OwnerInboxSweep): Promise<OwnerInboxPage | undefined> {
    const selected = opened.record.selectedRelays;
    if (!selected.length || selected.some(destination => !this.transport(destination, epoch).fetchOfflineDiscoveryObserved)) return;
    const now = this.now();
    const request = createOfflineFetchRequestV1({ index, createdAt: now,
      expiresAt: Math.min(index.expiresAt, now + PRIVATE_OPERATION_DEADLINE_MS) }, keysFromStore(opened.store));
    const exact = opened.store.read().currentBytes;
    const digest = 'sha256:' + createHash('sha256').update(exact).digest('hex');
    const fanout = this.ownerFetchFanout(request, selected);
    sweep.started = true;
    const pages = await Promise.allSettled(selected.map(destination => this.request(destination, epoch,
      client => client.fetchOfflineDiscoveryObserved!(request, destination.relayId, fanout), `offline-fetch:${request.mailboxId}`)));
    this.assertActive(epoch);
    const page: OwnerInboxPage = { bytes: exact, observedAt: now, mailboxId: request.mailboxId, observations: new Map(), deposits: new Map(), coveredRelays: new Set() };
    for (const [i, response] of pages.entries()) {
      if (response.status !== 'fulfilled') continue;
      const destination = selected[i];
      const { depositBytes, currentObservation } = response.value;
      if (!depositBytes.every(bytes => matchesFetchScope(bytes, request))) continue;
      if (currentObservation?.version === 1 && currentObservation.clientLeaseId === request.clientLeaseId && currentObservation.relayId === destination.relayId && currentObservation.operationDigest === digest
        && currentObservation.requestId === request.requestId && currentObservation.generationId === request.generationId
        && currentObservation.mailboxId === request.mailboxId && currentObservation.publicationId === index.publicationId) {
        page.observations.set(destination.relayId, exact);
      }
      if (depositBytes.length < OFFLINE_FETCH_PAGE_LIMIT) page.coveredRelays.add(destination.relayId);
      for (const bytes of new Set(depositBytes)) {
        const sources = page.deposits.get(bytes) ?? [];
        sources.push(destination);
        page.deposits.set(bytes, sources);
      }
    }
    return page;
  }

  private async receiveOffline(publicationId: string, epoch: number, observedAckSources: Map<string, ClientHeldRelayDestination[]>,
    scanned = new Map<string, Set<string>>()): Promise<boolean> {
    const opened = this.publication(publicationId);
    if (this.isLocallyWithdrawn(publicationId)) return true;
    const now = this.now();
    const operations = opened.store.read().operationBytes.map(bytes => parseLeasedIndexOperationV1(bytes))
      .filter((operation): operation is LeasedIndexV1 => operation.kind === 'leased-discovery-index'
        && operation.expiresAt > now)
      .sort((a, b) => b.leaseSequence - a.leaseSequence).slice(0, 8);
    const deposits = new Map<string, ClientHeldRelayDestination[]>();
    let replyBudgetRefused = false;
    for (const operation of operations) {
      // The relay authorizes the generation, then reads by mailbox ID across
      // generations. A lagging replica can accept an older signed fetch.
      const mailbox = operation.mailbox.id;
      const complete = scanned.get(mailbox) ?? new Set<string>();
      const destinations = opened.record.selectedRelays.filter(destination => !complete.has(destination.relayId));
      if (!destinations.length) continue;
      scanned.set(mailbox, complete);
      const request = createOfflineFetchRequestV1({
        index: operation,
        createdAt: now,
        expiresAt: Math.min(operation.expiresAt, now + PRIVATE_OPERATION_DEADLINE_MS),
      }, keysFromStore(opened.store));
      const fanout = this.ownerFetchFanout(request, destinations);
      const responses = await Promise.allSettled(destinations.map(destination => (
        this.request(destination, epoch, client => client.fetchOfflineDiscovery(request, fanout), `offline-fetch:${request.mailboxId}`)
      )));
      this.assertActive(epoch);
      for (const [index, response] of responses.entries()) {
        if (response.status === 'rejected' && errorMessage(response.reason).includes(OWNER_REPLY_BUDGET_ERROR)) replyBudgetRefused = true;
        if (response.status === 'fulfilled') {
          if (!response.value.every(bytes => matchesFetchScope(bytes, request))) throw new Error('Invalid deposit in owner mailbox response');
          const destination = destinations[index];
          if (response.value.length < OFFLINE_FETCH_PAGE_LIMIT) complete.add(destination.relayId);
          for (const bytes of response.value) {
            const sources = deposits.get(bytes) ?? [];
            if (!sources.some(source => source.relayId === destination.relayId && source.relayUrl === destination.relayUrl)) {
              sources.push(destination);
            }
            deposits.set(bytes, sources);
          }
        }
      }
      for (const bytes of [...deposits.keys()].sort()) {
        const sources = deposits.get(bytes)!;
        const received = this.offlineStore().receive(bytes, now, sources);
        observedAckSources.set(received.ackBytes, sources);
      }
      deposits.clear();
    }
    // allSettled alone proves nothing about unreachable fronts. A complete read
    // (possibly via an older generation) must cover every required mailbox/front.
    const complete = operations.length > 0 && opened.record.selectedRelays.length > 0
      && [...new Set(operations.map(operation => operation.mailbox.id))].every(mailbox =>
        opened.record.selectedRelays.every(destination => scanned.get(mailbox)?.has(destination.relayId)));
    if (!complete && this.options.experimentalOwnerReplyBudget && replyBudgetRefused) throw new Error(`${OWNER_REPLY_BUDGET_ERROR}; inbox coverage incomplete`);
    return complete;
  }

  private async submitPendingOfflineAcks(epoch: number, errors: string[], observed: ReadonlyMap<string, ClientHeldRelayDestination[]>): Promise<void> {
    for (const ackBytes of this.offlineStore().pendingAcks()) {
      const ack = parseOfflineDiscoveryAckV1(ackBytes);
      const opened = Array.from(this.publications.values()).find(candidate => candidate.record.clientLeaseId === ack.clientLeaseId);
      if (!opened) {
        errors.push(`${ack.ackId}: mailbox publication is unavailable`);
        continue;
      }
      const source = this.offlineStore().listInbox().find(item => item.clientLeaseId === ack.clientLeaseId
        && item.requestId === ack.requestId);
      const historical = source?.sourceRelays?.length ? source.sourceRelays : opened.record.selectedRelays;
      // First drain a replica that returned this deposit during this pass. A
      // previous source may already hold the same ACK. Preserve restart failover.
      const current = observed.get(ackBytes) ?? [];
      const destinations = [...current, ...historical.filter(candidate => !current.some(
        destination => destination.relayId === candidate.relayId && destination.relayUrl === candidate.relayUrl,
      ))];
      let acknowledged = false;
      for (const destination of destinations.slice(0, 5)) {
        let result;
        try { result = await this.request(destination, epoch, client => client.acknowledgeOfflineDiscovery(ackBytes), `offline-ack:${ack.ackId}`); }
        catch { continue; }
        this.assertActive(epoch);
        if (result.status !== 'ok' || result.ref !== ack.ackId) continue;
        this.offlineStore().markAcknowledged(ackBytes);
        acknowledged = true;
        break;
      }
      if (!acknowledged) errors.push(`${ack.ackId}: ACK submission remains pending`);
    }
  }

  private assertPendingContentDispatch(operationBytes: string, epoch: number): void {
    this.assertActive(epoch);
    // The durable outbox is authoritative for consent, original signed expiry,
    // grant withdrawal and exact retained ciphertext. Never prepare a new grant.
    const pending = this.contentStore().listPendingOperations().find(operation => operation.operationBytes === operationBytes);
    if (!pending) throw new Error('Pending content authorization is no longer active');
    this.assertContentConsent(pending.channelId);
  }

  private async sendContentRequest(requestId: string, epoch: number): Promise<void> {
    const destination = this.contentDestinationForRequest(requestId);
    this.assertContentConsent(this.contentStore().listRequests().find(request => request.requestId === requestId)!.channelId);
    const prepared = this.contentStore().prepareRequest(requestId);
    const completed = () => this.contentStore().listRequests().some(request => request.requestId === requestId
      && request.direction === 'outbound' && request.state === 'completed' && request.responseReceived);
    try {
      const result = await this.request(destination, epoch, client => client.sendContentOperation(prepared.operationBytes, () => this.assertPendingContentDispatch(prepared.operationBytes, epoch)), `content-request:${requestId}`);
      this.assertActive(epoch);
      const operation = parseContentChannelOperationV2(prepared.operationBytes);
      if (result.status !== 'ok' || result.ref !== operation.channelId) throw new Error(result.message ?? 'Content request was not accepted');
      // The authenticated response may have committed while this sender was
      // still awaiting its M1 acknowledgement. Never demote that durable fact.
      if (!completed()) this.contentStore().markRequestSent(requestId);
      this.errors.delete(`content:channel:${operation.channelId}`);
      this.retryCounts.delete(`content:channel:${operation.channelId}`);
    } catch (error) {
      this.assertActive(epoch);
      if (completed()) {
        this.errors.delete(`content:channel:${parseContentChannelOperationV2(prepared.operationBytes).channelId}`);
        this.retryCounts.delete(`content:channel:${parseContentChannelOperationV2(prepared.operationBytes).channelId}`);
        return;
      }
      if (this.contentStore().listRequests().some(request => request.requestId === requestId
        && ['sending', 'outcome-unknown'].includes(request.state))) this.contentStore().markRequestOutcomeUnknown(requestId);
      throw error;
    }
  }

  private async sendContentResponse(grantId: string, epoch: number): Promise<void> {
    const destination = this.contentDestinationForGrant(grantId);
    this.assertContentConsent(this.contentStore().listGrants().find(grant => grant.grantId === grantId)!.channelId);
    const prepared = this.contentStore().prepareResponse(grantId);
    try {
      const invoke = () => this.request(destination, epoch, client => client.sendContentOperation(prepared.operationBytes, () => this.assertPendingContentDispatch(prepared.operationBytes, epoch)), `content-response:${grantId}`);
      const grant = this.contentStore().listGrants().find(candidate => candidate.grantId === grantId)!;
      const budget = this.ownerReplyBudgets.get(grant.requestId);
      const result = budget ? await budget.withAllocation({ relayUrl: normalizeAdmissionRelay(destination.relayUrl), action: 'mailbox-deposit',
        requestBinding: createAdmissionRequestBindingV2('mailbox-deposit', parseContentChannelOperationV2(prepared.operationBytes)) }, invoke) : await invoke();
      this.assertActive(epoch);
      const operation = parseContentChannelOperationV2(prepared.operationBytes);
      if (result.status !== 'ok' || result.ref !== operation.channelId) throw new Error(result.message ?? 'Content response was not accepted');
      this.contentStore().markResponseSent(grantId);
      this.errors.delete(`content:channel:${operation.channelId}`);
      this.retryCounts.delete(`content:channel:${operation.channelId}`);
    } catch (error) {
      // Withdrawal may already have denied and cleared this exact grant while
      // asynchronous transport preparation was waiting. Never revive it.
      if (this.contentStore().listGrants().some(grant => grant.grantId === grantId
        && ['sending', 'outcome-unknown'].includes(grant.state))) this.contentStore().markResponseOutcomeUnknown(grantId);
      throw error;
    }
  }

  private acquireOwnerReplyBudget(expiresAt: number, minimumUnheld: number): AdmissionCapacityLease | undefined {
    if (!this.options.experimentalOwnerReplyBudget) return;
    const lease = this.options.admissionWallet.reserveReplyCapacity!(expiresAt, minimumUnheld);
    this.ownerReplyLeases.add(lease);
    return lease;
  }

  private releaseUnassignedOwnerReplyBudget(lease?: AdmissionCapacityLease): void {
    if (!lease || [...this.ownerReplyBudgets.values()].includes(lease)) return;
    lease.release(); this.ownerReplyLeases.delete(lease);
  }

  private releaseOwnerReplyBudgets(): void {
    for (const lease of this.ownerReplyLeases) lease.release();
    this.ownerReplyLeases.clear(); this.ownerReplyBudgets.clear();
  }

  private reconcileOwnerReplyBudgets(): string[] {
    if (!this.options.experimentalOwnerReplyBudget || !this.content) return [];
    const channels = new Set(this.content.listChannels().filter(channel => channel.consentActive).map(channel => channel.channelId));
    const grants = this.content.listGrants(), now = this.now();
    const eligible = this.content.listRequests().filter(request => request.direction === 'inbound' && request.state !== 'denied'
      && !this.isLocallyWithdrawn(request.publicationId)
      && now < request.expiresAt && channels.has(request.channelId) && !grants.some(grant => grant.requestId === request.requestId
        && (['used', 'denied'].includes(grant.state) || now >= grant.expiresAt)));
    const ids = new Set(eligible.map(request => request.requestId));
    for (const [id, lease] of this.ownerReplyBudgets) if (!ids.has(id)) {
      lease.release(); this.ownerReplyLeases.delete(lease); this.ownerReplyBudgets.delete(id);
    }
    let missing = false;
    for (const request of eligible) {
      let lease = this.ownerReplyBudgets.get(request.requestId);
      if (!lease) {
        try { lease = this.acquireOwnerReplyBudget(request.expiresAt, 0); this.ownerReplyBudgets.set(request.requestId, lease!); }
        catch { missing = true; continue; }
      }
      if (!lease?.active() && !lease?.funded()) missing = true;
    }
    return missing ? [OWNER_REPLY_BUDGET_ERROR] : [];
  }

  private requireOwnerReplyBudgets(): void {
    if (this.reconcileOwnerReplyBudgets().length) throw new Error(OWNER_REPLY_BUDGET_ERROR);
  }

  private async pollContentChannel(channelId: string, epoch: number, handoff?: { remaining: number }, receiptVisible?: () => void): Promise<void> {
    this.assertContentConsent(channelId);
    const context = this.channelContext(channelId);
    const now = this.now();
    const request = createContentPollRequestV1({
      channelId,
      createdAt: now,
      expiresAt: now + this.contentPollMs,
    }, context.localRelationshipKeys);
    const destination = this.contentDestination(channelId);
    this.requireOwnerReplyBudgets();
    const budget = this.acquireOwnerReplyBudget(now + PRIVATE_OPERATION_DEADLINE_MS, 1);
    try {
      const operationBytes = await this.request(destination, epoch, client => client.pollContent(request), `content-poll:${channelId}`);
      await this.receiveContentOperation(channelId, epoch, operationBytes, handoff, receiptVisible, budget);
    } finally { this.releaseUnassignedOwnerReplyBudget(budget); }
  }

  private async receiveContentOperation(
    channelId: string, epoch: number, operationBytes: string, handoff?: { remaining: number }, receiptVisible?: () => void, replyBudget?: AdmissionCapacityLease,
  ): Promise<void> {
    this.assertActive(epoch);
    this.assertContentConsent(channelId);
    const context = this.channelContext(channelId);
    const destination = this.contentDestination(channelId);
    const operation = parseContentChannelOperationV2(operationBytes);
    if (operation.channelId !== channelId || operation.recipientRelationshipId !== context.localRelationshipKeys.relationshipId) throw new Error('Content poll operation binding mismatch');
    let receipt;
    try { receipt = this.contentStore().receiveRequest(operationBytes, this.now()); }
    catch (error) {
      if (errorMessage(error) !== 'Expected content request') throw error;
      receipt = this.contentStore().receiveResponse(operationBytes, this.now());
    }
    if (this.options.experimentalOwnerReplyBudget && receipt.requestId && !this.ownerReplyBudgets.has(receipt.requestId)) {
      const received = this.contentStore().listRequests().find(request => request.requestId === receipt.requestId)!;
      if (replyBudget && received.direction === 'inbound') {
        try { replyBudget.extendTo(received.expiresAt); } catch { /* M1 remains durable and must still be acknowledged. */ }
        this.ownerReplyBudgets.set(receipt.requestId, replyBudget);
      }
    }
    let successorBudget: AdmissionCapacityLease | undefined;
    let successorBudgetReady = true;
    if (this.options.experimentalOwnerReplyBudget && handoff && handoff.remaining > 0) {
      try {
        this.requireOwnerReplyBudgets();
        successorBudget = this.acquireOwnerReplyBudget(this.now() + PRIVATE_OPERATION_DEADLINE_MS, 1);
      } catch { successorBudgetReady = false; }
    }
    const ack = createContentDeliveryAckV1({ operationBytes, createdAt: this.now(),
      expiresAt: Math.min(operation.expiresAt, this.now() + PRIVATE_OPERATION_DEADLINE_MS),
    }, context.localRelationshipKeys);
    if (successorBudgetReady && handoff && handoff.remaining > 0 && receipt.status !== 'duplicate'
      && !this.contentHandoffs.has(channelId) && this.transport(destination, epoch).handoffContentOperation) {
      this.assertActive(epoch); this.assertContentConsent(channelId);
      handoff.remaining--;
      const poll = createContentPollRequestV1({ channelId, createdAt: this.now(), expiresAt: this.now() + this.contentPollMs }, context.localRelationshipKeys);
      const controller = new AbortController(); this.contentHandoffs.set(channelId, controller);
      const pending = this.request(destination, epoch, client => client.handoffContentOperation!(ack, poll, controller.signal), `content-handoff:${channelId}`);
      this.tasks.add(pending);
      // P1 is already durable. Status readers must not wait for P2 delivery or
      // expiry; full run/stop ownership still includes this one tracked handoff.
      // This signals local visibility, never destination registration or ACK.
      receiptVisible?.();
      const remove = () => { this.tasks.delete(pending); };
      void pending.then(remove, remove);
      try {
        const result = await pending;
        this.assertActive(epoch); this.assertContentConsent(channelId);
        if (!result.acknowledged || result.ackId !== ack.ackId || result.requestId !== poll.pollId) throw new Error('Content handoff ACK binding mismatch');
        if (result.status === 'delivered') {
          if (!result.operationBytes) throw new Error('Missing successor content');
          // No third poll: P2 is committed and acknowledged using the old path.
          await this.receiveContentOperation(channelId, epoch, result.operationBytes, undefined, undefined, successorBudget);
        }
        return;
      } finally {
        if (this.contentHandoffs.get(channelId) === controller) this.contentHandoffs.delete(channelId);
        this.releaseUnassignedOwnerReplyBudget(successorBudget);
      }
    }
    this.releaseUnassignedOwnerReplyBudget(successorBudget);
    const result = await this.request(destination, epoch, client => client.acknowledgeContentOperation(ack), `content-ack:${ack.ackId}`);
    this.assertActive(epoch);
    if (result.status !== 'ok' || result.ref !== ack.ackId) throw new Error(result.message ?? 'Content delivery ACK rejected');
  }

  private contentDestinationForRequest(requestId: string): ClientHeldRelayDestination {
    const request = this.contentStore().listRequests().find(candidate => candidate.requestId === requestId);
    if (!request) throw new Error('Content request not found');
    return this.contentDestination(request.channelId);
  }

  private contentDestinationForGrant(grantId: string): ClientHeldRelayDestination {
    const grant = this.contentStore().listGrants().find(candidate => candidate.grantId === grantId);
    if (!grant) throw new Error('Content grant not found');
    return this.contentDestination(grant.channelId);
  }

  private contentDestination(channelId: string): ClientHeldRelayDestination {
    const context = this.channelContext(channelId);
    return this.publication(context.localPublicationId).record.selectedRelays[0];
  }

  private assertContentConsent(channelId: string): void {
    const channel = this.contentStore().listChannels().find(candidate => candidate.channelId === channelId);
    if (!channel?.consentActive) throw new Error('Content consent is inactive');
  }

  private channelContext(channelId: string): ContentChannelContextV1 {
    const record = this.registryStore().read().channels.find(channel => channel.channelId === channelId);
    if (!record) throw new Error('Content channel context not found');
    return decodeChannelContext(record.context);
  }

  private publicationSummary(publicationId: string): ClientHeldPublicationSummary {
    const opened = this.publication(publicationId);
    const state = opened.store.read();
    const operation = opened.store.currentOperation();
    const writerState = this.publicationStates.get(publicationId) ?? 'waiting';
    const locallyWithdrawn = state.withdrawn || state.withdrawalRequested === true;
    const propagationPending = locallyWithdrawn && (!opened.store.withdrawalPlaced(opened.record.selectedRelays.map(relay => JSON.stringify([relay.relayId, normalizeAdmissionRelay(relay.relayUrl)])))
      || this.forceSubmit.has(publicationId) || this.lookupOutages.has(publicationId));
    return {
      publicationId,
      clientLeaseId: opened.record.clientLeaseId,
      state: (writerState === 'ready' && this.forceSubmit.has(publicationId)
        || locallyWithdrawn && propagationPending && writerState !== 'conflict') ? 'waiting' : writerState,
      generationId: operation.kind === 'leased-discovery-index' ? createLeasedIndexGenerationIdV1(operation) : null,
      semanticRevision: state.semanticRevision,
      createdAt: operation.createdAt,
      expiresAt: operation.kind === 'leased-discovery-index' ? operation.expiresAt : null,
      selectedRelays: opened.record.selectedRelays.map(destination => ({ ...destination })),
      pending: state.pendingBytes !== null || propagationPending,
      locallyWithdrawn,
      propagationPending,
      errors: [...(this.errors.get(publicationId) ?? [])],
    };
  }

  private offlineSummary(requestId: string): ClientHeldOfflineRequestSummary {
    const entry = this.offlineStore().listOutbox().find(candidate => candidate.requestId === requestId);
    if (!entry) throw new Error('Offline request not found');
    const active = entry.generations.filter(generation => !generation.ackBytes
      && parseExpiry(generation.depositBytes) > this.now());
    const original = JSON.parse(entry.originalRequestBytes) as OfflineDiscoveryRequestV1;
    return {
      requestId,
      clientLeaseId: entry.clientLeaseId,
      publicationId: original.publicationId,
      payload: original.payload,
      replyCapability: original.replyCapability,
      state: active.length >= 2 ? 'drain_required' : entry.state,
      activeGenerationId: entry.activeGenerationId,
      selectedRelayIds: [...entry.selectedRelayIds],
      generations: entry.generations.map(generation => ({
        generationId: generation.generationId,
        receiptCount: generation.receipts.length,
        acknowledged: generation.ackBytes !== null,
      })),
    };
  }

  private defaultDestinations(): ClientHeldRelayDestination[] {
    const first = this.publications.values().next().value as OpenedPublication | undefined;
    if (!first) throw new Error('Selected relay destinations are required');
    return first.record.selectedRelays;
  }

  private transport(destination: ClientHeldRelayDestination, epoch: number): ClientHeldRelayClient {
    this.assertActive(epoch);
    const relayUrl = normalizeAdmissionRelay(destination.relayUrl);
    const key = `${destination.relayId}\n${relayUrl}`;
    const existing = this.clients.get(key);
    if (existing) return existing;
    const client = this.transportFactory({ relayId: destination.relayId, relayUrl }, this.provider);
    this.clients.set(key, client);
    return client;
  }

  private async request<T>(
    destination: ClientHeldRelayDestination,
    epoch: number,
    work: (client: ClientHeldRelayClient) => Promise<T>,
    diagnosticOperation: string,
  ): Promise<T> {
    this.assertActive(epoch);
    if (!this.networkAvailable()) throw new Error('Private routing is unavailable; saved work remains local');
    if (this.now() < this.discoveryCooldownUntil) throw new Error('Relay discovery capacity cooldown active');
    const key = `${diagnosticOperation}:${destination.relayId}:${normalizeAdmissionRelay(destination.relayUrl)}`;
    try {
      const invoke = () => work(this.transport(destination, epoch));
      const value = await (this.diagnosticRetries.has(key) ? runWithDiagnosticTrafficClass('retry', invoke) : invoke());
      this.diagnosticRetries.delete(key);
      return value;
    }
    catch (error) {
      if (this.diagnosticRetries.size < 1024 || this.diagnosticRetries.has(key)) this.diagnosticRetries.add(key);
      else failDiagnosticObserver(new Error('Diagnostic retry bookkeeping exhausted'));
      if (isDiscoveryCapacityFailure(error)) {
        this.discoveryCooldownUntil = Math.max(this.discoveryCooldownUntil,
          this.now() + (relayRetryAfterMs(error) ?? DISCOVERY_FAILURE_COOLDOWN_MS));
        this.schedule();
      }
      throw error;
    }
  }

  private track<T>(work: (epoch: number) => Promise<T>): Promise<T> {
    this.assertUsable();
    const epoch = this.epoch;
    const pending = Promise.resolve().then(() => work(epoch));
    this.tasks.add(pending);
    pending.then(() => this.tasks.delete(pending), () => this.tasks.delete(pending));
    return pending;
  }

  private serial<T>(key: string, epoch: number, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(() => {
      this.assertActive(epoch);
      return work();
    });
    const tail = result.then(() => undefined, () => undefined);
    this.locks.set(key, tail);
    tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return result;
  }

  private async awaitTasks(): Promise<void> {
    while (this.tasks.size) await Promise.allSettled([...this.tasks]);
  }

  private disconnectClients(): void {
    for (const controller of this.contentHandoffs.values()) controller.abort(new Error('Client-held runtime attempt was fenced'));
    for (const client of this.clients.values()) client.disconnect();
    this.clients.clear();
  }

  private schedule(preserveDeadline = false): void {
    if (!this.networkAvailable() || !this.autoSchedule || !this.accepting || this.stopped || this.runFlight) return;
    const now = this.now();
    let delay = Number.POSITIVE_INFINITY;
    const hasRetries = Array.from(this.retryCounts.values()).some(count => count > 0);
    for (const opened of this.publications.values()) {
      const operation = opened.store.currentOperation();
      if (operation.kind === 'leased-discovery-index' && !opened.store.read().withdrawn
        && !this.retryCounts.has(opened.record.publicationId)) {
        delay = Math.min(delay, Math.max(0, operation.createdAt + CLIENT_HELD_MIN_REFRESH_INTERVAL_MS - now));
      }
      if (!hasRetries && this.publicationStates.get(opened.record.publicationId) === 'waiting') delay = Math.min(delay, DEFAULT_RETRY_DELAY_MS);
    }
    if (!hasRetries && (this.offlineStore().listOutbox().some(entry => !['acknowledged', 'expired'].includes(entry.state))
      || this.offlineStore().pendingAcks().length)) delay = Math.min(delay, DEFAULT_RETRY_DELAY_MS);
    if (this.contentStore().listChannels().some(channel => channel.consentActive)) {
      delay = Math.min(delay, Math.max(0, this.nextContentPollAt - now));
    }
    for (const count of this.retryCounts.values()) {
      if (!count) continue;
      const backoff = Math.min(MAX_RETRY_DELAY_MS, DEFAULT_RETRY_DELAY_MS * 2 ** Math.min(count - 1, 5));
      delay = Math.min(delay, backoff + Math.floor(this.random() * Math.min(backoff, DEFAULT_RETRY_DELAY_MS)));
    }
    if (now < this.discoveryCooldownUntil) delay = this.discoveryCooldownUntil - now;
    const boundedDelay = Math.max(0, Math.min(delay, MAX_LEASE_DURATION_MS));
    // Status readers may complete repeatedly between maintenance ticks. Keep
    // an earlier owned deadline rather than restarting its relative backoff.
    if (preserveDeadline && this.scheduled !== undefined && this.scheduledAt !== undefined
      && this.scheduledAt <= now + boundedDelay) return;
    this.clearSchedule();
    if (!Number.isFinite(delay)) return;
    this.scheduledAt = now + boundedDelay;
    this.scheduled = this.scheduler.setTimeout(() => {
      this.scheduled = undefined;
      this.scheduledAt = undefined;
      if (!this.accepting || this.stopped) return;
      if (this.now() < this.discoveryCooldownUntil) {
        this.schedule();
        return;
      }
      void this.runOnce({ scheduled: true }).catch(() => undefined);
    }, boundedDelay);
  }

  private clearSchedule(): void {
    if (this.scheduled !== undefined) this.scheduler.clearTimeout(this.scheduled);
    this.scheduled = undefined;
    this.scheduledAt = undefined;
  }

  private clearRetry(key: string): void {
    if (key.startsWith('oreq_')) this.offline?.markMaintenanceUncertain(key, false);
    this.retryCounts.delete(key);
    this.errors.delete(key);
  }

  private rememberError(key: string, message: string): void {
    const requestId = key.startsWith('sender-ack:') ? key.slice('sender-ack:'.length) : key;
    if (requestId.startsWith('oreq_')) this.offline?.markMaintenanceUncertain(requestId, true);
    this.errors.set(key, [message]);
    this.retryCounts.set(key, Math.min(6, (this.retryCounts.get(key) ?? 0) + 1));
  }

  private publication(publicationId: string): OpenedPublication {
    const opened = this.publications.get(publicationId);
    if (!opened) throw new Error('Client-held publication not found');
    return opened;
  }

  private registryStore(): RegistrySnapshot {
    this.assertOpened();
    return this.registry!;
  }

  private offlineStore(): OfflineRequestStore {
    this.assertOpened();
    return this.offline!;
  }

  private contentStore(): ContentGrantStore {
    this.assertOpened();
    return this.content!;
  }

  private assertOpened(): void {
    if (!this.opened || this.stopped) throw new Error('Client-held runtime is not open');
  }

  private assertUsable(): void {
    this.assertOpened();
    if (!this.accepting) throw new Error('Client-held runtime is rebinding or stopping');
  }

  private assertActive(epoch: number): void {
    if (this.epoch !== epoch || this.stopped) throw new Error('Client-held runtime attempt was fenced');
  }

  private closeStores(): void {
    this.releaseOwnerReplyBudgets();
    for (const opened of this.publications.values()) opened.store.close();
    this.publications.clear();
    this.content?.close();
    this.offline?.close();
    this.registry?.close();
    this.opened = false;
  }
}

export async function openClientHeldRuntime(options: ClientHeldRuntimeOptions): Promise<ClientHeldRuntime> {
  return ClientHeldRuntime.start(options);
}

function destinations(input: readonly ClientHeldRelayDestination[], allowEmpty = false): ClientHeldRelayDestination[] {
  if (!Array.isArray(input) || (!allowEmpty && input.length < 1) || input.length > CLIENT_HELD_MAX_SELECTED_RELAYS) {
    throw new Error('One to five selected relays are required');
  }
  const result = input.map(destination => ({
    relayId: destination.relayId,
    relayUrl: normalizeAdmissionRelay(destination.relayUrl),
  }));
  if (new Set(result.map(destination => destination.relayId)).size !== result.length
    || new Set(result.map(destination => destination.relayUrl)).size !== result.length
    || result.some(destination => didToPublicKey(destination.relayId).length !== 32)) {
    throw new Error('Selected relay destinations must be distinct and valid');
  }
  return result;
}

function boundedInteger(value: number, minimum: number, maximum: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`Invalid ${name}`);
  return value;
}

function keysFromStore(store: LeasedIndexLocalStore): LeasedIndexKeyMaterialV1 {
  return keysFromState(store.read());
}

function keysFromState(state: ReturnType<LeasedIndexLocalStore['read']>): LeasedIndexKeyMaterialV1 {
  return {
    publicationId: state.publicationId,
    clientLeaseId: state.clientLeaseId,
    mailboxId: state.mailboxId,
    signingKeyPair: {
      publicKey: decodeUrlBytes(state.signingPublicKey),
      secretKey: decodeUrlBytes(state.signingSecretKey),
    },
    mailboxKeyPair: {
      publicKey: decodeUrlBytes(state.mailboxPublicKey),
      secretKey: decodeUrlBytes(state.mailboxSecretKey),
    },
  };
}

function publicationEncryptionKey(identity: Identity, publicationId: string): Uint8Array {
  const root = deriveClientHeldRegistryKey(identity);
  const domain = new TextEncoder().encode(`resonance:client-held-publication:v1\0${publicationId}`);
  const input = new Uint8Array(root.length + domain.length);
  input.set(root);
  input.set(domain, root.length);
  try {
    return Uint8Array.from(createHash('sha512').update(input).digest().subarray(0, 32));
  } finally {
    root.fill(0);
    input.fill(0);
  }
}

function parseExpiry(depositBytes: string): number {
  return parseOfflineDiscoveryDepositV1(depositBytes).expiresAt;
}

function encodeChannelContext(context: ContentChannelContextV1): string {
  return JSON.stringify({
    ...context,
    localRelationshipKeys: encodeRelationshipKeys(context.localRelationshipKeys),
    publicationKeys: encodePublicationKeys(context.publicationKeys),
    sharedKey: encodeBase64(context.sharedKey),
  });
}

function decodeChannelContext(raw: string): ContentChannelContextV1 {
  const value = JSON.parse(raw) as EncodedChannelContext;
  return {
    channelId: value.channelId,
    localPublicationId: value.localPublicationId,
    partnerPublicationId: value.partnerPublicationId,
    localRelationshipKeys: decodeRelationshipKeys(value.localRelationshipKeys),
    publicationKeys: decodePublicationKeys(value.publicationKeys),
    partnerRelationshipId: value.partnerRelationshipId,
    partnerRelationshipKey: value.partnerRelationshipKey,
    sharedKey: decodeBytes(value.sharedKey),
  };
}

interface EncodedKeyPair { publicKey: string; secretKey: string }
interface EncodedRelationshipKeys {
  relationshipId: string;
  signingKeyPair: EncodedKeyPair;
  channelKeyPair: EncodedKeyPair;
  mailboxId: string;
  mailboxKeyPair: EncodedKeyPair;
}
interface EncodedPublicationKeys {
  publicationId: string;
  clientLeaseId: string;
  mailboxId: string;
  signingKeyPair: EncodedKeyPair;
  mailboxKeyPair: EncodedKeyPair;
}
interface EncodedChannelContext {
  channelId: string;
  localPublicationId: string;
  partnerPublicationId: string;
  localRelationshipKeys: EncodedRelationshipKeys;
  publicationKeys: EncodedPublicationKeys;
  partnerRelationshipId: string;
  partnerRelationshipKey: string;
  sharedKey: string;
}

function encodeRelationshipKeys(keys: ContentChannelContextV1['localRelationshipKeys']): EncodedRelationshipKeys {
  return {
    relationshipId: keys.relationshipId,
    signingKeyPair: encodeKeyPair(keys.signingKeyPair),
    channelKeyPair: encodeKeyPair(keys.channelKeyPair),
    mailboxId: keys.mailboxId,
    mailboxKeyPair: encodeKeyPair(keys.mailboxKeyPair),
  };
}

function decodeRelationshipKeys(keys: EncodedRelationshipKeys): ContentChannelContextV1['localRelationshipKeys'] {
  return {
    relationshipId: keys.relationshipId,
    signingKeyPair: decodeKeyPair(keys.signingKeyPair),
    channelKeyPair: decodeKeyPair(keys.channelKeyPair),
    mailboxId: keys.mailboxId,
    mailboxKeyPair: decodeKeyPair(keys.mailboxKeyPair),
  };
}

function encodePublicationKeys(keys: LeasedIndexKeyMaterialV1): EncodedPublicationKeys {
  return {
    publicationId: keys.publicationId,
    clientLeaseId: keys.clientLeaseId,
    mailboxId: keys.mailboxId,
    signingKeyPair: encodeKeyPair(keys.signingKeyPair),
    mailboxKeyPair: encodeKeyPair(keys.mailboxKeyPair),
  };
}

function decodePublicationKeys(keys: EncodedPublicationKeys): LeasedIndexKeyMaterialV1 {
  return {
    publicationId: keys.publicationId,
    clientLeaseId: keys.clientLeaseId,
    mailboxId: keys.mailboxId,
    signingKeyPair: decodeKeyPair(keys.signingKeyPair),
    mailboxKeyPair: decodeKeyPair(keys.mailboxKeyPair),
  };
}

function encodeKeyPair(keys: { publicKey: Uint8Array; secretKey: Uint8Array }): EncodedKeyPair {
  return { publicKey: encodeBase64(keys.publicKey), secretKey: encodeBase64(keys.secretKey) };
}

function decodeKeyPair(keys: EncodedKeyPair): { publicKey: Uint8Array; secretKey: Uint8Array } {
  return { publicKey: decodeBytes(keys.publicKey), secretKey: decodeBytes(keys.secretKey) };
}

function isRegistryState(value: unknown, directory: string): value is ClientHeldRegistryState {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'channels,publications,version') return false;
  const state = value as ClientHeldRegistryState;
  if (state.version !== 1 || !Array.isArray(state.publications) || !Array.isArray(state.channels)) return false;
  const publicationIds = new Set<string>();
  const leaseIds = new Set<string>();
  for (const record of state.publications) {
    if (!record || typeof record !== 'object' || Object.keys(record).sort().join(',')
      !== 'clientLeaseId,leaseDurationMs,publicationId,selectedRelays,storePath'
      || !/^pub_[A-Za-z0-9_-]{43}$/.test(record.publicationId)
      || !/^lease_[A-Za-z0-9_-]{43}$/.test(record.clientLeaseId)
      || publicationIds.has(record.publicationId) || leaseIds.has(record.clientLeaseId)
      || !Number.isSafeInteger(record.leaseDurationMs) || record.leaseDurationMs <= 0
      || record.leaseDurationMs > MAX_LEASE_DURATION_MS || !isAbsolute(record.storePath)
      || relative(join(directory, 'publications'), record.storePath).startsWith('..')) return false;
    try { destinations(record.selectedRelays, true); } catch { return false; }
    publicationIds.add(record.publicationId);
    leaseIds.add(record.clientLeaseId);
  }
  const channelIds = new Set<string>();
  for (const channel of state.channels) {
    if (!channel || typeof channel !== 'object' || Object.keys(channel).sort().join(',') !== 'channelId,context'
      || !/^chn_[A-Za-z0-9_-]{43}$/.test(channel.channelId) || channelIds.has(channel.channelId)
      || typeof channel.context !== 'string' || channel.context.length > 65_536) return false;
    try {
      const context = decodeChannelContext(channel.context);
      if (context.channelId !== channel.channelId || !publicationIds.has(context.localPublicationId)) return false;
    } catch { return false; }
    channelIds.add(channel.channelId);
  }
  return true;
}

function decodeBytes(value: string): Uint8Array {
  return Uint8Array.from(Buffer.from(value, 'base64'));
}

function decodeUrlBytes(value: string): Uint8Array {
  return Uint8Array.from(Buffer.from(value, 'base64url'));
}

function isDiscoveryCapacityFailure(error: unknown): boolean {
  return /\brate_limited\b/.test(errorMessage(error));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function matchesFetchScope(bytes: string, request: OfflineFetchRequestV1): boolean {
  try {
    const deposit = parseOfflineDiscoveryDepositV1(bytes);
    return deposit.mailboxId === request.mailboxId && deposit.clientLeaseId === request.clientLeaseId
      && deposit.publicationId === request.publicationId;
  } catch {
    return false;
  }
}

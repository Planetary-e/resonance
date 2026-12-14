import { guardedDeposit, type RelationshipDispatch } from './relationship-dispatch.js';
import type { PublicationEntryFanout } from './publication-entry-fanout.js';
import type { ExperimentalPublicationContactScope } from './experimental-publication-contact-scope.js';
import type { AdmissionPolicyQuery } from '@resonance/core/admission-policy-query';
/**
 * WebSocket client for connecting a personal node to a relay server.
 */

import WebSocket from 'ws';
import { createHash } from 'node:crypto';
import { normalizeAdmissionRelay } from '@resonance/core/admission-policy';
import { mailboxAcknowledgementBatches } from './mailbox-ack-batches.js';
import { RelayOperationError, parseRelayAcknowledgement, parseRelayMailbox, relayAcknowledgementError } from './relay-response.js';
import { createPrivateRelayClient } from './private-relay-client.js';
import type { OfflineRequestAdmissionReservationV1 } from './offline-request-store.js';
import type { PrivateTrafficScheduleOptions } from './private-traffic-scheduler.js';
import type { AdmissionPolicyObservers } from '@resonance/core/admission-policy-freshness';
import type { WalletPolicyObservation } from './wallet-policy-freshness.js';
import {
  assertSecureRelayTransportEndpoint, relayTlsClientOptions,
  MAX_SIGNED_MESSAGE_BYTES,
  MessageTypes,
  MAILBOX_RESPONSE_MESSAGE_TYPE,
  SEARCH_RESPONSE_MESSAGE_TYPE,
  createAdmissionRequestBindingV2,
  createMailboxDepositFrame,
  createMailboxDepositRequest,
  createMailboxRequest,
  createMailboxRequestFrame,
  createPublicationOperationFrame,
  createSearchRequestFrameV2,
  createSearchRequestV2,
  createRelationshipMailboxDepositFrameV2,
  createRelationshipMailboxDepositV2,
  createRelationshipMailboxRequestFrameV2,
  createRelationshipMailboxRequestV2,
  decryptMatchNotice,
  decryptRelationshipMessage,
  offlineDiscoveryAdmissionBindingV1,
  serializeMailboxDepositFrame,
  serializeMailboxRequestFrame,
  serializePublicationOperationFrame,
  serializeSearchRequestFrameV2,
  serializeRelationshipMailboxDepositFrameV2,
  serializeRelationshipMailboxRequestFrameV2,
  parseMessage,
  verifyAdmissionCapabilityV2,
  verifyMessage,
  verifySearchResponsePayloadV2,
  type Identity,
  type Message,
  type AckPayload,
  type AdmissionCapabilityV2,
  type EncryptedMailboxEnvelope,
  type MailboxDepositRequest,
  type MailboxRequest,
  type MailboxResponsePayload,
  type MatchNoticePayload,
  type RelationshipMessageV2,
  type RelationshipKeyMaterial,
  type RelationshipMailboxDepositV2,
  type RelationshipMailboxRequestV2,
  type PublicationKeyMaterial,
  type PublicationMailboxRecipient,
  type PublicationOperation,
  type PublicationRecord,
  type RelayAdmissionActionV2,
  type SearchPayload,
  type SearchResultsPayload,
  type CreateSearchRequestInputV2,
  type SearchRequestV2,
  type SearchResponsePayloadV2,
  type ConsentPayload,
  type MatchPayload,
  type ConsentForwardPayload,
  type ChannelMessagePayload,
  type ChannelForwardPayload,
} from '@resonance/core';
import {
  CLIENT_HELD_REPAIR_FRAME_TYPE,
  CONTENT_ACK_FRAME_TYPE,
  CONTENT_HANDOFF_FRAME_TYPE, createContentHandoffRequestV1, CONTENT_HANDOFF_TRANSPORT_MARGIN_MS, CONTENT_HANDOFF_LOCAL_PREPARATION_MS,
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
  parseClientHeldResponsePayloadV1,
  parseContentChannelOperationV2,
  parseLeasedIndexOperationV1,
  parseOfflineDiscoveryAckV1,
  parseOfflineDiscoveryDepositV1,
  type ClientHeldRepairRequestV1,
  type LeasedIndexLookupRequestV1,
  type LeasedIndexSearchRequestV1,
  type OfflineAckFetchRequestV1,
  type OfflineFetchRequestV1,
  type OfflineFetchCurrentObservationV1,
  type OfflineSyncRequestV1,
  type ContentDeliveryAckV1,
  type ContentHandoffResultV1,
  type ContentPollRequestV1,
  type OfflineDiscoveryReplicaReceiptV1,
  type OfflineDiscoverySyncEventV1,
} from '@resonance/core';

export interface RelayClientConfig {
  /** Direct endpoints only. If specified, every configured URL needs a trusted dual identity. */
  hybridResponsePins?: ReadonlyMap<string, { did: string; mlDsa65: string }>;
  relayUrl: string;
  /** Deprecated compatibility input; never transmitted by protocol v2. */
  identity?: Identity;
  /** Additional relay URLs to try if primary fails. */
  fallbackUrls?: string[];
  /** Explicit entry relays for private mode; destination URLs stay separate. */
  privateEntryUrls?: string[];
  /** A selected private replica must still authenticate as this identity before receiving application data. */
  privateDestinationRelayId?: string;
  /** Recheck local permission before a direct connection and at send time, including prepaid retries. */
  assertDirectExchangeAllowed?: () => void;
  /** Bounded batch release and timing jitter for experimental private mode. */
  privateTraffic?: PrivateTrafficScheduleOptions;
  /** Opt-in non-session handoff sender ceiling; old peers should leave this disabled. */
  experimentalContentHandoff?: boolean;
  /** Local numeric budget evidence; never receives keys or message identifiers. */
  contentHandoffDiagnostic?: (event: { remainingMs: number; releaseBy: number; transportMarginMs: number }) => void;
  contentHandoffPreparationDiagnostic?: (event: { elapsedMs: number; limitMs: number }) => void;
  /** Deprecated compatibility input; v2 uses a short connection per operation. */
  autoReconnect?: boolean;
  /** Supplies capabilities for admitted requests and an optional local destination guard for prepaid ACKs. */
  admissionCapabilityProvider?: AdmissionCapabilityProviderV2;
}

function openRelaySocket(url: string): WebSocket {
  assertSecureRelayTransportEndpoint(url);
  return new WebSocket(url, { ...relayTlsClientOptions,
    handshakeTimeout: 10_000,
    maxPayload: MAX_SIGNED_MESSAGE_BYTES,
    followRedirects: false,
    perMessageDeflate: false,
  });
}

function validateOfflineReservation(
  depositBytes: string,
  deposit: ReturnType<typeof parseOfflineDiscoveryDepositV1>,
  reservation: OfflineRequestAdmissionReservationV1,
  configuredUrl: string,
): void {
  const digest = `sha256:${createHash('sha256').update(depositBytes).digest('hex')}`;
  const admissionDigest = `sha256:${createHash('sha256').update(JSON.stringify(reservation.admission)).digest('hex')}`;
  if (normalizeAdmissionRelay(configuredUrl) !== reservation.relayUrl
    || reservation.depositDigest !== digest
    || reservation.admissionDigest !== admissionDigest
    || reservation.requestBinding !== offlineDiscoveryAdmissionBindingV1(deposit)
    || !verifyAdmissionCapabilityV2(reservation.admission)) {
    throw new Error('Offline deposit reservation does not match exact destination');
  }
}

export interface AdmissionCapabilityRequestContextV2 {
  relayUrl: string;
  action: RelayAdmissionActionV2;
  requestBinding: string;
  policyObservation?: WalletPolicyObservation;
}

export type AdmissionCapabilityProviderV2 = ((
  context: AdmissionCapabilityRequestContextV2,
) => AdmissionCapabilityV2 | undefined) & {
  /** Independently pinned context, read only after releasing queued work. */
  preparePolicyObservation?: () => AdmissionPolicyQuery | undefined;
  policyObservers?: () => AdmissionPolicyObservers | undefined;
  /** Recheck retained state immediately before socket transmission; never reserve. */
  assertCurrent?: (context: AdmissionCapabilityRequestContextV2) => void;
  /** Local destination consent for prepaid maintenance; no policy query or token reservation. */
  assertMaintenanceDestination?: (relayUrl: string) => void;
};

export interface RelayClientEvents {
  onMatch?: (payload: MatchPayload) => void;
  onConsentForward?: (payload: ConsentForwardPayload) => void;
  onChannelForward?: (payload: ChannelForwardPayload) => void;
  onDisconnect?: (reason: string) => void;
  onReconnect?: () => void;
}

export interface RelayClient {
  /** Private routes never permit releasing an address to a peer. */
  readonly allowsDirectChannels?: true;
  /** Private-only public metadata query; no personal identifier or capability. */
  queryAdmissionPolicy?(context: AdmissionPolicyObservers): Promise<WalletPolicyObservation>;
  fetchAdmissionPolicySuccessor?(context: AdmissionPolicyObservers, previous: import('@resonance/core/admission-policy-freshness').AdmissionPolicyHead): Promise<import('@resonance/core/admission-policy-advance').AdmissionPolicyAdvance>;
  fetchAdmissionPolicyGenesis?(context: AdmissionPolicyObservers, options?: { signal?: AbortSignal }): Promise<import('@resonance/core/admission-policy').SignedAdmissionPolicy>;
  fetchAdmissionPolicyProofStep?(context: AdmissionPolicyObservers, previous: import('@resonance/core/admission-policy-transfer').AdmissionPolicyProofCursor, options?: { signal?: AbortSignal }): Promise<import('@resonance/core/admission-policy-transfer').AdmissionPolicyProofStep>;
  connect(): Promise<void>;
  disconnect(): void;
  /** Submit one self-authenticating v2 operation without sending the root DID. */
  submitPublicationOperation(operation: PublicationOperation): Promise<AckPayload>;
  fetchMailbox(record: PublicationRecord, keys: PublicationKeyMaterial): Promise<MailboxFetchResult>;
  depositMailboxEnvelope(
    matchId: string,
    sender: PublicationRecord,
    recipient: PublicationMailboxRecipient,
    keys: PublicationKeyMaterial,
    envelope: EncryptedMailboxEnvelope,
  ): Promise<AckPayload>;
  /** Returns the final batch's real receipt only after every batch meets the existing destination success rules. */
  acknowledgeMailbox(
    record: PublicationRecord,
    keys: PublicationKeyMaterial,
    envelopeIds: string[],
  ): Promise<AckPayload>;
  fetchRelationshipMailbox(keys: RelationshipKeyMaterial): Promise<RelationshipMailboxFetchResult>;
  depositRelationshipMailboxEnvelope(
    recipientRelationshipId: string,
    keys: RelationshipKeyMaterial,
    envelope: EncryptedMailboxEnvelope,
    /** Monotonic deadline shared with any preceding peer attempt. */
    deadline?: number,
    dispatch?: RelationshipDispatch,
  ): Promise<AckPayload>;
  /** Returns the final batch's real receipt only after every batch meets the existing destination success rules. */
  acknowledgeRelationshipMailbox(
    keys: RelationshipKeyMaterial,
    envelopeIds: string[],
  ): Promise<AckPayload>;
  /** Execute a search with a newly generated one-use identity over a short connection. */
  searchV2(input: CreateSearchRequestInputV2): Promise<SearchResponsePayloadV2>;
  search(payload: SearchPayload): Promise<SearchResultsPayload>;
  sendConsent(payload: ConsentPayload): Promise<AckPayload>;
  sendChannelMessage(payload: ChannelMessagePayload): void;
  isConnected(): boolean;
  on(events: Partial<RelayClientEvents>): void;
}

export interface OfflineDepositNetworkResult {
  status: string;
  receipt?: OfflineDiscoveryReplicaReceiptV1;
}

export interface OfflineSyncNetworkResult {
  events: OfflineDiscoverySyncEventV1[];
  nextCursor: number;
}

export type OfflineAckFetchNetworkResult =
  | { status: 'acknowledged'; ackBytes: string }
  | { status: 'pending' | 'not_found' };

export interface ClientHeldRelayClient extends RelayClient {
  discoverPrivateDestinationId?(endpoint: string, signal?: AbortSignal): Promise<string>;
  submitLeasedIndexOperation(operationBytes: string, contactScope?: ExperimentalPublicationContactScope): Promise<AckPayload>;
  /** Fresh private write result only; legacy peers return null and require readback. */
  submitLeasedIndexOperationObserved?(operationBytes: string, expectedRelayId: string, fanout?: PublicationEntryFanout): Promise<{ ack: AckPayload; currentOperationBytes: string | null; relayId: string }>;
  lookupLeasedIndex(request: LeasedIndexLookupRequestV1, contactScope?: ExperimentalPublicationContactScope, fanout?: PublicationEntryFanout): Promise<string | null>;
  searchLeasedIndexes(request: LeasedIndexSearchRequestV1, fanout?: PublicationEntryFanout): Promise<string[]>;
  depositOfflineDiscovery(depositBytes: string): Promise<OfflineDepositNetworkResult>;
  depositOfflineDiscoveryReserved(
    depositBytes: string,
    reservation: OfflineRequestAdmissionReservationV1,
    valid?: () => void,
    fanout?: PublicationEntryFanout,
  ): Promise<OfflineDepositNetworkResult>;
  fetchOfflineDiscovery(request: OfflineFetchRequestV1, fanout?: PublicationEntryFanout): Promise<string[]>;
  /** One fresh owner fetch; optional observation belongs only to this response. */
  fetchOfflineDiscoveryObserved?(request: OfflineFetchRequestV1, expectedRelayId: string, fanout?: PublicationEntryFanout): Promise<{
    depositBytes: string[]; currentObservation?: OfflineFetchCurrentObservationV1;
  }>;
  fetchOfflineDiscoveryAck(request: OfflineAckFetchRequestV1): Promise<OfflineAckFetchNetworkResult>;
  acknowledgeOfflineDiscovery(ackBytes: string): Promise<AckPayload>;
  repairClientHeld(request: ClientHeldRepairRequestV1): Promise<AckPayload>;
  syncOfflineDiscovery(request: OfflineSyncRequestV1): Promise<OfflineSyncNetworkResult>;
  sendContentOperation(operationBytes: string, valid?: () => void): Promise<AckPayload>;
  pollContent(request: ContentPollRequestV1): Promise<string>;
  acknowledgeContentOperation(request: ContentDeliveryAckV1): Promise<AckPayload>;
  handoffContentOperation?(ack: ContentDeliveryAckV1, poll: ContentPollRequestV1, signal?: AbortSignal): Promise<ContentHandoffResultV1>;
}

export interface MailboxFetchResult {
  envelopes: EncryptedMailboxEnvelope[];
  notices: Message<MatchNoticePayload>[];
  relationshipMessages: RelationshipMessageV2[];
}

export interface RelationshipMailboxFetchResult {
  envelopes: EncryptedMailboxEnvelope[];
}

export function createRelayClient(config: RelayClientConfig): ClientHeldRelayClient {
  if (config.hybridResponsePins && config.privateEntryUrls !== undefined) throw new Error('Hybrid response pins require direct endpoints');
  if (config.privateEntryUrls !== undefined) return createPrivateRelayClient(config);
  const allUrls = [config.relayUrl, ...(config.fallbackUrls ?? [])];
  if (allUrls.length > 16) throw new Error('Direct relay client supports at most 16 endpoints');
  allUrls.forEach(assertSecureRelayTransportEndpoint);
  const pins = config.hybridResponsePins && new Map<string, { did: string; mlDsa65: string }>();
  if (pins) for (const url of allUrls) {
    const pin = config.hybridResponsePins!.get(url);
    if (!pin?.did || !pin.mlDsa65) throw new Error('Missing hybrid relay pin');
    pins.set(url, { ...pin });
  }
  const events: Partial<RelayClientEvents> = {};

  function admissionFor(
    relayUrl: string,
    action: RelayAdmissionActionV2,
    request: unknown,
  ): AdmissionCapabilityV2 | undefined {
    return config.admissionCapabilityProvider?.({
      relayUrl,
      action,
      requestBinding: createAdmissionRequestBindingV2(action, request),
    });
  }

  class DisconnectedOperation extends Error {}
  class OperationTimeout extends Error { constructor() { super('Direct relay operation timeout'); } }
  let closed = false;
  const exchanges = new Set<(error: Error) => void>();
  function rememberFailure(error: unknown): unknown {
    if (error instanceof DisconnectedOperation || error instanceof OperationTimeout) throw error;
    return error;
  }
  function directDeadline() { return performance.now() + 10_000; }
  function exchange<T>(url: string, raw: () => string, select: (message: Message) => T, deadline: number, valid = () => {}, signal?: AbortSignal, beforeSend?: () => void): Promise<T> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      if (closed) throw new DisconnectedOperation('Direct relay client disconnected');
      if (exchanges.size >= 64) throw new Error('Direct relay client operation capacity exhausted');
      if (performance.now() >= deadline) throw new OperationTimeout();
      config.assertDirectExchangeAllowed?.();
      valid();
      // Serialization and capability errors belong to the returned promise,
      // never an uncaught WebSocket open callback.
      const request = raw();
      if (performance.now() >= deadline) throw new OperationTimeout();
      const socket = openRelaySocket(url);
      let settled = false;
      const abort = () => finish(signal?.reason instanceof Error ? signal.reason : new Error('Content handoff cancelled'));
      const timeout = setTimeout(() => finish(new OperationTimeout()), Math.max(1, deadline - performance.now()));
      const cancel = (error: Error) => finish(error); exchanges.add(cancel);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      function finish(error?: Error, result?: T) {
        if (settled) return; settled = true;
        clearTimeout(timeout); exchanges.delete(cancel);
        signal?.removeEventListener('abort', abort);
        // This socket carries exactly one request/reply. Do not leave either
        // a connecting dial or an uncooperative closing peer alive afterwards.
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
        if (error) reject(error); else resolve(result!);
      }
      socket.on('open', () => {
        if (settled) return;
        try {
          if (performance.now() >= deadline) throw new OperationTimeout();
          config.assertDirectExchangeAllowed?.();
          valid();
          beforeSend?.();
          if (performance.now() >= deadline) throw new OperationTimeout();
          signal?.throwIfAborted();
          socket.send(request);
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
      });
      socket.on('message', (data, binary) => {
        if (settled) return;
        try {
          if (performance.now() >= deadline) throw new OperationTimeout();
          if (binary) throw new Error('Relay response must be JSON text');
          const message = parseMessage(data.toString('utf8'));
          const pin = pins?.get(url);
          if ((pins && (!pin || message.from !== pin.did)) || !verifyMessage(message, undefined, pin?.mlDsa65)) {
            throw new Error('Relay response signature is invalid');
          }
          if (message.type === MessageTypes.ACK) parseRelayAcknowledgement(message.payload);
          finish(undefined, select(message));
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
      });
      socket.on('error', error => finish(error));
      socket.on('close', () => finish(new Error('Relay closed before answering request')));
    });
  }
  function expectedAck(message: Message, ref: string, requireSuccess: boolean): AckPayload {
    if (message.type !== MessageTypes.ACK) throw new Error('Unexpected relay acknowledgement type');
    const ack = parseRelayAcknowledgement(message.payload);
    if (ack.ref !== ref) throw new Error('Relay acknowledgement does not match request');
    if (requireSuccess && ack.status !== 'ok') throw relayAcknowledgementError(ack, 'Relay rejected request');
    return ack;
  }
  function expectedMailboxReply(message: Message, request: MailboxRequest | RelationshipMailboxRequestV2): Message {
    if (request.action === 'ack') expectedAck(message, request.requestId, true);
    else parseRelayMailbox(message, request.requestId, request.mailboxId);
    return message;
  }
  function submitToUrl(url: string, operation: PublicationOperation, deadline: number): Promise<AckPayload> {
    return exchange(url, () => serializePublicationOperationFrame(createPublicationOperationFrame(operation,
      admissionFor(url, 'publication-write', operation))), message => expectedAck(message, operation.publicationId, false), deadline);
  }
  function sendMailboxRequestToUrl(url: string, request: MailboxRequest, deadline: number): Promise<Message> {
    return exchange(url, () => serializeMailboxRequestFrame(createMailboxRequestFrame(request,
      request.action === 'fetch' ? admissionFor(url, 'mailbox-fetch', request) : undefined)),
    message => expectedMailboxReply(message, request), deadline, request.action === 'ack'
      ? () => config.admissionCapabilityProvider?.assertMaintenanceDestination?.(url) : undefined);
  }
  function sendMailboxDepositToUrl(url: string, request: MailboxDepositRequest, deadline: number): Promise<AckPayload> {
    return exchange(url, () => serializeMailboxDepositFrame(createMailboxDepositFrame(request,
      admissionFor(url, 'mailbox-deposit', request))), message => expectedAck(message, request.requestId, true), deadline);
  }
  function sendRelationshipMailboxRequestToUrl(url: string, request: RelationshipMailboxRequestV2, deadline: number): Promise<Message> {
    return exchange(url, () => serializeRelationshipMailboxRequestFrameV2(createRelationshipMailboxRequestFrameV2(request,
      request.action === 'fetch' ? admissionFor(url, 'mailbox-fetch', request) : undefined)),
    message => expectedMailboxReply(message, request), deadline, request.action === 'ack'
      ? () => config.admissionCapabilityProvider?.assertMaintenanceDestination?.(url) : undefined);
  }
  function sendRelationshipMailboxDepositToUrl(url: string, request: RelationshipMailboxDepositV2, deadline: number, dispatch?: RelationshipDispatch): Promise<AckPayload> {
    const valid = () => {
      if (Date.now() >= request.envelope.expiresAt) throw new RelayOperationError('expired');
    };
    return exchange(url, () => serializeRelationshipMailboxDepositFrameV2(createRelationshipMailboxDepositFrameV2(request,
      admissionFor(url, 'mailbox-deposit', request))), message => expectedAck(message, request.requestId, true),
    deadline, valid, dispatch?.signal, dispatch?.beforeSend);
  }
  function searchV2ToUrl(url: string, request: SearchRequestV2, deadline: number): Promise<SearchResponsePayloadV2> {
    return exchange(url, () => serializeSearchRequestFrameV2(createSearchRequestFrameV2(request, admissionFor(url, 'search', request))), message => {
      if (message.type === MessageTypes.ACK) { expectedAck(message, request.searchId, true); throw new Error('Unexpected search acknowledgement'); }
      if (message.type !== SEARCH_RESPONSE_MESSAGE_TYPE || !verifySearchResponsePayloadV2(message.payload)
        || message.payload.searchId !== request.searchId || message.payload.results.length > request.k) {
        throw new Error('Relay search response does not match the request');
      }
      return message.payload;
    }, deadline);
  }

  async function clientHeldToUrl(
    url: string,
    frame: unknown,
    requestId: string,
    kind: Parameters<typeof parseClientHeldResponsePayloadV1>[2],
    deadline: number,
    expectedRelayId?: string,
    valid = () => {},
  ) {
    return exchange(url, () => JSON.stringify(frame), message => {
      if (expectedRelayId && message.from !== expectedRelayId) {
        throw new Error('Relay identity does not match offline reservation');
      }
      if (message.type === MessageTypes.ACK) {
        const ack = parseRelayAcknowledgement(message.payload);
        throw relayAcknowledgementError(ack, 'Client-held relay rejected request');
      }
      return parseClientHeldResponsePayloadV1(message.payload, requestId, kind);
    }, deadline, valid);
  }

  async function clientHeldAll(
    frame: (url: string) => unknown,
    requestId: string,
    kind: Parameters<typeof parseClientHeldResponsePayloadV1>[2],
    deadline = directDeadline(),
  ) {
    let lastError: unknown;
    for (const url of allUrls) {
      try { return await clientHeldToUrl(url, frame(url), requestId, kind, deadline); }
      catch (error) { lastError = rememberFailure(error); }
    }
    throw lastError instanceof Error ? lastError : new Error('All relay URLs failed');
  }

  async function clientHeldAck(
    frame: (url: string) => unknown,
    ref: string,
    deadline = directDeadline(),
    valid = () => {},
  ): Promise<AckPayload> {
    let lastError: unknown;
    for (const url of allUrls) {
      try {
        return await exchange(url, () => JSON.stringify(frame(url)),
          message => expectedAck(message, ref, true), deadline, valid);
      } catch (error) { lastError = rememberFailure(error); }
    }
    throw lastError instanceof Error ? lastError : new Error('All relay URLs failed');
  }

  async function sendMailboxRequest(request: MailboxRequest, deadline = directDeadline()): Promise<Message> {
    let lastError: unknown;
    for (const url of allUrls) {
      try { return await sendMailboxRequestToUrl(url, request, deadline); } catch (error) { lastError = rememberFailure(error); }
    }
    throw lastError instanceof Error ? lastError : new Error('All relay URLs failed');
  }

  async function depositOffline(
    depositBytes: string,
    reservation?: OfflineRequestAdmissionReservationV1,
    valid = () => {},
  ): Promise<OfflineDepositNetworkResult> {
    const deposit = parseOfflineDiscoveryDepositV1(depositBytes);
    if (reservation) validateOfflineReservation(depositBytes, deposit, reservation, config.relayUrl);
    const payload = reservation
      ? await clientHeldToUrl(config.relayUrl, {
        type: OFFLINE_DEPOSIT_FRAME_TYPE,
        depositBytes,
        admission: reservation.admission,
      }, deposit.requestId, 'offline-deposit', directDeadline(), reservation.relayId, valid)
      : await clientHeldAll(url => ({
        type: OFFLINE_DEPOSIT_FRAME_TYPE,
        depositBytes,
        admission: admissionFor(url, 'mailbox-deposit', deposit),
      }), deposit.requestId, 'offline-deposit');
    if (payload.kind !== 'offline-deposit') throw new Error('Invalid offline deposit response');
    return {
      status: payload.status,
      ...(payload.receipt ? { receipt: payload.receipt as OfflineDiscoveryReplicaReceiptV1 } : {}),
    };
  }

  return {
    get allowsDirectChannels() {
      if (closed) return undefined;
      try { config.assertDirectExchangeAllowed?.(); }
      catch { return undefined; }
      return true as const;
    },
    connect(): Promise<void> {
      return Promise.reject(new Error('Legacy relay authentication is unavailable; use protocol v2 operations'));
    },

    disconnect(): void {
      closed = true;
      for (const cancel of [...exchanges]) cancel(new DisconnectedOperation('Direct relay client disconnected'));
      events.onDisconnect?.('Direct relay client disconnected');
    },

    async submitPublicationOperation(operation: PublicationOperation): Promise<AckPayload> {
      let lastError: unknown; const deadline = directDeadline();
      for (const url of allUrls) {
        try {
          return await submitToUrl(url, operation, deadline);
        } catch (error) {
          lastError = rememberFailure(error);
        }
      }
      throw lastError instanceof Error ? lastError : new Error('All relay URLs failed');
    },

    async fetchMailbox(record: PublicationRecord, keys: PublicationKeyMaterial): Promise<MailboxFetchResult> {
      const request = createMailboxRequest('fetch', record, keys);
      const response = await sendMailboxRequest(request);
      if (response.type === MessageTypes.ACK) {
        const ack = parseRelayAcknowledgement(response.payload);
        throw relayAcknowledgementError(ack, 'Relay rejected mailbox fetch');
      }
      if (response.type !== MAILBOX_RESPONSE_MESSAGE_TYPE) throw new Error('Unexpected mailbox response type');
      const payload = response.payload as MailboxResponsePayload;
      if (payload.requestId !== request.requestId
        || payload.mailboxId !== record.mailbox.id
        || !Array.isArray(payload.envelopes)) {
        throw new Error('Mailbox response does not match request');
      }
      const notices: Message<MatchNoticePayload>[] = [];
      const relationshipMessages: RelationshipMessageV2[] = [];
      for (const envelope of payload.envelopes) {
        if (envelope.payloadType === 'match-notice') {
          notices.push(decryptMatchNotice(envelope, keys));
        } else if (envelope.payloadType === 'relationship-message') {
          relationshipMessages.push(decryptRelationshipMessage(envelope, keys));
        } else {
          throw new Error('Mailbox response contains an unsupported payload type');
        }
      }
      return { envelopes: payload.envelopes, notices, relationshipMessages };
    },

    async depositMailboxEnvelope(
      matchId: string,
      sender: PublicationRecord,
      recipient: PublicationMailboxRecipient,
      keys: PublicationKeyMaterial,
      envelope: EncryptedMailboxEnvelope,
    ): Promise<AckPayload> {
      const request = createMailboxDepositRequest(matchId, sender, recipient, keys, envelope);
      let lastError: unknown; const deadline = directDeadline();
      for (const url of allUrls) {
        try { return await sendMailboxDepositToUrl(url, request, deadline); } catch (error) { lastError = rememberFailure(error); }
      }
      throw lastError instanceof Error ? lastError : new Error('All relay URLs failed');
    },

    async acknowledgeMailbox(
      record: PublicationRecord,
      keys: PublicationKeyMaterial,
      envelopeIds: string[],
    ): Promise<AckPayload> {
      const deadline = directDeadline();
      const requests = mailboxAcknowledgementBatches(envelopeIds).map(ids => createMailboxRequest('ack', record, keys, ids));
      let last!: AckPayload;
      for (const request of requests) {
        const response = await sendMailboxRequest(request, deadline);
        last = expectedAck(response, request.requestId, true);
      }
      // This is the final batch's actual receipt; success means every batch succeeded.
      return last;
    },

    async fetchRelationshipMailbox(keys: RelationshipKeyMaterial): Promise<RelationshipMailboxFetchResult> {
      const request = createRelationshipMailboxRequestV2('fetch', keys);
      // Explicit fallback relays can temporarily disagree during repair. Merge
      // their answers so one empty or stale relay cannot hide a live envelope.
      const deadline = directDeadline();
      const results = await Promise.allSettled(allUrls.map(async url => {
        const response = await sendRelationshipMailboxRequestToUrl(url, request, deadline);
        if (response.type === MessageTypes.ACK) {
          const ack = parseRelayAcknowledgement(response.payload);
          throw relayAcknowledgementError(ack, 'Relay rejected relationship mailbox fetch');
        }
        if (response.type !== MAILBOX_RESPONSE_MESSAGE_TYPE) throw new Error('Unexpected relationship mailbox response');
        const payload = response.payload as MailboxResponsePayload;
        if (payload.requestId !== request.requestId
          || payload.mailboxId !== keys.mailboxId
          || !Array.isArray(payload.envelopes)) throw new Error('Relationship mailbox response does not match request');
        return payload.envelopes;
      }));
      for (const result of results) if (result.status === 'rejected' && result.reason instanceof DisconnectedOperation) throw result.reason;
      const successes = results.filter((result): result is PromiseFulfilledResult<EncryptedMailboxEnvelope[]> =>
        result.status === 'fulfilled');
      if (successes.length === 0) {
        const failed = results[0] as PromiseRejectedResult;
        throw failed.reason instanceof Error ? failed.reason : new Error('All relay URLs failed');
      }
      const envelopes = new Map<string, EncryptedMailboxEnvelope>();
      for (const result of successes) for (const envelope of result.value) {
        if (!envelopes.has(envelope.envelopeId)) envelopes.set(envelope.envelopeId, envelope);
      }
      return { envelopes: [...envelopes.values()].sort((a, b) => a.envelopeId.localeCompare(b.envelopeId)) };
    },

    depositRelationshipMailboxEnvelope: guardedDeposit(async (recipientRelationshipId, keys, envelope, until = Infinity, dispatch) => {
      const request = createRelationshipMailboxDepositV2(recipientRelationshipId, keys, envelope);
      if (Number.isNaN(until)) throw new OperationTimeout();
      let lastError: unknown; const deadline = Math.min(directDeadline(), until);
      for (const url of allUrls) {
        try { return await sendRelationshipMailboxDepositToUrl(url, request, deadline, dispatch); } catch (error) { lastError = rememberFailure(error); }
      }
      throw lastError instanceof Error ? lastError : new Error('All relay URLs failed');
    }),

    async acknowledgeRelationshipMailbox(keys, envelopeIds): Promise<AckPayload> {
      const deadline = directDeadline();
      const requests = mailboxAcknowledgementBatches(envelopeIds).map(ids => createRelationshipMailboxRequestV2('ack', keys, ids));
      let last!: AckPayload;
      for (const request of requests) {
        const results = await Promise.allSettled(allUrls.map(async url => {
          const response = await sendRelationshipMailboxRequestToUrl(url, request, deadline);
          return expectedAck(response, request.requestId, true);
        }));
        for (const result of results) if (result.status === 'rejected' && result.reason instanceof DisconnectedOperation) throw result.reason;
        const success = results.find((result): result is PromiseFulfilledResult<AckPayload> => result.status === 'fulfilled');
        if (!success) {
          const failed = results[0] as PromiseRejectedResult;
          throw failed.reason instanceof Error ? failed.reason : new Error('All relay URLs failed');
        }
        last = success.value;
      }
      // Each batch retains relationship mailbox partial-success semantics.
      return last;
    },

    async searchV2(input: CreateSearchRequestInputV2): Promise<SearchResponsePayloadV2> {
      // createSearchRequestV2 generates fresh signing material on every call.
      const request = createSearchRequestV2(input);
      let lastError: unknown; const deadline = directDeadline();
      for (const url of allUrls) {
        try { return await searchV2ToUrl(url, request, deadline); } catch (error) { lastError = rememberFailure(error); }
      }
      throw lastError instanceof Error ? lastError : new Error('All relay URLs failed');
    },

    async submitLeasedIndexOperation(operationBytes: string, contactScope?: ExperimentalPublicationContactScope): Promise<AckPayload> {
      if (contactScope) { contactScope.close(); throw new Error('Experimental publication contacts require private transport'); }
      const operation = parseLeasedIndexOperationV1(operationBytes);
      return clientHeldAck(url => ({
        type: LEASED_INDEX_OPERATION_FRAME_TYPE,
        operationBytes,
        admission: admissionFor(url, 'publication-write', operation),
      }), operation.publicationId);
    },
    async lookupLeasedIndex(request: LeasedIndexLookupRequestV1, contactScope?: ExperimentalPublicationContactScope): Promise<string | null> {
      if (contactScope) { contactScope.close(); throw new Error('Experimental publication contacts require private transport'); }
      const payload = await clientHeldAll(url => ({
        type: LEASED_INDEX_LOOKUP_FRAME_TYPE,
        request,
        admission: admissionFor(url, 'search', request),
      }), request.requestId, 'lookup');
      return payload.kind === 'lookup' ? payload.operationBytes : null;
    },
    async searchLeasedIndexes(request: LeasedIndexSearchRequestV1): Promise<string[]> {
      const payload = await clientHeldAll(url => ({
        type: LEASED_INDEX_SEARCH_FRAME_TYPE,
        request,
        admission: admissionFor(url, 'search', request),
      }), request.requestId, 'search');
      if (payload.kind !== 'search') throw new Error('Invalid leased search response');
      return payload.operationBytes;
    },
    depositOfflineDiscovery(depositBytes: string): Promise<OfflineDepositNetworkResult> {
      return depositOffline(depositBytes);
    },
    depositOfflineDiscoveryReserved(
      depositBytes: string,
      reservation: OfflineRequestAdmissionReservationV1,
      valid?: () => void,
    ): Promise<OfflineDepositNetworkResult> {
      if (!reservation) return Promise.reject(new Error('Exact destination admission reservation required'));
      return depositOffline(depositBytes, reservation, valid);
    },
    async fetchOfflineDiscovery(request: OfflineFetchRequestV1): Promise<string[]> {
      const payload = await clientHeldAll(url => ({
        type: OFFLINE_FETCH_FRAME_TYPE,
        request,
        admission: admissionFor(url, 'mailbox-fetch', request),
      }), request.requestId, 'offline-fetch');
      if (payload.kind !== 'offline-fetch') throw new Error('Invalid offline fetch response');
      return payload.depositBytes;
    },
    async fetchOfflineDiscoveryAck(request: OfflineAckFetchRequestV1): Promise<OfflineAckFetchNetworkResult> {
      const payload = await clientHeldAll(url => ({
        type: OFFLINE_ACK_FETCH_FRAME_TYPE,
        request,
        admission: admissionFor(url, 'mailbox-fetch', request),
      }), request.requestId, 'offline-ack-fetch');
      if (payload.kind !== 'offline-ack-fetch') throw new Error('Invalid offline ACK fetch response');
      if (payload.status !== 'acknowledged') return { status: payload.status };
      const ack = parseOfflineDiscoveryAckV1(payload.ackBytes!);
      if (ack.requestId !== request.offlineRequestId || ack.clientLeaseId !== request.clientLeaseId
        || ack.generationId !== request.generationId) throw new Error('Offline ACK does not match fetch request');
      return { status: 'acknowledged', ackBytes: payload.ackBytes! };
    },
    async acknowledgeOfflineDiscovery(ackBytes: string): Promise<AckPayload> {
      const ack = parseOfflineDiscoveryAckV1(ackBytes);
      return clientHeldAck(() => ({ type: OFFLINE_ACK_FRAME_TYPE, ackBytes }), ack.ackId);
    },
    async repairClientHeld(request: ClientHeldRepairRequestV1): Promise<AckPayload> {
      return clientHeldAck(() => ({ type: CLIENT_HELD_REPAIR_FRAME_TYPE, request }), request.requestId);
    },
    async syncOfflineDiscovery(request: OfflineSyncRequestV1): Promise<OfflineSyncNetworkResult> {
      const payload = await clientHeldAll(() => ({ type: OFFLINE_SYNC_FRAME_TYPE, request }),
        request.requestId, 'sync');
      if (payload.kind !== 'sync') throw new Error('Invalid offline sync response');
      return { events: payload.events, nextCursor: payload.nextCursor };
    },
    async sendContentOperation(operationBytes: string, valid = () => {}): Promise<AckPayload> {
      valid();
      const operation = parseContentChannelOperationV2(operationBytes);
      if (!config.experimentalContentHandoff) return clientHeldAck(url => ({
        type: CONTENT_SEND_FRAME_TYPE, operationBytes,
        admission: admissionFor(url, 'mailbox-deposit', operation),
      }), operation.channelId, directDeadline(), valid);
      const deadline = directDeadline();
      const remainingMs = Math.max(0, deadline - performance.now());
      const releaseBy = Date.now() + Math.floor(remainingMs);
      try { config.contentHandoffDiagnostic?.({ remainingMs, releaseBy, transportMarginMs: CONTENT_HANDOFF_TRANSPORT_MARGIN_MS }); } catch {}
      const frame = { type: CONTENT_SEND_FRAME_TYPE, operationBytes,
        admission: admissionFor(config.relayUrl, 'mailbox-deposit', operation) };
      try { return await exchange(config.relayUrl, () => JSON.stringify({ ...frame, releaseBy }),
        message => expectedAck(message, operation.channelId, true), deadline, valid); }
      catch (error) {
        if (!(error instanceof RelayOperationError) || error.message !== 'content_handoff_unsupported') throw error;
        return exchange(config.relayUrl, () => JSON.stringify(frame), message => expectedAck(message, operation.channelId, true), deadline, valid);
      }
    },
    async pollContent(request: ContentPollRequestV1): Promise<string> {
      const payload = await clientHeldAll(url => ({
        type: CONTENT_POLL_FRAME_TYPE,
        request,
        admission: admissionFor(url, 'mailbox-fetch', request),
      }), request.pollId, 'content');
      if (payload.kind !== 'content') throw new Error('Invalid content poll response');
      return payload.operationBytes;
    },
    async acknowledgeContentOperation(request: ContentDeliveryAckV1): Promise<AckPayload> {
      return clientHeldAck(() => ({ type: CONTENT_ACK_FRAME_TYPE, request }), request.ackId);
    },
    async handoffContentOperation(ack: ContentDeliveryAckV1, poll: ContentPollRequestV1, signal?: AbortSignal): Promise<ContentHandoffResultV1> {
      const deadline = directDeadline();
      config.admissionCapabilityProvider?.assertMaintenanceDestination?.(config.relayUrl);
      try {
        if (config.admissionCapabilityProvider?.policyObservers?.()) throw new RelayOperationError('content_handoff_local_preparation_unsupported');
        const started = performance.now();
        const request = createContentHandoffRequestV1(ack, poll);
        const frame = { type: CONTENT_HANDOFF_FRAME_TYPE, request, admission: admissionFor(config.relayUrl, 'mailbox-fetch', poll) };
        const elapsedMs = performance.now() - started;
        try { config.contentHandoffPreparationDiagnostic?.({ elapsedMs, limitMs: CONTENT_HANDOFF_LOCAL_PREPARATION_MS }); } catch {}
        if (elapsedMs > CONTENT_HANDOFF_LOCAL_PREPARATION_MS) throw new RelayOperationError('content_handoff_local_preparation_unsupported');
        return await exchange(config.relayUrl, () => JSON.stringify(frame), message => {
          if (message.type === MessageTypes.ACK) { expectedAck(message, ack.ackId, true); throw new Error('Unsupported content handoff'); }
          const payload = parseClientHeldResponsePayloadV1(message.payload, poll.pollId, 'content-handoff');
          if (payload.kind !== 'content-handoff' || payload.ackId !== ack.ackId) throw new Error('Content handoff ACK binding mismatch');
          if (payload.operationBytes) {
            const delivered = parseContentChannelOperationV2(payload.operationBytes);
            if (delivered.channelId !== poll.channelId || delivered.recipientRelationshipId !== poll.relationshipId) throw new Error('Content handoff successor binding mismatch');
          }
          return payload;
        }, deadline, undefined, signal);
      } catch (error) {
        signal?.throwIfAborted();
        // Only the independently signed old ACK is safely deduplicated after an
        // uncertain response. Never replay or downgrade successor readiness.
        await exchange(config.relayUrl, () => JSON.stringify({ type: CONTENT_ACK_FRAME_TYPE, request: ack }),
          message => expectedAck(message, ack.ackId, true), deadline, undefined, signal);
        return { requestId: poll.pollId, ackId: ack.ackId, acknowledged: true,
          status: error instanceof RelayOperationError && ['content_handoff_unsupported', 'content_handoff_local_preparation_unsupported'].includes(error.message) ? 'unsupported' : 'unconfirmed' };
      }
    },

    search(): Promise<SearchResultsPayload> { return Promise.reject(new Error('Legacy search is unavailable; use searchV2')); },
    sendConsent(): Promise<AckPayload> { return Promise.reject(new Error('Legacy consent is unavailable; use relationship mailboxes')); },
    sendChannelMessage(): void { throw new Error('Legacy channel messages are unavailable; use relationship mailboxes'); },
    isConnected(): boolean { return false; }, // v2 has no persistent account-authenticated session.

    on(newEvents: Partial<RelayClientEvents>): void {
      Object.assign(events, newEvents);
    },
  };
}

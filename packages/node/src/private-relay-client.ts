import { guardedDeposit } from './relationship-dispatch.js';
import type { EntryContactTicket, PrivateContact, PublicationEntryFanout } from './publication-entry-fanout.js';
import type { PublicationDispatchStep } from './experimental-publication-dispatch-plan.js';
import type { ExperimentalPublicationContactScope } from './experimental-publication-contact-scope.js';
import type { Socket } from 'node:net';
import { RelayOperationError } from './relay-response.js';
/** Short-lived personal-client transport through two authenticated relay hops. */

import { createHash, randomInt } from 'node:crypto';
import { normalizeAdmissionRelay } from '@resonance/core/admission-policy';
import { mailboxAcknowledgementBatches } from './mailbox-ack-batches.js';
import { parseAdmissionPolicyObservers, parseAdmissionPolicyHead } from '@resonance/core/admission-policy-freshness';
import { verifyAdmissionPolicy } from '@resonance/core/admission-policy';
import { sameAdmissionPolicyHead, admissionPolicyHead } from '@resonance/core/admission-policy-advance';
import { archivedAdmissionPolicyDigest, verifyAdmissionPolicyV3, admissionPolicyArchivePageDigest, decodeAdmissionPolicyArchivePage, type ArchivedAdmissionPolicy } from '@resonance/core/admission-policy-archive';
import { createAdmissionPolicyEvidenceRequest, parseAdmissionPolicyEvidenceReply, assembleAdmissionPolicyEvidence, assembleArchivedAdmissionPolicyTransfer,
  ADMISSION_POLICY_EVIDENCE_REPLY_TYPE, type AdmissionPolicyEvidenceRequest, type AdmissionPolicyEvidenceReply, type AdmissionPolicyProofStep,
  createAdmissionPolicyChunkRequest, parseAdmissionPolicyChunkReply, assembleAdmissionPolicyTransfer,
  ADMISSION_POLICY_CHUNK_REPLY_TYPE, type AdmissionPolicyChunkRequest, type AdmissionPolicyChunkReply } from '@resonance/core/admission-policy-transfer';
import { createAdmissionPolicyQuery, parseAdmissionPolicyQueryReply, ADMISSION_POLICY_QUERY_REPLY_TYPE,
  type AdmissionPolicyQuery } from '@resonance/core/admission-policy-query';
import WebSocket from 'ws';
import type { WalletPolicyObservation } from './wallet-policy-freshness.js';
import { PublicationOwnerRefusal, parseRelayAcknowledgement, parseRelayMailbox, relayAcknowledgementError, relayConnectionClosedError } from './relay-response.js';
import {
  isRelayDescriptorActiveV1,
  MAX_PRIVATE_FRAME_BYTES,
  MAX_PRIVATE_DISCOVERY_FRAME_BYTES,
  MessageTypes,
  SEARCH_RESPONSE_MESSAGE_TYPE,
  assertSecureRelayTransportEndpoint, relayTlsClientOptions,
  createAdmissionRequestBindingV2,
  createMailboxDepositFrame,
  createMailboxDepositRequest,
  createMailboxRequest,
  createMailboxRequestFrame,
  createPrivateRequestV1,
  createPrivateDiscoveryRequestV1,
  createPublicationOperationFrame,
  createRelayContactHintV1,
  createRelationshipMailboxDepositFrameV2,
  createRelationshipMailboxDepositV2,
  createRelationshipMailboxRequestFrameV2,
  createRelationshipMailboxRequestV2,
  createSearchRequestFrameV2,
  createSearchRequestV2,
  decodeUTF8,
  decryptMatchNotice,
  decryptRelationshipMessage,
  diagnosticOperationKind,
  encodeUTF8,
  semanticCosts,
  isRelayTransportKeyActiveV1,
  offlineDiscoveryAdmissionBindingV1,
  openPrivateResponseV1,
  parseMessage,
  parsePrivateResponseV1,
  selectPrivateRouteV1,
  serializePrivateDiscoveryRequestV1,
  serializeMailboxDepositFrame,
  serializeMailboxRequestFrame,
  serializePrivateRequestLayerV1,
  serializePublicationOperationFrame,
  serializeRelationshipMailboxDepositFrameV2,
  serializeRelationshipMailboxRequestFrameV2,
  serializeSearchRequestFrameV2,
  verifyAdmissionCapabilityV2,
  verifyMessage,
  verifyPrivateDiscoveryResponseV1,
  verifySearchResponsePayloadV2,
  type AckPayload,
  type AdmissionCapabilityV2,
  type DiagnosticEncryptionMeasurement,
  type EncryptedMailboxEnvelope,
  type MatchNoticePayload,
  type Message,
  type PublicationKeyMaterial,
  type PublicationMailboxRecipient,
  type PublicationOperation,
  type PublicationRecord,
  type RelayAdmissionActionV2,
  type RelationshipKeyMaterial,
  type RelationshipMessageV2,
  type SearchResponsePayloadV2,
} from '@resonance/core';
import {
  CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
  CONTENT_ACK_FRAME_TYPE,
  CONTENT_HANDOFF_FRAME_TYPE, createContentHandoffRequestV1, CONTENT_HANDOFF_TRANSPORT_MARGIN_MS, CONTENT_HANDOFF_LOCAL_PREPARATION_MS,
  CONTENT_POLL_FRAME_TYPE,
  CONTENT_SEND_FRAME_TYPE,
  verifyLeasedWriteObservationV1,
  LEASED_INDEX_LOOKUP_FRAME_TYPE,
  LEASED_INDEX_OPERATION_FRAME_TYPE,
  LEASED_INDEX_SEARCH_FRAME_TYPE,
  OFFLINE_ACK_FRAME_TYPE,
  OFFLINE_ACK_FETCH_FRAME_TYPE,
  OFFLINE_DEPOSIT_FRAME_TYPE,
  OFFLINE_FETCH_FRAME_TYPE,
  parseClientHeldResponsePayloadV1,
  parseContentChannelOperationV2,
  parseLeasedIndexOperationV1,
  parseOfflineDiscoveryAckV1,
  parseOfflineDiscoveryDepositV1,
  type ContentDeliveryAckV1,
  type ContentHandoffResultV1,
  type ContentPollRequestV1,
  type LeasedIndexLookupRequestV1,
  type LeasedIndexSearchRequestV1,
  type OfflineAckFetchRequestV1,
  type OfflineFetchRequestV1,
  type OfflineDiscoveryReplicaReceiptV1,
} from '@resonance/core';
import { discoverRelayContactV1 } from './relay-discovery-client.js';
import { ClientSocketDiagnostics } from './client-held-diagnostic-socket.js';
import { verifyPrivateDestinationAddressV1 } from './private-destination-dns.js';
import { createPrivateTrafficScheduler } from './private-traffic-scheduler.js';
import { createPrivateOperation, PrivateOperationError, PRIVATE_OPERATION_DEADLINE_MS, type PrivateOperation } from './private-operation.js';
import type {
  MailboxFetchResult, ClientHeldRelayClient, RelayClientConfig, RelayClientEvents,
  RelationshipMailboxFetchResult, OfflineDepositNetworkResult, OfflineSyncNetworkResult,
  OfflineAckFetchNetworkResult,
} from './relay-client.js';
import type { OfflineRequestAdmissionReservationV1 } from './offline-request-store.js';

interface PreparedPrivateRequest { raw: string; valid: () => void }
type PrivateRequestBuilder = () => string | PreparedPrivateRequest | Promise<string | PreparedPrivateRequest>;

type DiscoveredPrivateRoute = { entry: PrivateContact; destination: PrivateContact };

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

export function createPrivateRelayClient(config: RelayClientConfig): ClientHeldRelayClient {
  const destinations = [...new Set([config.relayUrl, ...(config.fallbackUrls ?? [])])];
  const entryUrls = [...new Set(config.privateEntryUrls ?? [])];
  if (entryUrls.length === 0 || destinations.some(url => entryUrls.includes(url))) {
    throw new Error('Private mode requires separate entry and destination relay URLs');
  }
  [...entryUrls, ...destinations].forEach(assertSecureRelayTransportEndpoint);
  const events: Partial<RelayClientEvents> = {};
  const scheduler = createPrivateTrafficScheduler(config.privateTraffic);
  const proofReservations = new WeakMap<PrivateOperation, (maximumBytes: number) => void>();
  const operations = new Set<PrivateOperation>();
  const contactOwner = {};
  // Capability status only, scoped to this exact destination client and DID.
  // Never contains a contact, response, digest or authorization.
  let ownerFetchExtension: { relayId: string; state: 'probing' | 'enabled' | 'legacy' } | undefined;
  const entryTickets = new WeakMap<PrivateOperation, EntryContactTicket>();
  function prepareFanout(operation: PrivateOperation, fanout: PublicationEntryFanout | undefined, binding: string): void {
    if (!fanout || destinations.length !== 1 || !config.privateDestinationRelayId || !config.identity
      || proofReservations.has(operation) || contactScopes.has(operation) || dispatchSteps.has(operation)) return;
    const entry = entryUrls[randomInt(entryUrls.length)];
    const ticket = fanout.register(config.identity.did, binding, config.relayUrl, config.privateDestinationRelayId, entry, operation.signal);
    if (ticket) entryTickets.set(operation, ticket);
  }
  const dispatchSteps = new WeakMap<PrivateOperation, PublicationDispatchStep>();
  const contactScopes = new WeakMap<PrivateOperation, ExperimentalPublicationContactScope>();
  const operationRoutes = new WeakMap<PrivateOperation, Map<string, DiscoveredPrivateRoute>>();
  const operationDiagnostics = new WeakMap<PrivateOperation, Set<ClientSocketDiagnostics>>();
  const evidenceDiagnostics = new WeakMap<Uint8Array, Message[]>();
  function acceptEvidence(bytes: Uint8Array): void {
    for (const reply of evidenceDiagnostics.get(bytes) ?? []) responseDiagnostics.get(reply)?.terminal('accepted');
    evidenceDiagnostics.delete(bytes);
  }
  const responseDiagnostics = new WeakMap<Message, ClientSocketDiagnostics>();
  function validated<T>(message: Message, work: () => T, outcome: (value: T) => 'accepted' | 'rejected' | 'unknown' = () => 'accepted'): T {
    try { const result = work(); responseDiagnostics.get(message)?.terminal(outcome(result)); return result; }
    // A locally invalid response cannot prove that the remote operation had no effect.
    catch (error) { responseDiagnostics.get(message)?.terminal('unknown'); throw error; }
  }
  function clientHeldOutcome(payload: ReturnType<typeof parseClientHeldResponsePayloadV1>): 'accepted' | 'rejected' | 'unknown' {
    if (payload.kind !== 'offline-deposit') return 'accepted';
    if (['stored', 'duplicate'].includes(payload.status)) return 'accepted';
    return ['conflicting_request', 'drain_required', 'stale_index', 'withdrawn', 'expired', 'invalid', 'invalid_link',
      'admission_rejected', 'admission_required', 'verification_unavailable', 'request_limit', 'byte_limit'].includes(payload.status)
      ? 'rejected' : 'unknown';
  }
  let closed = false;

  async function runOperation<T>(
    work: (operation: PrivateOperation) => Promise<T>,
    { contactScope, signal, dispatchStep, checkRequestLifetime }: { contactScope?: ExperimentalPublicationContactScope; signal?: AbortSignal; dispatchStep?: PublicationDispatchStep; checkRequestLifetime?: () => void } = {},
  ): Promise<T> {
    signal?.throwIfAborted();
    if (closed) throw new PrivateOperationError('PRIVATE_OPERATION_CANCELLED', 'not-sent', new Error('Private client disconnected'));
    contactScope?.check();
    if (contactScope && destinations.length !== 1) throw new Error('Publication contacts require one exact destination per client');
    const destinationSignal = contactScope?.destinationSignal(contactOwner, config.relayUrl);
    const operation = createPrivateOperation(checkRequestLifetime);
    if (dispatchStep) dispatchSteps.set(operation, dispatchStep);
    const cancelScope = () => operation.cancel(contactScope!.signal.reason);
    const cancelDestination = () => operation.cancel(destinationSignal!.reason);
    destinationSignal?.addEventListener('abort', cancelDestination, { once: true });
    if (contactScope) { contactScopes.set(operation, contactScope); contactScope.signal.addEventListener('abort', cancelScope, { once: true }); }
    const cancelled = () => operation.cancel(signal?.reason instanceof Error ? signal.reason : new Error('Content handoff cancelled'));
    signal?.addEventListener('abort', cancelled, { once: true });
    operations.add(operation);
    operationRoutes.set(operation, new Map());
    const diagnostics = new Set<ClientSocketDiagnostics>();
    operationDiagnostics.set(operation, diagnostics);
    try {
      const value = await work(operation);
      contactScope?.check();
      for (const [destination, route] of operationRoutes.get(operation) ?? []) {
        contactScope?.put(contactOwner, destination, route.entry.candidate.endpoint, route);
      }
      for (const diagnostic of diagnostics) diagnostic.terminal('unknown');
      dispatchStep?.complete(value);
      return value;
    } catch (error) {
      dispatchStep?.fail();
      const failure = operation.failure(error instanceof Error ? error : new Error(String(error)));
      contactScope?.fail(contactOwner, config.relayUrl, failure);
      const outcome = 'unknown';
      for (const diagnostic of diagnostics) diagnostic.terminal(outcome);
      throw failure;
    }
    finally {
      signal?.removeEventListener('abort', cancelled);
      destinationSignal?.removeEventListener('abort', cancelDestination);
      contactScope?.signal.removeEventListener('abort', cancelScope);
      contactScopes.delete(operation);
      dispatchSteps.delete(operation);
      entryTickets.get(operation)?.release();
      entryTickets.delete(operation);
      operation.dispose();
      operations.delete(operation);
      operationRoutes.delete(operation);
      operationDiagnostics.delete(operation);
      proofReservations.delete(operation);
    }
  }

  function ownerFetchLifetime(request: Pick<OfflineFetchRequestV1, 'createdAt' | 'expiresAt'>, fanout?: PublicationEntryFanout) {
    const lifetime = { createdAt: request.createdAt, expiresAt: request.expiresAt };
    const checkRequestLifetime = () => checkContentLifetime(lifetime);
    // Without a cohort the ordinary operation owns expiry classification and cleanup.
    if (fanout) checkRequestLifetime();
    const signal = fanout ? AbortSignal.timeout(Math.max(0, Math.min(PRIVATE_OPERATION_DEADLINE_MS, lifetime.expiresAt - Date.now()))) : undefined;
    return { checkRequestLifetime, signal };
  }

  function checkContentLifetime(request: { createdAt: number; expiresAt: number }): void {
    const now = Date.now();
    if (now < request.createdAt || now >= request.expiresAt) throw new RelayOperationError('expired');
  }

  async function admittedRequest(url: string, action: RelayAdmissionActionV2, request: unknown,
    serialize: (capability: AdmissionCapabilityV2 | undefined) => string, operation: PrivateOperation, signal: AbortSignal, requestValid = () => {},
    retained?: AdmissionCapabilityV2, requireLocalPreparation = false): Promise<PreparedPrivateRequest> {
    const started = requireLocalPreparation ? performance.now() : 0;
    const provider = config.admissionCapabilityProvider;
    const context = provider?.policyObservers?.();
    if (requireLocalPreparation && context) throw new RelayOperationError('content_handoff_local_preparation_unsupported');
    let policyObservation: WalletPolicyObservation | undefined;
    let observationDeadline = Infinity;
    if (context) {
      let query: AdmissionPolicyQuery | undefined;
      const reply = await sendTo(url, () => {
        query = provider?.preparePolicyObservation?.() ?? createAdmissionPolicyQuery(context);
        observationDeadline = performance.now() + query.request.expiresAt - query.request.issuedAt;
        return JSON.stringify(query);
      }, operation, signal, undefined, false);
      operation.check(signal);
      if (!query || reply.type !== ADMISSION_POLICY_QUERY_REPLY_TYPE) throw new Error('Private relay did not return a policy observation');
      policyObservation = { query, reply: validated(reply, () => parseAdmissionPolicyQueryReply(reply.payload, query!, context, Date.now())) };
    }
    const capabilityContext = { relayUrl: url, action, requestBinding: createAdmissionRequestBindingV2(action, request),
      ...(policyObservation ? { policyObservation } : {}) };
    const valid = () => {
      operation.check(signal);
      const route = operationRoutes.get(operation)?.get(url);
      if (route) assertRouteCurrent(route);
      if (policyObservation && (performance.now() >= observationDeadline || Date.now() < policyObservation.query.request.issuedAt
        || Date.now() >= policyObservation.query.request.expiresAt)) throw new Error('Policy observation expired before transmission');
      provider?.assertCurrent?.(capabilityContext);
      requestValid();
    };
    valid();
    const capability = retained ?? provider?.(capabilityContext);
    valid();
    const raw = serialize(capability);
    if (requireLocalPreparation) {
      const elapsedMs = performance.now() - started;
      try { config.contentHandoffPreparationDiagnostic?.({ elapsedMs, limitMs: CONTENT_HANDOFF_LOCAL_PREPARATION_MS }); } catch {}
      if (elapsedMs > CONTENT_HANDOFF_LOCAL_PREPARATION_MS) throw new RelayOperationError('content_handoff_local_preparation_unsupported');
    }
    return { raw, valid };
  }

  function maintenanceRequest(url: string, raw: string): PreparedPrivateRequest {
    const valid = () => config.admissionCapabilityProvider?.assertMaintenanceDestination?.(url);
    valid(); return { raw, valid };
  }

  async function discoverEntry(endpoint: string, signal: AbortSignal, checkRequestLifetime?: () => void): Promise<PrivateContact> {
    signal.throwIfAborted();
    let remoteAddress = '';
    const contact = await discoverRelayContactV1(createRelayContactHintV1('configured', endpoint), {
      onTransportSocket: socket => { remoteAddress = socket.remoteAddress ?? ''; },
      checkRequestLifetime, signal,
    });
    if (!contact.transportKey || !isRelayTransportKeyActiveV1(contact.transportKey, Date.now())
      || contact.transportKey.relayId !== contact.responder.relayId) {
      throw new Error('Entry relay did not provide an active signed transport key');
    }
    return { candidate: { descriptor: contact.responder, endpoint, remoteAddress },
      key: contact.transportKey, entryChallenge: { createdAt: contact.response.createdAt, expiresAt: contact.response.expiresAt } };
  }

  function assertEntrySocketAddress(socket: WebSocket, entry: PrivateContact): string {
    const actual = (socket as WebSocket & { _socket?: Socket })._socket?.remoteAddress;
    const normalize = (address: string) => address.replace(/^::ffff:/i, '').toLowerCase();
    if (!actual || normalize(actual) !== normalize(entry.candidate.remoteAddress)) throw new Error('Connected entry address changed');
    return actual;
  }

  function assertEntryChallengeCurrent(entry: PrivateContact): void {
    const now = Date.now();
    if (!entry.entryChallenge || now < entry.entryChallenge.createdAt || now >= entry.entryChallenge.expiresAt
      || !isRelayDescriptorActiveV1(entry.candidate.descriptor, now) || !isRelayTransportKeyActiveV1(entry.key, now)) {
      throw new Error('Fresh entry contact expired before private discovery');
    }
  }

  async function discoverDestination(entry: PrivateContact, endpoint: string, signal: AbortSignal, sharedEntry = false, checkRequestLifetime?: () => void): Promise<PrivateContact> {
    signal.throwIfAborted();
    const request = createPrivateDiscoveryRequestV1(endpoint);
    const requestRaw = serializePrivateDiscoveryRequestV1(request);
    return new Promise((resolve, reject) => {
      checkRequestLifetime?.();
      const socket = new WebSocket(entry.candidate.endpoint, { ...relayTlsClientOptions,
        handshakeTimeout: 8_000, maxPayload: MAX_PRIVATE_DISCOVERY_FRAME_BYTES,
        followRedirects: false, perMessageDeflate: false,
      });
      const diagnostics = new ClientSocketDiagnostics(socket, 'indirect-discovery', 'discovery', request.requestId, endpoint);
      let settled = false;
      let receivedResponse = false;
      let sent = false;
      const timer = setTimeout(() => finish(new Error('Indirect destination discovery timed out')), 8_000);
      function finish(error?: Error, result?: PrivateContact): void {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        diagnostics.terminal(result ? 'accepted' : sent ? 'unknown' : signal.aborted ? 'cancelled' : 'error');
        signal.removeEventListener('abort', onAbort);
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
        if (error) reject(error); else resolve(result!);
      }
      function onAbort(): void {
        finish(signal.reason);
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
      }
      signal.addEventListener('abort', onAbort, { once: true });
      socket.on('open', () => {
        if (settled || signal.aborted) return;
        try {
          checkRequestLifetime?.();
          if (sharedEntry) {
            assertEntryChallengeCurrent(entry);
            assertEntrySocketAddress(socket, entry);
          }
          diagnostics.sent(requestRaw);
          sent = true;
          socket.send(requestRaw);
        }
        catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
      });
      socket.on('message', (data, binary) => {
        diagnostics.received(binary ? new Uint8Array(data as Buffer) : data.toString('utf8'));
        if (settled || signal.aborted) return;
        if (binary) { finish(new Error('Private discovery response must be JSON text')); return; }
        if (receivedResponse) { finish(new Error('Entry sent multiple discovery responses')); return; }
        receivedResponse = true;
        try {
          const verified = verifyPrivateDiscoveryResponseV1(
            data.toString('utf8'), request, entry.candidate.descriptor.relayId,
          );
          finish(undefined, {
            candidate: {
              descriptor: verified.descriptor,
              endpoint,
              remoteAddress: verified.destinationRemoteAddress,
            },
            key: verified.transportKey,
          });
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
      });
      socket.on('error', error => finish(error));
      socket.on('close', (code, reason) => {
        if (!settled && !receivedResponse) {
          finish(relayConnectionClosedError('Indirect destination discovery closed', code, reason));
        }
      });
    });
  }

  function assertRouteCurrent({ entry, destination }: DiscoveredPrivateRoute) {
    if (config.privateDestinationRelayId !== undefined && config.privateDestinationRelayId !== destination.candidate.descriptor.relayId) {
      throw new Error('Selected relay identity changed at the configured destination');
    }
    selectPrivateRouteV1([entry.candidate, destination.candidate]);
    if (!isRelayTransportKeyActiveV1(entry.key, Date.now()) || !isRelayTransportKeyActiveV1(destination.key, Date.now())) {
      throw new Error('Private route transport key expired');
    }
  }

  async function discoverRoute(destinationUrl: string, operation: PrivateOperation, signal: AbortSignal): Promise<DiscoveredPrivateRoute> {
    operation.check(signal);
    // The nested policy query and its admitted request share the route already
    // selected for this operation. No descriptor, connection or authorization
    // is reused by another operation by default. The explicit experimental
    // publication scope retains public contacts only; every RPC still draws its entry.
    const scope = contactScopes.get(operation);
    scope?.check();
    const cached = operationRoutes.get(operation)?.get(destinationUrl);
    if (cached) { assertRouteCurrent(cached); return cached; }
    let lastError: unknown;
    const step = dispatchSteps.get(operation);
    const ticket = entryTickets.get(operation);
    const start = step ? entryUrls.indexOf(step.entry) : ticket ? entryUrls.indexOf(ticket.endpoint) : randomInt(entryUrls.length);
    if (start < 0) throw new Error('Publication entry roster changed');
    for (let offset = 0; offset < entryUrls.length; offset++) {
      operation.check(signal);
      const entryUrl = entryUrls[(start + offset) % entryUrls.length];
      try {
        const retained = scope?.get<DiscoveredPrivateRoute>(contactOwner, destinationUrl, entryUrl);
        if (retained) {
          assertRouteCurrent(retained);
          operationRoutes.get(operation)!.set(destinationUrl, retained);
          return retained;
        }
        proofReservations.get(operation)?.(MAX_PRIVATE_DISCOVERY_FRAME_BYTES);
        step?.contact('entry', entryUrl, destinationUrl);
        // Shared members signed the same request. The challenge outlives a cancelled
        // individual member, but may never outlive their common signed interval.
        const probe = (endpoint: string, groupSignal: AbortSignal) => discoverEntry(endpoint, groupSignal, operation.checkRequestLifetime);
        const entry = ticket && offset === 0 ? await ticket.read(probe, signal) : await probe(entryUrl, signal);
        operation.check(signal);
        const sharedEntry = Boolean(ticket && offset === 0);
        if (sharedEntry) assertEntryChallengeCurrent(entry);
        proofReservations.get(operation)?.(MAX_PRIVATE_DISCOVERY_FRAME_BYTES);
        step?.contact('indirect', entryUrl, destinationUrl);
        const destination = await discoverDestination(entry, destinationUrl, signal, sharedEntry, operation.checkRequestLifetime);
        operation.check(signal);
        // Independently resolve DNS without opening a destination relay socket.
        // DNS integrity and operator diversity remain separate trust questions.
        await verifyPrivateDestinationAddressV1(
          destinationUrl, destination.candidate.remoteAddress,
          entry.candidate.remoteAddress, undefined, signal,
        );
        operation.check(signal);
        const route = { entry, destination }; assertRouteCurrent(route);
        operationRoutes.get(operation)!.set(destinationUrl, route);
        return route;
      } catch (error) { if (scope || step) throw error; lastError = error; }
    }
    throw lastError instanceof Error ? lastError : new Error('No independent two-relay route is available');
  }

  async function sendTo(destinationUrl: string, makeRaw: PrivateRequestBuilder, operation: PrivateOperation, signal: AbortSignal, valid = () => {}, accountDelivery = true, beforeSend?: () => void): Promise<Message> {
    valid();
    const { entry, destination } = await discoverRoute(destinationUrl, operation, signal);
    proofReservations.get(operation)?.(MAX_PRIVATE_FRAME_BYTES);
    operation.check(signal);
    valid();
    const prepared = await makeRaw();
    const check = () => { contactScopes.get(operation)?.destinationSignal(contactOwner, destinationUrl); valid(); assertRouteCurrent({ entry, destination }); if (typeof prepared !== 'string') prepared.valid(); };
    check();
    dispatchSteps.get(operation)?.data(typeof prepared === 'string' ? prepared : prepared.raw, entry.candidate.endpoint, destinationUrl);
    const plaintext = decodeUTF8(typeof prepared === 'string' ? prepared : prepared.raw);
    const innerCosts = semanticCosts({ raw: encodeUTF8(plaintext), direction: 'client_to_relay', plaintextBytes: plaintext.byteLength });
    operation.check(signal);
    const encryption: DiagnosticEncryptionMeasurement[] = [];
    const exchange = await createPrivateRequestV1(
      plaintext, entry.key, destination.key, Date.now(), value => { encryption.push(value); },
    );
    operation.check(signal);
    const requestRaw = serializePrivateRequestLayerV1(exchange.request);
    operation.check(signal);
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(entry.candidate.endpoint, { ...relayTlsClientOptions,
        handshakeTimeout: 10_000, maxPayload: MAX_PRIVATE_FRAME_BYTES,
        followRedirects: false, perMessageDeflate: false,
      });
      const diagnostics = new ClientSocketDiagnostics(
        socket,
        'private-entry-request',
        diagnosticOperationKind(encodeUTF8(plaintext)),
        exchange.request.requestId,
        destination.candidate.descriptor.relayId,
      );
      operationDiagnostics.get(operation)?.add(diagnostics);
      let settled = false;
      let receivedResponse = false;
      let sent = false;
      function finish(error?: Error, response?: Message): void {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
        if (error) {
          diagnostics.terminal(sent ? 'unknown' : signal.aborted ? 'cancelled' : 'error');
          reject(operation.transportError(error));
        } else {
          responseDiagnostics.set(response!, diagnostics);
          resolve(response!);
        }
      }
      function onAbort(): void {
        finish(signal.reason);
        if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
      }
      signal.addEventListener('abort', onAbort, { once: true });
      socket.on('open', () => {
        void (async () => {
        if (settled) return;
        try {
          operation.check(signal);
          check();
          if (contactScopes.has(operation) || entryTickets.has(operation)) {
            if (entryTickets.has(operation)) assertEntryChallengeCurrent(entry);
            const actual = assertEntrySocketAddress(socket, entry);
            await verifyPrivateDestinationAddressV1(destinationUrl, destination.candidate.remoteAddress, actual, undefined, signal);
            operation.check(signal); check();
            if (entryTickets.has(operation)) assertEntryChallengeCurrent(entry);
            if (settled) return;
          }
          beforeSend?.();
          diagnostics.sent(requestRaw, plaintext.byteLength, encryption, innerCosts);
          // Once handed to the socket, failure cannot prove non-delivery.
          sent = true;
          if (accountDelivery) operation.markSent();
          dispatchSteps.get(operation)?.submitted();
          socket.send(requestRaw);
        } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
        })();
      });
      socket.on('message', (data, binary) => {
        diagnostics.received(binary ? new Uint8Array(data as Buffer) : data.toString('utf8'));
        if (settled || signal.aborted) return;
        if (binary) { finish(new Error('Private response must be JSON text')); return; }
        if (receivedResponse) { finish(new Error('Private relay sent multiple responses')); return; }
        receivedResponse = true;
        void (async () => {
          const raw = data.toString('utf8');
          const encrypted = parsePrivateResponseV1(raw);
          const plaintext = await openPrivateResponseV1(
            encrypted, exchange.responsePrivateKey, exchange.request.requestId,
            destination.candidate.descriptor.relayId,
          );
          operation.check(signal);
          const message = parseMessage(encodeUTF8(plaintext));
          if (!verifyMessage(message) || message.from !== destination.candidate.descriptor.relayId) {
            throw new Error('Private destination response has an invalid signature');
          }
          diagnostics.inner(semanticCosts({ raw: encodeUTF8(plaintext), direction: 'relay_to_client', plaintextBytes: plaintext.byteLength }), 'received');
          const responseEnvelope = semanticCosts({ raw, direction: 'relay_to_client', plaintextBytes: plaintext.byteLength });
          diagnostics.inner({
            ...semanticCosts({ raw: new Uint8Array(), direction: 'local_only' }),
            hpkeFramingBytes: responseEnvelope.hpkeFramingBytes,
            paddingExpansionBytes: responseEnvelope.paddingExpansionBytes,
          }, 'received', 'private-envelope');
          operation.check(signal);
          finish(undefined, message);
        })().catch(error => finish(error instanceof Error ? error : new Error(String(error))));
      });
      socket.on('error', error => finish(error));
      socket.on('close', (code, reason) => {
        if (!settled && !receivedResponse) {
          finish(relayConnectionClosedError('Private route closed', code, reason));
        }
      });
    });
  }

  function firstReply(operation: PrivateOperation, makeRaw: (url: string, signal: AbortSignal) => ReturnType<PrivateRequestBuilder>, valid = () => {}, destinationValid: (url: string) => void = () => {}, beforeSend?: () => void): Promise<Message> {
    return scheduler.schedule(async signal => {
      let lastError: unknown;
      let unknownOutcome: PrivateOperationError | undefined;
      for (const url of destinations) {
        operation.check(signal);
        valid();
        try { return await sendTo(url, () => makeRaw(url, signal), operation, signal, () => { valid(); destinationValid(url); }, true, beforeSend); }
        catch (error) {
          const scope = contactScopes.get(operation);
          if (scope) throw error;
          lastError = error;
          if (error instanceof PrivateOperationError && error.outcome === 'unknown') unknownOutcome = error;
        }
      }
      if (unknownOutcome) throw unknownOutcome;
      throw lastError instanceof Error ? lastError : new Error('No private destination answered');
    }, operation.signal);
  }

  function singleReply(
    operation: PrivateOperation,
    url: string,
    makeRaw: (url: string, signal: AbortSignal) => ReturnType<PrivateRequestBuilder>,
  ): Promise<Message> {
    return scheduler.schedule(async signal => {
      operation.check(signal);
      const reply = await sendTo(url, () => makeRaw(url, signal), operation, signal);
      operation.check(signal);
      return reply;
    }, operation.signal);
  }

  function expectedAck(message: Message, ref: string): AckPayload {
    return validated(message, () => {
    if (message.type !== MessageTypes.ACK) throw new Error('Unexpected private relay response');
    const ack = parseRelayAcknowledgement(message.payload);
    if (ack.ref !== ref) throw new Error('Private relay ACK does not match request');
    if (ack.status !== 'ok') { responseDiagnostics.get(message)?.terminal('rejected'); throw relayAcknowledgementError(ack, 'Private relay rejected request'); }
    return ack;
    });
  }

  function expectedMailbox(message: Message, requestId: string, mailboxId: string, finalize = true): EncryptedMailboxEnvelope[] {
    const parse = () => parseRelayMailbox(message, requestId, mailboxId);
    return finalize ? validated(message, parse) : parse();
  }

  async function clientHeldResponse(
    operation: PrivateOperation,
    requestId: string,
    kind: Parameters<typeof parseClientHeldResponsePayloadV1>[2],
    makeRaw: (url: string, signal: AbortSignal) => ReturnType<PrivateRequestBuilder>,
    validate?: (payload: ReturnType<typeof parseClientHeldResponsePayloadV1>) => void,
  ) {
    const reply = await firstReply(operation, makeRaw);
    if (reply.type === MessageTypes.ACK) {
      const ack = parseRelayAcknowledgement(reply.payload);
      if (ack.ref === requestId && ack.status !== 'ok') responseDiagnostics.get(reply)?.terminal('rejected');
      throw relayAcknowledgementError(ack, 'Private client-held request rejected');
    }
    return validated(reply, () => {
      const payload = parseClientHeldResponsePayloadV1(reply.payload, requestId, kind);
      validate?.(payload);
      return payload;
    }, clientHeldOutcome);
  }

  // Bound asynchronous signature/page verification by the SAME private operation.
  async function evidenceWait<T>(operation: PrivateOperation, work: () => Promise<T>): Promise<T> {
    operation.check(); let abort!: () => void;
    const cancelled = new Promise<never>((_, reject) => { abort = () => reject(operation.signal.reason); operation.signal.addEventListener('abort', abort, { once: true }); });
    try { const value = await Promise.race([Promise.resolve().then(work), cancelled]); operation.check(); return value; }
    finally { operation.signal.removeEventListener('abort', abort); }
  }
  function proofTransport(operation: PrivateOperation) {
    let requests = 0, reservedBytes = 0;
    const reserve = (maximumBytes: number) => {
      operation.check();
      // Reserve wire response capacity before discovery/forward sockets, retaining charges on failure.
      if (++requests > 32 || (reservedBytes += maximumBytes) > 32 * MAX_PRIVATE_FRAME_BYTES) { operation.cancel(new Error('Policy proof transfer budget exhausted'), 'PRIVATE_OPERATION_FAILED'); operation.check(); }
    };
    proofReservations.set(operation, reserve);
    const exchange = (request: unknown) => firstReply(operation, () => JSON.stringify(request));
    return {
      async advance(context: ReturnType<typeof parseAdmissionPolicyObservers>, previous: Parameters<typeof createAdmissionPolicyChunkRequest>[1]) {
        const chunks: AdmissionPolicyChunkReply[] = []; const replies: Message[] = [];
        let request = createAdmissionPolicyChunkRequest(context, previous);
        do {
          const reply = await exchange(request); operation.check();
          if (reply.type !== ADMISSION_POLICY_CHUNK_REPLY_TYPE) throw new Error('Private relay did not return a policy chunk');
          const part = parseAdmissionPolicyChunkReply(reply.payload, request, context); chunks.push(part); replies.push(reply);
          request = createAdmissionPolicyChunkRequest(context, previous, part.artifact, chunks.length < part.count ? chunks.length : 0);
        } while (chunks.length < chunks[0].count);
        const result = await evidenceWait(operation, () => assembleArchivedAdmissionPolicyTransfer(chunks, context, previous));
        for (const reply of replies) responseDiagnostics.get(reply)?.terminal('accepted');
        return result;
      },
      async evidence(context: ReturnType<typeof parseAdmissionPolicyObservers>, initial: AdmissionPolicyEvidenceRequest) {
        const chunks: AdmissionPolicyEvidenceReply[] = []; const replies: Message[] = []; let request = initial;
        do {
          const reply = await exchange(request); operation.check();
          if (reply.type !== ADMISSION_POLICY_EVIDENCE_REPLY_TYPE) throw new Error('Private relay did not return policy evidence');
          const part = parseAdmissionPolicyEvidenceReply(reply.payload, request, context); chunks.push(part); replies.push(reply); request = { ...initial, index: chunks.length };
        } while (chunks.length < chunks[0].count);
        operation.check(); const result = assembleAdmissionPolicyEvidence(chunks, initial, context);
        evidenceDiagnostics.set(result, replies);
        return result;
      },
    };
  }
  function cancellableProof<T>(signal: AbortSignal | undefined, work: (operation: PrivateOperation) => Promise<T>) {
    signal?.throwIfAborted();
    return runOperation(async operation => {
      const abort = () => operation.cancel(new Error('Policy proof transfer cancelled'));
      signal?.addEventListener('abort', abort, { once: true });
      try { signal?.throwIfAborted(); return await work(operation); }
      finally { signal?.removeEventListener('abort', abort); }
    });
  }

  async function depositOffline(
    depositBytes: string,
    reservation?: OfflineRequestAdmissionReservationV1,
    valid = () => {},
    fanout?: PublicationEntryFanout,
  ): Promise<OfflineDepositNetworkResult> {
    const lifetime = fanout ? ownerFetchLifetime(parseOfflineDiscoveryDepositV1(depositBytes), fanout) : {};
    return runOperation(async operation => {
      const deposit = parseOfflineDiscoveryDepositV1(depositBytes);
      if (reservation) validateOfflineReservation(depositBytes, deposit, reservation, config.relayUrl);
      prepareFanout(operation, fanout, depositBytes);
      let payload;
      if (reservation) {
        const reply = await singleReply(operation, config.relayUrl, (url, signal) => admittedRequest(
          url, 'mailbox-deposit', deposit, admission => JSON.stringify({
            type: OFFLINE_DEPOSIT_FRAME_TYPE, depositBytes, admission,
          }), operation, signal, valid, reservation.admission,
        ));
        if (reply.from !== reservation.relayId) throw new Error('Relay identity does not match offline reservation');
        if (reply.type === MessageTypes.ACK) {
          const ack = parseRelayAcknowledgement(reply.payload);
          if (ack.ref === deposit.requestId && ack.status !== 'ok') responseDiagnostics.get(reply)?.terminal('rejected');
          throw relayAcknowledgementError(ack, 'Private client-held request rejected');
        }
        payload = validated(reply, () => parseClientHeldResponsePayloadV1(reply.payload, deposit.requestId, 'offline-deposit'), clientHeldOutcome);
      } else {
        payload = await clientHeldResponse(operation, deposit.requestId, 'offline-deposit',
          (url, signal) => admittedRequest(url, 'mailbox-deposit', deposit, admission => JSON.stringify({
            type: OFFLINE_DEPOSIT_FRAME_TYPE, depositBytes, admission,
          }), operation, signal));
      }
      if (payload.kind !== 'offline-deposit') throw new Error('Invalid private offline deposit response');
      operation.check();
      return {
        status: payload.status,
        ...(payload.receipt ? { receipt: payload.receipt as OfflineDiscoveryReplicaReceiptV1 } : {}),
      };
    }, lifetime);
  }

  async function submitLeased(operationBytes: string, contactScope?: ExperimentalPublicationContactScope, expectedRelayId?: string, fanout?: PublicationEntryFanout) {
    const dispatchStep = contactScope?.dispatchPlan?.begin('submit', config.relayUrl, entryUrls, parseLeasedIndexOperationV1(operationBytes).publicationId);
    let relayId = '';
    const ack = await runOperation(async operation => {
      const leased = parseLeasedIndexOperationV1(operationBytes);
      contactScope?.check(leased.publicationId);
      prepareFanout(operation, fanout, operationBytes);
      const reply = await firstReply(operation, (url, signal) => admittedRequest(
        url, 'publication-write', leased,
        admission => JSON.stringify({
          type: LEASED_INDEX_OPERATION_FRAME_TYPE, operationBytes, admission,
        }), operation, signal,
      ));
      operation.check();
      relayId = reply.from;
      if (expectedRelayId !== undefined && relayId !== expectedRelayId) throw new Error('Write observation relay identity changed');
      if (!contactScope && destinations.length === 1 && reply.type === MessageTypes.ACK) {
        const refusal = parseRelayAcknowledgement(reply.payload);
        if (refusal.ref === leased.publicationId && refusal.status === 'error' && refusal.message === 'owner_limited') {
          return validated(reply, () => refusal, () => 'rejected');
        }
      }
      return expectedAck(reply, leased.publicationId);
    }, { contactScope, dispatchStep });
    if (ack.status === 'error') throw new PublicationOwnerRefusal(ack.ref, relayId);
    return { ack, relayId };
  }

  return {
    async discoverPrivateDestinationId(endpoint, signal) {
      if (!destinations.includes(endpoint)) throw new Error('Unconfigured private destination');
      return runOperation(async operation => {
        const lifetime = signal ? AbortSignal.any([operation.signal, signal]) : operation.signal;
        return scheduler.schedule(async scheduled => {
          const route = await discoverRoute(endpoint, operation, scheduled);
          operation.check(scheduled);
          return route.destination.candidate.descriptor.relayId;
        }, lifetime);
      });
    },
    async fetchAdmissionPolicyGenesis(contextValue, options = {}) {
      const context = parseAdmissionPolicyObservers(contextValue);
      return cancellableProof(options.signal, async operation => {
        const bytes = await proofTransport(operation).evidence(context, createAdmissionPolicyEvidenceRequest(context, 'genesis', context.genesis));
        const policy = await evidenceWait(operation, () => verifyAdmissionPolicy(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes)), context.authority));
        if (!sameAdmissionPolicyHead(admissionPolicyHead(policy), context.genesis)) throw new Error('Private genesis differs from original pins');
        operation.check(); acceptEvidence(bytes); return policy;
      });
    },
    async fetchAdmissionPolicyProofStep(contextValue, cursorValue, options = {}) {
      const context = parseAdmissionPolicyObservers(contextValue), cursor = structuredClone(cursorValue), previous = parseAdmissionPolicyHead(cursor.head);
      return cancellableProof(options.signal, async operation => {
        const policy: ArchivedAdmissionPolicy = await evidenceWait<ArchivedAdmissionPolicy>(operation, () => cursor.policy.version === 3
          ? verifyAdmissionPolicyV3(cursor.policy, context.authority) : verifyAdmissionPolicy(cursor.policy, context.authority));
        if (previous.revision !== policy.revision || previous.digest !== archivedAdmissionPolicyDigest(policy)) throw new Error('Policy proof cursor differs from signed predecessor');
        const transport = proofTransport(operation), advance = await transport.advance(context, previous);
        const pages: AdmissionPolicyProofStep['pages'][number][] = [];
        if (advance.policy.version === 3) {
          const next = advance.policy.archive, prefix = policy.version === 3 ? policy.archive : { root: null, pageCount: 0, entryCount: 0, archiveBytes: 0 };
          const count = next.pageCount - prefix.pageCount;
          if (count < 0 || count > 2 || next.entryCount < prefix.entryCount || next.archiveBytes < prefix.archiveBytes) throw new Error('Policy proof append exceeds bounded step');
          let digest = next.root, entries = next.entryCount, totalBytes = next.archiveBytes;
          for (let index = next.pageCount - 1; index >= prefix.pageCount; index--) {
            if (!digest) throw new Error('Policy proof page chain incomplete');
            const bytes = await transport.evidence(context, createAdmissionPolicyEvidenceRequest(context, 'page', advance.commitment.next, digest));
            if (admissionPolicyArchivePageDigest(bytes) !== digest) throw new Error('Policy proof page digest differs');
            const page = await evidenceWait(operation, () => decodeAdmissionPolicyArchivePage(bytes));
            if (page.contextId !== next.contextId || page.index !== index || page.firstEntry + page.entries.length !== entries) throw new Error('Policy proof page ancestry differs');
            acceptEvidence(bytes);
            pages.unshift({ digest, bytes }); entries = page.firstEntry; totalBytes -= bytes.byteLength; digest = page.previous;
          }
          if (digest !== prefix.root || entries !== prefix.entryCount || totalBytes !== prefix.archiveBytes) throw new Error('Policy proof does not append to predecessor archive');
        } else if (policy.version === 3) throw new Error('Policy proof cannot downgrade archive');
        operation.check(); return { advance, pages };
      });
    },
    async fetchAdmissionPolicySuccessor(contextValue, previousValue) {
      const context = parseAdmissionPolicyObservers(contextValue), previous = parseAdmissionPolicyHead(previousValue);
      return runOperation(async operation => {
        const replies: Message[] = [];
        const fetchChunk = async (request: AdmissionPolicyChunkRequest) => {
          const message = await firstReply(operation, () => JSON.stringify(request));
          operation.check();
          if (message.type !== ADMISSION_POLICY_CHUNK_REPLY_TYPE) throw new Error('Private relay did not return a policy chunk');
          const result = parseAdmissionPolicyChunkReply(message.payload, request, context); replies.push(message); return result;
        };
        const first = await fetchChunk(createAdmissionPolicyChunkRequest(context, previous));
        const chunks: AdmissionPolicyChunkReply[] = [first]; let next = 1;
        // At most four chunk requests share the original operation deadline and
        // the ordinary private traffic scheduler. No nested operation budgets.
        const workers = await Promise.allSettled(Array.from({ length: Math.min(4, first.count - 1) }, async () => {
          try {
            while (next < first.count) {
              operation.check(); const index = next++;
              chunks[index] = await fetchChunk(createAdmissionPolicyChunkRequest(context, previous, first.artifact, index));
            }
          } catch (error) { operation.cancel(error instanceof Error ? error : new Error('Policy chunk transfer failed'), 'PRIVATE_OPERATION_FAILED'); throw error; }
        }));
        const failed = workers.find(result => result.status === 'rejected');
        if (failed?.status === 'rejected') throw failed.reason;
        operation.check(); const advance = await assembleAdmissionPolicyTransfer(chunks, context, previous);
        operation.check(); for (const reply of replies) responseDiagnostics.get(reply)?.terminal('accepted'); return advance;
      });
    },
    async queryAdmissionPolicy(contextValue) {
      const context = parseAdmissionPolicyObservers(contextValue);
      return runOperation(async operation => {
        let query: AdmissionPolicyQuery | undefined;
        const reply = await firstReply(operation, () => {
          // Discovery and queued waiting do not consume the short challenge window.
          query = createAdmissionPolicyQuery(context); return JSON.stringify(query);
        });
        operation.check();
        if (!query || reply.type !== ADMISSION_POLICY_QUERY_REPLY_TYPE) throw new Error('Private relay did not return a policy observation');
        const certificate = validated(reply, () => parseAdmissionPolicyQueryReply(reply.payload, query!, context, Date.now()));
        operation.check(); return { query, reply: certificate };
      });
    },
    async connect() {
      return runOperation(operation => scheduler.schedule(async signal => {
        let lastError: unknown;
        for (const destination of destinations) {
          operation.check(signal);
          try { await discoverRoute(destination, operation, signal); return; }
          catch (error) { lastError = error; }
        }
        throw lastError instanceof Error ? lastError : new Error('No private route is available');
      }, operation.signal));
    },
    disconnect() {
      closed = true;
      for (const operation of operations) operation.cancel(new Error('Private client disconnected'));
      scheduler.cancelAll();
      events.onDisconnect?.('Private client disconnected');
    },
    isConnected() { return false; }, // v2 deliberately uses no persistent authenticated socket.
    on(next) { Object.assign(events, next); },
    async submitPublicationOperation(publication: PublicationOperation): Promise<AckPayload> {
      return runOperation(async operation => {
        const valid = () => {
          if (publication.kind === 'publication' && publication.expiresAt <= Date.now()) {
            throw new Error('Publication expired before transmission');
          }
        };
        valid();
        const reply = await firstReply(operation, (url, signal) => admittedRequest(url, 'publication-write', publication,
          cap => serializePublicationOperationFrame(createPublicationOperationFrame(publication, cap)), operation, signal, valid), valid);
        const ack = expectedAck(reply, publication.publicationId);
        operation.check();
        return ack;
      });
    },
    async submitLeasedIndexOperation(operationBytes: string, contactScope?: ExperimentalPublicationContactScope): Promise<AckPayload> {
      return (await submitLeased(operationBytes, contactScope)).ack;
    },
    async submitLeasedIndexOperationObserved(operationBytes, expectedRelayId, fanout) {
      const { ack, relayId } = await submitLeased(operationBytes, undefined, expectedRelayId, fanout);
      return { ack, relayId, currentOperationBytes: verifyLeasedWriteObservationV1(ack.message, operationBytes) ? operationBytes : null };
    },
    async lookupLeasedIndex(request: LeasedIndexLookupRequestV1, contactScope?: ExperimentalPublicationContactScope, fanout?: PublicationEntryFanout): Promise<string | null> {
      const dispatchStep = contactScope?.dispatchPlan?.begin('lookup', config.relayUrl, entryUrls, request.publicationId);
      return runOperation(async operation => {
        contactScope?.check(request.publicationId);
        prepareFanout(operation, fanout, request.requestId);
        const payload = await clientHeldResponse(operation, request.requestId, 'lookup',
          (url, signal) => admittedRequest(url, 'search', request, admission => JSON.stringify({
            type: LEASED_INDEX_LOOKUP_FRAME_TYPE, request, admission,
          }), operation, signal));
        operation.check();
        return payload.kind === 'lookup' ? payload.operationBytes : null;
      }, { contactScope, dispatchStep, ...(fanout ? ownerFetchLifetime(request, fanout) : {}) });
    },
    async searchLeasedIndexes(request: LeasedIndexSearchRequestV1, fanout?: PublicationEntryFanout): Promise<string[]> {
      return runOperation(async operation => {
        prepareFanout(operation, fanout, request.requestId);
        const payload = await clientHeldResponse(operation, request.requestId, 'search',
          (url, signal) => admittedRequest(url, 'search', request, admission => JSON.stringify({
            type: LEASED_INDEX_SEARCH_FRAME_TYPE, request, admission,
          }), operation, signal));
        if (payload.kind !== 'search') throw new Error('Invalid private leased search response');
        operation.check();
        return payload.operationBytes;
      }, fanout ? ownerFetchLifetime(request, fanout) : {});
    },
    depositOfflineDiscovery(depositBytes: string): Promise<OfflineDepositNetworkResult> {
      return depositOffline(depositBytes);
    },
    depositOfflineDiscoveryReserved(
      depositBytes: string,
      reservation: OfflineRequestAdmissionReservationV1,
      valid?: () => void,
      fanout?: PublicationEntryFanout,
    ): Promise<OfflineDepositNetworkResult> {
      if (!reservation) return Promise.reject(new Error('Exact destination admission reservation required'));
      return depositOffline(depositBytes, reservation, valid, fanout);
    },
    async fetchOfflineDiscovery(request: OfflineFetchRequestV1, fanout?: PublicationEntryFanout): Promise<string[]> {
      return runOperation(async operation => {
        checkContentLifetime(request);
        prepareFanout(operation, fanout, request.signature);
        const payload = await clientHeldResponse(operation, request.requestId, 'offline-fetch',
          (url, signal) => admittedRequest(url, 'mailbox-fetch', request, admission => JSON.stringify({
            type: OFFLINE_FETCH_FRAME_TYPE, request, admission,
          }), operation, signal, () => checkContentLifetime(request)));
        if (payload.kind !== 'offline-fetch') throw new Error('Invalid private offline fetch response');
        operation.check();
        checkContentLifetime(request);
        return payload.depositBytes;
      }, ownerFetchLifetime(request, fanout));
    },
    async fetchOfflineDiscoveryObserved(request: OfflineFetchRequestV1, expectedRelayId: string, fanout?: PublicationEntryFanout) {
      if (destinations.length !== 1) throw new Error('Owner fetch observation requires one exact destination');
      const lifetime = ownerFetchLifetime(request, fanout);
      const previous = ownerFetchExtension?.relayId === expectedRelayId ? ownerFetchExtension : undefined;
      const extension = previous ?? { relayId: expectedRelayId, state: 'probing' as const };
      if (!previous) ownerFetchExtension = extension;
      // Concurrent first callers use their own ordinary fetch, not the probe's proof.
      let requested = !previous || previous.state === 'enabled';
      return runOperation(async operation => {
        checkContentLifetime(request);
        prepareFanout(operation, fanout, request.signature);
        let prepared: PreparedPrivateRequest | undefined;
        let legacyRaw: string | undefined;
        const make = async (url: string, signal: AbortSignal) => {
          const validDestination = () => {
            checkContentLifetime(request);
            const route = operationRoutes.get(operation)?.get(url);
            if (!route || route.destination.candidate.descriptor.relayId !== expectedRelayId) {
              throw new Error('Owner fetch observation relay identity changed');
            }
          };
          if (prepared) {
            validDestination(); prepared.valid();
            return { raw: legacyRaw!, valid: () => { validDestination(); prepared!.valid(); } };
          }
          prepared = await admittedRequest(url, 'mailbox-fetch', request, admission => {
            legacyRaw = JSON.stringify({ type: OFFLINE_FETCH_FRAME_TYPE, request, admission });
            return requested ? JSON.stringify({ type: OFFLINE_FETCH_FRAME_TYPE, request, admission, observeCurrent: true }) : legacyRaw;
          }, operation, signal, validDestination);
          return prepared;
        };
        const reply = await scheduler.schedule(async signal => {
          try { return await sendTo(config.relayUrl, () => make(config.relayUrl, signal), operation, signal); }
          catch (error) {
            // Legacy strict parsers close the destination without an application
            // response; the entry exposes only this generic forwarding failure.
            // This is a conservative performance downgrade, not authenticated
            // evidence about peer capability or the failed operation's outcome.
            if (!requested || !prepared || !(error instanceof Error)
              || !/\b1011 private_forward_failed\b/.test(error.message)) throw error;
            extension.state = 'legacy'; requested = false;
            operation.check();
            // Keep the original scheduler signal, admission and deadline.
            return sendTo(config.relayUrl, () => make(config.relayUrl, signal), operation, signal);
          }
        }, operation.signal);
        operation.check();
        if (reply.from !== expectedRelayId) throw new Error('Owner fetch observation relay identity changed');
        if (reply.type === MessageTypes.ACK) {
          const ack = parseRelayAcknowledgement(reply.payload);
          if (ack.ref !== request.requestId || ack.status !== 'error') throw new Error('Unexpected owner fetch acknowledgement');
          responseDiagnostics.get(reply)?.terminal('rejected');
          throw relayAcknowledgementError(ack, 'Owner fetch rejected');
        }
        if (reply.type !== CLIENT_HELD_RESPONSE_MESSAGE_TYPE) throw new Error('Invalid owner fetch response');
        const payload = validated(reply, () => {
          const parsed = parseClientHeldResponsePayloadV1(reply.payload, request.requestId, 'offline-fetch');
          if (parsed.kind !== 'offline-fetch') throw new Error('Invalid owner fetch response');
          const observation = requested ? parsed.currentObservation : undefined;
          if (observation && (observation.relayId !== expectedRelayId || observation.requestId !== request.requestId
            || observation.publicationId !== request.publicationId || observation.clientLeaseId !== request.clientLeaseId
            || observation.generationId !== request.generationId || observation.mailboxId !== request.mailboxId)) {
            throw new Error('Current owner fetch observation does not match request');
          }
          return parsed;
        }, clientHeldOutcome);
        const observation = requested ? payload.currentObservation : undefined;
        if (requested) extension.state = observation ? 'enabled' : 'legacy';
        operation.check();
        checkContentLifetime(request);
        return { depositBytes: payload.depositBytes, ...(observation ? { currentObservation: observation } : {}) };
      }, lifetime).finally(() => {
        if (!previous && ownerFetchExtension === extension && extension.state === 'probing') ownerFetchExtension = undefined;
      });
    },
    async fetchOfflineDiscoveryAck(request: OfflineAckFetchRequestV1): Promise<OfflineAckFetchNetworkResult> {
      return runOperation(async operation => {
        const payload = await clientHeldResponse(operation, request.requestId, 'offline-ack-fetch',
          (url, signal) => admittedRequest(url, 'mailbox-fetch', request, admission => JSON.stringify({
            type: OFFLINE_ACK_FETCH_FRAME_TYPE, request, admission,
          }), operation, signal), payload => {
            operation.check();
            if (payload.kind !== 'offline-ack-fetch' || payload.status !== 'acknowledged') return;
            const ack = parseOfflineDiscoveryAckV1(payload.ackBytes!);
            if (ack.requestId !== request.offlineRequestId || ack.clientLeaseId !== request.clientLeaseId
              || ack.generationId !== request.generationId) throw new Error('Offline ACK does not match fetch request');
          });
        if (payload.kind !== 'offline-ack-fetch') throw new Error('Invalid private offline ACK fetch response');
        operation.check();
        if (payload.status !== 'acknowledged') return { status: payload.status };
        const ack = parseOfflineDiscoveryAckV1(payload.ackBytes!);
        if (ack.requestId !== request.offlineRequestId || ack.clientLeaseId !== request.clientLeaseId
          || ack.generationId !== request.generationId) throw new Error('Offline ACK does not match fetch request');
        return { status: 'acknowledged', ackBytes: payload.ackBytes! };
      });
    },
    async acknowledgeOfflineDiscovery(ackBytes: string): Promise<AckPayload> {
      return runOperation(async operation => {
        const ack = parseOfflineDiscoveryAckV1(ackBytes);
        const reply = await firstReply(operation, url => maintenanceRequest(
          url, JSON.stringify({ type: OFFLINE_ACK_FRAME_TYPE, ackBytes }),
        ), undefined, url => config.admissionCapabilityProvider?.assertMaintenanceDestination?.(url));
        operation.check();
        return expectedAck(reply, ack.ackId);
      });
    },
    repairClientHeld(): Promise<AckPayload> {
      return Promise.reject(new Error('Relay repair uses an authenticated infrastructure link, not private client mode'));
    },
    syncOfflineDiscovery(): Promise<OfflineSyncNetworkResult> {
      return Promise.reject(new Error('Relay sync uses an authenticated infrastructure link, not private client mode'));
    },
    async sendContentOperation(operationBytes: string, requestValid = () => {}): Promise<AckPayload> {
      return runOperation(async operation => {
        const content = parseContentChannelOperationV2(operationBytes);
        const valid = () => { checkContentLifetime(content); requestValid(); };
        valid();
        if (!config.experimentalContentHandoff) {
          const reply = await firstReply(operation, (url, signal) => admittedRequest(url, 'mailbox-deposit', content,
            admission => JSON.stringify({ type: CONTENT_SEND_FRAME_TYPE, operationBytes, admission }), operation, signal, valid));
          operation.check(); return expectedAck(reply, content.channelId);
        }
        const remainingMs = operation.remainingMs();
        const releaseBy = Date.now() + Math.floor(remainingMs);
        if (config.experimentalContentHandoff) {
          try { config.contentHandoffDiagnostic?.({ remainingMs, releaseBy, transportMarginMs: CONTENT_HANDOFF_TRANSPORT_MARGIN_MS }); } catch {}
        }
        let retained: AdmissionCapabilityV2 | undefined;
        const make = (ceiling: boolean) => (url: string, signal: AbortSignal) => admittedRequest(
          url, 'mailbox-deposit', content, admission => {
            retained = admission;
            return JSON.stringify({ type: CONTENT_SEND_FRAME_TYPE, operationBytes, admission, ...(ceiling ? { releaseBy } : {}) });
          }, operation, signal, valid, retained,
        );
        let reply: Message;
        {
          try {
            reply = await singleReply(operation, config.relayUrl, make(true));
            expectedAck(reply, content.channelId);
          } catch (error) {
            if (!(error instanceof RelayOperationError) || error.message !== 'content_handoff_unsupported') throw error;
            operation.check();
            reply = await singleReply(operation, config.relayUrl, make(false));
          }
        }
        operation.check();
        return expectedAck(reply, content.channelId);
      });
    },
    async pollContent(request: ContentPollRequestV1): Promise<string> {
      return runOperation(async operation => {
        const valid = () => checkContentLifetime(request);
        valid();
        const payload = await clientHeldResponse(operation, request.pollId, 'content',
          (url, signal) => admittedRequest(url, 'mailbox-fetch', request, admission => JSON.stringify({
            type: CONTENT_POLL_FRAME_TYPE, request, admission,
          }), operation, signal, valid), () => operation.check());
        if (payload.kind !== 'content') throw new Error('Invalid private content response');
        operation.check();
        return payload.operationBytes;
      });
    },
    async acknowledgeContentOperation(request: ContentDeliveryAckV1): Promise<AckPayload> {
      return runOperation(async operation => {
        const reply = await firstReply(operation, url => maintenanceRequest(
          url, JSON.stringify({ type: CONTENT_ACK_FRAME_TYPE, request }),
        ), undefined, url => config.admissionCapabilityProvider?.assertMaintenanceDestination?.(url));
        operation.check();
        return expectedAck(reply, request.ackId);
      });
    },
    async handoffContentOperation(ack: ContentDeliveryAckV1, poll: ContentPollRequestV1, signal?: AbortSignal): Promise<ContentHandoffResultV1> {
      return runOperation(async operation => {
        config.admissionCapabilityProvider?.assertMaintenanceDestination?.(config.relayUrl);
        try {
          if (config.admissionCapabilityProvider?.policyObservers?.()) throw new RelayOperationError('content_handoff_local_preparation_unsupported');
          const valid = () => { checkContentLifetime(ack); checkContentLifetime(poll); };
          valid();
          const request = createContentHandoffRequestV1(ack, poll);
          const reply = await singleReply(operation, config.relayUrl, (url, active) => admittedRequest(url, 'mailbox-fetch', poll,
            admission => JSON.stringify({ type: CONTENT_HANDOFF_FRAME_TYPE, request, admission }), operation, active, valid, undefined, true));
          if (reply.type === MessageTypes.ACK) { expectedAck(reply, ack.ackId); throw new Error('Unsupported content handoff'); }
          return validated(reply, () => {
            const payload = parseClientHeldResponsePayloadV1(reply.payload, poll.pollId, 'content-handoff');
            if (payload.kind !== 'content-handoff' || payload.ackId !== ack.ackId) throw new Error('Content handoff ACK binding mismatch');
            if (payload.operationBytes) {
              const delivered = parseContentChannelOperationV2(payload.operationBytes);
              if (delivered.channelId !== poll.channelId || delivered.recipientRelationshipId !== poll.relationshipId) throw new Error('Content handoff successor binding mismatch');
            }
            operation.check(); return payload;
          });
        } catch (error) {
          operation.check(signal);
          const confirmation = await singleReply(operation, config.relayUrl, url => maintenanceRequest(url,
            JSON.stringify({ type: CONTENT_ACK_FRAME_TYPE, request: ack })));
          expectedAck(confirmation, ack.ackId);
          operation.check(signal);
          return { requestId: poll.pollId, ackId: ack.ackId, acknowledged: true,
            status: error instanceof RelayOperationError && ['content_handoff_unsupported', 'content_handoff_local_preparation_unsupported'].includes(error.message) ? 'unsupported' : 'unconfirmed' };
        }
      }, { signal });
    },
    async fetchMailbox(record: PublicationRecord, keys: PublicationKeyMaterial): Promise<MailboxFetchResult> {
      return runOperation(async operation => {
        const request = createMailboxRequest('fetch', record, keys);
        const reply = await firstReply(operation, (url, signal) => admittedRequest(url, 'mailbox-fetch', request,
          cap => serializeMailboxRequestFrame(createMailboxRequestFrame(request, cap)), operation, signal));
        const envelopes = expectedMailbox(reply, request.requestId, record.mailbox.id, false);
        const notices: Message<MatchNoticePayload>[] = [];
        const relationshipMessages: RelationshipMessageV2[] = [];
        for (const envelope of envelopes) {
          if (envelope.payloadType === 'match-notice') notices.push(decryptMatchNotice(envelope, keys));
          else if (envelope.payloadType === 'relationship-message') {
            relationshipMessages.push(decryptRelationshipMessage(envelope, keys));
          } else throw new Error('Unsupported private mailbox payload');
        }
        operation.check();
        return validated(reply, () => ({ envelopes, notices, relationshipMessages }));
      });
    },
    async depositMailboxEnvelope(matchId, sender, recipient: PublicationMailboxRecipient, keys, envelope) {
      return runOperation(async operation => {
        const request = createMailboxDepositRequest(matchId, sender, recipient, keys, envelope);
        const reply = await firstReply(operation, (url, signal) => admittedRequest(url, 'mailbox-deposit', request,
          cap => serializeMailboxDepositFrame(createMailboxDepositFrame(request, cap)), operation, signal));
        const ack = expectedAck(reply, request.requestId);
        operation.check();
        return ack;
      });
    },
    async acknowledgeMailbox(record, keys, envelopeIds) {
      return runOperation(async operation => {
        const requests = mailboxAcknowledgementBatches(envelopeIds).map(ids => createMailboxRequest('ack', record, keys, ids));
        let last!: AckPayload;
        for (const request of requests) {
          operation.check();
          const reply = await firstReply(operation, url => maintenanceRequest(url, serializeMailboxRequestFrame(createMailboxRequestFrame(request))),
            undefined, url => config.admissionCapabilityProvider?.assertMaintenanceDestination?.(url));
          last = expectedAck(reply, request.requestId); operation.check();
        }
        // The returned receipt belongs to the final batch, after all batches succeeded.
        return last;
      });
    },
    async fetchRelationshipMailbox(keys: RelationshipKeyMaterial): Promise<RelationshipMailboxFetchResult> {
      return runOperation(async operation => {
        const request = createRelationshipMailboxRequestV2('fetch', keys);
        const results = await Promise.allSettled(destinations.map(url => scheduler.schedule(async signal => {
          const reply = await sendTo(url, () => admittedRequest(url, 'mailbox-fetch', request,
            cap => serializeRelationshipMailboxRequestFrameV2(createRelationshipMailboxRequestFrameV2(request, cap)), operation, signal), operation, signal);
          const envelopes = expectedMailbox(reply, request.requestId, keys.mailboxId);
          operation.check(signal);
          return envelopes;
        }, operation.signal)));
        const successes = results.filter((result): result is PromiseFulfilledResult<EncryptedMailboxEnvelope[]> =>
          result.status === 'fulfilled');
        if (successes.length === 0) {
          const failed = (results.find(result => result.status === 'rejected'
            && result.reason instanceof PrivateOperationError && result.reason.outcome === 'unknown')
            ?? results[0]) as PromiseRejectedResult;
          throw failed.reason instanceof Error ? failed.reason : new Error('No private mailbox destination answered');
        }
        const envelopes = new Map<string, EncryptedMailboxEnvelope>();
        for (const result of successes) for (const envelope of result.value) {
          if (!envelopes.has(envelope.envelopeId)) envelopes.set(envelope.envelopeId, envelope);
        }
        return { envelopes: [...envelopes.values()].sort((a, b) => a.envelopeId.localeCompare(b.envelopeId)) };
      });
    },
    depositRelationshipMailboxEnvelope: guardedDeposit(async (recipientRelationshipId, keys, envelope, until = Infinity, dispatch) => {
      return runOperation(async operation => {
        const request = createRelationshipMailboxDepositV2(recipientRelationshipId, keys, envelope);
        const reply = await firstReply(operation, (url, signal) => admittedRequest(url, 'mailbox-deposit', request,
          cap => serializeRelationshipMailboxDepositFrameV2(createRelationshipMailboxDepositFrameV2(request, cap)), operation, signal),
        () => {
          if (Date.now() >= envelope.expiresAt || !(performance.now() < until)) throw new RelayOperationError('expired');
        }, undefined, dispatch?.beforeSend);
        const ack = expectedAck(reply, request.requestId);
        operation.check();
        return ack;
      }, { signal: dispatch?.signal });
    }),
    async acknowledgeRelationshipMailbox(keys, envelopeIds) {
      return runOperation(async operation => {
        const requests = mailboxAcknowledgementBatches(envelopeIds).map(ids => createRelationshipMailboxRequestV2('ack', keys, ids));
        let last!: AckPayload;
        for (const request of requests) {
          operation.check();
          const results = await Promise.allSettled(destinations.map(url => scheduler.schedule(async signal => {
            const reply = await sendTo(url, () => maintenanceRequest(url, serializeRelationshipMailboxRequestFrameV2(createRelationshipMailboxRequestFrameV2(request))),
              operation, signal, () => config.admissionCapabilityProvider?.assertMaintenanceDestination?.(url));
            const ack = expectedAck(reply, request.requestId); operation.check(signal); return ack;
          }, operation.signal)));
          const success = results.find((result): result is PromiseFulfilledResult<AckPayload> => result.status === 'fulfilled');
          if (!success) {
            const failed = (results.find(result => result.status === 'rejected'
              && result.reason instanceof PrivateOperationError && result.reason.outcome === 'unknown') ?? results[0]) as PromiseRejectedResult;
            throw failed.reason instanceof Error ? failed.reason : new Error('No private mailbox destination answered');
          }
          last = success.value;
        }
        // One timely validated destination per batch retains the existing partial-success contract.
        return last;
      });
    },
    async searchV2(input): Promise<SearchResponsePayloadV2> {
      return runOperation(async operation => {
        const request = createSearchRequestV2(input);
        const reply = await firstReply(operation, (url, signal) => admittedRequest(url, 'search', request,
          cap => serializeSearchRequestFrameV2(createSearchRequestFrameV2(request, cap)), operation, signal));
        if (reply.type === MessageTypes.ACK) {
          const ack = parseRelayAcknowledgement(reply.payload);
          if (ack.ref === request.searchId && ack.status !== 'ok') responseDiagnostics.get(reply)?.terminal('rejected');
          throw new Error('Unexpected private search acknowledgement');
        }
        if (reply.type !== SEARCH_RESPONSE_MESSAGE_TYPE
          || !verifySearchResponsePayloadV2(reply.payload)
          || reply.payload.searchId !== request.searchId
          || reply.payload.results.length > request.k) {
          throw new Error('Private search response does not match request');
        }
        operation.check();
        const payload = reply.payload;
        return validated(reply, () => payload);
      });
    },
    search() { return Promise.reject(new Error('Legacy search is unavailable in private mode')); },
    sendConsent() { return Promise.reject(new Error('Legacy consent is unavailable in private mode')); },
    sendChannelMessage() { throw new Error('Legacy channel messages are unavailable in private mode'); },
  };
}

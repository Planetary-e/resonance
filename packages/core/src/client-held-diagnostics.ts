import { createHmac } from 'node:crypto';
import { decodeBase64, encodeBase64 } from './crypto.js';
import { RELAY_PRIVATE_FORWARD_FRAME_TYPE } from './private-forward.js';
import { PRIVATE_DISCOVERY_REQUEST_TYPE, PRIVATE_DISCOVERY_RESPONSE_TYPE } from './private-discovery.js';
import { RELAY_PEER_REQUEST_FRAME_TYPE, RELAY_PEER_RESPONSE_FRAME_TYPE } from './relay-discovery.js';
import { ADMISSION_POLICY_QUERY_TYPE, ADMISSION_POLICY_QUERY_REPLY_TYPE } from './admission-policy-query.js';
import {
  ADMISSION_POLICY_CHUNK_TYPE,
  ADMISSION_POLICY_CHUNK_REPLY_TYPE,
  ADMISSION_POLICY_EVIDENCE_TYPE,
  ADMISSION_POLICY_EVIDENCE_REPLY_TYPE,
} from './admission-policy-transfer.js';
import {
  CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
  LEASED_INDEX_OPERATION_FRAME_TYPE,
  LEASED_INDEX_LOOKUP_FRAME_TYPE,
  LEASED_INDEX_SEARCH_FRAME_TYPE,
  OFFLINE_DEPOSIT_FRAME_TYPE,
  OFFLINE_FETCH_FRAME_TYPE,
  OFFLINE_ACK_FRAME_TYPE,
  OFFLINE_ACK_FETCH_FRAME_TYPE,
  OFFLINE_SYNC_FRAME_TYPE,
  CONTENT_SEND_FRAME_TYPE,
  CONTENT_POLL_FRAME_TYPE,
  CONTENT_ACK_FRAME_TYPE,
  CONTENT_HANDOFF_FRAME_TYPE,
} from './client-held-rpc-v1.js';
import { PUBLICATION_OPERATION_FRAME_TYPE } from './protocol-v2.js';
import { SEARCH_REQUEST_FRAME_TYPE, SEARCH_RESPONSE_MESSAGE_TYPE } from './search-v2.js';
import {
  RELAY_LINK_CHALLENGE_REQUEST_FRAME_TYPE,
  RELAY_LINK_CHALLENGE_FRAME_TYPE,
  RELAY_LINK_OPEN_FRAME_TYPE,
  RELAY_LINK_ACCEPT_FRAME_TYPE,
} from './relay-link.js';

export const DIAGNOSTIC_COST_MODEL = 'JSON syntax + ordinary semantic content + decoded base64 content + base64 expansion partition JSON bytes. HPKE is binary ciphertext/encapsulation minus padded plaintext only. Padding is actual bucket growth. Nested layers are reported, never added to physical frameBytes.';

export type DiagnosticSocketTuple = {
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  remotePort: number;
};

export type DiagnosticObserverRole = 'desktop-client' | 'relay-inbound' | 'relay-outbound' | 'desktop-local-api' | 'issuer';
export type DiagnosticOperationKind = 'publish' | 'search' | 'mailbox' | 'content' | 'admission' | 'issuance'
  | 'discovery' | 'private-operation' | 'control' | 'unknown';
export type DiagnosticPhase = 'contact-discovery' | 'indirect-discovery' | 'private-entry-request' | 'destination-forward'
  | 'application-request' | 'application-response' | 'admission' | 'policy-observation' | 'policy-proof' | 'issuance'
  | 'ack' | 'cancellation' | 'error' | 'session-control' | 'heartbeat' | 'renewal' | 'shutdown' | 'desktop-local-api' | 'unknown';
export type DiagnosticOutcome = 'sent' | 'received' | 'accepted' | 'rejected' | 'error' | 'cancelled' | 'unknown';
export type DiagnosticTrafficClass = 'cold' | 'warm' | 'retry' | 'background' | 'idle';
export type DiagnosticDirection = 'client_to_relay' | 'relay_to_client' | 'local_request' | 'local_response' | 'local_only';
export type DiagnosticFrameKind = 'raw' | 'inner' | 'terminal' | 'lifecycle';

export interface DiagnosticProtocolState {
  source: 'client-http-request' | 'relay-http-server';
  monotonicClock: 'node-hrtime-same-host';
  monotonicStartedMicros: number;
  monotonicConnectedMicros: number | null;
  monotonicClosedMicros: number | null;
  transport: 'tls' | 'plain';
  startedAtMicros: number;
  closedAtMicros: number | null;
  tcpConnected: boolean;
  tlsEstablished: boolean;
  tlsAuthorized: boolean | null;
  httpObserved: boolean;
  upgradeObserved: boolean;
  webSocketEstablished: boolean;
  valid: boolean;
}

export interface DiagnosticTransportLifecycle {
  protocol?: DiagnosticProtocolState;
  termination?: { webSocketCloseCode: number | null; closeFrameSent: boolean | null;
    closeFrameReceived: boolean | null; transportDestroyed: boolean | null };
  byteBoundary?: 'tls-plaintext-stream' | 'socket-stream';
  upgradeBytes: number | null;
  openBytes: number | null;
  closeBytes: number;
  frames: number;
  wire?: import('./client-held-wire-diagnostics.js').DiagnosticWireSummary;
}

export interface DiagnosticEncryptionMeasurement {
  plaintextBytes: number;
  paddedPlaintextBytes: number;
  ciphertextBytes: number;
  encapsulatedBytes: number;
}

export interface DiagnosticSemanticCosts {
  signedApplicationRequestBytes: number;
  signedApplicationResponseBytes: number;
  admissionCapabilityBytes: number;
  policyRequestBytes: number;
  policyCertificateBytes: number;
  policyProofBytes: number;
  issuanceBytes: number;
  ackBytes: number;
  jsonSyntaxBytes: number;
  base64ExpansionBytes: number;
  hpkeFramingBytes: number;
  paddingExpansionBytes: number;
}

export interface ClientHeldSemanticEvent {
  schemaVersion: 1;
  frameKind: DiagnosticFrameKind;
  innerLayer?: 'signed-application' | 'private-envelope';
  terminal?: boolean;
  transportLifecycle?: DiagnosticTransportLifecycle;
  observerId: string;
  observerRole: DiagnosticObserverRole;
  sequence: number;
  observedAtMicros: number;
  operationKind: DiagnosticOperationKind;
  exchangeDigest: string;
  frameDigest: string;
  phase: DiagnosticPhase;
  destinationDigest: string | null;
  outcome: DiagnosticOutcome;
  trafficClass: DiagnosticTrafficClass;
  direction: DiagnosticDirection;
  socket: DiagnosticSocketTuple;
  frameBytes: number;
  costs: DiagnosticSemanticCosts;
}

export type ClientHeldDiagnosticObserver = (event: ClientHeldSemanticEvent) => void;

type ObserverConfiguration = {
  observer: ClientHeldDiagnosticObserver;
  digestKey: Uint8Array;
  onError?: (error: unknown) => void;
};

const observerKey = Symbol.for('resonance.client-held-diagnostic-observer-v1');
const overheadKey = Symbol.for('resonance.client-held-diagnostic-overhead-v1');

function observerConfiguration(): ObserverConfiguration | undefined {
  return (globalThis as typeof globalThis & { [observerKey]?: ObserverConfiguration })[observerKey];
}

export function setClientHeldDiagnosticObserver(
  observer: ClientHeldDiagnosticObserver | undefined,
  options?: { digestKey: Uint8Array; onError?: (error: unknown) => void },
): void {
  const target = globalThis as typeof globalThis & { [observerKey]?: ObserverConfiguration };
  if (!observer) {
    delete target[observerKey];
    (globalThis as typeof globalThis & { [overheadKey]?: number })[overheadKey] = 0;
    return;
  }
  if (!(options?.digestKey instanceof Uint8Array) || options.digestKey.byteLength < 32) {
    throw new Error('Diagnostic observer requires a run-scoped digest key');
  }
  target[observerKey] = { observer, digestKey: new Uint8Array(options.digestKey), onError: options.onError };
  (globalThis as typeof globalThis & { [overheadKey]?: number })[overheadKey] = 0;
}

export function clientHeldDiagnosticObserver(): ClientHeldDiagnosticObserver | undefined {
  return observerConfiguration()?.observer;
}

export function clientHeldDiagnosticDigestKey(): Uint8Array | undefined {
  const key = observerConfiguration()?.digestKey;
  return key ? new Uint8Array(key) : undefined;
}

export function invokeDiagnosticObserver(event: ClientHeldSemanticEvent): void {
  const configuration = observerConfiguration();
  if (!configuration) return;
  try { configuration.observer(event); }
  catch (error) { configuration.onError?.(error); }
}

/** Only fixed labels leave the process. Exceptions can contain private application data. */
export function classifyDiagnosticObserverFailure(error: unknown) {
  switch (error instanceof Error ? error.message : undefined) {
    case 'Diagnostic socket tuple unavailable before upgrade': return 'socket-before-upgrade' as const;
    case 'Diagnostic TLS connection identity unavailable': return 'tls-identity-unavailable' as const;
    case 'Diagnostic accepted WebSocket identity unavailable': return 'websocket-identity-unavailable' as const;
    case 'Local HTTP message has no immutable connection': return 'local-http-identity-unavailable' as const;
    case 'Diagnostic sockets still open after shutdown': return 'socket-drain-incomplete' as const;
    case 'Diagnostic digest requires an active run-scoped key': return 'digest-key-unavailable' as const;
    default: return 'observer' as const;
  }
}

export function failDiagnosticObserver(error: unknown): void {
  try { observerConfiguration()?.onError?.(error); } catch {}
}

export function recordDiagnosticObserverOverhead(micros: number): void {
  const target = globalThis as typeof globalThis & { [overheadKey]?: number };
  target[overheadKey] = (target[overheadKey] ?? 0) + micros;
}

export function diagnosticObserverOverheadMicros(): number {
  return (globalThis as typeof globalThis & { [overheadKey]?: number })[overheadKey] ?? 0;
}

export function diagnosticDigest(value: string | Uint8Array, digestKey = clientHeldDiagnosticDigestKey()): string {
  if (!digestKey) throw new Error('Diagnostic digest requires an active run-scoped key');
  const bytes = typeof value === 'string' ? utf8Bytes(value) : value;
  return `hmac-sha512:${createHmac('sha512', digestKey).update(bytes).digest('base64')}`;
}

export function diagnosticExchangeDigest(raw: string, digestKey?: Uint8Array): string | null {
  const value = parseJson(raw);
  const exchange = findExchangeId(value);
  return exchange ? diagnosticDigest(exchange, digestKey) : null;
}

export function diagnosticOperationKind(raw: string): DiagnosticOperationKind {
  return classifyFrame(raw).operationKind;
}

export function diagnosticPhase(raw: string): DiagnosticPhase {
  return classifyFrame(raw).phase;
}

export function diagnosticDestinationDigest(raw: string, digestKey?: Uint8Array): string | null {
  const destination = classifyFrame(raw).destinationId;
  return destination ? diagnosticDigest(destination, digestKey) : null;
}

export function semanticCosts(input: {
  raw: string | Uint8Array;
  direction: DiagnosticDirection;
  plaintextBytes?: number;
  encryption?: readonly DiagnosticEncryptionMeasurement[];
}): DiagnosticSemanticCosts {
  const rawBytes = typeof input.raw === 'string' ? utf8Bytes(input.raw) : input.raw;
  const parsed = typeof input.raw === 'string' ? parseJson(input.raw) : undefined;
  const json = parsed === undefined ? { syntaxBytes: 0, semanticBytes: 0, base64ExpansionBytes: 0 } : jsonMeasurements(parsed, rawBytes.byteLength);
  const request = input.direction === 'client_to_relay' || input.direction === 'local_request';
  const innerApplication = input.plaintextBytes ?? knownSemanticFields(parsed, [
    'operationBytes', 'depositBytes', 'requestBytes', 'responseBytes', 'originalRequestBytes',
  ]);
  const policy = policyMeasurements(parsed);
  const encryption = input.encryption ?? [];
  const responsePadding = input.plaintextBytes !== undefined && isPrivateResponse(parsed)
    ? paddedPlaintextBytes(input.plaintextBytes) - input.plaintextBytes : 0;
  const hpkeResponse = input.plaintextBytes !== undefined && isPrivateResponse(parsed)
    ? knownSemanticFields(parsed, ['ciphertext', 'enc']) - paddedPlaintextBytes(input.plaintextBytes) : 0;
  return {
    signedApplicationRequestBytes: request ? innerApplication : 0,
    signedApplicationResponseBytes: request ? 0 : innerApplication,
    admissionCapabilityBytes: semanticContentBytes(objectField(parsed, 'admission')),
    policyRequestBytes: policy.requestBytes,
    policyCertificateBytes: policy.certificateBytes,
    policyProofBytes: policy.proofBytes,
    issuanceBytes: semanticContentBytes(objectField(parsed, 'tokens')),
    ackBytes: semanticContentBytes(objectField(parsed, 'ack') ?? objectField(parsed, 'acknowledgment') ?? objectField(parsed, 'ackBytes')),
    jsonSyntaxBytes: json.syntaxBytes,
    base64ExpansionBytes: json.base64ExpansionBytes,
    hpkeFramingBytes: encryption.reduce((sum, value) => (
      sum + value.ciphertextBytes + value.encapsulatedBytes - value.paddedPlaintextBytes
    ), hpkeResponse),
    paddingExpansionBytes: encryption.reduce((sum, value) => sum + value.paddedPlaintextBytes - value.plaintextBytes, responsePadding),
  };
}

function classifyFrame(raw: string): {
  operationKind: DiagnosticOperationKind;
  phase: DiagnosticPhase;
  destinationId?: string;
} {
  const value = parseJson(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { operationKind: 'unknown', phase: 'unknown' };
  }
  const object = value as Record<string, any>;
  const type = object.type ?? object.kind;
  const destinationId = object.destination?.relayId ?? object.destinationRelayId ?? object.response?.responderId;
  if (object.stage === 'entry') return { operationKind: 'private-operation', phase: 'private-entry-request', destinationId: object.relayId };
  switch (type) {
    case RELAY_PRIVATE_FORWARD_FRAME_TYPE:
      return { operationKind: 'private-operation', phase: 'destination-forward', destinationId };
    case PRIVATE_DISCOVERY_REQUEST_TYPE:
      return { operationKind: 'discovery', phase: 'indirect-discovery', destinationId };
    case PRIVATE_DISCOVERY_RESPONSE_TYPE:
      return { operationKind: 'discovery', phase: 'indirect-discovery', destinationId };
    case RELAY_PEER_REQUEST_FRAME_TYPE:
    case RELAY_PEER_RESPONSE_FRAME_TYPE:
      return { operationKind: 'discovery', phase: 'contact-discovery', destinationId };
    case 'private_response':
      return { operationKind: 'private-operation', phase: 'application-response', destinationId };
    case ADMISSION_POLICY_QUERY_TYPE:
    case ADMISSION_POLICY_CHUNK_TYPE:
    case ADMISSION_POLICY_EVIDENCE_TYPE:
      return { operationKind: 'admission', phase: type === ADMISSION_POLICY_QUERY_TYPE ? 'policy-observation' : 'policy-proof', destinationId };
    case ADMISSION_POLICY_QUERY_REPLY_TYPE:
      return { operationKind: 'admission', phase: 'policy-observation', destinationId };
    case ADMISSION_POLICY_CHUNK_REPLY_TYPE:
    case ADMISSION_POLICY_EVIDENCE_REPLY_TYPE:
      return { operationKind: 'admission', phase: 'policy-proof', destinationId };
    case PUBLICATION_OPERATION_FRAME_TYPE:
    case LEASED_INDEX_OPERATION_FRAME_TYPE:
      return { operationKind: 'publish', phase: 'application-request', destinationId };
    case SEARCH_REQUEST_FRAME_TYPE:
    case LEASED_INDEX_LOOKUP_FRAME_TYPE:
    case LEASED_INDEX_SEARCH_FRAME_TYPE:
      return { operationKind: 'search', phase: 'application-request', destinationId };
    case SEARCH_RESPONSE_MESSAGE_TYPE:
    case CLIENT_HELD_RESPONSE_MESSAGE_TYPE:
      return { operationKind: clientHeldResponseKind(object.payload?.kind), phase: 'application-response', destinationId };
    case OFFLINE_DEPOSIT_FRAME_TYPE:
    case OFFLINE_FETCH_FRAME_TYPE:
    case OFFLINE_SYNC_FRAME_TYPE:
      return { operationKind: 'mailbox', phase: 'application-request', destinationId };
    case OFFLINE_ACK_FRAME_TYPE:
    case OFFLINE_ACK_FETCH_FRAME_TYPE:
      return { operationKind: 'mailbox', phase: 'ack', destinationId };
    case CONTENT_SEND_FRAME_TYPE:
    case CONTENT_POLL_FRAME_TYPE:
      return { operationKind: 'content', phase: 'application-request', destinationId };
    case CONTENT_HANDOFF_FRAME_TYPE:
    case CONTENT_ACK_FRAME_TYPE:
      return { operationKind: 'content', phase: 'ack', destinationId };
    case RELAY_LINK_CHALLENGE_REQUEST_FRAME_TYPE:
    case RELAY_LINK_CHALLENGE_FRAME_TYPE:
    case RELAY_LINK_OPEN_FRAME_TYPE:
    case RELAY_LINK_ACCEPT_FRAME_TYPE:
      return { operationKind: 'control', phase: 'session-control', destinationId };
    default:
      return { operationKind: 'unknown', phase: 'unknown', destinationId };
  }
}

function clientHeldResponseKind(kind: unknown): DiagnosticOperationKind {
  switch (kind) {
    case 'search': return 'search';
    case 'offline-deposit':
    case 'offline-fetch':
    case 'offline-ack':
    case 'offline-ack-fetch': return 'mailbox';
    case 'content':
    case 'content-send':
    case 'content-poll':
    case 'content-ack':
    case 'content-handoff': return 'content';
    case 'lookup': return 'search';
    case 'operation': return 'publish';
    default: return 'unknown';
  }
}

function policyMeasurements(value: unknown): { requestBytes: number; certificateBytes: number; proofBytes: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { requestBytes: 0, certificateBytes: 0, proofBytes: 0 };
  const object = value as Record<string, any>;
  if (object.type === ADMISSION_POLICY_QUERY_TYPE) {
    return { requestBytes: semanticContentBytes(object.request), certificateBytes: 0, proofBytes: 0 };
  }
  if (object.type === ADMISSION_POLICY_QUERY_REPLY_TYPE) {
    return { requestBytes: 0, certificateBytes: semanticContentBytes(object.certificate), proofBytes: 0 };
  }
  if (object.type === ADMISSION_POLICY_CHUNK_TYPE || object.type === ADMISSION_POLICY_EVIDENCE_TYPE) {
    return { requestBytes: semanticContentBytes(object), certificateBytes: 0, proofBytes: 0 };
  }
  if (object.type === ADMISSION_POLICY_CHUNK_REPLY_TYPE || object.type === ADMISSION_POLICY_EVIDENCE_REPLY_TYPE) {
    return { requestBytes: 0, certificateBytes: 0, proofBytes: semanticContentBytes(object.data) };
  }
  return { requestBytes: 0, certificateBytes: 0, proofBytes: 0 };
}

function isPrivateResponse(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && (value as Record<string, unknown>).type === 'private_response';
}

function paddedPlaintextBytes(plaintextBytes: number): number {
  const bucket = [8, 16, 32, 64, 128, 256].map(kib => kib * 1024).find(size => plaintextBytes + 4 <= size);
  if (!bucket) throw new Error('Private payload exceeds padding capacity');
  return bucket;
}

function parseJson(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return undefined; }
}

function findExchangeId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const object = value as Record<string, unknown>;
  for (const key of ['requestId', 'exchangeId']) if (typeof object[key] === 'string') return object[key];
  for (const key of ['request', 'destination', 'response', 'payload']) {
    const nested = findExchangeId(object[key]);
    if (nested) return nested;
  }
  return undefined;
}

function objectField(value: unknown, key: string): unknown {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
}

function knownSemanticFields(value: unknown, keys: string[]): number {
  return keys.reduce((sum, key) => sum + semanticContentBytes(objectField(value, key)), 0);
}

function semanticContentBytes(value: unknown): number {
  const measurements = contentMeasurements(value);
  return measurements.plainBytes + measurements.decodedBytes;
}

function jsonMeasurements(value: unknown, frameBytes: number) {
  const content = contentMeasurements(value);
  return {
    syntaxBytes: frameBytes - content.plainBytes - content.encodedBytes,
    semanticBytes: content.plainBytes + content.decodedBytes,
    base64ExpansionBytes: content.encodedBytes - content.decodedBytes,
  };
}

function contentMeasurements(value: unknown): { plainBytes: number; decodedBytes: number; encodedBytes: number } {
  if (value === null) return { plainBytes: 4, decodedBytes: 0, encodedBytes: 0 };
  if (typeof value === 'number' || typeof value === 'boolean') {
    return { plainBytes: utf8Bytes(String(value)).byteLength, decodedBytes: 0, encodedBytes: 0 };
  }
  if (typeof value === 'string') {
    const decoded = decodedBase64(value);
    return decoded === null
      ? { plainBytes: utf8Bytes(value).byteLength, decodedBytes: 0, encodedBytes: 0 }
      : { plainBytes: 0, decodedBytes: decoded, encodedBytes: utf8Bytes(value).byteLength };
  }
  if (Array.isArray(value)) {
    return value.reduce((sum, entry) => addContent(sum, contentMeasurements(entry)), emptyContent());
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).reduce((sum, [key, entry]) => (
      addContent(sum, contentMeasurements(key), contentMeasurements(entry))
    ), emptyContent());
  }
  return emptyContent();
}

function emptyContent() {
  return { plainBytes: 0, decodedBytes: 0, encodedBytes: 0 };
}

function addContent(...values: Array<ReturnType<typeof emptyContent>>) {
  return values.reduce((sum, value) => ({
    plainBytes: sum.plainBytes + value.plainBytes,
    decodedBytes: sum.decodedBytes + value.decodedBytes,
    encodedBytes: sum.encodedBytes + value.encodedBytes,
  }), emptyContent());
}

function decodedBase64(value: string): number | null {
  if (value.length < 8 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return null;
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    const decoded = decodeBase64(padded);
    if (encodeBase64(decoded) !== padded) return null;
    return decoded.byteLength;
  } catch { return null; }
}

function utf8Bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

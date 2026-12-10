/** Application schemas checked after authenticating the signed relay envelope. */
import { MAILBOX_RESPONSE_MESSAGE_TYPE, MessageTypes, verifyMailboxEnvelope,
  type AckPayload, type EncryptedMailboxEnvelope, type Message } from '@resonance/core';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export const MAX_RELAY_RETRY_AFTER_MS = 60_001;

export class RelayOperationError extends Error {
  readonly retryAfterMs?: number;

  constructor(message: string, retryAfterMs?: unknown) {
    super(message);
    this.name = 'RelayOperationError';
    if (isRelayRetryAfterMs(retryAfterMs)) this.retryAfterMs = retryAfterMs;
  }
}

/** Bound, authenticated refusal before a selected relay applied a publication write. */
export class PublicationOwnerRefusal extends RelayOperationError {
  constructor(readonly publicationId: string, readonly relayId: string) { super('owner_limited'); }
}

export function isRelayRetryAfterMs(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= MAX_RELAY_RETRY_AFTER_MS;
}

export function relayRetryAfterMs(error: unknown): number | undefined {
  let current = error;
  for (let depth = 0; depth < 4 && object(current); depth++) {
    if (isRelayRetryAfterMs(current.retryAfterMs)) return current.retryAfterMs;
    current = current.cause;
  }
  return undefined;
}

export function relayAcknowledgementError(ack: AckPayload, fallback: string): RelayOperationError {
  return new RelayOperationError(ack.message ?? fallback, ack.retryAfterMs);
}

export function relayConnectionClosedError(prefix: string, code: number, reason: { toString(): string }): Error {
  const text = reason.toString();
  const message = `${prefix}: ${code} ${text}`;
  if (code !== 4008 || !/^rate_limited(?::|$)/.test(text)) return new Error(message);
  const encoded = text.startsWith('rate_limited:') ? text.slice('rate_limited:'.length) : undefined;
  const retryAfterMs = encoded !== undefined && /^\d{1,6}$/.test(encoded) ? Number(encoded) : undefined;
  return new RelayOperationError(message, retryAfterMs);
}

export function parseRelayAcknowledgement(value: unknown): AckPayload {
  if (!object(value)) throw new Error('Invalid relay acknowledgement payload');
  const keys = Object.keys(value).sort().join(',');
  if (!['ref,status', 'message,ref,status', 'ref,retryAfterMs,status', 'message,ref,retryAfterMs,status'].includes(keys)
    || typeof value.ref !== 'string' || !value.ref.length || value.ref.length > 256
    || (value.status !== 'ok' && value.status !== 'error')
    || (Object.hasOwn(value, 'message') && (typeof value.message !== 'string' || value.message.length > 4096))) {
    throw new Error('Invalid relay acknowledgement payload');
  }
  if (Object.hasOwn(value, 'retryAfterMs') && !isRelayRetryAfterMs(value.retryAfterMs)) {
    if (value.status === 'error' && typeof value.message === 'string') throw new RelayOperationError(value.message);
    throw new Error('Invalid relay acknowledgement payload');
  }
  return value as unknown as AckPayload;
}

export function parseRelayMailbox(message: Message, requestId: string, mailboxId: string): EncryptedMailboxEnvelope[] {
  if (message.type === MessageTypes.ACK) {
    const ack = parseRelayAcknowledgement(message.payload);
    if (ack.ref !== requestId || ack.status !== 'error') throw new Error('Unexpected mailbox acknowledgement');
    throw relayAcknowledgementError(ack, 'Relay rejected mailbox fetch');
  }
  if (message.type !== MAILBOX_RESPONSE_MESSAGE_TYPE) throw new Error('Unexpected mailbox response type');
  const payload = message.payload;
  if (!object(payload) || Object.keys(payload).sort().join(',') !== 'envelopes,mailboxId,requestId'
    || payload.requestId !== requestId || payload.mailboxId !== mailboxId
    || !Array.isArray(payload.envelopes) || payload.envelopes.length > 100) throw new Error('Mailbox response does not match request or exceeds its bound');
  const seen = new Set<string>();
  for (const envelope of payload.envelopes) {
    if (!verifyMailboxEnvelope(envelope) || envelope.mailboxId !== mailboxId || seen.has(envelope.envelopeId)) {
      throw new Error('Invalid or duplicate envelope in mailbox response');
    }
    seen.add(envelope.envelopeId);
  }
  return payload.envelopes;
}

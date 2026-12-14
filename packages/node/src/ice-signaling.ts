/** Ephemeral consent extension. ICE has its own replay IDs, never a message sequence. */
import { isIPv4 } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  boxDecrypt, boxEncrypt, createMailboxEnvelopeId, decodeBase64, encodeBase64,
  generateEphemeralKeyPair, PROTOCOL_V2_VERSION, sign, verify, verifyMailboxEnvelope,
  type EncryptedMailboxEnvelope,
} from '@resonance/core';
import type { LocalStore, StoredPairwiseChannel } from './store.js';
import type { RelayClient } from './relay-client.js';

export interface IceConfig {
  stun: { host: string; port: number };
  turn?: { host: string; port: number; username: string; password: string };
}

export interface IceDescription {
  username: string;
  password: string;
  candidates: { host: string; port: number; type: 'srflx' | 'relay' }[];
}

const DOMAIN = 'resonance:pairwise:ice:v1\n';
export const NEGOTIATION_MS = 30_000;

function validPort(port: number): boolean {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

export function validateIceConfig(config: IceConfig): void {
  const turn = config?.turn;
  if (!isIPv4(config?.stun?.host) || !validPort(config.stun.port)
    || (turn !== undefined && (!isIPv4(turn?.host) || !validPort(turn.port)
      || typeof turn.username !== 'string' || !turn.username || turn.username.length > 512
      || typeof turn.password !== 'string' || !turn.password || turn.password.length > 512
      || (turn.host === '127.0.0.1') !== (config.stun.host === '127.0.0.1')))) {
    throw new Error('Invalid ICE server configuration');
  }
}

// Never turn a peer-provided name, private network or local service into a probe target.
// The isolated loopback profile is selected solely by the local server configuration.
export function allowedEndpoint(host: string, port: number, loopback: boolean): boolean {
  if (!isIPv4(host) || !validPort(port) || port < 1024) return false;
  if (loopback) return host === '127.0.0.1';
  const [a, b, c] = host.split('.').map(Number);
  return a !== 0 && a !== 10 && a !== 127 && a < 224
    && !(a === 100 && b >= 64 && b < 128) && !(a === 169 && b === 254)
    && !(a === 172 && b >= 16 && b < 32)
    && !(a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99)))
    && !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
    && !(a === 203 && b === 0 && c === 113);
}

export function validDescription(value: IceDescription, loopback: boolean): boolean {
  return typeof value?.username === 'string' && /^[a-f0-9]{32}$/.test(value.username)
    && typeof value.password === 'string' && /^[a-f0-9]{48}$/.test(value.password)
    && Array.isArray(value.candidates) && value.candidates.length > 0 && value.candidates.length <= 8
    && value.candidates.every(c => (c?.type === 'srflx' || c?.type === 'relay')
      && allowedEndpoint(c.host, c.port, loopback));
}

export function sealIce(channel: StoredPairwiseChannel, description: IceDescription, replyTo: string | null): EncryptedMailboxEnvelope {
  const { localKeys, partnerMailbox } = channel;
  if (!partnerMailbox || channel.status !== 'active') throw new Error('ICE requires mutual consent');
  const createdAt = Date.now();
  const expiresAt = createdAt + NEGOTIATION_MS;
  const body = DOMAIN + JSON.stringify({
    channelId: channel.channelId, sender: localKeys.relationshipId, recipient: channel.partnerRelationshipId,
    description, replyTo, createdAt, expiresAt,
  });
  const signature = sign(Buffer.from(body), localKeys.signingKeyPair.secretKey);
  const ephemeral = generateEphemeralKeyPair();
  const encrypted = boxEncrypt(Buffer.concat([signature, Buffer.from(body)]),
    decodeBase64(partnerMailbox.encryptionKey), ephemeral.secretKey);
  return {
    version: PROTOCOL_V2_VERSION, kind: 'mailbox-envelope', payloadType: 'channel-operation',
    envelopeId: createMailboxEnvelopeId(encodeBase64(signature), partnerMailbox.id),
    mailboxId: partnerMailbox.id, ephemeralKey: encodeBase64(ephemeral.publicKey),
    nonce: encodeBase64(encrypted.nonce), ciphertext: encodeBase64(encrypted.ciphertext),
    createdAt, expiresAt,
  };
}

export function readIce(channel: StoredPairwiseChannel, envelope: EncryptedMailboxEnvelope):
  { description: IceDescription; replyTo: string | null } | undefined {
  const { localKeys, partnerRelationshipKey } = channel;
  if (channel.status !== 'active' || !partnerRelationshipKey || !verifyMailboxEnvelope(envelope)
    || envelope.payloadType !== 'channel-operation' || envelope.mailboxId !== localKeys.mailboxId
    || envelope.ciphertext.length > 4096 || envelope.expiresAt <= Date.now()
    || envelope.createdAt > Date.now() + 5000 || envelope.expiresAt - envelope.createdAt !== NEGOTIATION_MS) return;
  try {
    const bytes = boxDecrypt(decodeBase64(envelope.ciphertext), decodeBase64(envelope.nonce),
      decodeBase64(envelope.ephemeralKey), localKeys.mailboxKeyPair.secretKey);
    if (!bytes) return;
    const signature = bytes.slice(0, 64);
    const body = bytes.slice(64);
    if (createMailboxEnvelopeId(encodeBase64(signature), localKeys.mailboxId) !== envelope.envelopeId
      || !verify(body, signature, decodeBase64(partnerRelationshipKey))) return;
    const text = Buffer.from(body).toString();
    if (!text.startsWith(DOMAIN)) return;
    const signal = JSON.parse(text.slice(DOMAIN.length));
    if (signal.channelId === channel.channelId && signal.sender === channel.partnerRelationshipId
      && signal.recipient === localKeys.relationshipId && signal.createdAt === envelope.createdAt
      && signal.expiresAt === envelope.expiresAt) return signal;
  } catch { /* Not an authenticated ICE description. */ }
}

export async function exchangeIce(
  channel: StoredPairwiseChannel, store: LocalStore, relay: RelayClient,
  local: IceDescription, controlling: boolean, loopback: boolean, signal: AbortSignal,
): Promise<IceDescription> {
  const { localKeys, partnerRelationshipId } = channel;
  function checkActive() {
    signal.throwIfAborted();
    const current = store.getPairwiseChannelByMatchId(channel.matchId);
    if (current?.status !== 'active' || current.channelId !== channel.channelId) throw new Error('Channel inactive');
  }
  async function send(replyTo: string | null) {
    checkActive();
    await relay.depositRelationshipMailboxEnvelope(partnerRelationshipId!, localKeys, sealIce(channel, local, replyTo));
  }
  if (controlling) await send(null);
  // ICE shares the default 30 reads/minute with delivery and acknowledgements.
  // Keep the first fast retry and last probe at 19 s, leaving room for fallback
  // even when a blocked peer never advertises a candidate and we reconnect.
  for (const waitMs of [0, 1000, 2000, 4000, 5000, 7000]) {
    if (waitMs) await delay(waitMs, undefined, { signal });
    checkActive();
    const { envelopes } = await relay.fetchRelationshipMailbox(localKeys);
    checkActive();
    for (const envelope of envelopes.sort((a, b) => b.createdAt - a.createdAt)) {
      if (store.hasMailboxReceipt(envelope.envelopeId)) continue;
      const remote = readIce(channel, envelope);
      if (!remote || remote.replyTo !== (controlling ? local.username : null)
        || !validDescription(remote.description, loopback)) continue;
      store.recordMailboxReceipt(envelope.envelopeId, localKeys.mailboxId, 'ice');
      if (!controlling) await send(remote.description.username);
      checkActive();
      await relay.acknowledgeRelationshipMailbox(localKeys, [envelope.envelopeId]);
      checkActive();
      return remote.description;
    }
  }
  throw new Error('No matching ICE response');
}

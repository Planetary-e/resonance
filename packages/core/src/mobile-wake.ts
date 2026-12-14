import { Aes128Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from '@hpke/core';
import { decodeBase64, encodeBase64 } from './crypto.js';

const suite = new CipherSuite({
  kem: new DhkemP256HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes128Gcm(),
});
const info = new TextEncoder().encode('resonance:mobile-wake:v1');
const size = 1024;
const encapsulation = 65;
export const WAKE_LIFETIME_MS = 24 * 60 * 60 * 1000;
export type PushAddress = { provider: 'apns' | 'fcm'; token: string };

export function validWakeTicket(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 4 * Math.ceil((size + encapsulation + 16) / 3)) return false;
  try {
    const bytes = decodeBase64(value);
    return bytes.length === size + encapsulation + 16 && bytes[0] === 4 && encodeBase64(bytes) === value;
  } catch { return false; }
}

function validAddress(provider: unknown, token: unknown) {
  return typeof token === 'string' && (provider === 'apns'
    ? /^[0-9a-f]{64,256}$/i.test(token)
    : provider === 'fcm' && /^[a-zA-Z0-9:_-]{16,900}$/.test(token));
}

// Fresh encapsulation on every registration. Even platform and token length
// stay inside the fixed-size ciphertext. The app pins the independent gateway.
export async function sealWakeTicket(publicKey: string, address: PushAddress, expiresAt: number) {
  const {provider, token} = address;
  if (!validAddress(provider, token) || !Number.isSafeInteger(expiresAt)) throw new Error('Invalid push address');
  const recipientPublicKey = await suite.kem.deserializePublicKey(decodeBase64(publicKey));
  const sender = await suite.createSenderContext({recipientPublicKey, info});
  const plain = new TextEncoder().encode(JSON.stringify({provider, token, expiresAt}).padEnd(size));
  const bytes = new Uint8Array(encapsulation + size + 16);
  bytes.set(new Uint8Array(sender.enc));
  bytes.set(new Uint8Array(await sender.seal(plain)), encapsulation);
  return encodeBase64(bytes);
}

export async function openWakeTicket(key: CryptoKey, ticket: string, now: number) {
  if (!validWakeTicket(ticket)) throw new Error('Invalid wake ticket');
  const bytes = decodeBase64(ticket);
  const recipient = await suite.createRecipientContext({recipientKey: key, enc: bytes.slice(0, encapsulation), info});
  const plain = await recipient.open(bytes.slice(encapsulation));
  const {provider, token, expiresAt} = JSON.parse(new TextDecoder().decode(plain));
  if (!validAddress(provider, token) || !Number.isSafeInteger(expiresAt)
    || expiresAt <= now || expiresAt > now + WAKE_LIFETIME_MS + 30_000) throw new Error('Invalid push address');
  return {provider, token, expiresAt} as PushAddress & {expiresAt: number};
}

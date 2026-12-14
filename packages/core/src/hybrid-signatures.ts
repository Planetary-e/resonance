import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { decodeBase64, encodeBase64, sign, verify, type SigningKeyPair } from './crypto.js';

export interface HybridProof {
  suite: 'ML-DSA-65';
  publicKey: string;
  signature: string;
  binding: string;
}

// Existing encrypted backups recover both keys. A seed compromise affects both.
function derive(key: SigningKeyPair) {
  if (key.publicKey.length !== 32 || key.secretKey.length !== 64
    || !key.publicKey.every((b, i) => b === key.secretKey[i + 32])) throw new Error('Invalid signing key');
  const seed = hkdf(sha512, key.secretKey.subarray(0, 32), key.publicKey,
    utf8ToBytes('resonance/ml-dsa-65/seed/v1'), 32);
  try { return ml_dsa65.keygen(seed); } finally { seed.fill(0); }
}

export function hybridPublicKey(key: SigningKeyPair): string {
  const pair = derive(key);
  try { return encodeBase64(pair.publicKey); } finally { pair.secretKey.fill(0); }
}

function transcript(domain: string, message: Uint8Array, ed: Uint8Array, pq: Uint8Array) {
  if (!/^[\x21-\x7e]{1,128}$/.test(domain) || ed.length !== 32) throw new Error('Invalid signature context');
  return concatBytes(utf8ToBytes('resonance/dual/ed25519+ml-dsa-65/v1\0' + domain + '\0'), ed, pq, message);
}

export function createHybridProof(domain: string, message: Uint8Array, key: SigningKeyPair): HybridProof {
  const pair = derive(key);
  try {
    const bytes = transcript(domain, message, key.publicKey, pair.publicKey);
    const signature = ml_dsa65.sign(bytes, pair.secretKey);
    return {
      suite: 'ML-DSA-65', publicKey: encodeBase64(pair.publicKey), signature: encodeBase64(signature),
      binding: encodeBase64(sign(concatBytes(bytes, signature), key.secretKey)),
    };
  } finally { pair.secretKey.fill(0); }
}

function decode(value: unknown, length: number) {
  if (typeof value !== 'string' || value.length !== 4 * Math.ceil(length / 3)) throw new Error('Invalid encoding');
  const bytes = decodeBase64(value);
  if (bytes.length !== length || encodeBase64(bytes) !== value) throw new Error('Non-canonical encoding');
  return bytes;
}

export function verifyHybridProof(
  domain: string, message: Uint8Array, publicKey: Uint8Array, proof: unknown, pinnedKey?: string,
): proof is HybridProof {
  try {
    if (!proof || typeof proof !== 'object' || Array.isArray(proof)
      || Object.keys(proof).sort().join(',') !== 'binding,publicKey,signature,suite') return false;
    const p = proof as HybridProof;
    if (p.suite !== 'ML-DSA-65' || (pinnedKey !== undefined && pinnedKey !== p.publicKey)) return false;
    const pq = decode(p.publicKey, 1952);
    const signature = decode(p.signature, 3309);
    const bytes = transcript(domain, message, publicKey, pq);
    return verify(concatBytes(bytes, signature), decode(p.binding, 64), publicKey)
      && ml_dsa65.verify(signature, bytes, pq);
  } catch { return false; }
}

/** Browser KEM provider. The wire SPKI and transcript are shared with Node/OpenSSL. */
import nacl from 'tweetnacl';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { decodeBase64, encodeBase64 } from './crypto.js';
import type { PublicationKeyMaterial, PublicationRecord } from './protocol-v2.js';
import { createConsentAcceptV2, HYBRID_CHANNEL_SUITE, hybridConsentTranscriptV1, verifyConsentAcceptV2,
  type ConsentOfferV2, type ConsentAcceptV2, type RelationshipKeyMaterial } from './relationship-v2.js';

const spki = hexToBytes('308204b2300b0609608648016503040402038204a100');

export function portableOfferKeys() {
  const keys = ml_kem768.keygen();
  return { publicKey: encodeBase64(concatBytes(spki, keys.publicKey)), secret: keys.secretKey };
}

function schedule(keys: RelationshipKeyMaterial, peer: string, kem: Uint8Array, transcript: Uint8Array) {
  const dh = nacl.scalarMult(keys.channelKeyPair.secretKey, decodeBase64(peer));
  if (nacl.verify(dh, new Uint8Array(32))) throw new Error('Invalid channel key');
  const digest = sha256(transcript);
  const input = concatBytes(dh, kem);
  const material = hkdf(sha256, input, digest, utf8ToBytes(HYBRID_CHANNEL_SUITE), 64);
  try {
    return { sharedKey: material.slice(0, 32), confirmation: hmac(sha256, material.subarray(32), digest) };
  } finally { dh.fill(0); input.fill(0); material.fill(0); }
}

// Validate before persisting a pending invitation. A malformed key must
// never displace a usable invitation for the same match.
export function validPortableOffer(offer: ConsentOfferV2) {
  try {
    const der = decodeBase64(offer.hybrid!.publicKey);
    if (!nacl.verify(spki, der.subarray(0, spki.length))) return false;
    ml_kem768.prepare(der.subarray(spki.length)).clean();
    const dh = nacl.scalarMult(new Uint8Array(32), decodeBase64(offer.senderChannelKey));
    return !nacl.verify(dh, new Uint8Array(32));
  } catch { return false; }
}

export function portableAccept(offer: ConsentOfferV2, record: PublicationRecord,
  publication: PublicationKeyMaterial, local: RelationshipKeyMaterial) {
  const der = decodeBase64(offer.hybrid!.publicKey);
  if (!nacl.verify(spki, der.subarray(0, spki.length))) throw new Error('Invalid ML-KEM key');
  const kem = ml_kem768.encapsulate(der.subarray(spki.length));
  try {
    let sharedKey!: Uint8Array;
    const acceptance = createConsentAcceptV2(offer, record, publication, local, Date.now(), offer.expiresAt, {
      ciphertext: encodeBase64(kem.cipherText),
      confirm(transcript) {
        const result = schedule(local, offer.senderChannelKey, kem.sharedSecret, transcript);
        sharedKey = result.sharedKey;
        return encodeBase64(result.confirmation);
      },
    });
    return { acceptance, sharedKey };
  } finally { kem.sharedSecret.fill(0); }
}

export function portableFinish(offer: ConsentOfferV2, acceptance: ConsentAcceptV2,
  local: RelationshipKeyMaterial, secret: Uint8Array) {
  if (!verifyConsentAcceptV2(acceptance) || !acceptance.hybrid) throw new Error('Invalid hybrid acceptance');
  const kem = ml_kem768.decapsulate(decodeBase64(acceptance.hybrid.ciphertext), secret);
  try {
    const result = schedule(local, acceptance.senderChannelKey, kem, hybridConsentTranscriptV1(offer, acceptance));
    if (!nacl.verify(result.confirmation, decodeBase64(acceptance.hybrid.confirmation))) {
      result.sharedKey.fill(0);
      throw new Error('Hybrid channel key confirmation failed');
    }
    return result.sharedKey;
  } finally { kem.fill(0); }
}

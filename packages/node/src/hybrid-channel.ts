/** Key schedule for the opt-in v2 hybrid consent extension. */
import * as crypto from 'node:crypto';
import {
  createConsentAcceptV2, hybridConsentTranscriptV1, HYBRID_CHANNEL_SUITE,
  type ConsentOfferV2, type ConsentAcceptV2, type RelationshipKeyMaterial,
} from '@resonance/core';
import type { StoredPublication } from './store.js';

// The project also supports early Node 24 releases without native KEM APIs.
export function supportsHybridChannel(): boolean {
  return typeof crypto.encapsulate === 'function' && typeof crypto.decapsulate === 'function';
}

export function generateHybridOfferKeys() {
  const keys = crypto.generateKeyPairSync('ml-kem-768');
  return {
    publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    secret: keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
}

export function pendingKemKey(offer: ConsentOfferV2, secret?: string): crypto.KeyObject {
  if (!offer.hybrid || typeof secret !== 'string') throw new Error('Missing pending ML-KEM key');
  const key = crypto.createPrivateKey({ key: Buffer.from(secret, 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ml-kem-768'
    || crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64') !== offer.hybrid.publicKey) {
    throw new Error('Pending ML-KEM key does not match the signed offer');
  }
  return key;
}

function schedule(
  local: RelationshipKeyMaterial, peer: string, kemSecret: Buffer, transcript: Uint8Array,
) {
  const { publicKey, secretKey } = local.channelKeyPair;
  const jwk = { kty: 'OKP', crv: 'X25519' };
  const dh = crypto.diffieHellman({
    privateKey: crypto.createPrivateKey({ format: 'jwk', key: {
      ...jwk, x: Buffer.from(publicKey).toString('base64url'), d: Buffer.from(secretKey).toString('base64url'),
    } }),
    publicKey: crypto.createPublicKey({ format: 'jwk', key: {
      ...jwk, x: Buffer.from(peer, 'base64').toString('base64url'),
    } }),
  });
  const digest = crypto.createHash('sha256').update(transcript).digest();
  const input = Buffer.concat([dh, kemSecret]);
  const material = Buffer.from(crypto.hkdfSync('sha256', input, digest, HYBRID_CHANNEL_SUITE, 64));
  try {
    return {
      sharedKey: new Uint8Array(material.subarray(0, 32)),
      confirmation: crypto.createHmac('sha256', material.subarray(32)).update(digest).digest(),
    };
  } finally {
    material.fill(0);
    input.fill(0);
    dh.fill(0);
    kemSecret.fill(0);
  }
}

export function acceptHybridOffer(
  offer: ConsentOfferV2, publication: StoredPublication, local: RelationshipKeyMaterial,
) {
  const key = crypto.createPublicKey({
    key: Buffer.from(offer.hybrid!.publicKey, 'base64'), format: 'der', type: 'spki',
  });
  if (key.asymmetricKeyType !== 'ml-kem-768'
    || key.export({ format: 'der', type: 'spki' }).toString('base64') !== offer.hybrid!.publicKey) {
    throw new Error('Invalid ML-KEM-768 public key');
  }
  const kem = crypto.encapsulate(key);
  let sharedKey!: Uint8Array;
  const acceptance = createConsentAcceptV2(offer, publication.record, publication.keys, local, Date.now(), offer.expiresAt, {
    ciphertext: kem.ciphertext.toString('base64'),
    confirm(transcript) {
      const result = schedule(local, offer.senderChannelKey, kem.sharedKey, transcript);
      sharedKey = result.sharedKey;
      return result.confirmation.toString('base64');
    },
  });
  return { acceptance, sharedKey };
}

export function finishHybridOffer(
  offer: ConsentOfferV2, acceptance: ConsentAcceptV2, local: RelationshipKeyMaterial, secret?: string,
) {
  if (!acceptance.hybrid) throw new Error('Missing hybrid acceptance');
  const key = pendingKemKey(offer, secret);
  const kem = crypto.decapsulate(key, Buffer.from(acceptance.hybrid.ciphertext, 'base64'));
  const result = schedule(local, acceptance.senderChannelKey, kem, hybridConsentTranscriptV1(offer, acceptance));
  // ML-KEM implicit rejection also returns a secret for a corrupted ciphertext.
  if (!crypto.timingSafeEqual(result.confirmation, Buffer.from(acceptance.hybrid.confirmation, 'base64'))) {
    throw new Error('Hybrid channel key confirmation failed');
  }
  return result.sharedKey;
}

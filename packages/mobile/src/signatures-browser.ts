import { ed25519 } from '@noble/curves/ed25519';
import nacl from 'tweetnacl';

export function sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array {
  if (secretKey.length !== 64) throw new Error('Invalid Ed25519 secret key');
  const seed = secretKey.subarray(0, 32);
  if (!nacl.verify(ed25519.getPublicKey(seed), secretKey.subarray(32))) throw new Error('Invalid Ed25519 secret key');
  return ed25519.sign(message, seed);
}

export function verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  try {
    return ed25519.verify(signature, message, publicKey, { zip215: false });
  } catch {
    return false;
  }
}

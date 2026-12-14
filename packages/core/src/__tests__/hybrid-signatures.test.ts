import { createPublicKey, verify as nativeVerify } from 'node:crypto';
import { expect, it } from 'vitest';
import { exportIdentity, importIdentity, generateIdentity, sign, encodeBase64 } from '../crypto.js';
import { createHybridProof, hybridPublicKey, verifyHybridProof } from '../hybrid-signatures.js';
import { createMessage, parseMessage, serializeMessage, verifyMessage } from '../protocol.js';

it('restores a stable dual identity from an existing backup and verifies with OpenSSL', async () => {
  const identity = generateIdentity();
  const pin = hybridPublicKey(identity);
  const restored = await importIdentity(await exportIdentity(identity, 'password'), 'password');
  expect(restored.did).toBe(identity.did);
  expect(hybridPublicKey(restored)).toBe(pin);
  const msg = Buffer.from('challenge');
  const proof = createHybridProof('identity', msg, restored);
  const raw = Buffer.from(pin, 'base64');
  const key = createPublicKey({ format: 'der', type: 'spki', key: Buffer.concat([
    Buffer.from('308207b2300b0609608648016503040312038207a100', 'hex'), raw,
  ]) });
  const signed = Buffer.concat([Buffer.from('resonance/dual/ed25519+ml-dsa-65/v1\0identity\0'),
    identity.publicKey, raw, msg]);
  expect(nativeVerify(null, signed, key, Buffer.from(proof.signature, 'base64'))).toBe(true);
  expect(verifyHybridProof('identity', msg, identity.publicKey, proof, pin)).toBe(true);
  expect(verifyHybridProof('receipt', msg, identity.publicKey, proof)).toBe(false);
  expect(verifyHybridProof('identity', msg, generateIdentity().publicKey, proof)).toBe(false);
  // A valid classical binding alone must never suffice.
  const forged = Buffer.alloc(3309);
  const binding = encodeBase64(sign(Buffer.concat([signed, forged]), identity.secretKey));
  for (const bad of [null, { ...proof, extra: true }, { ...proof, suite: 'other' },
    { ...proof, publicKey: pin + '=' }, { ...proof, signature: forged.toString('base64'), binding },
    { ...proof, binding: 'x'.repeat(88) }]) {
    expect(verifyHybridProof('identity', msg, identity.publicKey, bad)).toBe(false);
  }
});

it('preserves legacy envelopes while rejecting stripped, replayed and substituted proofs', () => {
  const id = generateIdentity(), pin = hybridPublicKey(id);
  const original = createMessage('test', { n: 1 }, id);
  expect(verifyMessage(parseMessage(serializeMessage(original)))).toBe(true);
  expect(verifyMessage(original, undefined, pin)).toBe(false);
  const dual = parseMessage(serializeMessage(createMessage('test', { n: 2 }, id, true)));
  expect(verifyMessage(dual, undefined, pin)).toBe(true);
  expect(verifyMessage(dual, undefined, hybridPublicKey(generateIdentity()))).toBe(false);
  const { pqProof, ...stripped } = dual;
  expect(verifyMessage(stripped)).toBe(false);
  expect(verifyMessage({ ...original, pqProof })).toBe(false);
  expect(verifyMessage({ ...dual, timestamp: dual.timestamp + 1 })).toBe(false);
  expect(verifyMessage({ ...dual, pqProof: undefined })).toBe(false);
});

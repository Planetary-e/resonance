/**
 * Cryptographic primitives for Resonance identity and encryption.
 *
 * - Ed25519 keypairs for DID identity and message signing
 * - X25519 Diffie-Hellman for ephemeral key exchange
 * - XSalsa20-Poly1305 (box/secretbox) for encryption
 * - did:key method for decentralized identifiers
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import nacl from 'tweetnacl';
import naclUtil from 'tweetnacl-util';
import { createPrivateKey, createPublicKey, sign as signEd25519, verify as verifyEd25519, createHash, timingSafeEqual, type KeyObject } from 'node:crypto';
const { encodeBase64, decodeBase64, encodeUTF8, decodeUTF8 } = naclUtil;

// --- Base58 encoding (for did:key) ---

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function encodeBase58(bytes: Uint8Array): string {
  const digits = [0];
  for (const byte of bytes) {
    let carry = byte;
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  // Leading zeros
  let output = '';
  for (const byte of bytes) {
    if (byte !== 0) break;
    output += '1';
  }
  for (let i = digits.length - 1; i >= 0; i--) {
    output += BASE58_ALPHABET[digits[i]];
  }
  return output;
}

function decodeBase58(str: string): Uint8Array {
  const bytes = [0];
  for (const char of str) {
    const value = BASE58_ALPHABET.indexOf(char);
    if (value < 0) throw new Error(`Invalid base58 character: ${char}`);
    let carry = value;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  // Leading ones = leading zeros
  for (const char of str) {
    if (char !== '1') break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

// --- DID:key multicodec prefix for ed25519-pub ---
// 0xed01 = ed25519 public key multicodec
const ED25519_MULTICODEC_PREFIX = new Uint8Array([0xed, 0x01]);

// --- Identity ---

export interface Identity {
  /** Ed25519 public key (32 bytes) */
  publicKey: Uint8Array;
  /** Ed25519 secret key (64 bytes — includes public key) */
  secretKey: Uint8Array;
  /** DID string: did:key:z6Mk... */
  did: string;
}

/** Raw Ed25519 keypair without a persistent protocol identifier. */
export interface SigningKeyPair {
  /** Ed25519 public key (32 bytes) */
  publicKey: Uint8Array;
  /** Ed25519 secret key (64 bytes — includes public key) */
  secretKey: Uint8Array;
}

/** Generate an Ed25519 keypair for a scoped signing purpose. */
export function generateSigningKeyPair(): SigningKeyPair {
  const keyPair = nacl.sign.keyPair();
  return {
    publicKey: keyPair.publicKey,
    secretKey: keyPair.secretKey,
  };
}

/** Generate a new ed25519 identity (keypair + DID). */
export function generateIdentity(): Identity {
  const keyPair = generateSigningKeyPair();
  const did = publicKeyToDid(keyPair.publicKey);
  return {
    publicKey: keyPair.publicKey,
    secretKey: keyPair.secretKey,
    did,
  };
}

/** Convert an ed25519 public key to a did:key string. */
export function publicKeyToDid(publicKey: Uint8Array): string {
  const prefixed = new Uint8Array(ED25519_MULTICODEC_PREFIX.length + publicKey.length);
  prefixed.set(ED25519_MULTICODEC_PREFIX);
  prefixed.set(publicKey, ED25519_MULTICODEC_PREFIX.length);
  return `did:key:z${encodeBase58(prefixed)}`;
}

/** Extract the ed25519 public key from a did:key string. */
export function didToPublicKey(did: string): Uint8Array {
  if (!did.startsWith('did:key:z')) {
    throw new Error(`Invalid did:key format: ${did}`);
  }
  const decoded = decodeBase58(did.slice('did:key:z'.length));
  // Verify multicodec prefix
  if (decoded[0] !== 0xed || decoded[1] !== 0x01) {
    throw new Error('Invalid multicodec prefix for ed25519');
  }
  return decoded.slice(2);
}

// --- Signing ---

/** Sign a message with an ed25519 secret key. Returns the 64-byte signature. */
export function sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array {
  if (!(message instanceof Uint8Array) || !(secretKey instanceof Uint8Array) || secretKey.byteLength !== 64) throw new Error('Invalid Ed25519 signing input');
  // RFC 8410 wraps the 32-byte seed, while our existing NaCl key includes its
  // public half. Validate that half too: importing just the seed must not
  // silently accept a corrupted/mismatched retained key. No private-key cache.
  const encoded = Buffer.concat([ED25519_PKCS8_PREFIX, secretKey.subarray(0, 32)]);
  try {
    const key = createPrivateKey({ key: encoded, format: 'der', type: 'pkcs8' });
    const publicDer = createPublicKey(key).export({ format: 'der', type: 'spki' });
    if (!timingSafeEqual(publicDer.subarray(ED25519_SPKI_PREFIX.length), secretKey.subarray(32))) throw new Error('Invalid Ed25519 secret key');
    return Uint8Array.from(signEd25519(null, message, key));
  } finally { encoded.fill(0); }
}

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_VERIFICATION_KEYS = 512;
// Public keys only. Key by copied bytes, never a caller-owned mutable array.
// Successful verification admits a key; signatures themselves are never cached here.
const verificationKeys = new Map<string, KeyObject>();

/** Upper bounds include an allowance for each retained Buffer, digest, Map and bucket.
 * Temporary lookup copies are separately bounded by maxBytes (16 MiB combined).
 * This is disposable memory, never retained storage or a proof resource allowance. */
const MAX_SIGNATURE_REUSE_BYTES = 8 * 1024 * 1024;
const MAX_SIGNATURE_REUSE_ENTRIES = 4096;
const SIGNATURE_REUSE_ENTRY_OVERHEAD = 1024;
export interface SuccessfulEd25519VerificationUsage {
  attempts: number; primitiveCalls: number; hits: number; entries: number; retainedBytes: number;
}
interface SignatureReuseScope {
  active: boolean; check: () => void; maxEntries: number; maxBytes: number;
  entries: Map<string, Buffer[]>; usage: SuccessfulEd25519VerificationUsage;
}
const signatureReuse = new AsyncLocalStorage<SignatureReuseScope>();
/** Own exactly one asynchronous operation. Nested/concurrent operations get fresh
 * scopes; even detached child tasks lose reuse when their owner settles. A hit
 * proves only the primitive signature, never schema/context/freshness/ancestry.
 * The operation's existing deadline, cancellation and counters belong in check.
 * Smaller limits are useful for constrained callers; saturation simply verifies.
 */
export async function withSuccessfulEd25519VerificationReuse<T>(
  options: { check: () => void; maxEntries?: number; maxBytes?: number },
  work: (usage: () => Readonly<SuccessfulEd25519VerificationUsage>) => T | Promise<T>,
): Promise<T> {
  const maxEntries = options.maxEntries ?? MAX_SIGNATURE_REUSE_ENTRIES, maxBytes = options.maxBytes ?? MAX_SIGNATURE_REUSE_BYTES;
  if (typeof options.check !== 'function' || !Number.isSafeInteger(maxEntries) || maxEntries < 0 || maxEntries > MAX_SIGNATURE_REUSE_ENTRIES
    || !Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > MAX_SIGNATURE_REUSE_BYTES) throw new Error('Invalid Ed25519 verification reuse bounds');
  const scope: SignatureReuseScope = { active: true, check: options.check, maxEntries, maxBytes, entries: new Map(),
    usage: { attempts: 0, primitiveCalls: 0, hits: 0, entries: 0, retainedBytes: 0 } };
  return signatureReuse.run(scope, async () => {
    try { scope.check(); const result = await work(() => Object.freeze({ ...scope.usage })); scope.check(); return result; }
    finally { scope.active = false; scope.entries.clear(); scope.usage.entries = 0; scope.usage.retainedBytes = 0; }
  });
}

/** Verify an Ed25519 signature, rejecting malformed and noncanonical signatures. */
export function verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  if (!(message instanceof Uint8Array) || !(signature instanceof Uint8Array) || !(publicKey instanceof Uint8Array)
    || signature.byteLength !== 64 || publicKey.byteLength !== 32) return false;
  const scope = signatureReuse.getStore();
  if (!scope?.active) return verifyPrimitive(message, signature, publicKey);
  scope.check(); scope.usage.attempts++;
  const length = 32 + 64 + message.byteLength, cost = length + SIGNATURE_REUSE_ENTRY_OVERHEAD;
  // Oversized input cannot allocate an unbounded lookup copy. No admission when
  // saturated, but existing entries can still hit without resetting any counter.
  if (cost > scope.maxBytes) {
    scope.usage.primitiveCalls++; const valid = verifyPrimitive(message, signature, publicKey); scope.check(); return valid;
  }
  // One immutable snapshot supplies BOTH lookup equality and the primitive input.
  // The prefix fixes Ed25519/null algorithm; fixed key/signature sizes frame the
  // complete message, which already contains its protocol signing domain.
  const bytes = Buffer.allocUnsafe(length);
  bytes.set(publicKey, 0); bytes.set(signature, 32); bytes.set(message, 96);
  const id = createHash('sha256').update('resonance:successful-ed25519:null:v1\n').update(bytes).digest('hex');
  if (scope.entries.get(id)?.some(prior => prior.equals(bytes))) {
    scope.usage.hits++; scope.check(); return true;
  }
  scope.usage.primitiveCalls++;
  const valid = verifyPrimitive(bytes.subarray(96), bytes.subarray(32, 96), bytes.subarray(0, 32));
  scope.check();
  if (valid && scope.usage.entries < scope.maxEntries && scope.usage.retainedBytes + cost <= scope.maxBytes) {
    const bucket = scope.entries.get(id);
    if (bucket) bucket.push(bytes); else scope.entries.set(id, [bytes]);
    scope.usage.entries++; scope.usage.retainedBytes += cost;
  }
  return valid;
}

/** Verify an Ed25519 signature, rejecting malformed and noncanonical signatures. */
function verifyPrimitive(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  if (!(message instanceof Uint8Array) || !(signature instanceof Uint8Array) || !(publicKey instanceof Uint8Array)
    || signature.byteLength !== 64 || publicKey.byteLength !== 32) return false;
  try {
    const bytes = Buffer.from(publicKey), id = bytes.toString('hex');
    const key = verificationKeys.get(id) ?? createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, bytes]), format: 'der', type: 'spki',
    });
    if (!verifyEd25519(null, message, key, signature)) return false;
    verificationKeys.delete(id);
    verificationKeys.set(id, key);
    if (verificationKeys.size > MAX_VERIFICATION_KEYS) verificationKeys.delete(verificationKeys.keys().next().value!);
    return true;
  } catch {
    return false;
  }
}

/** SHA-512 digest used for deterministic protocol identifiers. */
export function sha512(message: Uint8Array): Uint8Array {
  return nacl.hash(message);
}

// --- Box Encryption (asymmetric, for consent messages) ---

export interface BoxResult {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

/**
 * Encrypt a message for a recipient using public-key authenticated encryption.
 * Uses X25519 + XSalsa20-Poly1305 (nacl.box).
 *
 * Note: tweetnacl.box expects X25519 keys, but ed25519 sign keys can be
 * converted. We use nacl.box.keyPair() for encryption keys separately.
 */
export function boxEncrypt(
  message: Uint8Array,
  recipientPublicKey: Uint8Array,
  senderSecretKey: Uint8Array,
): BoxResult {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const ciphertext = nacl.box(message, nonce, recipientPublicKey, senderSecretKey);
  if (!ciphertext) throw new Error('Encryption failed');
  return { nonce, ciphertext };
}

/** Decrypt a box-encrypted message. Returns null if decryption fails. */
export function boxDecrypt(
  ciphertext: Uint8Array,
  nonce: Uint8Array,
  senderPublicKey: Uint8Array,
  recipientSecretKey: Uint8Array,
): Uint8Array | null {
  return nacl.box.open(ciphertext, nonce, senderPublicKey, recipientSecretKey);
}

// --- Key Exchange (for direct channels) ---

export interface KeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/** Generate an ephemeral X25519 keypair for Diffie-Hellman key exchange. */
export function generateEphemeralKeyPair(): KeyPair {
  return nacl.box.keyPair();
}

/** Derive a shared secret from X25519 DH. Both parties get the same key. */
export function deriveSharedSecret(mySecretKey: Uint8Array, theirPublicKey: Uint8Array): Uint8Array {
  return nacl.box.before(theirPublicKey, mySecretKey);
}

// --- Symmetric Encryption (for direct channel stream) ---

export interface SecretBoxResult {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

/** Encrypt with a shared symmetric key (XSalsa20-Poly1305). */
export function secretboxEncrypt(message: Uint8Array, key: Uint8Array): SecretBoxResult {
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const ciphertext = nacl.secretbox(message, nonce, key);
  if (!ciphertext) throw new Error('Encryption failed');
  return { nonce, ciphertext };
}

/** Decrypt with a shared symmetric key. Returns null if decryption fails. */
export function secretboxDecrypt(
  ciphertext: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Uint8Array | null {
  return nacl.secretbox.open(ciphertext, nonce, key);
}

// --- Key Export/Import ---

/** Derive a 32-byte key from a password using Argon2id. */
async function deriveKeyFromPassword(password: string, salt: Uint8Array): Promise<Uint8Array> {
  // Both backends produce the v2 identity format. Native execution is opt-in
  // while resource controls compare the lifetime of the 64 MiB scratch arena.
  if (process.env.RESONANCE_EXPERIMENTAL_NATIVE_IDENTITY_KDF === '1') {
    if (!password.length) throw new Error('Password must be specified');
    const { argon2 } = await import('node:crypto');
    if (typeof argon2 !== 'function') throw new Error('Native identity Argon2id unavailable');
    return new Promise<Uint8Array>((resolve, reject) => {
      argon2('argon2id', { message: password, nonce: salt, parallelism: 1, passes: 3, memory: 65536, tagLength: 32 },
        (error, key) => { if (error) reject(error); else resolve(key); });
    });
  }
  const { argon2id } = await import('hash-wasm');
  const hash = await argon2id({
    password,
    salt,
    parallelism: 1,
    iterations: 3,
    memorySize: 65536, // 64 MiB
    hashLength: 32,
    outputType: 'binary',
  });
  return new Uint8Array(hash);
}

/** Legacy key derivation (for reading v1 identity files). */
function deriveKeyLegacy(password: string): Uint8Array {
  return nacl.hash(decodeUTF8(password)).slice(0, nacl.secretbox.keyLength);
}

/** Export an identity encrypted with a password (Argon2id KDF). */
export async function exportIdentity(identity: Identity, password: string): Promise<string> {
  validateIdentity(identity);
  if (typeof password !== 'string') throw new Error('Invalid identity password');
  // Capture caller-owned bytes before the asynchronous password derivation.
  const salt = nacl.randomBytes(16), data = decodeUTF8(JSON.stringify({
    publicKey: encodeBase64(identity.publicKey), secretKey: encodeBase64(identity.secretKey), did: identity.did,
  }));
  let key: Uint8Array | undefined;
  try {
    key = await deriveKeyFromPassword(password, salt);
    const { nonce, ciphertext } = secretboxEncrypt(data, key);
    return JSON.stringify({ version: 2, salt: encodeBase64(salt), nonce: encodeBase64(nonce), ciphertext: encodeBase64(ciphertext) });
  } finally { key?.fill(0); data.fill(0); }
}

export const MAX_ENCRYPTED_IDENTITY_BYTES = 4096;
function exactIdentityFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...fields].sort().join(',');
}
function identityBytes(value: unknown, size?: number): Uint8Array {
  if (typeof value !== 'string' || value.length > MAX_ENCRYPTED_IDENTITY_BYTES) throw new Error('Invalid encrypted identity bytes');
  const bytes = decodeBase64(value);
  if (encodeBase64(bytes) !== value || (size !== undefined && bytes.length !== size)) throw new Error('Invalid encrypted identity bytes');
  return bytes;
}
function validateIdentity(value: Identity): void {
  if (!(value?.publicKey instanceof Uint8Array) || value.publicKey.length !== 32
    || !(value.secretKey instanceof Uint8Array) || value.secretKey.length !== 64
    || value.did !== publicKeyToDid(value.publicKey)) throw new Error('Invalid identity key or identifier');
  const derived = nacl.sign.keyPair.fromSeed(value.secretKey.subarray(0, 32));
  try {
    if (!nacl.verify(derived.publicKey, value.publicKey) || !nacl.verify(derived.secretKey, value.secretKey)) throw new Error('Identity signing keys do not match');
  } finally { derived.secretKey.fill(0); }
}

/** Import an identity from an encrypted export. Supports v1 (SHA-512) and v2 (Argon2id). */
export async function importIdentity(encrypted: string, password: string): Promise<Identity> {
  if (typeof encrypted !== 'string' || Buffer.byteLength(encrypted) > MAX_ENCRYPTED_IDENTITY_BYTES
    || typeof password !== 'string') throw new Error('Invalid encrypted identity');
  const parsed: unknown = JSON.parse(encrypted);
  const modern = exactIdentityFields(parsed, ['version', 'salt', 'nonce', 'ciphertext']) && parsed.version === 2;
  const legacy = (exactIdentityFields(parsed, ['version', 'nonce', 'ciphertext']) && parsed.version === 1)
    || exactIdentityFields(parsed, ['nonce', 'ciphertext']);
  if (!modern && !legacy) throw new Error('Unsupported encrypted identity format');
  const envelope = parsed as Record<string, unknown>;
  const nonce = identityBytes(envelope.nonce, nacl.secretbox.nonceLength), ciphertext = identityBytes(envelope.ciphertext);
  if (ciphertext.length < nacl.secretbox.overheadLength) throw new Error('Invalid identity ciphertext');
  const salt = modern ? identityBytes(envelope.salt, 16) : undefined;
  let key: Uint8Array | undefined, decrypted: Uint8Array | null = null, secretKey: Uint8Array | undefined;
  try {
    key = salt ? await deriveKeyFromPassword(password, salt) : deriveKeyLegacy(password);
    decrypted = secretboxDecrypt(ciphertext, nonce, key);
    if (!decrypted) throw new Error('Decryption failed — wrong password?');
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decrypted));
    if (!exactIdentityFields(data, ['publicKey', 'secretKey', 'did']) || typeof data.did !== 'string') throw new Error('Invalid identity plaintext');
    const publicKey = identityBytes(data.publicKey, 32); secretKey = identityBytes(data.secretKey, 64);
    const identity = { publicKey, secretKey, did: data.did }; validateIdentity(identity);
    secretKey = undefined; return identity;
  } finally { key?.fill(0); decrypted?.fill(0); secretKey?.fill(0); }
}

// --- Encoding helpers (re-exported for protocol use) ---

export { encodeBase64, decodeBase64, encodeUTF8, decodeUTF8 };

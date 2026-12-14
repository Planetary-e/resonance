import { AsyncLocalStorage } from 'node:async_hooks';
import { createPrivateKey, createPublicKey, sign as signEd25519, verify as verifyEd25519, createHash, timingSafeEqual, type KeyObject } from 'node:crypto';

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

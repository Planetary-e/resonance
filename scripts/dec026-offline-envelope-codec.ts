// Offline codec only. No transport imports this file. No compression of secrets.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
const MAX = 512 * 1024;
const FULL = Buffer.from('RSC2'), PREFIX = Buffer.from('RSC1');
/** Replace one public canonical Base64 string with its original bytes. */
export function pack(raw: Uint8Array | string, ciphertext: string, prefix: boolean | number = false, fieldName = 'ciphertext'): Buffer {
  const old = Buffer.from(raw);
  if (old.length > MAX) throw new Error('Legacy cap');
  const marker = Buffer.from(JSON.stringify(fieldName) + ':"' + ciphertext + '"');
  const start = old.indexOf(marker);
  if (start < 0 || old.indexOf(marker, start + 1) >= 0) throw new Error('Unique ciphertext required');
  const position = start + Buffer.byteLength(JSON.stringify(fieldName) + ':"');
  const chars = typeof prefix === 'number' ? prefix : 10920;
  const text = prefix ? ciphertext.slice(0, chars) : ciphertext;
  const bytes = Buffer.from(text, 'base64');
  if (!text.length || bytes.toString('base64') !== text || (prefix && bytes.length !== chars * 3 / 4)) throw new Error('Canonical Base64 required');
  const header = Buffer.alloc(prefix ? 8 : 12);
  (prefix === 8300 ? Buffer.from('RSC3') : prefix ? PREFIX : FULL).copy(header); header.writeUInt32BE(position, 4);
  if (!prefix) header.writeUInt32BE(text.length + (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0), 8);
  return Buffer.concat([header, old.subarray(0, position), bytes, old.subarray(position + text.length)]);
}
export function unpack(raw: Uint8Array): Buffer {
  const carrier = Buffer.from(raw);
  if (carrier.length < 8 || carrier.length > MAX) throw new Error('Carrier cap');
  const compact = carrier.subarray(0, 4).equals(Buffer.from('RSC3'));
  const prefix = compact || carrier.subarray(0, 4).equals(PREFIX);
  if (!prefix && !carrier.subarray(0, 4).equals(FULL)) throw new Error('Carrier format');
  const header = prefix ? 8 : 12;
  if (carrier.length < header) throw new Error('Carrier header');
  const field = prefix ? (compact ? 8300 : 10920) : carrier.readUInt32BE(8);
  const padding = prefix ? 0 : field % 4, encoded = field - padding;
  if (!encoded || padding > 2 || encoded > MAX || encoded % 4) throw new Error('Carrier lengths');
  const decoded = encoded * 3 / 4 - padding, position = carrier.readUInt32BE(4);
  const legacy = carrier.length - header + encoded - decoded;
  if (legacy > MAX || decoded < 1 || position + decoded > carrier.length - header) throw new Error('Carrier region');
  const bytes = carrier.subarray(header + position, header + position + decoded);
  const text = bytes.toString('base64');
  if (text.length !== encoded) throw new Error('Carrier canonical length');
  return Buffer.concat([carrier.subarray(header, header + position), Buffer.from(text), carrier.subarray(header + position + decoded)]);
}
/** Applied only before entry AEAD and reversed before the original entry parser. */
export function packEntry(raw: Uint8Array): Uint8Array {
  const value = JSON.parse(Buffer.from(raw).toString());
  if (value.kind !== 'private-forward' || value.destination?.stage !== 'destination') throw new Error('Entry instruction required');
  return pack(raw, value.destination.ciphertext);
}
export function checks(): number {
  const text = Buffer.alloc(8208, 71).toString('base64');
  for (const prefix of [false, true]) {
    const old = Buffer.from(JSON.stringify({ ciphertext: text })), packed = pack(old, text, prefix);
    assert.deepEqual(unpack(packed), old);
    const wrongOffset = Buffer.from(packed); wrongOffset.writeUInt32BE(MAX, 4);
    assert.throws(() => unpack(wrongOffset));
    assert.throws(() => unpack(packed.subarray(0, 7)));
    assert.throws(() => unpack(Buffer.alloc(MAX + 1)));
  }
  const full = pack(JSON.stringify({ ciphertext: text }), text);
  const wrongPadding = Buffer.from(full); wrongPadding.writeUInt32BE(10947, 8);
  assert.throws(() => unpack(wrongPadding));
  assert.throws(() => pack(JSON.stringify({ a: { ciphertext: text }, b: { ciphertext: text } }), text));
  assert.throws(() => pack(JSON.stringify({ ciphertext: 'not canonical!' }), 'not canonical!'));
  return 11;
}

const OLD_BUCKETS = [8, 16, 32, 64, 128, 256].map(n => n * 1024);
// All safe-integer expiry widths1..16 share one target per ORIGINAL bucket.
const METADATA_WIDTHS = Array.from({ length: 16 }, (_, i) => 204 + i);
const newBucket = (old: number) => Math.max(...METADATA_WIDTHS.map(m => 3 * Math.floor((old - 4 - m) / 4) + m + 12 + 4));
function destinationPayload(raw: Uint8Array): { data: string; metadata: number } {
  const value = JSON.parse(Buffer.from(raw).toString());
  const canonical = { version: 1, kind: 'private-payload', requestId: value.requestId, expiresAt: value.expiresAt, data: value.data, responseKey: value.responseKey };
  if (value.version !== 1 || value.kind !== 'private-payload' || typeof value.data !== 'string'
    || typeof value.requestId !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(value.requestId) || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < 0
    || typeof value.responseKey !== 'string' || Buffer.from(value.responseKey, 'base64').length !== 65
    || Buffer.from(value.responseKey, 'base64').toString('base64') !== value.responseKey
    || Buffer.from(value.data, 'base64').length < 1 || Buffer.from(value.data, 'base64').length > 190 * 1024
    || Buffer.from(value.data, 'base64').toString('base64') !== value.data
    || JSON.stringify(canonical) !== Buffer.from(raw).toString()) throw new Error('Noncanonical destination payload');
  const metadata = 203 + String(value.expiresAt).length;
  if (raw.length - value.data.length !== metadata || !METADATA_WIDTHS.includes(metadata)) throw new Error('Destination metadata bound');
  return { data: value.data, metadata };
}
export function padDestination(raw: Uint8Array): Uint8Array {
  const value = destinationPayload(raw);
  const bucket = OLD_BUCKETS.find(n => raw.length + 4 <= n);
  if (!bucket) throw new Error('Original padding cap');
  const encoded = pack(raw, value.data, false, 'data');
  const padded = randomBytes(newBucket(bucket));
  if (encoded.length + 4 > padded.length) throw new Error('Compact padding cap');
  padded.writeUInt32BE(encoded.length); padded.set(encoded, 4);
  return padded;
}
export function unpadDestination(raw: Uint8Array): Uint8Array {
  const padded = Buffer.from(raw);
  const bucket = OLD_BUCKETS.find(n => newBucket(n) === padded.length);
  if (!bucket || padded.length < 4) throw new Error('Compact bucket');
  const length = padded.readUInt32BE();
  if (!length || length + 4 > padded.length) throw new Error('Compact length');
  const decoded = unpack(padded.subarray(4, length + 4));
  destinationPayload(decoded);
  if (OLD_BUCKETS.find(n => decoded.length + 4 <= n) !== bucket) throw new Error('Original bucket mismatch');
  return decoded;
}
export const destinationBucketMap = OLD_BUCKETS.map(old => ({ old, compact: newBucket(old), maximumRawApplicationAcrossTimestampWidths: Math.min(190 * 1024, 3 * Math.floor((old - 4 - Math.min(...METADATA_WIDTHS)) / 4)), metadataMinimum: 204, metadataMaximum: 219 }));

const b64Length = (n: number) => 4 * Math.ceil(n / 3);
export function oldForwardLength(raw: Uint8Array): number {
  const value = JSON.parse(Buffer.from(raw).toString());
  const cipherBytes = Buffer.from(value.destination.ciphertext, 'base64').length;
  const bucket = destinationBucketMap.find(n => n.compact + 16 === cipherBytes);
  if (!bucket) throw new Error('Compact destination ciphertext class');
  return raw.length + b64Length(bucket.old + 16) - b64Length(bucket.compact + 16);
}
// Pad to a function only of the ORIGINAL forward length. Variable descriptor
// metadata must not split an old class when request bucket representation shrinks.
export function packCompactForward(raw: string, ciphertext: string): Buffer {
  const body = pack(raw, ciphertext, 8300);
  const size = oldForwardLength(Buffer.from(raw)) - 4703;
  if (size > MAX || body.length + 4 > size) throw new Error('Compact forward class cap');
  const result = randomBytes(size); result.writeUInt32BE(body.length); result.set(body, 4);
  return result;
}
export function unpackCompactForward(raw: Uint8Array): Buffer {
  const carrier = Buffer.from(raw);
  if (carrier.length < 4 || carrier.length > MAX) throw new Error('Compact forward cap');
  const size = carrier.readUInt32BE();
  if (size < 8 || size + 4 > carrier.length) throw new Error('Compact forward body');
  const decoded = unpack(carrier.subarray(4, 4 + size));
  if (oldForwardLength(decoded) - 4703 !== carrier.length) throw new Error('Compact forward observable class');
  return decoded;
}

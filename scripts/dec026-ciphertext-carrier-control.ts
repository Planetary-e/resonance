// Offline design control for completed, trusted V1 serializations. No runtime imports this module.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';

const prefixChars = 10_920;
const packedBytes = 8_190;
const maxLegacyBytes = 512 * 1024;
const headerBytes = 8;
const tag = Buffer.from('RSC1');

function unpack(carrier: Buffer): Buffer {
  const size = carrier.length + prefixChars - packedBytes - headerBytes;
  if (carrier.length < headerBytes + packedBytes || size > maxLegacyBytes || !carrier.subarray(0, 4).equals(tag)) {
    throw new Error('Invalid experiment carrier');
  }
  const position = headerBytes + carrier.readUInt32BE(4);
  if (position + packedBytes > carrier.length) throw new Error('Invalid packed region');
  const encoded = carrier.subarray(position, position + packedBytes).toString('base64');
  return Buffer.concat([carrier.subarray(headerBytes, position), Buffer.from(encoded), carrier.subarray(position + packedBytes)]);
}

export function measureCiphertextCarrier(raw: string, ciphertext: string): number {
  const legacy = Buffer.from(raw);
  assert.ok(legacy.length <= maxLegacyBytes);
  const marker = Buffer.from('"ciphertext":"' + ciphertext + '"');
  const start = legacy.indexOf(marker);
  assert.ok(start >= 0);
  assert.equal(legacy.indexOf(marker, start + marker.length), -1);
  const position = start + Buffer.byteLength('"ciphertext":"');
  const text = ciphertext.slice(0, prefixChars);
  assert.match(text, /^[A-Za-z0-9+/]+$/);
  assert.equal(text.length, prefixChars);
  const packed = Buffer.from(text, 'base64');
  assert.equal(packed.length, packedBytes);
  const header = Buffer.alloc(headerBytes);
  tag.copy(header);
  header.writeUInt32BE(position, 4);
  const carrier = Buffer.concat([header, legacy.subarray(0, position), packed, legacy.subarray(position + prefixChars)]);
  assert.deepEqual(unpack(carrier), legacy);
  assert.equal(legacy.length - carrier.length, 2_722);
  const invalid = Buffer.from(carrier);
  invalid.writeUInt32BE(invalid.length, 4);
  assert.throws(() => unpack(invalid), /packed region/);
  assert.throws(() => unpack(carrier.subarray(0, headerBytes)), /Invalid experiment/);
  return carrier.length;
}

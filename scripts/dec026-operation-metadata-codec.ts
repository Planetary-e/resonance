/** Experimental fixture carrier only. Never imported by product transports. */
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
export const METADATA_SLOT_BYTES = 512;
const HEADER = 43, MAX_RESTORED = 65536, MAGIC = Buffer.from('RDM1');
/** Dictionary is the same public whole-cohort snapshot for every participant. */
export function metadataDictionary(publicSnapshot: unknown): Buffer {
  const syntax = '{"type":"relay_peer_request","request":{"version":1,"kind":"relay-peer-request","requestId":"","requestKey":"","supportedGroups":[],"maxPeers":32,"createdAt":0,"expiresAt":0,"signature":""}}' +
    '{"type":"relay_peer_response","response":{"version":1,"kind":"relay-peer-response","responderId":"","responderKey":"","transportKey":{},"descriptors":[],"createdAt":0,"expiresAt":0,"signature":""}}' +
    '{"type":"private_discovery_request","version":1,"targetEndpoint":"","peerRequest":{},"createdAt":0,"expiresAt":0}' +
    '{"type":"private_discovery_response","id":"","from":"","timestamp":0,"payload":{"version":1,"requestId":"","targetEndpoint":"","destinationRemoteAddress":"","peerResponse":{}},"signature":""}';
  const value = Buffer.from(JSON.stringify(publicSnapshot) + syntax);
  if (value.length > 32768) throw Error('Public dictionary exceeds fixture bound');
  return value;
}
export function packMetadata(raw: string, dictionary: Buffer): Buffer {
  const bytes = Buffer.from(raw);
  if (bytes.length > MAX_RESTORED) throw Error('Metadata exceeds restored bound');
  const compressed = deflateRawSync(bytes, { dictionary, level: 9 });
  if (compressed.length > METADATA_SLOT_BYTES - HEADER) throw Error('Metadata slot overflow');
  const out = Buffer.alloc(METADATA_SLOT_BYTES);
  MAGIC.copy(out); out[4] = 0; out.writeUInt32BE(bytes.length, 5); out.writeUInt16BE(compressed.length, 9);
  createHash('sha256').update(bytes).digest().copy(out, 11); compressed.copy(out, HEADER);
  return out;
}
export function unpackMetadata(input: Uint8Array, dictionary: Buffer): string {
  if (input.byteLength !== METADATA_SLOT_BYTES) throw Error('Metadata slot length invalid');
  const wire = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (!wire.subarray(0, 4).equals(MAGIC) || wire[4] !== 0) throw Error('Metadata slot unavailable');
  const size = wire.readUInt32BE(5), length = wire.readUInt16BE(9);
  if (size > MAX_RESTORED || length > METADATA_SLOT_BYTES - HEADER || !length
    || wire.subarray(HEADER + length).some(value => value !== 0)) throw Error('Metadata slot header invalid');
  const restored = inflateRawSync(wire.subarray(HEADER, HEADER + length), { dictionary, maxOutputLength: MAX_RESTORED });
  if (restored.length !== size || !createHash('sha256').update(restored).digest().equals(wire.subarray(11, 43))) throw Error('Metadata dictionary mismatch');
  const raw = restored.toString('utf8');
  if (!Buffer.from(raw).equals(restored)) throw Error('Metadata is not UTF8');
  return raw;
}
/** Fixed public failure shape; no conditional full document fallback. */
export function unavailableMetadata(): Buffer { const out = Buffer.alloc(METADATA_SLOT_BYTES); MAGIC.copy(out); out[4] = 1; return out; }

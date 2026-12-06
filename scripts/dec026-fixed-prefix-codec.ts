/** Offline/codec-fixture only. No product transport imports this module. */
import { Buffer } from 'node:buffer';
import { parsePrivateRequestLayerV1, parsePrivateResponseV1 } from '../packages/core/src/private-envelope.js';
import { parseRelayPrivateForwardV1 } from '../packages/core/src/private-forward.js';
export const FIXED_PREFIX_CHARS = 10920;
export const FIXED_PREFIX_BYTES = 8190;
export const FIXED_PREFIX_HEADER = 8;
export const FIXED_PREFIX_SAVING = 2722;
export const MAX_FIXED_PREFIX_LEGACY_BYTES = 512 * 1024;
const MAGIC = Buffer.from('RSC1');
function ciphertext(raw: string): string {
    const parsed = JSON.parse(raw);
    if (parsed.stage === 'entry')
        return parsePrivateRequestLayerV1(raw).ciphertext;
    if (parsed.type === 'private_response')
        return parsePrivateResponseV1(raw).ciphertext;
    return parseRelayPrivateForwardV1(raw).destination.ciphertext;
}
export function packFixedPrefix(raw: string): Buffer {
    const bytes = Buffer.from(raw, 'utf8');
    if (bytes.length > MAX_FIXED_PREFIX_LEGACY_BYTES)
        throw Error('Legacy frame exceeds bound');
    const field = ciphertext(raw), marker = Buffer.from('"ciphertext":"' + field + '"');
    const start = bytes.indexOf(marker);
    if (start < 0 || bytes.indexOf(marker, start + marker.length) !== -1)
        throw Error('Ciphertext marker not unique/canonical');
    const position = start + Buffer.byteLength('"ciphertext":"');
    const prefix = field.slice(0, FIXED_PREFIX_CHARS);
    if (prefix.length !== FIXED_PREFIX_CHARS || !/^[A-Za-z0-9+/]+$/.test(prefix))
        throw Error('Ineligible ciphertext prefix');
    const binary = Buffer.from(prefix, 'base64');
    if (binary.length !== FIXED_PREFIX_BYTES || binary.toString('base64') !== prefix)
        throw Error('Noncanonical prefix');
    const header = Buffer.alloc(FIXED_PREFIX_HEADER);
    MAGIC.copy(header);
    header.writeUInt32BE(position, 4);
    return Buffer.concat([
        header, bytes.subarray(0, position), binary, bytes.subarray(position + FIXED_PREFIX_CHARS)
    ]);
}
export function unpackFixedPrefix(input: Uint8Array): Buffer {
    // Check expansion before copying, encoding or parsing any attacker-controlled data.
    const size = input.byteLength + FIXED_PREFIX_SAVING;
    if (input.byteLength < FIXED_PREFIX_HEADER + FIXED_PREFIX_BYTES || size > MAX_FIXED_PREFIX_LEGACY_BYTES)
        throw Error('Carrier size out of bounds');
    const wire = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    if (!wire.subarray(0, 4).equals(MAGIC))
        throw Error('Unknown carrier');
    const offset = wire.readUInt32BE(4), position = offset + FIXED_PREFIX_HEADER;
    if (offset < 14 || position + FIXED_PREFIX_BYTES > wire.length)
        throw Error('Carrier offset out of bounds');
    const restored = Buffer.concat([wire.subarray(FIXED_PREFIX_HEADER, position), Buffer.from(wire.subarray(position, position + FIXED_PREFIX_BYTES).toString('base64')), wire.subarray(position + FIXED_PREFIX_BYTES)]);
    if (restored.length !== size)
        throw Error('Carrier reconstruction mismatch');
    const raw = restored.toString('utf8');
    if (!Buffer.from(raw).equals(restored) || !packFixedPrefix(raw).equals(wire))
        throw Error('Carrier noncanonical or wrong field');
    return restored;
}

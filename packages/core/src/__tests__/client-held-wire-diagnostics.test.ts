import { describe, expect, it } from 'vitest';
import { DiagnosticWireParser, diagnosticDigest, occurrenceDigest, prepareDiagnosticWire } from '../index.js';
import { EventEmitter } from 'node:events';
const key = new Uint8Array(32).fill(61);
function frame(value: string, opcode = 1, fin = true, masked = false) {
  const data = Buffer.from(value), mask = Buffer.from([1, 7, 11, 13]);
  const header = Buffer.from([(fin ? 128 : 0) | opcode, (masked ? 128 : 0) | (data.length < 126 ? data.length : 126), ...(data.length < 126 ? [] : [data.length >> 8, data.length & 255]), ...(masked ? mask : [])]);
  return Buffer.concat([header, Buffer.from(data.map((byte, i) => byte ^ (masked ? mask[i % 4] : 0)))]);
}
describe('independent WS stream oracle', () => {
  it.each([false, true])('parses split/coalesced fragmented/empty DATA with controls (masked=%s)', masked => {
    const parser = new DiagnosticWireParser(masked, key);
    const chunks = Buffer.concat([frame('hel', 1, false, masked), frame('ping', 9, true, masked), frame('lo', 0, true, masked), frame('', 2, true, masked), frame('x'.repeat(130), 1, true, masked)]);
    const original = Buffer.from(chunks);
    for (let i = 0; i < chunks.length; i++) parser.feed(chunks.subarray(i, i + 1));
    expect(parser.finish()).toBe(true);
    let digest = ''; for (const raw of ['hello', '', 'x'.repeat(130)]) digest = occurrenceDigest(digest, Buffer.byteLength(raw), diagnosticDigest(raw, key), key);
    expect(parser.summary).toEqual({ messages: 3, payloadBytes: 135, digest, controls: 1 });
    expect(chunks).toEqual(original);
    const coalesced = new DiagnosticWireParser(masked, key); coalesced.feed(chunks); coalesced.finish();
    expect(coalesced.summary).toEqual(parser.summary);
  });
  it('fails closed for unsupported, noncanonical and incomplete streams', () => {
    for (const bytes of [Buffer.from([193, 0]), Buffer.from([131, 0]), Buffer.from([128, 0]), Buffer.from([1, 0]), Buffer.from([129, 126, 0, 1, 0]), Buffer.from([129, 1]), Buffer.from([129]), frame('masked', 1, true, true)]) {
      const parser = new DiagnosticWireParser(false, key); parser.feed(bytes); expect(parser.finish(), bytes.toString('hex')).toBe(false);
    }
  });
  it('hooks before upgrade head, preserves string sender frames, and fails closed on write failure or late installation', () => {
    class Mock extends EventEmitter {
      _isServer = false; _socket?: object; _receiver: any; _sender: any;
      setSocket() { this._receiver = { write: () => true }; this._sender = { sendFrame: (_parts: any[]) => { throw new Error('write failed'); } }; this._receiver.write(frame('head')); }
    }
    const socket = new Mock(); const snapshot = prepareDiagnosticWire(socket, key)!;
    socket.setSocket(); expect(() => socket._sender.sendFrame([Buffer.from([129, 128 | 1]), Buffer.from([0, 0, 0, 0]), 'x'])).toThrow('write failed');
    socket.emit('close'); expect(snapshot().valid).toBe(false); expect(snapshot().received.messages).toBe(1);
    const partial = new Mock(); partial.setSocket = function () { this._receiver = { write: () => true }; };
    const incomplete = prepareDiagnosticWire(partial, key)!; partial.setSocket(); partial.emit('close'); expect(incomplete().valid).toBe(false);
    const late = new Mock(); late._socket = {}; const missing = prepareDiagnosticWire(late, key)!; late.emit('close'); expect(missing().valid).toBe(false);
  });
});

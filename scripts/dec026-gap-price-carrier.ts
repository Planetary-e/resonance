/** Isolated transport adapter for one sequential pricing control. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { packFixedPrefix, unpackFixedPrefix, MAX_FIXED_PREFIX_LEGACY_BYTES } from './dec026-fixed-prefix-codec.js';

export function installGapPriceCarrier() {
  const prototype = WebSocket.prototype;
  const originalSend = prototype.send, originalEmit = prototype.emit;
  const savedEmit = Object.getOwnPropertyDescriptor(prototype, 'emit');
  const sent = new Map<string, { bytes: Buffer; phase: string }>();
  const restored = new Map<string, number>();
  let phase = 'setup';
  function digest(bytes: Buffer) { return createHash('sha256').update(bytes).digest('hex'); }

  prototype.send = function (data, ...args: unknown[]) {
    const raw = typeof data === 'string' ? data : undefined;
    if (raw?.startsWith('{') && Buffer.byteLength(raw) <= MAX_FIXED_PREFIX_LEGACY_BYTES) {
      const frame = JSON.parse(raw);
      if (frame.stage === 'entry' || frame.type === 'relay_private_forward' || frame.type === 'private_response') {
        const wire = packFixedPrefix(raw);
        const key = digest(wire);
        assert(!sent.has(key) && sent.size < 8, 'bounded, unique in-flight frame');
        sent.set(key, {bytes: Buffer.from(raw), phase});
        const [options, cb] = args;
        const callback = typeof options === 'function' ? options : cb;
        return Reflect.apply(originalSend, this, [wire, {...(typeof options === 'object' ? options : {}), binary: true}, callback]);
      }
    }
    return Reflect.apply(originalSend, this, [data, ...args]);
  };
  prototype.emit = function (event, ...args: unknown[]) {
    const [wire, binary] = args;
    if (event === 'message' && binary === true && Buffer.isBuffer(wire) && wire.subarray(0, 4).equals(Buffer.from('RSC1'))) {
      const key = digest(wire);
      const record = sent.get(key);
      const original = unpackFixedPrefix(wire);
      assert(record && record.bytes.equals(original), 'original sender bytes before WS dispatch');
      sent.delete(key);
      restored.set(record.phase, (restored.get(record.phase) ?? 0) + 1);
      return Reflect.apply(originalEmit, this, [event, original, false, ...args.slice(2)]);
    }
    return Reflect.apply(originalEmit, this, [event, ...args]);
  };
  return {
    phase(name: string) { phase = name; },
    counts() { assert.equal(sent.size, 0); return Object.fromEntries(restored); },
    close() {
      prototype.send = originalSend;
      if (savedEmit) Object.defineProperty(prototype, 'emit', savedEmit);
      else Reflect.deleteProperty(prototype, 'emit');
      sent.clear();
    },
  };
}

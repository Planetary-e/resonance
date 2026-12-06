import { createHmac, type Hmac } from 'node:crypto';
import { diagnosticDigest, clientHeldDiagnosticDigestKey, recordDiagnosticObserverOverhead } from './client-held-diagnostics.js';

export interface DiagnosticOccurrences { messages: number; payloadBytes: number; digest: string; controls: number }
export interface DiagnosticWireSummary { valid: boolean; sent: DiagnosticOccurrences; received: DiagnosticOccurrences }
export function occurrenceDigest(previous: string, length: number, frameDigest: string, key?: Uint8Array): string {
  return diagnosticDigest(`resonance:data-occurrence:v1:${previous}:${length}:${frameDigest}`, key);
}
export function emptyOccurrences(): DiagnosticOccurrences { return { messages: 0, payloadBytes: 0, digest: '', controls: 0 }; }

/** Streaming RFC6455 DATA occurrence oracle. Retains only a header and keyed hash state. */
export class DiagnosticWireParser {
  readonly summary = emptyOccurrences();
  valid = true;
  private header: number[] = [];
  private remaining = 0;
  private offset = 0;
  private mask: number[] = [];
  private opcode = 0;
  private fin = false;
  private fragmented = false;
  private hash?: Hmac;
  private length = 0;
  constructor(private readonly masked: boolean, private readonly key: Uint8Array) {}
  fail(): void { this.valid = false; this.hash = undefined; this.header = []; }
  finish(): boolean { if (this.header.length || this.remaining || this.fragmented || this.hash) this.fail(); return this.valid; }
  feed(input: Uint8Array | string): void {
    if (!this.valid) return;
    const bytes = typeof input === 'string' ? Buffer.from(input) : input;
    let position = 0;
    while (position < bytes.length && this.valid) {
      if (!this.remaining) {
        this.header.push(bytes[position++]);
        if (this.header.length < 2) continue;
        const h = this.header, size = h[1] & 127, extra = size === 126 ? 2 : size === 127 ? 8 : 0;
        if (h.length < 2 + extra + ((h[1] & 128) ? 4 : 0)) continue;
        this.fin = !!(h[0] & 128); this.opcode = h[0] & 15;
        let length = size;
        if (extra) { length = 0; for (const byte of h.slice(2, 2 + extra)) length = length * 256 + byte; }
        if ((h[0] & 112) || !!(h[1] & 128) !== this.masked || !Number.isSafeInteger(length)
          || length > 16 * 1024 * 1024 || extra === 2 && length < 126 || extra === 8 && length < 65536
          || ![0, 1, 2, 8, 9, 10].includes(this.opcode)
          || this.opcode >= 8 && (!this.fin || length > 125 || this.opcode === 8 && length === 1)
          || this.opcode === 0 && !this.fragmented || [1, 2].includes(this.opcode) && this.fragmented) { this.fail(); continue; }
        this.mask = this.masked ? h.slice(-4) : []; this.offset = 0; this.remaining = length; this.header = [];
        if (this.opcode === 1 || this.opcode === 2) { this.hash = createHmac('sha512', this.key); this.length = 0; this.fragmented = !this.fin; }
        if (this.opcode < 8) this.length += length;
        if (!length) this.complete();
        continue;
      }
      const take = Math.min(this.remaining, bytes.length - position, 65536);
      if (this.opcode < 8) {
        const part = Buffer.from(bytes.subarray(position, position + take));
        if (this.masked) for (let i = 0; i < take; i++) part[i] ^= this.mask[(this.offset + i) % 4];
        this.hash!.update(part);
      }
      this.offset += take; this.remaining -= take; position += take;
      if (!this.remaining) this.complete();
    }
  }
  private complete(): void {
    if (this.opcode >= 8) { this.summary.controls++; return; }
    if (this.fin) {
      const digest = `hmac-sha512:${this.hash!.digest('base64')}`;
      this.summary.digest = occurrenceDigest(this.summary.digest, this.length, digest, this.key);
      this.summary.messages++; this.summary.payloadBytes += this.length;
      this.hash = undefined; this.fragmented = false;
    }
  }
}
const wireKey = Symbol('diagnostic-wire');
/** Must run before ws.setSocket consumes upgrade head or emits open.
 * Sender.sendFrame observes stream submission, never packet capture or delivery.
 */
export function prepareDiagnosticWire(socket: any, key = clientHeldDiagnosticDigestKey()): (() => DiagnosticWireSummary) | undefined {
  if (!key) return undefined;
  if (socket[wireKey]) return socket[wireKey];
  const runKey = new Uint8Array(key);
  const sent = new DiagnosticWireParser(!socket._isServer, runKey);
  const received = new DiagnosticWireParser(!!socket._isServer, runKey);
  let hooked = false, receiverHooked = false, senderHooked = false, ended = false;
  const fail = () => { sent.fail(); received.fail(); };
  const snapshot = () => ({ valid: hooked && receiverHooked && senderHooked && ended && sent.valid && received.valid, sent: { ...sent.summary }, received: { ...received.summary } });
  const original = socket.setSocket;
  if (socket._socket || typeof original !== 'function') { fail(); return snapshot; }
  try {
    socket[wireKey] = snapshot;
    socket.setSocket = function (...args: any[]) {
      // ws assigns both objects before unshifting upgrade head or emitting open.
      try {
        for (const [field, parser, method] of [['_receiver', received, 'write'], ['_sender', sent, 'sendFrame']] as const) {
          let value = this[field];
          Object.defineProperty(this, field, {
            configurable: true, enumerable: true, get: () => value,
            set(next) {
              value = next;
              try {
                const call = next[method];
                if (typeof call !== 'function') { parser.fail(); return; }
                next.on?.('error', () => parser.fail());
                next[method] = function (data: any, ...rest: any[]) {
                  const started = performance.now();
                  try {
                    if (method === 'sendFrame') for (const part of data) parser.feed(part);
                    else parser.feed(data); // Includes ws socketOnClose's buffered drain.
                  } catch { parser.fail(); }
                  finally { recordDiagnosticObserverOverhead((performance.now() - started) * 1000); }
                  const callbacks = rest.map(argument => typeof argument !== 'function' ? argument : function(this: any, error: unknown, ...values: any[]) {
                    if (error) parser.fail();
                    return argument.call(this, error, ...values);
                  });
                  try { return call.call(this, data, ...callbacks); }
                  catch (error) { parser.fail(); throw error; }
                };
                if (method === 'write') receiverHooked = true;
                else senderHooked = true;
              } catch { parser.fail(); }
            },
          });
        }
      } catch { fail(); }
      hooked = true;
      try { return original.apply(this, args); }
      catch (error) { fail(); throw error; }
    };
    socket.on('error', fail);
    socket.once('close', () => {
      const started = performance.now();
      try { ended = true; sent.finish(); received.finish(); runKey.fill(0); }
      finally { recordDiagnosticObserverOverhead((performance.now() - started) * 1000); }
    });
  } catch { fail(); }
  return snapshot;
}

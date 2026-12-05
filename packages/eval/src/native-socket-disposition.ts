import { createRequire } from 'node:module';
import type { Socket } from 'node:net';

export interface NativeSocketCounters {
  state: number;
  outstanding: number;
  unsent: number;
  unread: number;
  sentBytes: number;
  repeatedBytes: number;
  /** Linux receive sequence counter includes a received FIN, but not SYN. */
  receivedSequenceBytes: number;
  ackedSequenceBytes: number;
  beforeMicros: number;
  afterMicros: number;
}
interface Sample extends NativeSocketCounters { identity: string }
export interface NativeSocketSampler { snapshot(fd: number): Sample }
export interface SocketDisposition {
  schemaVersion: 1;
  boundary: 'linux-tcp-info-before-handle-close';
  valid: boolean;
  failure: 'initial-unavailable' | 'terminal-unavailable' | 'identity-changed' | 'invalid-counter' | null;
  initial: NativeSocketCounters | null;
  terminal: NativeSocketCounters | null;
  apiReadAtDestroy: number;
  apiWrittenAtDestroy: number;
  readableEndedAtDestroy: boolean;
  writableFinishedAtDestroy: boolean;
  observationCalls: number;
  observationMicros: number;
}
const require = createRequire(import.meta.url);
export function loadNativeSocketSampler(path = process.env.RESONANCE_EVAL_NATIVE_SOCKET_OBSERVER): NativeSocketSampler | undefined {
  if (!path) return undefined;
  const loaded = require(path) as Partial<NativeSocketSampler>;
  if (typeof loaded.snapshot !== 'function') throw new Error('Native socket observer is missing snapshot');
  return loaded as NativeSocketSampler;
}
const COUNTERS = ['state', 'outstanding', 'unsent', 'unread', 'sentBytes', 'repeatedBytes',
  'receivedSequenceBytes', 'ackedSequenceBytes', 'beforeMicros', 'afterMicros'] as const;
function valid(sample: Sample): boolean {
  return /^[a-f0-9]{16}$/.test(sample.identity) && COUNTERS.every(key => typeof sample[key] === 'number'
    && Number.isSafeInteger(sample[key]) && sample[key] >= 0)
    && sample.repeatedBytes <= sample.sentBytes && sample.unsent <= sample.outstanding
    && sample.beforeMicros <= sample.afterMicros;
}
function reduced(sample: Sample): NativeSocketCounters {
  return Object.fromEntries(COUNTERS.map(key => [key, sample[key]])) as unknown as NativeSocketCounters;
}

/** Observe only this proxy socket, preserving its original teardown and exceptions. */
export function observeSocketDisposition(socket: Socket, sampler: NativeSocketSampler): () => SocketDisposition {
  const report: SocketDisposition = { schemaVersion: 1, boundary: 'linux-tcp-info-before-handle-close', valid: false,
    failure: null, initial: null, terminal: null, apiReadAtDestroy: 0, apiWrittenAtDestroy: 0,
    readableEndedAtDestroy: false, writableFinishedAtDestroy: false, observationCalls: 0, observationMicros: 0 };
  let identity: string | undefined, terminal = false;
  function capture(final: boolean): void {
    const began = performance.now();
    report.observationCalls++;
    try {
      const fd = (socket as Socket & { _handle?: { fd?: number } })._handle?.fd;
      if (!Number.isInteger(fd) || fd! < 0) throw new Error('Handle unavailable');
      const sample = sampler.snapshot(fd!);
      if (!valid(sample)) { report.failure = 'invalid-counter'; return; }
      if (final && identity === undefined) { report.failure = 'initial-unavailable'; report.terminal = reduced(sample); return; }
      if (identity === undefined) { identity = sample.identity; report.initial = reduced(sample); }
      else if (sample.identity !== identity) { report.failure = 'identity-changed'; return; }
      if (final) {
        const initial = report.initial!;
        if (sample.beforeMicros < initial.afterMicros || sample.sentBytes < initial.sentBytes || sample.repeatedBytes < initial.repeatedBytes
          || sample.receivedSequenceBytes < initial.receivedSequenceBytes) { report.failure = 'invalid-counter'; return; }
        report.terminal = reduced(sample);
      }
    } catch { report.failure = final ? 'terminal-unavailable' : 'initial-unavailable'; }
    finally { report.observationMicros += (performance.now() - began) * 1000; }
  }
  // An outbound handle may not exist until connect. Its sample is installed before writes/teardown.
  const initiallyConnecting = socket.connecting;
  if (!initiallyConnecting) capture(false);
  else socket.once('connect', () => capture(false));
  const destroy = socket._destroy;
  socket._destroy = function (error, callback) {
    if (!terminal) {
      terminal = true;
      report.apiReadAtDestroy = this.bytesRead; report.apiWrittenAtDestroy = this.bytesWritten;
      report.readableEndedAtDestroy = this.readableEnded; report.writableFinishedAtDestroy = this.writableFinished;
      capture(true);
      report.valid = report.failure === null && report.initial !== null && report.terminal !== null;
    }
    return destroy.call(this, error, callback);
  };
  return () => ({ ...report, initial: report.initial ? { ...report.initial } : null, terminal: report.terminal ? { ...report.terminal } : null });
}

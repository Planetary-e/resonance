import fs from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { Socket } from 'node:net';
import { HarnessDiskAccounting } from '../client-held-disk-accounting.js';
import { RuntimeTelemetry, memorySample } from '../client-held-runtime-telemetry.js';

const moduleEntryRssBytes = process.memoryUsage().rss;

export class IntegratedProcessTelemetry {
  private readonly runtime = new RuntimeTelemetry();
  private readonly disk: HarnessDiskAccounting;
  private readonly io = { fsyncCount: 0, fsyncMicros: 0, writeCount: 0, writeBytes: 0, renameCount: 0 };
  private readonly originals: Record<string, unknown> = {};
  private readonly sampler: ReturnType<typeof setInterval>;
  private readonly httpSockets = new Set<Socket>();
  private rssPeakBytes = moduleEntryRssBytes;
  private rssTotalBytes = 0;
  private rssSamples = 0;
  private httpCompletedBytes = 0;
  private stopped = false;

  constructor(readonly root: string, readonly rssSampleIntervalMs = 250) {
    if (!Number.isSafeInteger(rssSampleIntervalMs) || rssSampleIntervalMs < 250) {
      throw new Error('Invalid integrated RSS sample interval');
    }
    this.disk = new HarnessDiskAccounting(root);
    this.instrumentFs();
    this.sampler = setInterval(() => {
      const rss = process.memoryUsage().rss;
      this.rssPeakBytes = Math.max(this.rssPeakBytes, rss);
      this.rssTotalBytes += rss;
      this.rssSamples++;
    }, rssSampleIntervalMs);
    this.sampler.unref();
  }

  instrumentHttp(): void {
    const original = http.createServer;
    this.originals.httpCreateServer = original;
    http.createServer = function (...args: any[]) {
      const server = original.apply(http, args as any);
      server.on('connection', (socket: Socket) => {
        telemetryHttpSockets.add(socket);
        socket.once('close', () => {
          telemetryHttpCompletedBytes += socket.bytesRead + socket.bytesWritten;
          telemetryHttpSockets.delete(socket);
        });
      });
      return server;
    } as typeof http.createServer;
    const telemetryHttpSockets = this.httpSockets;
    let telemetryHttpCompletedBytes = 0;
    Object.defineProperty(this, 'httpCompletedBytes', {
      get: () => telemetryHttpCompletedBytes,
    });
    syncBuiltinESMExports();
  }

  sample() {
    const rss = process.memoryUsage().rss;
    this.rssPeakBytes = Math.max(this.rssPeakBytes, rss);
    const cpu = process.cpuUsage();
    let httpBytes = this.httpCompletedBytes;
    for (const socket of this.httpSockets) httpBytes += socket.bytesRead + socket.bytesWritten;
    return {
      pid: process.pid,
      moduleEntryRssBytes,
      rssBytes: rss,
      rssPeakBytes: this.rssPeakBytes,
      rssMeanBytes: this.rssSamples ? this.rssTotalBytes / this.rssSamples : rss,
      rssSampleIntervalMs: this.rssSampleIntervalMs,
      memory: memorySample(),
      cpuMicros: cpu.user + cpu.system,
      httpBytes,
      ...this.io,
      ...this.runtime.sample(),
      disk: this.disk.snapshot(),
    };
  }

  diskEvents() {
    return this.disk.events();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.sampler);
    this.runtime.stop();
    for (const [name, original] of Object.entries(this.originals)) {
      if (name === 'httpCreateServer') http.createServer = original as typeof http.createServer;
      else (fs as any)[name] = original;
    }
    this.disk.restore();
    syncBuiltinESMExports();
  }

  private instrumentFs(): void {
    this.replace('fsyncSync', (original, args) => {
      const started = performance.now();
      try { return original(...args); }
      finally {
        this.io.fsyncCount++;
        this.io.fsyncMicros += (performance.now() - started) * 1000;
      }
    });
    this.replace('writeFileSync', (original, args) => {
      const result = original(...args);
      this.io.writeCount++;
      this.io.writeBytes += typeof args[1] === 'string' ? Buffer.byteLength(args[1]) : args[1].byteLength;
      return result;
    });
    this.replace('appendFileSync', (original, args) => {
      const result = original(...args);
      this.io.writeCount++;
      this.io.writeBytes += typeof args[1] === 'string' ? Buffer.byteLength(args[1]) : args[1].byteLength;
      return result;
    });
    this.replace('writeSync', (original, args) => {
      const result = original(...args);
      this.io.writeCount++;
      if (typeof result === 'number') this.io.writeBytes += result;
      return result;
    });
    this.replace('renameSync', (original, args) => {
      const result = original(...args);
      this.io.renameCount++;
      return result;
    });
    syncBuiltinESMExports();
  }

  private replace(name: string, wrapper: (original: any, args: any[]) => any): void {
    const original = (fs as any)[name];
    this.originals[name] = original;
    (fs as any)[name] = (...args: any[]) => wrapper(original.bind(fs), args);
  }
}

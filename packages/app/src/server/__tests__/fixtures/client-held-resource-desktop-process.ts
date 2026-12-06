import { boundedWalletDecisions, observedWalletAtCleanup } from './bounded-wallet-decisions.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs, { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { Socket } from 'node:net';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { constants, monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';
import {
  EmbeddingEngine,
  assertEmbeddingText,
  createAdmissionRequestBindingV2,
  createLeasedIndexSearchRequestV1,
  generateSigningKeyPair,
  getSharedProjectionMatrix,
  hashEmbedding,
  presentBlindAdmissionTokenV2,
  parseOfflineDiscoveryAckV1,
  setClientHeldDiagnosticObserver,
} from '@resonance/core';
import {
  createRelayClient,
  OfflineRequestStore,
  ClientHeldRuntime,
  IntegratedLocalHttpTelemetry,
  IntegratedSemanticEventSink,
  runWithDiagnosticTrafficClass,
  waitForDiagnosticSocketCloses,
  type ClientHeldRelayClient,
  type ManagedAdmissionWallet,
} from '@resonance/node';

// Keep only the wallet whose real reservation calls this bounded control already observed.
let observedWallet: ManagedAdmissionWallet | undefined;
let guardedOwnerWallet: ManagedAdmissionWallet | undefined;
const maintenance = { fires: 0, withoutRetries: 0, pendingAtFire: {} as Record<string, number>,
  recent: [] as { monotonicAtMicros: number; pending: string[] }[] };
if (process.env.RESONANCE_BOUNDED_MAINTENANCE_EVIDENCE === '1') {
  const prototype = ClientHeldRuntime.prototype as any;
  const schedule = prototype.schedule;
  const wrapped = new WeakSet<object>();
  prototype.schedule = function () {
    const scheduler = this.scheduler;
    if (!wrapped.has(scheduler)) {
      wrapped.add(scheduler);
      const setTimer = scheduler.setTimeout.bind(scheduler);
      scheduler.setTimeout = (callback: () => void, delay: number) => setTimer(() => {
        const pending = new Set<string>();
        for (const key of this.retryCounts.keys() as Iterable<string>) {
          if (key.startsWith('sender-ack:')) pending.add('sender-ack');
          else if (key.startsWith('inbox:')) pending.add('inbox');
          else if (key.startsWith('content:channel:')) pending.add('content-send');
          else if (key.startsWith('oreq_')) pending.add('offline-request');
          else if (this.publications.has(key)) pending.add('publication');
          else pending.add('other');
        }
        maintenance.fires++;
        if (!pending.size) maintenance.withoutRetries++;
        for (const kind of pending) maintenance.pendingAtFire[kind] = (maintenance.pendingAtFire[kind] ?? 0) + 1;
        if (maintenance.recent.length === 16) maintenance.recent.shift();
        maintenance.recent.push({ monotonicAtMicros: Number(process.hrtime.bigint() / 1000n), pending: [...pending].sort() });
        callback();
      }, delay);
    }
    return schedule.call(this);
  };
}

function boundedCleanupEvidence() {
  if (process.env.RESONANCE_BOUNDED_MAINTENANCE_EVIDENCE !== '1') return {};
  return { maintenance, walletAtCleanupEntry: observedWalletAtCleanup(observedWallet),
    ...(guardedOwnerWallet ? { replyCapacityAtCleanup: guardedOwnerWallet.replyCapacityStatus() } : {}) };
}

const searchRequests: Array<Record<string, unknown>> = [];
const searchClients = new WeakSet<object>();
const originalRuntimeTransport = (ClientHeldRuntime.prototype as any).transport;
(ClientHeldRuntime.prototype as any).transport = function (...args: any[]) {
  const client = originalRuntimeTransport.apply(this, args) as ClientHeldRelayClient;
  if (searchClients.has(client)) return client;
  searchClients.add(client);
  const search = client.searchLeasedIndexes;
  client.searchLeasedIndexes = function (request) {
    searchRequests.push({ requestId: request.requestId, relayId: args[0].relayId,
      fingerprint: request.fingerprint, itemType: request.itemType,
      scope: [request.groupId, request.fingerprintEpoch].join(String.fromCharCode(10)),
      evidenceClock: 'node-hrtime-same-host', monotonicAtMicros: Number(process.hrtime.bigint() / 1000n) });
    return search.call(this, request);
  };
  return client;
};

const generationAckCommits = new Map<string, { generationId: string; monotonicAtMicros: number }>();
const recordGenerationAck = OfflineRequestStore.prototype.recordGenerationAck;
OfflineRequestStore.prototype.recordGenerationAck = function (requestId, bytes) {
  const result = recordGenerationAck.call(this, requestId, bytes);
  const generationId = parseOfflineDiscoveryAckV1(bytes).generationId;
  const key = `${requestId}:${generationId}`;
  if (!generationAckCommits.has(key)) generationAckCommits.set(key, { generationId, monotonicAtMicros: Number(process.hrtime.bigint() / 1000n) });
  return result;
};

if (['0', 'off', 'legacy'].includes((process.env.RESONANCE_CLIENT_HELD ?? '').toLowerCase())) {
  throw new Error('Integrated desktop fixture requires default-on ClientHeldRuntime');
}

function fixedEmbedding(text: string): Float32Array {
  assertEmbeddingText(text);
  const value = new Float32Array(768);
  let offset = 0;
  for (let block = 0; block < 24; block++) {
    const digest = createHash('sha256').update(`DEC-025-fixed-embedding-v1\0${text}\0${block}`).digest();
    for (let index = 0; index < digest.length; index += 4) value[offset++] = digest.readInt32LE(index) / 2_147_483_648;
  }
  let norm = Math.sqrt(value.reduce((sum, component) => sum + component * component, 0));
  if (!Number.isFinite(norm) || norm === 0) throw new Error('Invalid fixed embedding norm');
  for (let index = 0; index < value.length; index++) value[index] /= norm;
  return value;
}

let publicationEmbeddingGate: { pending: Promise<void>; release: () => void; entered: boolean } | undefined;
EmbeddingEngine.prototype.initialize = async function () {};
EmbeddingEngine.prototype.embedForMatching = async function (text, _itemType, _prefix, options) {
  options?.signal?.throwIfAborted();
  const gate = publicationEmbeddingGate;
  if (gate) { gate.entered = true; await gate.pending; options?.signal?.throwIfAborted(); }
  return fixedEmbedding(text);
};

function realBytes(path: string): number {
  try {
    const stat = lstatSync(path);
    if (stat.isFile()) return stat.size;
    if (!stat.isDirectory()) return 0;
  } catch { return 0; }
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) total += realBytes(child);
    else if (entry.isFile()) {
      try { total += lstatSync(child).size; } catch {}
    }
  }
  return total;
}

function canonical(path: string): string {
  let current = resolve(path);
  const missing: string[] = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return resolve(path);
    missing.unshift(basename(current));
    current = parent;
  }
  return join(realpathSync(current), ...missing);
}

class FixtureTelemetry {
  private readonly root = resolve(process.env.RESONANCE_DATA_DIR!);
  private readonly aliases = [...new Set([this.root, canonical(this.root)])];
  private readonly baseline = realBytes(this.root);
  private readonly events: unknown[] = [];
  private readonly descriptors = new Map<number, string>();
  private readonly originals: Record<string, any> = {};
  private readonly sockets = new Set<Socket>();
  private readonly loop = monitorEventLoopDelay({ resolution: 20 });
  private readonly observer: PerformanceObserver;
  private readonly gc = { count: 0, durationMs: 0, entries: [] as unknown[] };
  private readonly io = { fsyncCount: 0, fsyncMicros: 0, writeCount: 0, writeBytes: 0, renameCount: 0 };
  private readonly moduleEntryRssBytes = process.memoryUsage().rss;
  private readonly sampler: ReturnType<typeof setInterval>;
  private sequence = 0;
  private mutationDepth = 0;
  private completedHttpBytes = 0;
  private rssPeakBytes = this.moduleEntryRssBytes;
  private rssTotalBytes = 0;
  private rssSamples = 0;
  private readonly semanticSink = new IntegratedSemanticEventSink();
  private readonly localHttp = new IntegratedLocalHttpTelemetry(this.semanticSink);

  constructor() {
    if (process.env.RESONANCE_CLIENT_HELD_DIAGNOSTICS === '1') {
      setClientHeldDiagnosticObserver(this.semanticSink.record, {
        digestKey: Buffer.from(process.env.RESONANCE_DIAGNOSTIC_DIGEST_KEY ?? '', 'base64url'),
        onError: this.semanticSink.recordError,
      });
    }
    this.loop.enable();
    this.observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        this.gc.count++;
        this.gc.durationMs += entry.duration;
        this.gc.entries.push({ kind: (entry as any).detail?.kind ?? 0, durationMs: entry.duration });
        if (this.gc.entries.length > 128) this.gc.entries.shift();
      }
    });
    this.observer.observe({ entryTypes: ['gc'] });
    this.instrumentFs();
    this.sampler = setInterval(() => {
      const rss = process.memoryUsage().rss;
      this.rssPeakBytes = Math.max(this.rssPeakBytes, rss);
      this.rssTotalBytes += rss;
      this.rssSamples++;
    }, 250);
    this.sampler.unref();
  }

  instrumentHttp(): void {
    this.originals.httpCreateServer = http.createServer;
    http.createServer = ((...args: any[]) => {
      const server = this.originals.httpCreateServer.apply(http, args);
      server.on('connection', (socket: Socket) => {
        this.sockets.add(socket);
        socket.once('close', () => {
          this.completedHttpBytes += socket.bytesRead + socket.bytesWritten;
          this.sockets.delete(socket);
        });
      });
      if (process.env.RESONANCE_CLIENT_HELD_DIAGNOSTICS === '1') this.localHttp.instrument(server);
      return server;
    }) as typeof http.createServer;
    syncBuiltinESMExports();
  }

  sample() {
    const memory = process.memoryUsage();
    const cpu = process.cpuUsage();
    this.rssPeakBytes = Math.max(this.rssPeakBytes, memory.rss);
    let httpBytes = this.completedHttpBytes;
    for (const socket of this.sockets) httpBytes += socket.bytesRead + socket.bytesWritten;
    return {
      pid: process.pid,
      moduleEntryRssBytes: this.moduleEntryRssBytes,
      rssBytes: memory.rss,
      rssPeakBytes: this.rssPeakBytes,
      rssMeanBytes: this.rssSamples ? this.rssTotalBytes / this.rssSamples : memory.rss,
      rssSampleIntervalMs: 250,
      memory: {
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        heapTotalBytes: memory.heapTotal,
        externalBytes: memory.external,
        arrayBuffersBytes: memory.arrayBuffers,
      },
      cpuMicros: cpu.user + cpu.system,
      httpBytes,
      ...this.io,
      eventLoopDelay: {
        meanMs: this.loop.mean / 1e6,
        maxMs: this.loop.max / 1e6,
        p95Ms: this.loop.percentile(95) / 1e6,
        p99Ms: this.loop.percentile(99) / 1e6,
      },
      gc: { count: this.gc.count, durationMs: this.gc.durationMs, entries: this.gc.entries.splice(0) },
    };
  }

  recordDiagnosticError(error: unknown): void { this.semanticSink.recordError(error); }

  async diagnosticEvidence() {
    const socketDrain = await waitForDiagnosticSocketCloses();
    if (socketDrain.remaining > 0) this.semanticSink.recordError(new Error('Diagnostic sockets still open after shutdown'));
    const diagnostic = this.semanticSink.snapshot();
    return {
      socketDrain,
      semanticEvents: diagnostic.events,
      observerOverflow: diagnostic.overflow,
      observerErrors: diagnostic.observerErrors,
      observerOverheadMicros: diagnostic.observerOverheadMicros,
      evidenceFailed: diagnostic.evidenceFailed,
      ...this.localHttp.snapshot(),
    };
  }

  async closeHttpSockets(): Promise<void> {
    await this.localHttp.close();
  }

  stop(): void {
    clearInterval(this.sampler);
    this.loop.disable();
    this.observer.disconnect();
    if (process.env.RESONANCE_CLIENT_HELD_DIAGNOSTICS === '1') setClientHeldDiagnosticObserver(undefined);
    for (const [name, original] of Object.entries(this.originals)) {
      if (name === 'httpCreateServer') http.createServer = original;
      else (fs as any)[name] = original;
    }
    syncBuiltinESMExports();
  }

  private target(value: any): string | undefined {
    if (typeof value === 'number') return this.descriptors.get(value);
    let path: string;
    if (typeof value === 'string') path = value;
    else if (Buffer.isBuffer(value)) path = value.toString();
    else if (value instanceof URL) path = value.pathname;
    else return undefined;
    const resolved = resolve(path);
    return this.aliases.some(alias => resolved === alias || resolved.startsWith(`${alias}${sep}`)) ? resolved : undefined;
  }

  private record(operation: string, deltaBytes: number): void {
    this.events.push({
      atMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000),
      sequence: ++this.sequence,
      operation,
      deltaBytes,
    });
  }

  private replace(name: string, targets: (args: any[]) => (string | undefined)[]): void {
    const original = (fs as any)[name];
    this.originals[name] = original;
    (fs as any)[name] = (...args: any[]) => {
      const paths = targets(args).filter((path): path is string => path !== undefined);
      if (!paths.length || this.mutationDepth > 0) return original.apply(fs, args);
      const before = paths.map(realBytes);
      this.mutationDepth++;
      try { return original.apply(fs, args); }
      finally {
        this.mutationDepth--;
        const after = paths.map(realBytes);
        this.record(name, after.reduce((sum, value, index) => sum + value - before[index], 0));
      }
    };
  }

  private instrumentFs(): void {
    for (const name of ['writeFileSync', 'appendFileSync', 'truncateSync', 'ftruncateSync', 'rmSync', 'unlinkSync', 'cpSync', 'copyFileSync', 'linkSync']) {
      this.replace(name, args => name === 'renameSync' || ['cpSync', 'copyFileSync', 'linkSync'].includes(name)
        ? [this.target(args[0]), this.target(args[1])] : [this.target(args[0])]);
    }
    this.replace('renameSync', args => [this.target(args[0]), this.target(args[1])]);
    for (const name of ['writeSync', 'writevSync']) this.replace(name, args => [this.target(args[0])]);
    this.originals.openSync = fs.openSync;
    (fs as any).openSync = (path: any, ...args: any[]) => {
      const target = this.target(path);
      const fd = this.originals.openSync.call(fs, path, ...args);
      if (target !== undefined) {
        this.descriptors.set(fd, target);
        this.record('openSync', 0);
      }
      return fd;
    };
    this.originals.closeSync = fs.closeSync;
    (fs as any).closeSync = (fd: number) => {
      try { return this.originals.closeSync.call(fs, fd); }
      finally { this.descriptors.delete(fd); }
    };
    for (const name of ['mkdirSync', 'rmdirSync']) {
      this.originals[name] = (fs as any)[name];
      (fs as any)[name] = (...args: any[]) => {
        const target = this.target(args[0]);
        const result = this.originals[name].apply(fs, args);
        if (target !== undefined) this.record(name, 0);
        return result;
      };
    }
    const fsync = fs.fsyncSync;
    this.originals.fsyncSync = fsync;
    fs.fsyncSync = (fd: number) => {
      const started = performance.now();
      try { return fsync(fd); }
      finally {
        this.io.fsyncCount++;
        this.io.fsyncMicros += (performance.now() - started) * 1000;
      }
    };
    const writeFile = fs.writeFileSync;
    fs.writeFileSync = ((path: any, data: any, options?: any) => {
      this.io.writeCount++;
      this.io.writeBytes += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
      return writeFile(path, data, options);
    }) as typeof fs.writeFileSync;
    const appendFile = fs.appendFileSync;
    fs.appendFileSync = ((path: any, data: any, options?: any) => {
      this.io.writeCount++;
      this.io.writeBytes += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
      return appendFile(path, data, options);
    }) as typeof fs.appendFileSync;
    const write = fs.writeSync;
    fs.writeSync = ((...args: any[]) => {
      const result = (write as any)(...args);
      this.io.writeCount++;
      if (typeof result === 'number') this.io.writeBytes += result;
      return result;
    }) as typeof fs.writeSync;
    const rename = fs.renameSync;
    fs.renameSync = ((from: any, to: any) => {
      this.io.renameCount++;
      return rename(from, to);
    }) as typeof fs.renameSync;
    syncBuiltinESMExports();
  }
}

const telemetry = new FixtureTelemetry();
telemetry.instrumentHttp();
let queue = Promise.resolve();
let diagnosticStop: Promise<unknown> | undefined;
process.on('message', (message: any) => {
  if (message?.command === 'diagnostic-stop') {
    const expected = Buffer.from(process.env.RESONANCE_INTEGRATED_TOKEN ?? '');
    const actual = Buffer.from(typeof message.token === 'string' ? message.token : '');
    if (!expected.length || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      process.send?.({ id: message?.id, error: 'Integrated desktop diagnostic authentication failed' }); return;
    }
    diagnosticStop ??= (async () => {
      const boundedEvidence = boundedCleanupEvidence();
      // Do not wait behind a failed/never-ready normal session command.
      await telemetry.closeHttpSockets();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let sessionClosed = false;
      try {
        await Promise.race([
          import('../../session.js').then(session => session.closeSession()).then(() => { sessionClosed = true; }),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Partial desktop session close timed out')), 3000); }),
        ]);
      } catch (error) { telemetry.recordDiagnosticError(error); }
      finally { if (timer) clearTimeout(timer); }
      await telemetry.closeHttpSockets();
      const evidence = await telemetry.diagnosticEvidence();
      return { sample: telemetry.sample(), diskEvents: (telemetry as any).events, ...evidence, ...boundedEvidence, partialStartup: true, sessionClosed,
        evidenceFailed: evidence.evidenceFailed || !sessionClosed };
    })();
    void diagnosticStop.then(result => process.send?.({ id: message.id, result }), error => process.send?.({ id: message.id, error: String(error) }));
    return;
  }
  queue = queue.then(() => handle(message)).catch(error => {
    process.send?.({ id: message?.id, error: error instanceof Error ? error.stack : String(error) });
  });
});

async function handle(message: any): Promise<void> {
  const session = await import('../../session.js');
  const current = session.getSession();
  let result: unknown;
  if (message.command === 'sample') {
    if (current?.experimentalOwnerReplyBudget) guardedOwnerWallet = current.admissionWallet;
    result = {
      ...(current?.experimentalOwnerReplyBudget ? { ownerReplyBudgetSelected: true } : {}),
      ...telemetry.sample(),
      clientHeldDefaultOn: true,
      unlocked: current !== null,
      publications: current?.clientHeldRuntime.listPublications().length ?? 0,
      offlineRequests: current?.clientHeldRuntime.listOfflineRequests().length ?? 0,
      wallet: current?.admissionWallet.status() ?? null,
    };
  } else if (message.command === 'search-evidence') {
    result = searchRequests.map(value => ({ ...value }));
  } else if (['hold-publication-vector-embedding', 'publication-vector-embedding-status', 'invalidate-publication-vector-bootstrap', 'release-publication-vector-embedding', 'set-publication-vector-client-held'].includes(message.command)) {
    if (process.env.RESONANCE_EXPERIMENTAL_PUBLICATION_VECTOR !== '1' || !current) throw new Error('Publication vector diagnostic is disabled');
    if (message.command === 'set-publication-vector-client-held') {
      process.env.RESONANCE_CLIENT_HELD = message.enabled === true ? '1' : 'off'; result = true;
    } else if (message.command === 'hold-publication-vector-embedding') {
      if (publicationEmbeddingGate) throw new Error('Embedding gate already held');
      let release!: () => void;
      const pending = new Promise<void>(resolve => { release = resolve; });
      publicationEmbeddingGate = { pending, release, entered: false }; result = true;
    } else if (message.command === 'publication-vector-embedding-status') result = publicationEmbeddingGate?.entered ?? false;
    else if (message.command === 'invalidate-publication-vector-bootstrap') {
      current.clientHeldDiscovery = { ...current.clientHeldDiscovery, refreshRequired: true }; result = true;
    } else { publicationEmbeddingGate?.release(); publicationEmbeddingGate = undefined; result = true; }
  } else if (message.command === 'prepare-publication-vector') {
    result = session.preparePublicationVector(message.input);
  } else if (message.command === 'arm-publication-vector') {
    session.armPublicationVector(); result = true;
  } else if (message.command === 'publication-vector-status') {
    result = session.publicationVectorStatus();
  } else if (message.command === 'publication') {
    result = {
      publication: current?.clientHeldRuntime.listPublications().find(candidate => candidate.publicationId === message.publicationId),
      index: current?.clientHeldRuntime.currentIndex(message.publicationId) ?? null,
    };
  } else if (message.command === 'offline') {
    const request = current?.clientHeldRuntime.listOfflineRequests().find(candidate => candidate.requestId === message.requestId);
    result = request ? { ...request, evidenceAckClock: 'node-hrtime-same-host',
      evidenceAckCommits: [...generationAckCommits.entries()].filter(([key]) => key.startsWith(`${message.requestId}:`)).map(([, value]) => ({ ...value })) } : null;
  } else if (message.command === 'replay') result = await replay(message.publicationId);
  else if (message.command === 'invalid-admission') result = await invalidAdmission();
  else if (message.command === 'wallet-counts') {
    observedWallet = current?.admissionWallet;
    const wallet = observedWallet?.status();
    result = wallet && current ? { available: wallet.available, reserved: wallet.reserved, total: wallet.total,
      allocator: boundedWalletDecisions(current.admissionWallet),
      ...(current.experimentalOwnerReplyBudget ? { replyCapacity: current.admissionWallet.replyCapacityStatus() } : {}) } : null;
  } else if (message.command === 'content') {
    result = {
      requests: current?.clientHeldRuntime.listContentRequests() ?? [],
      grants: current?.clientHeldRuntime.listContentGrants() ?? [],
      pendingOperations: current?.clientHeldRuntime.listContentPendingOperations() ?? [],
      channels: current?.clientHeldState.listChannels() ?? [],
      ...(process.env.RESONANCE_EXPERIMENTAL_SINGLE_GRANT_RECOVERY === '1'
        ? { runtimeChannels: current?.clientHeldRuntime.listContentChannels() ?? [] } : {}),
    };
  } else if (message.command === 'quiesce') {
    const boundedEvidence = boundedCleanupEvidence();
    await session.closeSession();
    await telemetry.closeHttpSockets();
    const evidence = await telemetry.diagnosticEvidence();
    result = { sample: telemetry.sample(), diskEvents: (telemetry as any).events, ...evidence, ...boundedEvidence };
  } else throw new Error('Unknown integrated desktop fixture command');
  process.send?.({ id: message.id, result });
}

async function replay(publicationId: string) {
  return runWithDiagnosticTrafficClass('retry', () => replayAttempt(publicationId));
}

async function replayAttempt(publicationId: string) {
  const { getSession } = await import('../../session.js');
  const current = getSession();
  if (!current) throw new Error('Desktop session is locked');
  const publication = current.clientHeldRuntime.listPublications().find(candidate => candidate.publicationId === publicationId);
  const operation = current.clientHeldRuntime.currentIndex(publicationId);
  if (!publication || !operation || publication.selectedRelays.length !== 5) {
    throw new Error('Exact replay requires a ready five-relay desktop publication');
  }
  const operationBytes = JSON.stringify(operation);
  const before = current.admissionWallet.status();
  const acknowledgments = await Promise.all(publication.selectedRelays.map(async destination => {
    const client = routedClient(destination.relayUrl, current.admissionWallet.provider());
    try {
      const acknowledgment = await client.submitLeasedIndexOperation(operationBytes);
      return { relayId: destination.relayId, relayUrl: destination.relayUrl, acknowledgment };
    } catch (error) {
      return { relayId: destination.relayId, relayUrl: destination.relayUrl, error: error instanceof Error ? error.message : String(error) };
    } finally { client.disconnect(); }
  }));
  return {
    publicationId,
    operationSha256: createHash('sha256').update(operationBytes).digest('hex'),
    walletBefore: before,
    walletAfter: current.admissionWallet.status(),
    acknowledgments,
  };
}

async function invalidAdmission() {
  const { getSession } = await import('../../session.js');
  const current = getSession();
  const destination = current?.clientHeldState.destinations()[0];
  if (!current || !destination) throw new Error('Invalid-admission probe requires configured destinations');
  const fingerprint = hashEmbedding(fixedEmbedding('DEC-025 invalid admission probe'), getSharedProjectionMatrix());
  const request = createLeasedIndexSearchRequestV1({
    groupId: 'public', itemType: 'need', fingerprintEpoch: 'pilot-static-v1', fingerprint,
    limit: 1, createdAt: Date.now(), expiresAt: Date.now() + 10_000,
  }, generateSigningKeyPair());
  const capability = presentBlindAdmissionTokenV2(randomBytes(354).toString('base64url'),
    JSON.parse(process.env.RESONANCE_INTEGRATED_SCOPE!), 'search', createAdmissionRequestBindingV2('search', request));
  const client = routedClient(destination.relayUrl, () => capability);
  try {
    await client.searchLeasedIndexes(request);
    return { rejected: false };
  } catch (error) {
    return { rejected: true, error: error instanceof Error ? error.message : String(error) };
  } finally { client.disconnect(); }
}

function routedClient(relayUrl: string, provider: any): ClientHeldRelayClient {
  const route = (process.env.RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS ?? '').split(',').filter(Boolean);
  const privateEntryUrls = (process.env.RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS ?? '').split(',').filter(Boolean);
  if (route.length < 2 || privateEntryUrls.length === 0) throw new Error('Integrated desktop requires a private WSS route');
  return createRelayClient({ relayUrl, privateEntryUrls, admissionCapabilityProvider: provider });
}

process.on('exit', () => telemetry.stop());
void import('../../start.js');

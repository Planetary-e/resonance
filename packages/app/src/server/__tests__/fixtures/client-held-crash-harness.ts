import { fork, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicVerif } from '@cloudflare/privacypass-ts';
import {
  createBlindAdmissionRequestV2,
  generateSigningKeyPair,
  issueBlindAdmissionRequestV2,
  type RelayDescriptorV1,
} from '@resonance/core';
import { admissionKeyFingerprint, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { createRelayTestEndpoints } from '../../../../../relay/src/__tests__/fixtures/relay-test-endpoint.js';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url));
const PASSWORD = 'client-held-desktop-crash-password';
const DAY = 24 * 60 * 60 * 1000;

export interface CrashEvidence {
  pid: number;
  signal: string | null;
  barrier: string;
}

interface Response {
  status: number;
  body: any;
}

class ControlledProcess {
  private static active = 0;

  static activeCount(): number {
    return ControlledProcess.active;
  }

  readonly child: ChildProcess;
  readonly ready: Promise<void>;
  protected readonly token = randomBytes(32).toString('base64url');
  readonly exited: Promise<[number | null, NodeJS.Signals | null]>;
  readyMessage: any;
  private nextId = 0;
  private readonly pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private readonly events: any[] = [];
  private readonly eventWaiters = new Set<{
    predicate: (event: any) => boolean;
    resolve: (event: any) => void;
    reject: (error: Error) => void;
    timeout: NodeJS.Timeout;
  }>();
  private stderr = '';

  constructor(fixtureName: string, environment: Record<string, string>, stdoutReady = false) {
    const fixture = fileURLToPath(new URL(fixtureName, import.meta.url));
    this.child = fork(fixture, [], {
      cwd: REPOSITORY_ROOT,
      execArgv: ['--import', 'tsx'],
      env: { ...process.env, ...environment, RESONANCE_TEST_CONTROL_TOKEN: this.token },
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    ControlledProcess.active++;
    this.child.once('exit', () => { ControlledProcess.active--; });
    this.child.stderr?.on('data', chunk => { this.stderr += String(chunk); });
    this.exited = new Promise(resolve => this.child.once('exit', (code, signal) => resolve([code, signal])));
    this.ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Fixture did not start: ${this.stderr}`)), 20_000);
      const ready = (message?: any) => {
        this.readyMessage = message;
        clearTimeout(timeout);
        resolve();
      };
      this.child.on('message', (message: any) => {
        if (message?.event === 'ready' && !stdoutReady) ready(message);
        if (message?.event === 'failed') {
          clearTimeout(timeout);
          reject(new Error(message.error));
        }
        if (message?.event && !['ready', 'failed'].includes(message.event)) this.emit(message);
        if (typeof message?.id !== 'number') return;
        const request = this.pending.get(message.id);
        if (!request) return;
        this.pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error));
        else request.resolve(message.result);
      });
      if (stdoutReady) {
        this.child.stdout?.on('data', chunk => {
          const match = /RESONANCE_READY:(\d+)/.exec(String(chunk));
          if (match) ready({ port: Number(match[1]) });
        });
      }
      this.child.once('error', reject);
      this.child.once('exit', code => {
        clearTimeout(timeout);
        const error = new Error(`Fixture exited ${code}: ${this.stderr}`);
        reject(error);
        for (const request of this.pending.values()) request.reject(error);
        this.pending.clear();
        for (const waiter of this.eventWaiters) {
          clearTimeout(waiter.timeout);
          waiter.reject(error);
        }
        this.eventWaiters.clear();
      });
    });
  }

  request(command: string, fields: Record<string, unknown> = {}): Promise<any> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.send({ id, command, token: this.token, ...fields });
    });
  }

  waitEvent(type: string, barrier?: string, timeoutMs = 20_000): Promise<any> {
    const predicate = (event: any) => event.event === type && (!barrier || event.barrier === barrier);
    const existing = this.events.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        reject,
        timeout: setTimeout(() => {
          this.eventWaiters.delete(waiter);
          reject(new Error(`Timed out waiting for ${type}${barrier ? `:${barrier}` : ''}: ${this.stderr}`));
        }, timeoutMs),
      };
      this.eventWaiters.add(waiter);
    });
  }

  private emit(event: any): void {
    this.events.push(event);
    for (const waiter of [...this.eventWaiters]) {
      if (!waiter.predicate(event)) continue;
      clearTimeout(waiter.timeout);
      this.eventWaiters.delete(waiter);
      waiter.resolve(event);
    }
  }

  async kill(barrier: string, force = true): Promise<CrashEvidence> {
    const pid = this.child.pid!;
    if (force && this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
    let timeout: NodeJS.Timeout | undefined;
    const bounded = force ? this.exited : Promise.race([
      this.exited,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${barrier}: ${this.stderr}`)), 20_000);
      }),
    ]);
    try {
      const [, signal] = await bounded;
      if (signal !== 'SIGKILL') throw new Error(`Expected SIGKILL, received ${signal ?? 'no signal'}`);
      return { pid, signal, barrier };
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async stop(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const forced = setTimeout(() => {
      if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
    }, 12_000);
    try {
      await this.request('stop');
      await this.exited;
    } catch {
      if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
      await this.exited;
    } finally {
      clearTimeout(forced);
    }
  }
}

interface RelayConfiguration {
  port: number;
  host: '127.0.0.1' | '::1';
  persistDir: string;
  endpoint: string;
  initialize: boolean;
  admission?: {
    authority: string;
    policy: unknown;
    encryptionKey: string;
  };
}

export class CrashRelay {
  private process?: ControlledProcess;
  descriptor!: RelayDescriptorV1;

  private constructor(readonly configuration: RelayConfiguration) {}

  static activeProcesses(): number {
    return ControlledProcess.activeCount();
  }

  static async start(configuration: RelayConfiguration): Promise<CrashRelay> {
    const relay = new CrashRelay(configuration);
    const process = new ControlledProcess('./client-held-crash-relay-process.ts', {
      RESONANCE_TEST_DESKTOP_CRASH_RELAY: JSON.stringify(configuration),
    });
    relay.process = process;
    try {
      await process.ready;
      relay.descriptor = process.readyMessage.descriptor;
      return relay;
    } catch (error) {
      await process.stop();
      throw error;
    }
  }

  arm(barrier: 'index-save' | 'deposit-append' | 'ack-append', binding: string): Promise<void> {
    return this.process!.request('arm', { barrier, binding });
  }

  observe(descriptor: RelayDescriptorV1): Promise<void> {
    return this.process!.request('observe', { descriptor });
  }

  stats(): Promise<{
    accepted: number;
    replayed: number;
    rejected: number;
    byAction: Record<string, { accepted: number; replayed: number; rejected: number }>;
    operations: Array<{ action: string; binding: string; capability: string; status: string }>;
    fetches: Array<{ mailboxId: string; bindings: string[] }>;
    ackFetches: Array<{ requestId: string; generationId: string; status: string }>;
  }> {
    return this.process!.request('stats');
  }

  barrierEvidence(barrier: string): any {
    return JSON.parse(readFileSync(join(this.configuration.persistDir, `fixture-${barrier}-decisions.json`), 'utf8'));
  }

  kill(barrier: string): Promise<CrashEvidence> {
    return this.process!.kill(barrier, false);
  }

  async stop(): Promise<void> {
    await this.process?.stop();
  }
}

export type DesktopCrashArm =
  | { barrier: 'inbox-commit' | 'offline-ack-commit'; binding: string; requestId: string }
  | { barrier: 'content-request-receipt' | 'content-response-receipt'; binding: string; operationId: string };

export class CrashDesktop {
  private process?: ControlledProcess;
  private base = '';
  private bearer = '';
  readonly name: string;
  readonly directory: string;
  private readonly topology: CrashTopology;

  constructor(topology: CrashTopology, name: string, private readonly autoSchedule = false) {
    this.topology = topology;
    this.name = name;
    this.directory = join(topology.root, name);
  }

  async start(initialArm?: DesktopCrashArm): Promise<void> {
    const process = new ControlledProcess('./client-held-crash-desktop-process.ts', {
      RESONANCE_DATA_DIR: this.directory,
      RESONANCE_PORT: '0',
      RESONANCE_RELAY: this.topology.destinationUrl,
      RESONANCE_DESKTOP_IPC: '1',
      RESONANCE_CLIENT_HELD: '1',
      RESONANCE_TEST_DESKTOP_AUTO_SCHEDULE: this.autoSchedule ? '1' : '0',
      NODE_EXTRA_CA_CERTS: 'packages/relay/src/__tests__/fixtures/tls/test-ca.crt',
      RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS: this.topology.entryUrlFor(this.name),
      RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS: [this.topology.entryUrlFor(this.name), ...this.topology.destinationUrls].join(','),
      ...(initialArm ? { RESONANCE_TEST_DESKTOP_CRASH_ARM: JSON.stringify(initialArm) } : {}),
    }, true);
    this.process = process;
    this.bearer = '';
    await process.ready;
    this.base = `http://127.0.0.1:${process.readyMessage.port}`;
  }

  async request(path: string, body?: unknown, authenticated = true, method?: string): Promise<Response> {
    const response = await fetch(this.base + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        'content-type': 'application/json',
        ...(authenticated && this.bearer ? { authorization: `Bearer ${this.bearer}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async initialize(tokenCount = 64): Promise<void> {
    if ((await this.request('/api/init', { password: PASSWORD })).status !== 200) throw new Error('Desktop initialization failed');
    await this.unlock();
    const configured = await this.request('/api/admission-wallet/policy', {
      policy: this.topology.policy,
      authority: this.topology.authority,
    });
    if (configured.status !== 200) throw new Error(JSON.stringify(configured.body));
    const tokens: string[] = [];
    const issuer = new publicVerif.Issuer(
      publicVerif.BlindRSAMode.PSS,
      this.topology.scope.issuer,
      this.topology.rsa.privateKey,
      this.topology.rsa.publicKey,
    );
    for (let index = 0; index < tokenCount; index++) {
      const blinded = await createBlindAdmissionRequestV2(this.topology.scope, this.topology.rsa.publicKey);
      tokens.push(await blinded.finalize(await issueBlindAdmissionRequestV2(issuer, blinded.request)));
    }
    const imported = await this.request('/api/admission-wallet/import', { tokens });
    if (imported.status !== 200) throw new Error(JSON.stringify(imported.body));
  }

  async unlock(): Promise<void> {
    const response = await this.request('/api/unlock', { password: PASSWORD }, false);
    if (response.status !== 200) throw new Error(JSON.stringify(response.body));
    this.bearer = response.body.token;
  }

  snapshot(): Promise<any> {
    return this.process!.request('snapshot');
  }

  prepare(barrier: 'publication-submit' | 'offline-deposit-submit' | 'content-request-receipt' | 'content-response-receipt'): Promise<void> {
    return this.process!.request('prepare', { barrier });
  }

  confirm(binding: string): Promise<void> {
    return this.process!.request('confirm', { binding });
  }

  arm(barrier: DesktopCrashArm['barrier'], binding: string, operation: string): Promise<void> {
    return this.process!.request('arm', {
      barrier,
      binding,
      ...(['inbox-commit', 'offline-ack-commit'].includes(barrier) ? { requestId: operation } : { operationId: operation }),
    });
  }

  waitEvent(type: string, barrier?: string, timeoutMs?: number): Promise<any> {
    return this.process!.waitEvent(type, barrier, timeoutMs);
  }

  kill(barrier: string, force = true): Promise<CrashEvidence> {
    return this.process!.kill(barrier, force);
  }

  async stop(): Promise<void> {
    const process = this.process;
    if (!process || process.child.exitCode !== null || process.child.signalCode !== null) return;
    const forced = setTimeout(() => {
      if (process.child.exitCode === null && process.child.signalCode === null) process.child.kill('SIGKILL');
    }, 12_000);
    try {
      process.child.stdin!.write('{"type":"resonance-shutdown","version":1}\n');
      await process.exited;
    } finally {
      clearTimeout(forced);
    }
  }
}

export class CrashTopology {
  readonly entryUrl: string;
  readonly requesterEntryUrl: string;
  readonly destinationUrl: string;
  readonly destinationUrls: string[];
  readonly policy: unknown;
  readonly authority: string;
  readonly rsa: CryptoKeyPair;
  readonly scope: { issuer: string; community: string; epoch: string };
  readonly desktops: CrashDesktop[] = [];
  readonly relays: CrashRelay[] = [];
  entry!: CrashRelay;
  requesterEntry!: CrashRelay;
  destination!: CrashRelay;
  destinations: CrashRelay[] = [];
  private readonly relayEncryptionKey = randomBytes(32).toString('base64url');
  private readonly entryPort: number;
  private readonly requesterEntryPort: number;
  private readonly destinationPorts: number[];

  private constructor(
    readonly root: string,
    ports: number[],
    material: {
      policy: unknown;
      authority: string;
      rsa: CryptoKeyPair;
      scope: { issuer: string; community: string; epoch: string };
    },
  ) {
    [this.entryPort, this.requesterEntryPort] = ports;
    this.destinationPorts = ports.slice(2);
    this.entryUrl = `ws://127.0.0.1:${this.entryPort}/`;
    this.requesterEntryUrl = `ws://127.0.0.1:${this.requesterEntryPort}/`;
    this.destinationUrls = this.destinationPorts.map(port => `ws://[::1]:${port}/`);
    this.destinationUrl = this.destinationUrls[0];
    this.policy = material.policy;
    this.authority = material.authority;
    this.rsa = material.rsa;
    this.scope = material.scope;
  }

  static async create(root: string, destinationCount = 1): Promise<CrashTopology> {
    const entryReservations = await createRelayTestEndpoints(2, '127.0.0.1');
    const destinationReservations = await createRelayTestEndpoints(destinationCount, '::1');
    const reservations = [...entryReservations, ...destinationReservations];
    const ports = reservations.map(reservation => reservation.port);
    await Promise.all(reservations.map(endpoint => endpoint.close()));
    const destinationUrls = ports.slice(2).map(port => `ws://[::1]:${port}/`);
    const scope = { issuer: 'desktop-crash-configured', community: 'public', epoch: '2026-12' };
    const rsa = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    });
    const der = Buffer.from(await crypto.subtle.exportKey('spki', rsa.publicKey)).toString('base64');
    const issuerPublicKey = `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----\n`;
    const authorityKeys = generateSigningKeyPair();
    const authority = Buffer.from(authorityKeys.publicKey).toString('base64url');
    const now = Date.now();
    const policy = await signAdmissionPolicy({
      version: 1,
      kind: 'admission-policy',
      revision: 1,
      issuedAt: now - 1_000,
      expiresAt: now + 3 * DAY,
      activeKey: admissionKeyFingerprint(issuerPublicKey),
      keys: [{
        profile: { version: 1, scope, issuerPublicKey, relayUrls: destinationUrls },
        notBefore: now - 1_000,
        issueUntil: now + 3_600_000,
        spendUntil: now + 2 * DAY,
        retryUntil: now + 3 * DAY,
      }],
    }, authority, authorityKeys.secretKey);
    const topology = new CrashTopology(root, ports, { policy, authority, rsa, scope });
    try {
      topology.entry = await topology.startEntry();
      topology.requesterEntry = await topology.startRequesterEntry();
      await topology.startDestinations(true);
      return topology;
    } catch (error) {
      await topology.close();
      throw error;
    }
  }

  async desktop(name: string, autoSchedule = false): Promise<CrashDesktop> {
    const desktop = new CrashDesktop(this, name, autoSchedule);
    this.desktops.push(desktop);
    await desktop.start();
    return desktop;
  }

  entryUrlFor(name: string): string {
    return name === 'requester' ? this.requesterEntryUrl : this.entryUrl;
  }

  async restartDestination(): Promise<void> {
    for (const destination of this.destinations) await destination.stop();
    await this.entry.stop();
    await this.requesterEntry.stop();
    this.entry = await this.startEntry();
    this.requesterEntry = await this.startRequesterEntry();
    await this.startDestinations(false);
  }

  private startEntry(): Promise<CrashRelay> {
    return this.startRelay({
      port: this.entryPort,
      host: '127.0.0.1',
      persistDir: join(this.root, 'entry-relay'),
      endpoint: this.entryUrl,
      initialize: false,
    });
  }

  private startRequesterEntry(): Promise<CrashRelay> {
    return this.startRelay({
      port: this.requesterEntryPort,
      host: '127.0.0.1',
      persistDir: join(this.root, 'requester-entry-relay'),
      endpoint: this.requesterEntryUrl,
      initialize: false,
    });
  }

  private async startDestinations(initialize: boolean): Promise<void> {
    this.destinations = [];
    for (const [index, port] of this.destinationPorts.entries()) {
      const destination = await this.startDestination(index, port, initialize);
      this.destinations.push(destination);
      await this.entry.observe(destination.descriptor);
      await this.requesterEntry.observe(destination.descriptor);
    }
    this.destination = this.destinations[0];
  }

  private startDestination(index: number, port: number, initialize: boolean): Promise<CrashRelay> {
    return this.startRelay({
      port,
      host: '::1',
      persistDir: join(this.root, `destination-relay-${index}`),
      endpoint: this.destinationUrls[index],
      initialize,
      admission: {
        authority: this.authority,
        policy: this.policy,
        encryptionKey: this.relayEncryptionKey,
      },
    });
  }

  private async startRelay(configuration: RelayConfiguration): Promise<CrashRelay> {
    const relay = await CrashRelay.start(configuration);
    this.relays.push(relay);
    return relay;
  }

  async close(): Promise<void> {
    for (const desktop of this.desktops.reverse()) await desktop.stop().catch(() => {});
    for (const relay of this.relays.reverse()) await relay.stop().catch(() => {});
    rmSync(this.root, { recursive: true, force: true });
  }
}

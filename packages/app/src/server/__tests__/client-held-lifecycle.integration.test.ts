import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { publicVerif } from '@cloudflare/privacypass-ts';
import {
  createBlindAdmissionRequestV2,
  createRelayContactHintV1,
  generateSigningKeyPair,
  issueBlindAdmissionRequestV2,
  setClientHeldDiagnosticObserver,
} from '@resonance/core';
import { admissionKeyFingerprint, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { createConfiguredAdmissionVerifier, createRelayServer, type RelayServer } from '@resonance/relay';
import { afterEach, expect, it, vi } from 'vitest';
import { createRelayTestEndpoints, type RelayTestEndpoint } from '../../../../relay/src/__tests__/fixtures/relay-test-endpoint.js';
import { discoverRelayContactV1 } from '../../../../node/src/relay-discovery-client.js';

import { classifyDiagnosticError } from './fixtures/private-forward-attribution.js';
import type { PrivateForwardAttribution, AttributionRole, AttributionMessage } from './fixtures/private-forward-attribution.js';

const attributionOutput = process.env.RESONANCE_TEST_PRIVATE_ATTRIBUTION_OUTPUT;
let attribution: PrivateForwardAttribution | undefined;
let attributionKey: Buffer | undefined;

const PASSWORD = 'client-held-desktop-integration-password';
const DAY = 24 * 60 * 60 * 1000;
let relayClockOffset = 0;
const relaySystemNow = Date.now;
let directory: string;
const endpoints: RelayTestEndpoint[] = [];
const relays: RelayServer[] = [];
const verifiers: Array<Awaited<ReturnType<typeof createConfiguredAdmissionVerifier>>> = [];
const desktops: Desktop[] = [];
let acceptNewWork = true;
let entryUrl = '';
let requesterEntryUrl = '';
let entryUrls: string[] = [];
let destinationUrls: string[] = [];
let privateRoute = '';
let requesterPrivateRoute = '';
let policy: unknown;
let authority = '';
let rsa: CryptoKeyPair;
let scope: { issuer: string; community: string; epoch: string };

interface Response { status: number; body: any }
class Desktop {
  child?: ChildProcess;
  base = '';
  token = '';
  private nextMessageId = 1;
  private incarnation = 0;
  private readonly pending = new Map<number, (value: any) => void>();

  constructor(readonly name: string, readonly role: 'owner' | 'requester') { desktops.push(this); }

  async start(route = true): Promise<void> {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...(attributionKey ? { RESONANCE_TEST_ATTRIBUTION_KEY: attributionKey.toString('hex'),
        RESONANCE_TEST_ATTRIBUTION_INCARNATION: String(++this.incarnation) } : {}),
      RESONANCE_DATA_DIR: join(directory, this.name),
      RESONANCE_PORT: '0',
      RESONANCE_TEST_DESTINATION_PORTS: destinationUrls.map(url => new URL(url).port).join(','),
      RESONANCE_RELAY: destinationUrls[0],
      RESONANCE_DESKTOP_IPC: '1',
      RESONANCE_TEST_CLOCK_OFFSET: String(relayClockOffset),
      RESONANCE_EXPERIMENTAL_PUBLICATION_CONTACT_REUSE: process.env.RESONANCE_TEST_PUBLICATION_CONTACT_REUSE === '1' ? '1' : '0',
      RESONANCE_EXPERIMENTAL_CONTENT_HANDOFF: process.env.RESONANCE_TEST_CONTENT_HANDOFF === '1' ? '1' : '0',
      NODE_EXTRA_CA_CERTS: 'packages/relay/src/__tests__/fixtures/tls/test-ca.crt',
      RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS: entryUrls.join(','),
      ...(route ? { RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS: this.role === 'owner' ? privateRoute : requesterPrivateRoute } : {}),
    };
    delete env.RESONANCE_CLIENT_HELD;
    if (!route) delete env.RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS;
    const fixture = new URL('./fixtures/client-held-desktop-process.ts', import.meta.url).pathname;
    this.child = spawn(process.execPath, ['--import', 'tsx', fixture], {
      cwd: join(import.meta.dirname, '../../../../..'),
      env,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    this.child.on('message', (message: any) => {
      if (message?.type === 'private-attribution' && attribution) {
        attribution.message(this.role === 'owner' ? 'desktop-owner' : 'desktop-requester', message.payload as AttributionMessage);
        return;
      }
      if (message?.type === 'clock-advanced' || message?.type === 'snapshot' || message?.type === 'diagnostic-quiesced') {
        this.pending.get(message.id)?.(message);
        this.pending.delete(message.id);
      }
    });
    const ready = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`${this.name} did not become ready`)), 20_000);
      this.child!.stdout!.on('data', chunk => {
        const match = /RESONANCE_READY:(\d+)/.exec(String(chunk));
        if (!match) return;
        this.base = `http://127.0.0.1:${match[1]}`;
        clearTimeout(timeout);
        resolve();
      });
      this.child!.once('error', reject);
    });
    this.child.stderr!.on('data', chunk => console.error(String(chunk)));
    await ready;
  }

  async request(path: string, body?: unknown, authenticated = true, method?: string): Promise<Response> {
    const response = await fetch(this.base + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        'content-type': 'application/json',
        ...(authenticated && this.token ? { authorization: `Bearer ${this.token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async initialize(tokenCount = 64): Promise<void> {
    expect((await this.request('/api/init', { password: PASSWORD })).status).toBe(200);
    await this.unlock();
    expect((await this.request('/api/admission-wallet/policy', { policy, authority })).status).toBe(200);
    const tokens: string[] = [];
    const issuer = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, rsa.privateKey, rsa.publicKey);
    for (let index = 0; index < tokenCount; index++) {
      const blinded = await createBlindAdmissionRequestV2(scope, rsa.publicKey);
      tokens.push(await blinded.finalize(await issueBlindAdmissionRequestV2(issuer, blinded.request)));
    }
    expect((await this.request('/api/admission-wallet/import', { tokens })).status).toBe(200);
  }

  async unlock(): Promise<void> {
    const response = await this.request('/api/unlock', { password: PASSWORD }, false);
    expect(response.status).toBe(200);
    this.token = response.body.token;
  }

  async snapshot(): Promise<any> {
    return this.message('snapshot');
  }

  async advanceClock(offset: number): Promise<void> {
    await this.message('advance-clock', { offset });
  }

  private message(type: string, extra: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextMessageId++;
    const result = new Promise<any>(resolve => this.pending.set(id, resolve));
    this.child!.send!({ type, id, ...extra });
    return result;
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode) { this.child = undefined; return; }
    const exited = once(child, 'exit');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 12_000);
    try {
      if (attribution && child.connected) {
        const drained = await Promise.race([this.message('diagnostic-quiesce'), exited.then(() => undefined)]);
        attribution.drain(this.role, this.incarnation, drained?.socketDrain);
      }
      if (child.exitCode === null && !child.signalCode) child.stdin!.write('{"type":"resonance-shutdown","version":1}\n');
      await exited;
    } finally { clearTimeout(timeout); }
    this.child = undefined;
  }
}

async function setup(destinationCount = 1): Promise<void> {
  if (attributionOutput) {
    const { PrivateForwardAttribution } = await import('./fixtures/private-forward-attribution.js');
    attributionKey = randomBytes(32);
    attribution = new PrivateForwardAttribution(attributionKey);
    // Relay callbacks pass evaluator-owned roles below; this global observer is
    // only the source of the shared run key for existing wire instrumentation.
    setClientHeldDiagnosticObserver(() => {}, { digestKey: attributionKey, onError: error => attribution?.error('collector', classifyDiagnosticError(error)) });
  }
  relayClockOffset = 0;
  acceptNewWork = true;
  Date.now = () => relaySystemNow() + relayClockOffset;
  directory = mkdtempSync(join(tmpdir(), 'desktop-client-held-vertical-'));
  endpoints.push(...await createRelayTestEndpoints(2, '127.0.0.1'));
  endpoints.push(...await createRelayTestEndpoints(destinationCount, '::1'));
  entryUrl = `ws://127.0.0.1:${endpoints[0].port}/`;
  requesterEntryUrl = `ws://127.0.0.1:${endpoints[1].port}/`;
  entryUrls = endpoints.slice(0, 2).map(endpoint => `ws://127.0.0.1:${endpoint.port}/`);
  destinationUrls = endpoints.slice(2).map(endpoint => `ws://[::1]:${endpoint.port}/`);
  privateRoute = [entryUrl, ...destinationUrls].join(',');
  requesterPrivateRoute = [requesterEntryUrl, ...destinationUrls].join(',');
  scope = { issuer: 'desktop-client-held-configured', community: 'public', epoch: '2026-12' };
  rsa = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, {
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  });
  const der = Buffer.from(await crypto.subtle.exportKey('spki', rsa.publicKey)).toString('base64');
  const issuerPublicKey = `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----\n`;
  const authorityKeys = generateSigningKeyPair();
  authority = Buffer.from(authorityKeys.publicKey).toString('base64url');
  const now = Date.now();
  policy = await signAdmissionPolicy({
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

  for (const [index, endpoint] of endpoints.entries()) {
    const persistDir = join(directory, `relay-${index}`);
    await endpoint.close();
    if (index >= 2) {
      const verifier = await createConfiguredAdmissionVerifier({
        directory: persistDir,
        authority,
        policy,
        encryptionKey: randomBytes(32),
        initialize: true,
      });
      verifiers.push(verifier);
    }
    const relay = createRelayServer({
      port: endpoint.port,
      host: index < 2 ? '127.0.0.1' : '::1',
      persistDir,
      admissionVerifier: index >= 2 ? verifiers[index - 2] : undefined,
      privateEntryMix: false,
      privateReplyMix: false,
      experimentalContentHandoff: process.env.RESONANCE_TEST_CONTENT_HANDOFF === '1',
      acceptNewWork: () => acceptNewWork,
      ...(attribution ? {
        diagnosticObserver: (event: import('@resonance/core').ClientHeldSemanticEvent) => attribution?.semantic(
          (index === 0 ? 'entry-owner' : index === 1 ? 'entry-requester' : 'destination') as AttributionRole, event),
        diagnosticObserverError: (error: unknown) => attribution?.error(
          index === 0 ? 'entry-owner' : index === 1 ? 'entry-requester' : 'destination', classifyDiagnosticError(error)),
        privateForwardDiagnostic: (event: import('@resonance/relay').PrivateForwardDiagnosticEvent) => attribution?.failure(
          (index === 0 ? 'entry-owner' : index === 1 ? 'entry-requester' : 'destination') as AttributionRole, event),
        privateDestinationDiagnostic: (event: import('@resonance/relay').PrivateDestinationDiagnosticEvent) => attribution?.gate(event),
      } : {}),
      relayDiscovery: {
        endpoints: [index < 2 ? entryUrls[index] : destinationUrls[index - 2]],
        reachability: 'direct',
        supportedGroups: ['public'],
        storage: { capacityBytes: 64 * 1024 * 1024, availableBytes: 32 * 1024 * 1024 },
      },
    });
    relays.push(relay);
    await relay.start();
    if (index >= 2) {
      const contact = await discoverRelayContactV1(createRelayContactHintV1('configured', destinationUrls[index - 2]));
      for (let entry = 0; entry < 2; entry++) relays[entry].observeRelayDescriptor(contact.responder);
    }
  }
}

afterEach(async () => {
  for (const desktop of desktops.splice(0).reverse()) await desktop.stop();
  for (const relay of relays.splice(0).reverse()) await relay.stop({ graceful: false });
  for (const verifier of verifiers.splice(0).reverse()) verifier.close();
  await Promise.all(endpoints.splice(0).map(endpoint => endpoint.close()));
  Date.now = relaySystemNow;
  if (attribution && attributionOutput) {
    try {
      const result = attribution.finish();
      const output = JSON.stringify(result, null, 2);
      if (Buffer.byteLength(output) > 1024 * 1024) throw new Error('Bounded attribution artifact overflow');
      writeFileSync(attributionOutput, output + '\n');
    } finally {
      attribution = undefined;
      attributionKey?.fill(0); attributionKey = undefined;
      setClientHeldDiagnosticObserver(undefined);
    }
  }
  rmSync(directory, { recursive: true, force: true });
}, 60_000);

it('runs the configured client-held desktop vertical with restart and explicit authorization', async () => {
  await setup(3);
  const owner = new Desktop('owner', 'owner');
  const requester = new Desktop('requester', 'requester');
  await Promise.all([owner.start(), requester.start()]);
  await Promise.all([owner.initialize(), requester.initialize()]);

  const ownerText = 'Owner original gardening offer';
  const [ownerPublished, requesterPublished] = await Promise.all([
    owner.request('/api/items', { text: ownerText, type: 'offer', privacy: 'medium', delivery: 'send' }),
    requester.request('/api/items', { text: 'Requester original gardening need', type: 'need', privacy: 'medium', delivery: 'send' }),
  ]);
  expect(ownerPublished.status).toBe(200);
  expect(requesterPublished.status).toBe(200);
  expect(ownerPublished.body.status, JSON.stringify(await owner.snapshot())).toBe('published');
  expect(requesterPublished.body.status, JSON.stringify(await requester.snapshot())).toBe('published');
  const ownerPublicationId = ownerPublished.body.id as string;
  const requesterPublicationId = requesterPublished.body.id as string;

  const searched = await requester.request('/api/search', { text: 'gardening', type: 'need', delivery: 'send' });
  expect(searched.status).toBe(200);
  expect(searched.body.results, JSON.stringify({ searched: searched.body, owner: await owner.snapshot(), requester: await requester.snapshot() })).toHaveLength(1);
  expect(searched.body.results[0]).toMatchObject({ publicationId: ownerPublicationId, itemType: 'offer', similarity: 1 });
  expect(JSON.stringify(searched.body)).not.toContain(ownerText);

  const offline = await requester.request('/api/client-held/requests', {
    sourcePublicationId: requesterPublicationId,
    targetPublicationId: ownerPublicationId,
  });
  expect(offline.status, JSON.stringify(offline.body)).toBe(200);
  const matchId = offline.body.matchId as string;
  const ownerMatches = await owner.request('/api/matches');
  expect(ownerMatches.body.some((match: any) => match.id === matchId && match.clientHeld)).toBe(true);
  expect((await owner.request('/api/content-requests', undefined, false)).status).toBe(401);

  const channel = await owner.request('/api/channels', { matchId });
  expect(channel.status, JSON.stringify(channel.body)).toBe(200);
  const channelId = channel.body.channelId as string;
  const replies = (await owner.snapshot()).offline;
  expect(replies).toHaveLength(1);
  expect(replies[0].generations.some((generation: any) => generation.receiptCount === 3)).toBe(true);
  await vi.waitFor(async () => {
    await requester.request('/api/matches');
    const requesterChannels = await requester.request('/api/channels');
    expect(requesterChannels.body.some((candidate: any) => candidate.id === channelId && candidate.clientHeld), JSON.stringify(requesterChannels.body)).toBe(true);
  }, { timeout: 45_000, interval: 500 });

  await new Promise(resolve => setTimeout(resolve, 60_000));
  const deniedRequest = requester.request('/api/content-requests', { channelId });
  let ownerInbox: Response | undefined;
  let deniedId: string | undefined;
  try {
    await vi.waitFor(async () => {
      ownerInbox = await owner.request('/api/content-requests');
      deniedId = ownerInbox.body.find((request: any) => request.direction === 'inbound')?.requestId;
      expect(deniedId).toBeDefined();
    }, { timeout: 15_000, interval: 500 });
  } catch (error) {
    throw new Error(JSON.stringify({ response: await deniedRequest, inbox: ownerInbox?.body, snapshot: await owner.snapshot() }), { cause: error });
  }
  const deniedResponse = await deniedRequest;
  expect([200, 503]).toContain(deniedResponse.status);
  if (deniedResponse.status === 503) expect(deniedResponse.body.error).toContain('counterparty_offline');
  expect((await owner.request(`/api/content-requests/${deniedId}/deny`, {})).status).toBe(200);
  expect(ownerInbox!.body[0].receivedText).toBeUndefined();

  await new Promise(resolve => setTimeout(resolve, 5));
  const grantedRequest = requester.request('/api/content-requests', { channelId });
  let ownerGrants: Response | undefined;
  let grantedId: string | undefined;
  try {
    await vi.waitFor(async () => {
      ownerGrants = await owner.request('/api/content-requests');
      grantedId = ownerGrants.body.find((request: any) => request.direction === 'inbound'
        && !['denied', 'completed', 'superseded', 'expired'].includes(request.state))?.requestId;
      expect(grantedId).toBeDefined();
    }, { timeout: 15_000, interval: 500 });
  } catch (error) {
    throw new Error(JSON.stringify({ owner: await owner.snapshot(), requester: await requester.snapshot(), grantedRequest: await grantedRequest }), { cause: error });
  }
  const grantedResponse = await grantedRequest;
  expect([200, 503]).toContain(grantedResponse.status);
  if (grantedResponse.status === 503) expect(grantedResponse.body.error).toContain('counterparty_offline');
  const granting = owner.request(`/api/content-requests/${grantedId}/grant`, {});
  let completed: any;
  try {
    await vi.waitFor(async () => {
      const requesterContent = await requester.request('/api/content-requests');
      completed = requesterContent.body.find((request: any) => request.direction === 'outbound' && request.responseReceived);
      expect(completed).toBeDefined();
    }, { timeout: 15_000, interval: 500 });
  } catch (error) {
    throw new Error(JSON.stringify({ owner: await owner.snapshot(), requester: await requester.snapshot(), granting: await granting }), { cause: error });
  }
  const grantResponse = await granting;
  expect([200, 409]).toContain(grantResponse.status);
  if (grantResponse.status === 409) expect(grantResponse.body.error).toContain('counterparty_offline');
  expect(completed?.receivedText).toBe(ownerText);
  expect(completed?.state).toBe('completed');

  const beforeRestart = await Promise.all([owner.snapshot(), requester.snapshot()]);
  await Promise.all([owner.stop(), requester.stop()]);
  await Promise.all([owner.start(), requester.start()]);
  await Promise.all([owner.unlock(), requester.unlock()]);
  const afterRestart = await Promise.all([owner.snapshot(), requester.snapshot()]);
  expect(afterRestart[0].publications.map((value: any) => value.publicationId)).toEqual(
    beforeRestart[0].publications.map((value: any) => value.publicationId),
  );
  expect(afterRestart[1].publications.map((value: any) => value.publicationId)).toEqual(
    beforeRestart[1].publications.map((value: any) => value.publicationId),
  );
  expect(afterRestart[0].offline).toHaveLength(beforeRestart[0].offline.length);
  expect(afterRestart[1].offline).toHaveLength(beforeRestart[1].offline.length);

  relayClockOffset += DAY + 1;
  for (const relay of relays) await relay.stop({ graceful: false });
  for (const relay of relays) await relay.start();
  for (const destination of destinationUrls) {
    const contact = await discoverRelayContactV1(createRelayContactHintV1('configured', destination));
    for (const entry of relays.slice(0, 2)) entry.observeRelayDescriptor(contact.responder);
  }
  await Promise.all([owner.advanceClock(DAY + 1), requester.advanceClock(DAY + 1)]);
  await Promise.all([owner.request('/api/matches'), requester.request('/api/matches')]);
  const renewed = await Promise.all([owner.snapshot(), requester.snapshot()]);
  expect(renewed[0].publications[0].createdAt, JSON.stringify(renewed[0])).toBeGreaterThan(beforeRestart[0].publications[0].createdAt);
  expect(renewed[0].publications[0].generationId).not.toBe(beforeRestart[0].publications[0].generationId);

  acceptNewWork = false;
  const paused = await owner.request('/api/items', { text: 'Owner paused second offer', type: 'offer', privacy: 'medium', delivery: 'send' });
  expect(paused.status).toBe(200);
  expect(paused.body.status).toBe('pending');
  acceptNewWork = true;
  await vi.waitFor(async () => {
    const snapshot = await owner.snapshot();
    expect(snapshot.publications.find((value: any) => value.publicationId === paused.body.id)?.state, JSON.stringify(snapshot)).toBe('ready');
  }, { timeout: 45_000, interval: 500 });

  const withdrawal = await owner.request(`/api/items/${paused.body.id}`, undefined, true, 'DELETE');
  expect(withdrawal.status, JSON.stringify(withdrawal.body)).toBe(200);
  const afterWithdraw = await owner.request('/api/search', { text: 'gardening', type: 'need', delivery: 'send' });
  expect(afterWithdraw.body.results.some((result: any) => result.publicationId === paused.body.id)).toBe(false);

  await requester.stop();
  await requester.start(false);
  await requester.unlock();
  const direct = await requester.request('/api/items', { text: 'Must not downgrade', type: 'need', privacy: 'medium', delivery: 'send' });
  expect(direct.status).toBe(200);
  expect(direct.body.status).toBe('pending');
  expect((await requester.snapshot()).routeConnections.destination).toBe(0);
  expect((await requester.request('/api/items')).body.some((item: any) => item.rawText === 'Must not downgrade')).toBe(true);
  await requester.stop();
  await requester.start();
  await requester.unlock();
  await vi.waitFor(async () => {
    const snapshot = await requester.snapshot();
    expect(snapshot.publications.find((value: any) => value.publicationId === direct.body.id)?.state, JSON.stringify(snapshot)).toBe('ready');
  }, { timeout: 45_000, interval: 500 });

  await owner.request('/api/lock', {});
  expect((await owner.request('/api/items', undefined, false)).status).toBe(401);
  await Promise.all([owner.stop(), requester.stop()]);
}, 240_000);

it('recovers a killed sender after durable deposit without duplicating the logical request', async () => {
  await setup();
  const owner = new Desktop('death-owner', 'owner');
  const sender = new Desktop('death-sender', 'requester');
  await Promise.all([owner.start(), sender.start()]);
  await Promise.all([owner.initialize(), sender.initialize()]);
  const [ownerPublication, senderPublication] = await Promise.all([
    owner.request('/api/items', { text: 'Death owner offer', type: 'offer', privacy: 'medium', delivery: 'send' }),
    sender.request('/api/items', { text: 'Death sender need', type: 'need', privacy: 'medium', delivery: 'send' }),
  ]);
  await vi.waitFor(async () => {
    const snapshot = await owner.snapshot();
    expect(snapshot.publications[0]?.state, JSON.stringify(snapshot)).toBe('ready');
  }, { timeout: 45_000, interval: 500 });
  await vi.waitFor(async () => {
    const snapshot = await sender.snapshot();
    expect(snapshot.publications[0]?.state, JSON.stringify(snapshot)).toBe('ready');
  }, { timeout: 45_000, interval: 500 });
  const requested = await sender.request('/api/client-held/requests', {
    sourcePublicationId: senderPublication.body.id,
    targetPublicationId: ownerPublication.body.id,
  });
  expect(requested.status).toBe(200);
  const requestId = requested.body.requestId as string;
  const child = sender.child!;
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
  sender.child = undefined;

  await owner.request('/api/matches');
  await sender.start();
  await sender.unlock();
  const recovered = await sender.snapshot();
  expect(recovered.offline).toHaveLength(1);
  expect(recovered.offline[0].requestId).toBe(requestId);
  await sender.request('/api/matches');
  const drained = await sender.snapshot();
  expect(drained.offline).toHaveLength(1);
  expect(drained.offline[0].requestId).toBe(requestId);
  expect(drained.offline[0].generations[0].acknowledged, JSON.stringify(drained)).toBe(true);
  await Promise.all([owner.stop(), sender.stop()]);
}, 90_000);

it('shuts down exactly once when the parent closes stdin', async () => {
  await setup();
  const desktop = new Desktop('stdin-eof', 'requester');
  await desktop.start();
  const child = desktop.child!;
  let shutdownMessages = 0;
  child.stdout!.on('data', chunk => {
    if (String(chunk).includes('Shutting down...')) shutdownMessages++;
  });
  const exited = once(child, 'exit');
  child.stdin!.end();
  const [code] = await exited;
  expect(code).toBe(0);
  expect(shutdownMessages).toBe(1);
  desktop.child = undefined;
}, 30_000);

it('preserves the original without double-spending after admission exhaustion', async () => {
  // One admitted current-write response now completes a single replica.
  // Use the ordinary three-replica roster to exhaust one token during placement.
  await setup(3);
  const desktop = new Desktop('exhausted', 'requester');
  await desktop.start();
  await desktop.initialize(1);
  const published = await desktop.request('/api/items', {
    text: 'Exhausted original', type: 'offer', privacy: 'medium', delivery: 'send',
  });
  expect(published.status).toBe(200);
  expect(published.body.status).toBe('pending');
  let snapshot = await desktop.snapshot();
  await vi.waitFor(async () => {
    snapshot = await desktop.snapshot();
    expect(snapshot.wallet.available, JSON.stringify(snapshot)).toBe(0);
    expect(snapshot.publications[0]?.errors.join(';'), JSON.stringify(snapshot)).toContain('token');
  }, { timeout: 15_000, interval: 250 });
  expect(snapshot.publications).toHaveLength(1);
  expect((await desktop.request('/api/items')).body[0].rawText).toBe('Exhausted original');
  const attempts = snapshot.publications[0].errors.join(';');
  expect(attempts).toContain('token');
  await desktop.stop();
}, 45_000);

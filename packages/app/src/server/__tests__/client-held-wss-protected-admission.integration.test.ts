import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createAdmissionRequestBindingV2,
  createLeasedIndexSearchRequestV1,
  createLeasedIndexV1,
  createOriginalCommitmentV1,
  generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1,
  generateSigningKeyPair,
  type AdmissionCapabilityV2,
} from '@resonance/core';
import { admissionPolicyDigest, signAdmissionPolicy } from '@resonance/core/admission-policy';
import { historyCheckpointEnvelopeId } from '@resonance/core/history-checkpoint';
import {
  createConfiguredAdmissionVerifier,
  createHistoryCheckpointReplica,
  createRelayServer,
  exchangeHistoryCheckpoint,
  listenHistoryCheckpointReplica,
  openHistoryCheckpointStore,
  openProtectedAdmissionSpendHistory,
  type RelayServer,
} from '@resonance/relay';
import { createRelayClient, openManagedAdmissionWallet, type AdmissionCapabilityRequestContextV2 } from '@resonance/node';
import { createRelayTestEndpoints } from '../../../../relay/src/__tests__/fixtures/relay-test-endpoint.js';
import { witnessFixture } from '../../../../relay/src/__tests__/fixtures/admission-witness-fixture.js';
import { historyCheckpointFixture } from '../../../../relay/src/__tests__/fixtures/history-checkpoint-fixture.js';

const PASSWORD = 'client-held-wss-protected-admission-password';
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function tlsCredentials() {
  const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../../../relay/src/__tests__/fixtures/tls/${name}`, import.meta.url)));
  return { cert: fixture('localhost.crt'), key: fixture('localhost.key') };
}

async function wssFrontend(backendEndpoint: string) {
  const backend = new URL(backendEndpoint);
  const server = createHttpsServer(tlsCredentials(), (_request, response) => {
    response.writeHead(404);
    response.end();
  });
  const sockets = new Set<Duplex>();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.on('tlsClientError', () => {});
  server.on('upgrade', (request, front, head) => {
    const back = connect({ host: '127.0.0.1', port: Number(backend.port) });
    sockets.add(front);
    sockets.add(back);
    front.on('error', () => back.destroy());
    back.on('error', () => front.destroy());
    front.on('close', () => { sockets.delete(front); back.destroy(); });
    back.on('close', () => { sockets.delete(back); front.destroy(); });
    back.once('connect', () => {
      const headers: string[] = [];
      for (let index = 0; index < request.rawHeaders.length; index += 2) {
        headers.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
      }
      back.write(`${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${headers.join('\r\n')}\r\n\r\n`);
      if (head.length) back.write(head);
      front.pipe(back).pipe(front);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const endpoint = `wss://127.0.0.1:${(server.address() as AddressInfo).port}${backend.pathname}`;
  return {
    endpoint,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

interface DesktopResponse { status: number; body: any }
class Desktop {
  child?: ChildProcess;
  private base = '';
  private token = '';
  private nextMessageId = 1;
  private readonly pending = new Map<number, (value: any) => void>();

  constructor(private readonly name: string, private readonly directory: string, private readonly route: string) {}

  async start() {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      RESONANCE_DATA_DIR: join(this.directory, this.name),
      RESONANCE_PORT: '0',
      RESONANCE_RELAY: this.route.split(',')[1],
      RESONANCE_DESKTOP_IPC: '1',
      RESONANCE_TEST_CLOCK_OFFSET: '0',
      NODE_EXTRA_CA_CERTS: fileURLToPath(new URL('../../../../relay/src/__tests__/fixtures/tls/test-ca.crt', import.meta.url)),
      RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS: this.route.split(',')[0],
      RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS: this.route,
    };
    delete env.RESONANCE_CLIENT_HELD;
    delete env.NODE_TLS_REJECT_UNAUTHORIZED;
    const fixture = fileURLToPath(new URL('./fixtures/client-held-desktop-process.ts', import.meta.url));
    this.child = spawn(process.execPath, ['--import', 'tsx', fixture], {
      cwd: join(import.meta.dirname, '../../../../..'),
      env,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    this.child.on('message', (message: any) => {
      if (message?.type !== 'snapshot') return;
      this.pending.get(message.id)?.(message);
      this.pending.delete(message.id);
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

  async request(path: string, body?: unknown, authenticated = true): Promise<DesktopResponse> {
    const response = await fetch(this.base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        ...(authenticated && this.token ? { authorization: `Bearer ${this.token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }

  async initialize(policy: unknown, authority: string, tokens: string[]) {
    expect((await this.request('/api/init', { password: PASSWORD })).status).toBe(200);
    const unlocked = await this.request('/api/unlock', { password: PASSWORD }, false);
    expect(unlocked.status).toBe(200);
    this.token = unlocked.body.token;
    expect((await this.request('/api/admission-wallet/policy', { policy, authority })).status).toBe(200);
    const imported = await this.request('/api/admission-wallet/import', { tokens });
    expect(imported.status).toBe(200);
    expect(imported.body.imported).toBe(tokens.length);
  }

  async snapshot(): Promise<any> {
    const id = this.nextMessageId++;
    const result = new Promise<any>(resolve => this.pending.set(id, resolve));
    this.child!.send!({ type: 'snapshot', id });
    return result;
  }

  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode) { this.child = undefined; return; }
    const exited = once(child, 'exit');
    child.stdin!.write('{"type":"resonance-shutdown","version":1}\n');
    const timeout = setTimeout(() => child.kill('SIGKILL'), 12_000);
    await exited;
    clearTimeout(timeout);
    this.child = undefined;
  }
}

it('uses cached private destinations and drops a partial forced refresh on session close', async () => {
  const { refreshClientHeldDestinations } = await import('../session.js');
  const controller = new AbortController();
  const urls = ['wss://127.0.0.1:3011/', 'wss://127.0.0.1:3012/'];
  const saved = urls.map((relayUrl, i) => ({ relayUrl, relayId: 'old-' + i }));
  const persist = vi.fn();
  const resolve = vi.fn(async (url: string, signal: AbortSignal) => {
    if (url === urls[0]) return 'fresh';
    controller.abort();
    signal.throwIfAborted();
    throw new Error('Refresh survived lock');
  });
  const session = {
    privatePublicationRoute: { relayUrl: urls[0], fallbackUrls: [urls[1]] },
    relayClient: { discoverPrivateDestinationId: resolve },
    clientHeldState: { destinations: () => saved, setDestinations: persist },
    clientHeldMaintenance: { controller },
    clientHeldDiscovery: { refreshRequired: false, failures: 0, nextAttemptAt: 0 },
  } as unknown as Parameters<typeof refreshClientHeldDestinations>[0];
  expect(await refreshClientHeldDestinations(session, [])).toEqual(saved);
  expect(resolve).not.toHaveBeenCalled();
  await expect(refreshClientHeldDestinations(session, [], undefined, true)).rejects.toThrow();
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(persist).not.toHaveBeenCalled();
  expect(session.clientHeldDiscovery.failures).toBe(0);
});

it('repairs a partial five-destination bootstrap without repeatedly discovering its four healthy routes', async () => {
  const { refreshClientHeldDestinations } = await import('../session.js');
  const urls = Array.from({ length: 5 }, (_, i) => `wss://127.0.0.1:${3100 + i}/`);
  type Destination = { relayUrl: string; relayId: string };
  let saved: Destination[] = [];
  let fifthReady = false;
  let releaseFifth!: () => void;
  const fifth = new Promise<void>(resolve => { releaseFifth = resolve; });
  const resolve = vi.fn(async (url: string) => {
    if (url === urls[4]) {
      if (!fifthReady) throw new Error('Temporary discovery refusal');
      await fifth;
    }
    return 'identity-' + urls.indexOf(url);
  });
  const session = {
    privatePublicationRoute: { relayUrl: urls[0], fallbackUrls: urls.slice(1) },
    relayClient: { discoverPrivateDestinationId: resolve },
    clientHeldState: { destinations: () => saved, setDestinations: (value: Destination[]) => { saved = value; } },
    clientHeldMaintenance: { controller: new AbortController() },
    clientHeldDiscovery: { refreshRequired: false, failures: 0, nextAttemptAt: 0 },
  } as unknown as Parameters<typeof refreshClientHeldDestinations>[0];
  expect(await refreshClientHeldDestinations(session, [])).toHaveLength(4);
  expect(await refreshClientHeldDestinations(session, [])).toHaveLength(4);
  expect(resolve).toHaveBeenCalledTimes(5);
  fifthReady = true;
  session.clientHeldDiscovery.nextAttemptAt = 0;
  const repair = refreshClientHeldDestinations(session, []);
  const follower = refreshClientHeldDestinations(session, []);
  const cancel = new AbortController();
  const cancelled = refreshClientHeldDestinations(session, [], cancel.signal);
  cancel.abort();
  await expect(cancelled).rejects.toThrow();
  releaseFifth();
  expect(await repair).toEqual(await follower);
  expect(saved.map(value => value.relayUrl)).toEqual(urls);
  expect(await refreshClientHeldDestinations(session, [])).toHaveLength(5);
  expect(resolve.mock.calls.map(([url]) => url)).toEqual([...urls, urls[4]]);
});

it('never contacts the configured destination when private bootstrap through the entry fails', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'private-bootstrap-refusal-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  async function refusingListener(host: string) {
    let count = 0;
    const server = createHttpsServer(tlsCredentials(), (_req, res) => { res.writeHead(503); res.end(); });
    server.on('connection', () => { count++; });
    server.listen(0, host);
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
    const address = server.address() as AddressInfo;
    return { url: `wss://${host === '::1' ? '[::1]' : host}:${address.port}/`, count: () => count };
  }
  const entry = await refusingListener('127.0.0.1');
  const destination = await refusingListener('::1');
  const desktop = new Desktop('requester', directory, [entry.url, destination.url].join(','));
  cleanup.push(() => desktop.stop());
  await desktop.start();
  expect((await desktop.request('/api/init', { password: PASSWORD })).status).toBe(200);
  expect((await desktop.request('/api/unlock', { password: PASSWORD }, false)).status).toBe(200);
  expect(entry.count()).toBeGreaterThan(0);
  expect(destination.count()).toBe(0);
}, 30_000);

it('composes trusted WSS private client-held operations with protected four-of-five admission', async () => {
  expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).not.toBe('0');
  setDefaultCACertificates([...rootCertificates, readFileSync(fileURLToPath(new URL('../../../../relay/src/__tests__/fixtures/tls/test-ca.crt', import.meta.url)))]);
  cleanup.push(() => setDefaultCACertificates(rootCertificates));
  const directory = mkdtempSync(join(tmpdir(), 'client-held-wss-protected-admission-'));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));

  const ipv4 = await createRelayTestEndpoints(6, '127.0.0.1');
  const ipv6 = await createRelayTestEndpoints(1, '::1');
  cleanup.push(() => Promise.all([...ipv4, ...ipv6].map(endpoint => endpoint.close())).then(() => {}));
  const witnessUrls = ipv4.slice(0, 5).map(endpoint => `wss://127.0.0.1:${endpoint.port}/`);
  const entryUrl = `wss://127.0.0.1:${ipv4[5].port}/`;
  const destinationUrl = `wss://[::1]:${ipv6[0].port}/`;
  await Promise.all([...ipv4, ...ipv6].map(endpoint => endpoint.close()));

  const fixture = await witnessFixture(witnessUrls);
  const policy = await signAdmissionPolicy({
    ...fixture.body,
    keys: [{
      ...fixture.body.keys[0],
      profile: { ...fixture.body.keys[0].profile, relayUrls: [destinationUrl] },
    }],
  }, fixture.authority, fixture.authorityKey.secretKey);
  const authority = fixture.authority;
  const relayOptions = (endpoint: string, persistDir: string) => ({
    port: Number(new URL(endpoint).port),
    host: endpoint.includes('[::1]') ? '::1' : '127.0.0.1',
    persistDir,
    tls: tlsCredentials(),
    identityPassphrase: 'public test fixture passphrase',
    privateEntryMix: false as const,
    privateReplyMix: false as const,
    maxPeerRequestsPerMin: 1000,
    maxSearchesPerMin: 1000,
    relayDiscovery: {
      endpoints: [endpoint],
      reachability: 'direct' as const,
      supportedGroups: ['public'],
      storage: { capacityBytes: 64 * 1024 * 1024, availableBytes: 32 * 1024 * 1024 },
    },
  });

  const requests: string[] = [];
  const votesByWitness = Array.from({ length: 5 }, () => 0);
  const witnessServers: RelayServer[] = [];
  for (let index = 0; index < 5; index++) {
    const persistDir = join(directory, `witness-${index}`);
    const verifier = await createConfiguredAdmissionVerifier({
      directory: persistDir,
      authority,
      policy,
      encryptionKey: randomBytes(32),
      initialize: true,
      witnessKey: fixture.witnesses[index],
    });
    cleanup.push(() => verifier.close());
    const server = createRelayServer({
      ...relayOptions(witnessUrls[index], persistDir),
      admissionVerifier: verifier,
      admissionWitness: {
        vote(request, acceptNew) {
          votesByWitness[index]++;
          requests.push(JSON.stringify(request));
          return verifier.witness!.vote(request, acceptNew);
        },
        close() {},
      },
    });
    witnessServers.push(server);
    cleanup.push(() => server.stop({ graceful: false }));
    await server.start();
  }

  const historyFixture = historyCheckpointFixture();
  const historyContext = {
    ...historyFixture.context,
    authority,
    policyDigest: `sha256:${admissionPolicyDigest(policy)}`,
  };
  let historyConnections = 0;
  let historyBytes = 0;
  const contactedHistoryMembers = new Set<string>();
  const historyMembers = historyContext.members.map((publicKey, index) => ({ publicKey, endpoint: `wss://127.0.0.1:${index + 1}/history-checkpoint` }));
  const historyProtection = {
    context: historyContext,
    signingKey: historyFixture.owner,
    members: historyMembers,
    timeoutMs: 3000,
    transport: (member: { publicKey: string; endpoint: string }, frame: any, signal: AbortSignal) => exchangeHistoryCheckpoint(member, frame, signal, socket => {
      historyConnections++;
      contactedHistoryMembers.add(member.publicKey);
      socket.once('close', () => { historyBytes += socket.bytesRead + socket.bytesWritten; });
    }),
  };
  const destinationDirectory = join(directory, 'destination');
  const destinationEncryptionKey = randomBytes(32);
  const historyOptions = {
    directory: destinationDirectory,
    encryptionKey: destinationEncryptionKey,
    authority,
    policy,
    protection: historyProtection,
  };
  let protectedHistory = await openProtectedAdmissionSpendHistory({
    ...historyOptions,
    initialize: true,
    protection: { ...historyProtection, initializeWriter: true },
  });
  cleanup.push(() => protectedHistory.close());
  const enrollment = protectedHistory.enrollment();
  const historyStores: Array<ReturnType<typeof openHistoryCheckpointStore>> = [];
  for (let index = 0; index < 5; index++) {
    const store = openHistoryCheckpointStore({
      directory: join(directory, `history-replica-${index}`),
      context: historyContext,
      replica: historyContext.members[index],
      localKey: randomBytes(32),
      rootId: historyCheckpointEnvelopeId(enrollment.root),
      generation: 0,
      initialize: enrollment.root,
    });
    historyStores.push(store);
    cleanup.push(() => store.close());
    const role = createHistoryCheckpointReplica({ context: historyContext, store, signingKey: historyFixture.memberKeys[index] });
    cleanup.push(() => role.close());
    const listener = await listenHistoryCheckpointReplica(role, { port: 0 });
    cleanup.push(() => listener.close());
    const frontend = await wssFrontend(listener.endpoint);
    cleanup.push(() => frontend.close());
    historyMembers[index].endpoint = frontend.endpoint;
  }
  protectedHistory.close();
  protectedHistory = await openProtectedAdmissionSpendHistory(historyOptions);
  await protectedHistory.ready();
  const roles = {
    witness: null,
    coordinator: {
      version: 2 as const,
      coordinator: Buffer.from(fixture.coordinators[0].publicKey).toString('base64url'),
      certificates: [],
      retiredIssuerKeys: [],
    },
  };
  const capture = await protectedHistory.planRoleCapture(roles);
  await protectedHistory.captureRoles(roles, capture.approvalDigest);
  protectedHistory.close();

  let witnessConnections = 0;
  let witnessBytes = 0;
  const verifier = await createConfiguredAdmissionVerifier({
    ...historyOptions,
    historyProtection,
    initialize: true,
    initializeSpendHistory: false,
    coordinatorKey: fixture.coordinators[0],
    witnessTimeoutMs: 3000,
    onWitnessSocket(socket) {
      witnessConnections++;
      socket.once('close', () => { witnessBytes += socket.bytesRead + socket.bytesWritten; });
    },
  });
  cleanup.push(() => verifier.close());
  const destination = createRelayServer({
    ...relayOptions(destinationUrl, destinationDirectory),
    admissionVerifier: verifier,
  });
  cleanup.push(() => destination.stop({ graceful: false }));
  await destination.start();
  const entry = createRelayServer(relayOptions(entryUrl, join(directory, 'entry')));
  cleanup.push(() => entry.stop({ graceful: false }));
  await entry.start();
  expect(entry.observeRelayDescriptor(destination.getRelayDescriptor()!)).toBe('accepted');
  historyConnections = 0;
  historyBytes = 0;
  contactedHistoryMembers.clear();

  const wallet = await openManagedAdmissionWallet({ directory: join(directory, 'wallet'), encryptionKey: randomBytes(32) });
  cleanup.push(() => wallet.close());
  await wallet.installPolicy(policy, authority);
  const issued = await Promise.all(Array.from({ length: 16 }, () => fixture.token()));
  expect(await wallet.importTokens(issued)).toBe(16);
  const baseProvider = wallet.provider();
  const capabilities = new Map<string, AdmissionCapabilityV2>();
  const provider = Object.assign((context: AdmissionCapabilityRequestContextV2) => {
    const capability = baseProvider(context);
    if (capability) capabilities.set(context.requestBinding, capability);
    return capability;
  }, {
    preparePolicyObservation: baseProvider.preparePolicyObservation,
    policyObservers: baseProvider.policyObservers,
    assertCurrent: baseProvider.assertCurrent,
    assertMaintenanceDestination: baseProvider.assertMaintenanceDestination,
  });
  const transport = {
    privateEntryUrls: [entryUrl],
    privateTraffic: { batchWindowMs: 10, jitterMs: 0 },
  };
  const client = createRelayClient({ relayUrl: destinationUrl, admissionCapabilityProvider: provider, ...transport });
  cleanup.push(() => client.disconnect());
  const destinationPin = { relayId: destination.getRelayDescriptor()!.relayId, relayUrl: destinationUrl };
  expect(destinationPin.relayUrl.startsWith('wss://')).toBe(true);

  const makeIndex = (derivationId: string, fill: number) => {
    const keys = generateLeasedIndexKeyMaterialV1();
    return createLeasedIndexV1({
      groupId: 'public',
      itemType: 'need',
      derivationId,
      fingerprintEpoch: 'epoch-1',
      fingerprint: new Uint8Array(64).fill(fill),
      originalCommitment: createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1()),
      createdAt: Date.now() - 1000,
      expiresAt: Date.now() + 86_400_000,
    }, keys);
  };
  const first = makeIndex('wss-protected-first-v1', 1);
  const firstBytes = JSON.stringify(first);
  const firstBinding = createAdmissionRequestBindingV2('publication-write', first);
  expect((await client.submitLeasedIndexOperation(firstBytes)).status).toBe('ok');
  expect(requests.length).toBeGreaterThanOrEqual(4);
  expect(votesByWitness.filter(votes => votes > 0).length).toBeGreaterThanOrEqual(4);
  expect(contactedHistoryMembers.size).toBeGreaterThanOrEqual(4);
  for (const token of issued) expect(requests.join('')).not.toContain(token);
  expect(requests.join('')).not.toContain(first.publicationId);
  const firstCapability = capabilities.get(firstBinding);
  if (!firstCapability) throw new Error('Managed wallet did not reserve the first capability');
  const afterFirst = verifier.historyHealth!();
  expect((await client.submitLeasedIndexOperation(firstBytes)).status).toBe('ok');
  expect(verifier.historyHealth!()).toEqual(afterFirst);
  expect(destination.getStats().leased_active_publications).toBe(1);
  expect(await verifier.verifyAndSpend(firstCapability, {
    action: 'publication-write', requestBinding: firstBinding, now: Date.now(),
  })).toEqual({ status: 'replay' });
  expect(verifier.historyHealth!()).toEqual(afterFirst);

  const found = await client.searchLeasedIndexes(createLeasedIndexSearchRequestV1({
    groupId: 'public',
    itemType: 'offer',
    fingerprintEpoch: 'epoch-1',
    fingerprint: new Uint8Array(64).fill(1),
    limit: 10,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30_000,
  }, generateSigningKeyPair()));
  expect(found).toEqual([firstBytes]);

  const recovered = makeIndex('wss-protected-recovered-v1', 2);
  const recoveredBytes = JSON.stringify(recovered);
  await witnessServers[3].stop({ graceful: false });
  await witnessServers[4].stop({ graceful: false });
  await expect(client.submitLeasedIndexOperation(recoveredBytes)).rejects.toThrow();
  expect(destination.getStats().leased_active_publications).toBe(1);
  await witnessServers[3].start();
  expect((await client.submitLeasedIndexOperation(recoveredBytes)).status).toBe('ok');
  expect(destination.getStats().leased_active_publications).toBe(2);

  const rejected = makeIndex('wss-protected-policy-rejection-v1', 3);
  const rejectedClient = createRelayClient({
    relayUrl: destinationUrl,
    admissionCapabilityProvider: () => firstCapability,
    ...transport,
  });
  cleanup.push(() => rejectedClient.disconnect());
  const beforeRejection = verifier.historyHealth!();
  await expect(rejectedClient.submitLeasedIndexOperation(JSON.stringify(rejected))).rejects.toThrow('admission_rejected');
  expect(verifier.historyHealth!()).toEqual(beforeRejection);
  expect(destination.getStats().leased_active_publications).toBe(2);
  await vi.waitFor(() => {
    expect(witnessConnections).toBeGreaterThanOrEqual(4);
    expect(witnessBytes).toBeGreaterThan(0);
    expect(historyConnections).toBeGreaterThanOrEqual(4);
    expect(historyBytes).toBeGreaterThan(0);
  }, { timeout: 3000, interval: 25 });
  const votesWhileFifthWitnessWasOffline = votesByWitness[4];

  const route = `${entryUrl},${destinationUrl}`;
  const owner = new Desktop('owner', directory, route);
  const requester = new Desktop('requester', directory, route);
  cleanup.push(() => owner.stop());
  cleanup.push(() => requester.stop());
  await Promise.all([owner.start(), requester.start()]);
  const [ownerTokens, requesterTokens] = await Promise.all([
    Promise.all(Array.from({ length: 12 }, () => fixture.token())),
    Promise.all(Array.from({ length: 12 }, () => fixture.token())),
  ]);
  await Promise.all([
    owner.initialize(policy, authority, ownerTokens),
    requester.initialize(policy, authority, requesterTokens),
  ]);
  for (const snapshot of await Promise.all([owner.snapshot(), requester.snapshot()])) {
    expect(snapshot.routeConnections.entry).toBeGreaterThan(0);
    expect(snapshot.routeConnections.destination).toBe(0);
  }
  const [ownerPublished, requesterPublished] = await Promise.all([
    owner.request('/api/items', { text: 'WSS protected gardening offer', type: 'offer', privacy: 'medium', delivery: 'send' }),
    requester.request('/api/items', { text: 'WSS protected gardening need', type: 'need', privacy: 'medium', delivery: 'send' }),
  ]);
  expect(ownerPublished.status).toBe(200);
  expect(requesterPublished.status).toBe(200);
  await vi.waitFor(async () => {
    const [ownerSnapshot, requesterSnapshot] = await Promise.all([owner.snapshot(), requester.snapshot()]);
    expect(ownerSnapshot.publications[0]?.state, JSON.stringify(ownerSnapshot)).toBe('ready');
    expect(requesterSnapshot.publications[0]?.state, JSON.stringify(requesterSnapshot)).toBe('ready');
  }, { timeout: 30_000, interval: 100 });

  const searched = await requester.request('/api/search', { text: 'gardening', type: 'need', delivery: 'send' });
  expect(searched.status).toBe(200);
  expect(searched.body.results.map((result: any) => result.publicationId)).toEqual([ownerPublished.body.id]);
  expect(JSON.stringify(searched.body)).not.toContain('WSS protected gardening offer');
  const offline = await requester.request('/api/client-held/requests', {
    sourcePublicationId: requesterPublished.body.id,
    targetPublicationId: ownerPublished.body.id,
  });
  expect(offline.status, JSON.stringify(offline.body)).toBe(200);
  try {
    await vi.waitFor(async () => {
      const matches = await owner.request('/api/matches');
      expect(matches.status).toBe(200);
      expect(matches.body.some((match: any) => match.id === offline.body.matchId && match.clientHeld), JSON.stringify(matches.body)).toBe(true);
    }, { timeout: 15_000, interval: 1000 });
  } catch (error) {
    throw new Error(JSON.stringify({
      offline: offline.body,
      owner: await owner.snapshot(),
      requester: await requester.snapshot(),
      relay: destination.getStats(),
    }), { cause: error });
  }
  await vi.waitFor(async () => {
    await requester.request('/api/matches');
    const snapshot = await requester.snapshot();
    const request = snapshot.offline.find((candidate: any) => candidate.requestId === offline.body.requestId);
    expect(request?.generations[0]?.acknowledged, JSON.stringify(snapshot)).toBe(true);
  }, { timeout: 15_000, interval: 1000 });
  expect(destination.getStats().leased_active_publications).toBe(4);
  expect(witnessServers[4].getListeningPort()).toBeNull();
  expect(votesByWitness[4]).toBe(votesWhileFifthWitnessWasOffline);

  await Promise.all([owner.stop(), requester.stop()]);
  client.disconnect();
  rejectedClient.disconnect();
  await destination.stop({ graceful: false });
  verifier.close();
  await verifier.drainPolicyObservations();
  protectedHistory = await openProtectedAdmissionSpendHistory(historyOptions);
  await protectedHistory.ready();
  expect(protectedHistory.size()).toBeGreaterThanOrEqual(3);
  const appliedSequence = protectedHistory.read().applied!.sequence;
  expect(historyStores.filter(store => store.describe().sequence === appliedSequence)).toHaveLength(5);
}, 120_000);

/** Opt-in actual desktop API/embedding exercise. Isolated local profiles only.
 * No native installers, background services, model downloads or external relays. */
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { env } from '@huggingface/transformers';
import { createRealAppNetwork, realAppTestCa } from './fixtures/real-app-network.js';

const { values } = parseArgs({ options: { child: { type: 'boolean' }, 'protected-policy': { type: 'boolean' },
  'protected-admission': { type: 'boolean' }, 'concurrent-searches': { type: 'boolean' }, tls: { type: 'boolean' },
  'history-links': { type: 'boolean' },
  'tls-worker': { type: 'boolean' }, 'peer-delay-ms': { type: 'string', default: '0' }, out: { type: 'string' } } });
const peerDelayMs = Number(values['peer-delay-ms']);
assert(/^\d+$/.test(values['peer-delay-ms']!) && Number.isSafeInteger(peerDelayMs) && peerDelayMs >= 0 && peerDelayMs <= 1000,
  '--peer-delay-ms must be an integer between 0 and 1000');
assert(!peerDelayMs || values.tls, '--peer-delay-ms requires --tls');
assert(!values['concurrent-searches'] || values['protected-admission'], '--concurrent-searches requires --protected-admission');
assert(!values['history-links'] || values.tls, '--history-links requires --tls');
assert(!values['history-links'] || values['protected-policy'] || values['protected-admission'],
  '--history-links requires --protected-policy or --protected-admission');
assert(!values['tls-worker'] || values.tls);
if (values.tls && !values['tls-worker']) {
  // Node loads additional authorities at process startup. Trust is confined to
  // this evaluation's children; never install a CA or disable verification.
  const environment: NodeJS.ProcessEnv = { ...process.env, NODE_EXTRA_CA_CERTS: realAppTestCa };
  delete environment.NODE_TLS_REJECT_UNAUTHORIZED;
  const worker = fork(fileURLToPath(import.meta.url), [...process.argv.slice(2), '--tls-worker'], {
    execArgv: ['--import', import.meta.resolve('tsx')], env: environment, stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => worker.kill(signal));
  const code = await new Promise<number>((resolve, reject) => {
    worker.once('error', reject); worker.once('exit', code => resolve(code ?? 1));
  });
  process.exit(code);
}
if (values.tls) assert(process.env.NODE_EXTRA_CA_CERTS === realAppTestCa && process.env.NODE_TLS_REJECT_UNAUTHORIZED === undefined);
env.allowRemoteModels = false;
const captureFrameLimit = values['concurrent-searches'] ? 20000 : 10000, captureByteLimit = 32 * 1024 * 1024;
const wire: string[] = []; let frameBytes = 0, frameCount = 0, captureComplete = true;
const originalSend = WebSocket.prototype.send;
WebSocket.prototype.send = function (this: WebSocket, data, ...args: any[]) {
  const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : '';
  frameBytes += Buffer.byteLength(text); frameCount++;
  if (frameBytes > captureByteLimit || wire.length >= captureFrameLimit || typeof data !== 'string' && !Buffer.isBuffer(data)) captureComplete = false;
  else wire.push(text);
  // Measurement must never turn a full trace into a network failure. Incomplete
  // capture fails the evaluator's privacy gate explicitly after the scenario.
  return Reflect.apply(originalSend, this, [data, ...args]);
} as typeof originalSend;

type Snapshot = { did: string; publications: Array<{ publicationId: string; clientLeaseId: string; state: string;
  generationId: string | null; semanticRevision: number; selectedRelays: Array<{ relayId: string; relayUrl: string }>; errors: string[] }>;
  offlineRequests: Array<{ requestId: string; state: string; generations: Array<{ generationId: string; receiptCount: number; acknowledged: boolean }> }>;
  offlineInbox: Array<{ requestId: string; publicationId: string }>; pendingAcks: Array<{ ackId: string; requestId: string }>;
  channels: Array<{ matchId: string; channelId: string; active: boolean; replySent: boolean }>; wire: string[];
  frameBytes: number; frameCount: number; captureComplete: boolean; peakRssBytes: number; cpuSeconds: number };
type MemorySnapshot = ReturnType<typeof process.memoryUsage> & { peakRssBytes: number };
if (values.child) {
  assert(process.send && process.env.RESONANCE_DATA_DIR && process.env.RESONANCE_EVAL_DESTINATION);
  const { createAppServer } = await import('../packages/app/src/server/server.js');
  const { getSession, closeSession } = await import('../packages/app/src/server/session.js');
  const { parseOfflineDiscoveryAckV1 } = await import('@resonance/core');
  const app = createAppServer({ port: 0, relayUrl: process.env.RESONANCE_EVAL_DESTINATION });
  let stopped = false;
  async function stop() {
    if (stopped) return; stopped = true; await closeSession(); await app.stop();
    WebSocket.prototype.send = originalSend; process.disconnect?.();
  }
  process.on('message', async message => {
    if (message === 'snapshot') {
      const session = getSession(); assert(session); const cpu = process.cpuUsage();
      const offline = (session.clientHeldRuntime as unknown as { offlineStore(): { pendingAcks(): string[] } }).offlineStore();
      process.send!({ kind: 'snapshot', did: session.identity.did,
        publications: session.clientHeldRuntime.listPublications().map(p => ({ publicationId: p.publicationId, clientLeaseId: p.clientLeaseId,
          state: p.state, generationId: p.generationId, semanticRevision: p.semanticRevision, selectedRelays: p.selectedRelays, errors: p.errors })),
        offlineRequests: session.clientHeldRuntime.listOfflineRequests().map(request => ({ requestId: request.requestId, state: request.state,
          generations: request.generations.map(generation => ({ ...generation })) })),
        offlineInbox: session.clientHeldRuntime.listOfflineInbox().map(request => ({ requestId: request.requestId, publicationId: request.publicationId })),
        pendingAcks: offline.pendingAcks().map(bytes => { const ack = parseOfflineDiscoveryAckV1(bytes); return { ackId: ack.ackId, requestId: ack.requestId }; }),
        channels: session.clientHeldState.listChannels().map(channel => ({ matchId: channel.matchId, channelId: channel.channelId,
          active: channel.active, replySent: channel.replySent })),
        wire, frameBytes, frameCount, captureComplete, peakRssBytes: process.resourceUsage().maxRSS * 1024,
        cpuSeconds: (cpu.user + cpu.system) / 1e6 } satisfies Snapshot & { kind: string });
    } else if (message === 'memory') {
      process.send!({ kind: 'memory', ...process.memoryUsage(), peakRssBytes: process.resourceUsage().maxRSS * 1024 });
    } else if (message === 'stop') await stop();
  });
  process.on('disconnect', () => { void stop(); });
  process.on('SIGTERM', () => { void stop(); });
  process.send!({ kind: 'ready', port: await app.start() });
} else {
  const { publicVerif } = await import('@cloudflare/privacypass-ts');
  const { generateSigningKeyPair } = await import('@resonance/core');
  const { signAdmissionPolicy, admissionKeyFingerprint } = await import('@resonance/core/admission-policy');
  const { createRelayServer, createConfiguredAdmissionVerifier } = await import('@resonance/relay');
  const { openAdmissionIssuerLedger } = await import('@resonance/node');
  const { approveAdmissionIssuerBatch } = await import('../packages/node/src/admission-issuer-ledger.js');
  const root = fileURLToPath(new URL('../', import.meta.url)), directory = mkdtempSync(join(tmpdir(), 'resonance-real-app-'));
  const processes: ChildProcess[] = [], cleanup: Array<() => void | Promise<void>> = [];
  const network = createRealAppNetwork(Boolean(values.tls), cleanup, peerDelayMs);
  const historyLinks = Boolean(values['history-links']);
  const historyTransport = {
    mode: historyLinks ? 'authenticated-persistent-relay-links' : 'fresh-websocket-per-history-rpc',
    topology: {
      policy: values['protected-policy'] || values['protected-admission']
        ? { owners: 5, durableHistories: 25, volunteers: historyLinks ? 5 : 25, historiesPerVolunteer: historyLinks ? 5 : 1,
          persistentOwnerLinks: historyLinks ? 25 : 0, maximumConcurrentObservations: 2, maximumConcurrentMemberRpcsPerRead: 4,
          maximumObservationBatchSize: 2, maximumConcurrentExchangeBatches: 1,
          grouping: 'already-queued-read-only-requests-before-a-fresh-history-quorum' } : null,
      admission: values['protected-admission']
        ? { owners: 6, durableHistories: 30, volunteers: historyLinks ? 5 : 30, historiesPerVolunteer: historyLinks ? 6 : 1,
          persistentOwnerLinks: historyLinks ? 30 : 0, restartRetainsTransportPins: true } : null,
    },
    ...(historyLinks ? { sharedBudgetPerRouter: { maximumOperations: 8, maximumBufferBytes: 64 * 1024 * 1024 }, maximumHistoriesPerCollection: 8 } : {}),
    limitations: historyLinks
      ? ['Two separate five-volunteer pools when admission is enabled; policy-only uses one pool. All services and owners share one process and host.',
        'Persistent authenticated relay links retain infrastructure identity pins; each history RPC still verifies its signed request and durable signed reply.',
        'Only history RPC transport is persistent; policy observations and admission witness RPCs still open a fresh connection.',
        'Owner restarts reopen local role state with the same live transport pins; relay process restart, reconnection under churn and independent operators are unmeasured.',
        'Quorum-loss faults close selected enrolled history services while other histories and shared relay links remain available. Production request deadlines are unchanged.']
      : ['Protected history RPCs open fresh WebSocket connections; this mode does not measure persistent history relay links.'],
  };
  const started = performance.now(), cpuStart = process.cpuUsage();
  let report: Record<string, unknown> | undefined, failure: unknown;
  const checkpoints: string[] = [];
  const apiTimings: Array<{ operation: string; status: number; durationMs: number }> = [];
  const applicationMemory: Array<MemorySnapshot & { application: string; operation: string }> = [];
  let faultCooldownMs = 0;
  let concurrentSearches: Record<string, unknown> | null = null, concurrencyPassed = true;
  const passed = (message: string) => { checkpoints.push(message); console.error(`PASS ${message}`); };
  const waitMessage = (child: ChildProcess, kind: string, timeoutMs = 60000): Promise<any> => new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`Child ${kind} deadline exceeded`)), timeoutMs);
    const receive = (value: any) => { if (value?.kind === kind) finish(undefined, value); };
    const exited = (code: number | null) => finish(new Error(`Application exited before ${kind}: ${code}`));
    const finish = (error?: Error, value?: any) => {
      clearTimeout(timer); child.off('message', receive); child.off('exit', exited); child.off('error', finish);
      if (error) reject(error); else resolve(value);
    };
    child.on('message', receive); child.once('exit', exited); child.once('error', finish);
  });
  try {
    const entryAddress = await network.address('entry'), destinationAddress = await network.address('destination', '::1');
    const entryUrl = entryAddress.url, destinationUrl = destinationAddress.url;
    const scope = { issuer: 'real-app-local-evaluation', community: 'public', epoch: new Date().toISOString().slice(0, 7) };
    const keys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, { modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) });
    const der = Buffer.from(await crypto.subtle.exportKey('spki', keys.publicKey)).toString('base64');
    const profile = { version: 1 as const, scope, issuerPublicKey: `-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----`, relayUrls: [destinationUrl] };
    const authorityKeys = generateSigningKeyPair(), authority = Buffer.from(authorityKeys.publicKey).toString('base64url'), now = Date.now();
    const admission = values['protected-admission']
      ? await (await import('./fixtures/real-app-admission.js')).prepareRealAppAdmission(join(directory, 'admission'), cleanup, network, historyLinks) : undefined;
    const policy = await signAdmissionPolicy({ version: 1, kind: 'admission-policy', revision: 1, issuedAt: now - 1000, expiresAt: now + 3600000,
      activeKey: admissionKeyFingerprint(profile.issuerPublicKey), keys: [{ profile, notBefore: now - 1000, issueUntil: now + 1800000, spendUntil: now + 2400000, retryUntil: now + 3000000,
        ...(admission ? { witnesses: admission.witnessSet } : {}) }] }, authority, authorityKeys.secretKey);
    const protectedPolicy = values['protected-policy'] || admission
      ? await (await import('./fixtures/real-app-policy-observers.js')).realAppPolicyObservers(join(directory, 'policy'), policy, cleanup, network, historyLinks) : undefined;
    const protectedAdmission = admission && await admission.activate(policy, protectedPolicy!.context);
    const verifier = protectedAdmission ? undefined : await createConfiguredAdmissionVerifier({ directory: join(directory, 'destination'), authority, policy, encryptionKey: randomBytes(32), initialize: true,
      policyObservers: protectedPolicy?.context });
    if (verifier) cleanup.push(async () => { verifier.close(); await verifier.drainPolicyObservations(); });
    const activeVerifier = () => protectedAdmission?.verifier ?? verifier!;
    let lastAccepted: { capability: Parameters<NonNullable<typeof verifier>['verifyAndSpend']>[0]; context: Parameters<NonNullable<typeof verifier>['verifyAndSpend']>[1] } | undefined;
    const spends: Array<{ action: string; binding: string; token: string; serialized: string; status: string }> = [];
    const discovery = (endpoint: string) => ({ endpoints: [endpoint], reachability: 'direct' as const, supportedGroups: ['public'], storage: { capacityBytes: 4000000, availableBytes: 3000000 }, maxKnownRelays: 8 });
    const entry = createRelayServer({ port: 0, host: '127.0.0.1', tls: network.tls,
      identityPassphrase: values.tls ? randomBytes(32).toString('base64url') : undefined,
      persistDir: join(directory, 'entry'), relayDiscovery: discovery(entryUrl) });
    await entry.start(); cleanup.push(() => entry.stop()); entryAddress.forwardTo(entry.getListeningPort()!);
    const destination = createRelayServer({ port: 0, host: '::1', tls: network.tls, persistDir: join(directory, 'destination'), relayDiscovery: discovery(destinationUrl),
      identityPassphrase: values.tls ? randomBytes(32).toString('base64url') : undefined,
      policyQuery: protectedPolicy?.query,
      admissionVerifier: { async verifyAndSpend(capability, context) {
        const decision = await activeVerifier().verifyAndSpend(capability, context);
        if (decision.status === 'accepted') lastAccepted = structuredClone({ capability, context });
        spends.push({ action: context.action, binding: context.requestBinding, token: capability.token, serialized: JSON.stringify(capability), status: decision.status });
        return decision;
      } } });
    await destination.start(); cleanup.push(() => destination.stop()); destinationAddress.forwardTo(destination.getListeningPort()!);
    assert.equal(entry.observeRelayDescriptor(destination.getRelayDescriptor()!), 'accepted');
    const issuer = await openAdmissionIssuerLedger({ path: join(directory, 'issuer.json'), expectedProfile: profile, privateKey: keys.privateKey, create: { batchSize: 32, maxPermits: 2 } });
    cleanup.push(issuer.close); await issuer.installPolicy(policy, authority, { observers: protectedPolicy?.context });
    async function issuerProof() {
      if (!protectedPolicy) return undefined;
      const prepared = issuer.preparePolicyObservation();
      const { collectAdmissionPolicyObservation } = await import('../packages/relay/src/admission-policy-observation.js');
      return { version: 1 as const, type: 'admission_policy_query_reply' as const,
        certificate: await collectAdmissionPolicyObservation({ context: protectedPolicy.context, request: prepared.query.request }) };
    }
    async function startApp(name: string) {
      const environment = { ...process.env, RESONANCE_DATA_DIR: join(directory, name), RESONANCE_EVAL_DESTINATION: destinationUrl,
        RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS: `${entryUrl},${destinationUrl}` };
      delete environment.RESONANCE_CLIENT_HELD;
      const child = fork(fileURLToPath(import.meta.url), ['--child'], { cwd: root, execArgv: ['--import', import.meta.resolve('tsx')],
        env: environment, silent: true });
      processes.push(child); let diagnostic = '';
      child.stdout?.on('data', bytes => { diagnostic = (diagnostic + bytes.toString()).slice(-4096); });
      child.stderr?.on('data', bytes => { diagnostic = (diagnostic + bytes.toString()).slice(-4096); });
      let ready: { port: number }; try { ready = await waitMessage(child, 'ready'); } catch (error) { throw new Error(`${name}: ${error}; ${diagnostic}`); }
      let auth = ''; const base = `http://127.0.0.1:${ready.port}`, password = `evaluation-only-${name}-${randomBytes(16).toString('hex')}`;
      async function measureMemory(operation: string) {
        const pending = waitMessage(child, 'memory'); child.send('memory');
        const { kind: _, ...memory } = await pending;
        applicationMemory.push({ application: name, operation, ...memory });
      }
      await measureMemory('server-start');
      async function exchange(path: string, body?: unknown) {
        const began = performance.now();
        const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(90000),
          headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        const data = await response.json();
        const durationMs = Math.round(performance.now() - began);
        apiTimings.push({ operation: path.replace(/\/reqhold_[^/]+\//, '/:id/'), status: response.status, durationMs });
        await measureMemory(path.replace(/\/reqhold_[^/]+\//, '/:id/'));
        return { status: response.status, data, durationMs };
      }
      async function request(path: string, body?: unknown, expectedStatus = 200) {
        const response = await exchange(path, body);
        assert.equal(response.status, expectedStatus, `${name} ${path}: ${JSON.stringify(response.data)}`); return response.data;
      }
      await request('/api/init', { password }); auth = (await request('/api/unlock', { password })).token;
      await request('/api/admission-wallet/configure', profile);
      if (protectedPolicy) await request('/api/admission-wallet/policy', { policy, authority, observers: protectedPolicy.context });
      const pending = (await request('/api/admission-wallet/request', { count: 32 })).request;
      const permit = issuer.grant(await issuerProof()), response = await approveAdmissionIssuerBatch(issuer, permit, pending, issuerProof);
      assert.equal((await request('/api/admission-wallet/complete', response)).imported, 32);
      async function snapshot(): Promise<Snapshot> { const pending = waitMessage(child, 'snapshot'); child.send('snapshot'); return pending; }
      async function lock() { await request('/api/lock', {}); }
      async function unlock() { auth = (await request('/api/unlock', { password })).token; }
      async function relock() { await lock(); await unlock(); }
      return { request, exchange, snapshot, lock, unlock, relock };
    }
    const alice = await startApp('alice'), bob = await startApp('bob');
    passed('Two actual app processes initialized and unlocked with the cached FP32 model; blinded issuance completed through authenticated APIs');
    const texts = ['Experienced Python developer specializing in Django and REST APIs, available for freelance work',
      'I offer patient gardening lessons for beginners', 'I need a freelance Python developer for a Django project'];
    const firstPrivateOperationAt = performance.now();
    let rateWindowStarted = firstPrivateOperationAt;
    const offerIds: string[] = [];
    for (const text of texts.slice(0, 2)) {
      const published = await alice.request('/api/items', { text, type: 'offer' });
      assert.equal(published.status, 'published'); offerIds.push(published.id);
    }
    assert.equal((await bob.request('/api/items', { text: texts[2], type: 'need' })).status, 'published');
    const a = await alice.snapshot(), b = await bob.snapshot(); assert.notEqual(a.did, b.did);
    assert.equal(a.publications.length, 2); assert.equal(b.publications.length, 1);
    assert.equal(new Set(a.publications.map(p => p.clientLeaseId)).size, 2);
    assert.equal(new Set(a.publications.map(p => p.publicationId)).size, 2);
    assert(offerIds.every(id => a.publications.some(publication => publication.publicationId === id)));
    for (const snapshot of [a, b]) for (const publication of snapshot.publications) {
      assert.equal(publication.state, 'ready'); assert(publication.generationId);
      assert.deepEqual(publication.selectedRelays.map(relay => relay.relayUrl), [destinationUrl]);
    }
    assert.equal(entry.getStats().stored_publications, 0); assert.equal(destination.getStats().stored_publications, 0);
    assert.equal(entry.getStats().leased_active_publications, 0); assert.equal(destination.getStats().leased_active_publications, 3);
    passed('Three real-text client-held publications are ready with separate lease IDs and leased relay state; legacy publication stores remain empty');
    const search = await bob.request('/api/search', { text: texts[2], type: 'need' });
    assert(search.results.some((result: any) => result.publicationId === offerIds[0]), 'Expected Python offer not retrieved');
    passed('Real-text client-held private search retrieves the complementary offer');
    const offlineCooldownMs = Math.max(0, Math.ceil(65000 - (performance.now() - rateWindowStarted)));
    if (offlineCooldownMs) await delay(offlineCooldownMs);
    rateWindowStarted = performance.now();
    const needId = b.publications[0].publicationId;
    const offlineRequest = await alice.request('/api/client-held/requests', { sourcePublicationId: offerIds[0], targetPublicationId: needId });
    const { requestId, matchId } = offlineRequest;
    const aliceSent = await alice.snapshot();
    assert.deepEqual(aliceSent.offlineRequests.map(request => request.requestId), [requestId]);
    assert.equal(aliceSent.offlineRequests[0].generations.length, 1);
    assert.equal(aliceSent.offlineRequests[0].generations[0].receiptCount, 1);
    await alice.lock();
    const deliverySpendStart = spends.length, walletBefore = await bob.request('/api/admission-wallet');
    const bobMatches = await bob.request('/api/matches');
    const walletAfter = await bob.request('/api/admission-wallet');
    const consumedTokens = walletBefore.available - walletAfter.available;
    const bobReceived = await bob.snapshot();
    const deliverySpends = spends.slice(deliverySpendStart);
    const fetchAdmissionActions = deliverySpends.filter(spend => spend.action === 'mailbox-fetch').length;
    const publicationLookupActions = deliverySpends.filter(spend => spend.action === 'search').length;
    assert.equal(consumedTokens, 2, `Initial client-held delivery needs one leased lookup and one offline fetch: ${JSON.stringify({
      walletBefore, walletAfter, bobMatches, bobPublications: bobReceived.publications, inbox: bobReceived.offlineInbox,
      pendingAcks: bobReceived.pendingAcks, aliceOutbox: aliceSent.offlineRequests,
      deliverySpends: deliverySpends.map(spend => ({ action: spend.action, binding: spend.binding, status: spend.status })) })}`);
    assert.equal(fetchAdmissionActions, 1); assert.equal(publicationLookupActions, 1); assert.equal(deliverySpends.length, 2);
    const recipientMatches = bobMatches.filter((match: any) => match.id === matchId);
    assert.equal(recipientMatches.length, 1); assert.equal(recipientMatches[0].clientHeld, true);
    assert.equal(recipientMatches[0].itemId, needId); assert.equal(recipientMatches[0].partnerDID, offerIds[0]);
    assert.deepEqual(bobReceived.offlineInbox.map(request => request.requestId), [requestId]);
    assert.equal(bobReceived.offlineRequests.length, 0); assert.equal(bobReceived.pendingAcks.length, 0);
    const initialRecipientFetch = { consumedTokens, fetchAdmissionActions, publicationLookupActions,
      acknowledgementAdmissionActions: 0, pendingAcksAfterDelivery: bobReceived.pendingAcks.length };
    const channel = await bob.request('/api/channels', { matchId }), channelId = channel.channelId;
    const bobChannel = (await bob.snapshot()).channels.find(candidate => candidate.channelId === channelId);
    assert(bobChannel?.active && bobChannel.replySent, 'Recipient reply was not durably marked sent');
    await alice.unlock();
    const replyDeadline = performance.now() + 45000;
    let aliceMatches: any, aliceReceived: Snapshot;
    while (true) {
      aliceMatches = await alice.request('/api/matches'); aliceReceived = await alice.snapshot();
      if (aliceMatches.some((match: any) => match.id === matchId && match.channelStatus === 'active')) break;
      assert(performance.now() < replyDeadline, `Client-held reply activation deadline exceeded: ${JSON.stringify({
        matches: aliceMatches, outbox: aliceReceived.offlineRequests, inbox: aliceReceived.offlineInbox, publications: aliceReceived.publications })}`);
      await delay(500);
    }
    const requesterMatches = aliceMatches.filter((match: any) => match.id === matchId);
    assert.equal(requesterMatches.length, 1); assert.equal(requesterMatches[0].clientHeld, true);
    assert.equal(requesterMatches[0].channelStatus, 'active');
    const aliceChannels = await alice.request('/api/channels');
    assert(aliceChannels.some((candidate: any) => candidate.id === channelId && candidate.clientHeld && candidate.state === 'open'));
    assert.deepEqual(aliceReceived.offlineRequests.map(request => request.requestId), [requestId]);
    assert.equal(aliceReceived.offlineRequests[0].state, 'acknowledged');
    assert(aliceReceived.offlineRequests[0].generations.every(generation => generation.acknowledged));
    assert.equal(aliceReceived.offlineInbox.length, 1); assert.equal(aliceReceived.offlineInbox[0].publicationId, offerIds[0]);
    assert.equal(aliceReceived.pendingAcks.length, 0);
    const bobReread = await bob.request('/api/matches');
    assert.equal(bobReread.filter((match: any) => match.id === matchId).length, 1);
    const bobDrained = await bob.snapshot();
    assert.equal(bobDrained.offlineRequests.length, 1); assert.equal(bobDrained.offlineRequests[0].state, 'acknowledged');
    assert(bobDrained.offlineRequests[0].generations.every(generation => generation.acknowledged));
    assert.deepEqual(bobDrained.offlineInbox.map(request => request.requestId), [requestId]);
    assert.equal(bobDrained.pendingAcks.length, 0);
    const replyRequestId = bobDrained.offlineRequests[0].requestId;
    assert.deepEqual(aliceReceived.offlineInbox.map(request => request.requestId), [replyRequestId]);
    passed('Actual client-held offline discovery and channel reply are decrypted and retained; one leased lookup plus one offline fetch are admitted and the ACK is prepaid');
    await alice.relock(); await bob.relock();
    const aliceRelockMatches = await alice.request('/api/matches'), bobRelockMatches = await bob.request('/api/matches');
    assert.equal(aliceRelockMatches.filter((match: any) => match.id === matchId).length, 1);
    assert.equal(bobRelockMatches.filter((match: any) => match.id === matchId).length, 1);
    const aliceRelocked = await alice.snapshot(), bobRelocked = await bob.snapshot();
    assert.deepEqual(aliceRelocked.offlineRequests.map(request => request.requestId), [requestId]);
    assert.deepEqual(bobRelocked.offlineRequests.map(request => request.requestId), [replyRequestId]);
    assert.deepEqual(aliceRelocked.offlineInbox.map(request => request.requestId), [replyRequestId]);
    assert.deepEqual(bobRelocked.offlineInbox.map(request => request.requestId), [requestId]);
    for (const snapshot of [aliceRelocked, bobRelocked]) {
      assert(snapshot.offlineRequests.every(request => request.state === 'acknowledged'
        && request.generations.every(generation => generation.acknowledged)));
      assert.equal(snapshot.pendingAcks.length, 0);
      const retained = snapshot.channels.filter(candidate => candidate.channelId === channelId && candidate.matchId === matchId);
      assert.equal(retained.length, 1); assert(retained[0].active && retained[0].replySent);
    }
    const offlineChannelEvidence = { requestId, replyRequestId, matchId, channelId, initialRecipientFetch, cooldownMs: offlineCooldownMs,
      matchCounts: { discovery: recipientMatches.length, reply: requesterMatches.length, recipientReread: bobReread.filter((match: any) => match.id === matchId).length,
        requesterAfterRelock: aliceRelockMatches.filter((match: any) => match.id === matchId).length,
        recipientAfterRelock: bobRelockMatches.filter((match: any) => match.id === matchId).length },
      acknowledgedAfterRelock: { requester: aliceRelocked.offlineRequests[0].state, recipient: bobRelocked.offlineRequests[0].state },
      pendingAcksAfterRelock: [aliceRelocked.pendingAcks.length, bobRelocked.pendingAcks.length], lockUnlockRereadDeduplicated: true };
    passed('Client-held request/reply ACKs and channels survive lock/unlock; repeated offline reads retain one match without duplicate inbox or outbox entries');
    if (values['concurrent-searches']) {
      // Separate the experiment from earlier traffic under the unchanged shared
      // loopback-IP allowance. One outstanding request per actual application.
      const cooldownMs = Math.max(0, Math.ceil(65000 - (performance.now() - rateWindowStarted)));
      if (cooldownMs) await delay(cooldownMs);
      rateWindowStarted = performance.now();
      const apps = [alice, bob], before = await Promise.all(apps.map(app => app.snapshot()));
      const initialBytes = frameBytes + before.reduce((n, s) => n + s.frameBytes, 0), initialCpu = process.cpuUsage();
      const initialTransport = network.snapshot();
      const outcomes: Array<{ round: number; client: number; status: number; durationMs: number;
        consumedTokens: number; failureCategory: string | null }> = [];
      const initialSpends = spends.filter(s => s.status === 'accepted').length;
      for (let round = 1; round <= 3; round++) {
        const wallets = await Promise.all(apps.map(app => app.request('/api/admission-wallet')));
        const replies = await Promise.all(apps.map(app => app.exchange('/api/search', { text: texts[2], type: 'need' })));
        const after = await Promise.all(apps.map(app => app.request('/api/admission-wallet')));
        for (const [client, reply] of replies.entries()) {
          assert([200, 409, 429, 503].includes(reply.status), `Unexpected concurrent search status ${reply.status}`);
          const consumedTokens = wallets[client].available - after[client].available;
          assert(consumedTokens === 0 || consumedTokens === 1, 'Concurrent search refunded or over-reserved a credential');
          if (reply.status === 200) {
            assert.equal(consumedTokens, 1);
            assert(reply.data.results.some((result: any) => result.publicationId === offerIds[0]));
          }
          const error = String(reply.data.error ?? '').toLowerCase();
          const failureCategory = reply.status === 200 ? null : /busy|progress/.test(error) ? 'busy'
            : /polic|observ/.test(error) ? 'policy' : /witness|quorum/.test(error) ? 'quorum'
              : /timeout|timed out|deadline/.test(error) ? 'deadline' : /limit|capacity/.test(error) ? 'capacity' : 'other';
          outcomes.push({ round, client, status: reply.status, durationMs: reply.durationMs, consumedTokens, failureCategory });
        }
      }
      const after = await Promise.all(apps.map(app => app.snapshot())), cpu = process.cpuUsage(initialCpu);
      concurrencyPassed = outcomes.every(outcome => outcome.status === 200);
      concurrentSearches = { trials: 3, concurrency: 2, submitted: 6,
        succeeded: outcomes.filter(outcome => outcome.status === 200).length,
        acceptedSpends: spends.filter(s => s.status === 'accepted').length - initialSpends,
        consumedTokens: outcomes.reduce((n, outcome) => n + outcome.consumedTokens, 0),
        cooldownMs, outcomes, allSucceeded: concurrencyPassed,
        websocketPayloadBytes: frameBytes + after.reduce((n, s) => n + s.frameBytes, 0) - initialBytes,
        tcpStreamBytes: network.snapshot().tcpStreamBytes - initialTransport.tcpStreamBytes,
        peerConnections: network.snapshot().connections - initialTransport.connections,
        cpuSeconds: (cpu.user + cpu.system) / 1e6 + after.reduce((n, s, i) => n + s.cpuSeconds - before[i].cpuSeconds, 0) };
      console.error(`CONCURRENT_SEARCHES ${JSON.stringify(concurrentSearches)}`);
      if (concurrencyPassed) passed('Three paired real-application searches complete with all protected histories and no credential reuse');
      else console.error(`FAIL concurrent protected search: ${outcomes.filter(outcome => outcome.status === 200).length}/6 succeeded`);
    }
    if (protectedAdmission) {
      assert(lastAccepted); await protectedAdmission.restart();
      assert.equal((await activeVerifier().verifyAndSpend(lastAccepted.capability, { ...lastAccepted.context, now: Date.now() })).status, 'replay');
      const { presentBlindAdmissionTokenV2, createAdmissionRequestBindingV2 } = await import('@resonance/core');
      const conflictingBinding = createAdmissionRequestBindingV2('search', { query: 'attempt to reuse a spent credential' });
      const conflicting = presentBlindAdmissionTokenV2(lastAccepted.capability.token, scope, 'search', conflictingBinding);
      assert.deepEqual(await activeVerifier().verifyAndSpend(conflicting, { action: 'search', requestBinding: conflictingBinding, now: Date.now() }),
        { status: 'rejected', reason: 'double_spend' });
      passed('All six protected admission owners reopen; exact retry succeeds and a conflicting spend remains rejected');
      // All loopback clients share one transport-IP allowance. Exercise faults
      // in the next ordinary minute instead of raising production rate limits
      // or mistaking a discovery refusal for a witness durability refusal.
      faultCooldownMs = Math.max(0, Math.ceil(65000 - (performance.now() - rateWindowStarted)));
      if (faultCooldownMs) await delay(faultCooldownMs);
      const before = await alice.request('/api/admission-wallet'), beforeSpends = spends.length;
      await protectedAdmission.loseWitnessQuorum();
      const refused = await alice.request('/api/search', { text: texts[2], type: 'need' }, 503);
      assert.equal(spends.length, beforeSpends);
      assert.equal((await alice.request('/api/admission-wallet')).available, before.available - 1, `Witness-quorum fault must reach token reservation: ${JSON.stringify(refused)}`);
      passed('Witness history quorum loss refuses actual application search and retains the uncertain token without refund');
    }
    if (protectedPolicy) {
      const before = await alice.request('/api/admission-wallet'), beforeSpends = spends.length;
      await protectedPolicy.loseHistoryQuorums();
      const refusal = await alice.request('/api/search', { text: texts[2], type: 'need' }, 503);
      assert.equal(typeof refusal.error, 'string');
      assert.equal((await alice.request('/api/admission-wallet')).available, before.available);
      assert.equal(spends.length, beforeSpends);
      passed('Protected observer history quorum loss refuses an actual app search before reserving or redeeming another token');
    }
    const snapshots = [await alice.snapshot(), await bob.snapshot()], allWire = [...wire, ...snapshots.flatMap(s => s.wire)];
    assert(captureComplete && snapshots.every(snapshot => snapshot.captureComplete), 'Evaluation capture incomplete; privacy assertions cannot be certified');
    for (const snapshot of snapshots) {
      assert(allWire.every(frame => !frame.includes(snapshot.did)), 'Account identity leaked to a network frame');
      assert(spends.every(spend => !spend.serialized.includes(snapshot.did)), 'Account identity leaked in an admission presentation');
    }
    for (const text of texts) assert(allWire.every(frame => !frame.includes(text)), 'Plaintext content leaked to a network frame');
    const bindings = new Map<string, string>(), tokenBindings = new Map<string, string>();
    for (const spend of spends) {
      assert(['accepted', 'replay'].includes(spend.status));
      assert.equal(bindings.get(spend.binding) ?? spend.token, spend.token);
      assert.equal(tokenBindings.get(spend.token) ?? spend.binding, spend.binding, 'Credential reused for a different request');
      bindings.set(spend.binding, spend.token); tokenBindings.set(spend.token, spend.binding);
      assert(allWire.every(frame => !frame.includes(spend.token)), 'Admission token exposed outside encrypted transport');
    }
    assert(bindings.size >= 8);
    passed('No root account identifier, plaintext item text or spent token appears in captured network frames; distinct request bindings use distinct tokens');
    const cpu = process.cpuUsage(cpuStart);
    // Keep `completed` as the all-gates-pass flag used by saved evaluations.
    // Finishing the scenario after a measured concurrency failure is not a pass.
    report = { measuredAt: new Date().toISOString(), completed: concurrencyPassed, scenarioCompleted: true,
      ...(concurrencyPassed ? {} : { failure: { name: 'ConcurrentSearchFailure' } }),
      checkpoints, applicationMemory, model: 'nomic-ai/nomic-embed-text-v1', dtype: 'fp32', remoteModelDownloads: false,
      applicationProcesses: 2, published: 3, clientHeld: { defaultEnabled: true, publications: snapshots.map(snapshot => snapshot.publications),
        offlineChannel: offlineChannelEvidence,
        relayState: { entry: { leasedActive: entry.getStats().leased_active_publications, legacyStored: entry.getStats().stored_publications },
          destination: { leasedActive: destination.getStats().leased_active_publications, legacyStored: destination.getStats().stored_publications } } },
      distinctRequestBindings: bindings.size, distinctSpentTokens: tokenBindings.size,
      protectedPolicy: protectedPolicy ? { observers: 5, durableHistories: 25, privateQueries: protectedPolicy.queries(), issuerAndRelayFreshness: true, quorumLossRefusedBeforeSpend: true } : null,
      protectedAdmission: protectedAdmission ? { witnesses: 5, coordinators: 1, durableHistories: 30, restartedOwners: 6,
        retainedDoubleSpendRefusal: true, quorumLossRefused: true } : null,
      apiTimings, faultCooldownMs, concurrentSearches, historyTransport, transport: network.snapshot(),
      capture: { complete: captureComplete, parentFrameCount: frameCount, applicationFrameCounts: snapshots.map(s => s.frameCount),
        parentFrameLimit: captureFrameLimit, applicationFrameLimit: 10000, byteLimitPerProcess: captureByteLimit },
      actions: Object.fromEntries([...new Set(spends.map(s => s.action))].map(action => [action, spends.filter(s => s.action === action).length])),
      resources: { durationMs: Math.round(performance.now() - started), websocketPayloadBytes: frameBytes + snapshots.reduce((n, s) => n + s.frameBytes, 0),
        parentPeakRssBytes: process.resourceUsage().maxRSS * 1024, applicationPeakRssBytes: snapshots.map(s => s.peakRssBytes),
        cpuSeconds: (cpu.user + cpu.system) / 1e6 + snapshots.reduce((n, s) => n + s.cpuSeconds, 0), node: process.version, platform: process.platform, architecture: process.arch },
      limitations: ['Local IPv4/IPv6 loopback domains on one computer; not independent operators or Internet deployment.',
        values.tls ? 'Every exposed peer endpoint uses WSS with an isolated test CA; auxiliary services use TLS loopback proxies where needed. Local HTTP application APIs and in-process issuer work are outside peer transport totals.'
          : 'Plain loopback WS; TCP-stream measurements cover only entry and destination endpoints, not auxiliary protected services.',
        'Actual desktop backend APIs and embeddings; no graphical user interaction or native installer is certified.',
        'Legacy mailbox_envelopes deletion deltas, one-token mailbox release, and mailbox-acknowledge action counts have no exact client-held equivalent. The default client-held read performs one leased-publication lookup plus one offline fetch (two admitted operations), while its ACK is prepaid; this smoke verifies that exact action split, accepted ACKs through sender generation state, drained local pending ACKs after lock/unlock, and reread deduplication.',
        protectedAdmission ? 'Five protected observers, five witnesses and one coordinator use 55 local durable history services; eligibility distribution and independent operators remain separate.'
          : protectedPolicy ? 'Five protected observers with 25 local durable histories, issuer/relay freshness and private wallet checks are composed here; spend-witness quorum durability and eligibility distribution remain separate.'
          : 'Signed manual policy and real blinded tokens with a durable local issuer; observer freshness, quorum spends and eligibility distribution are tested separately, not composed here.',
        'Account/credential-field separation is not timing or content unlinkability; static fingerprints and match relationships remain observable to the destination.',
        'WebSocket payload counts exclude framing. TCP stream totals include TLS and WebSocket handshakes/records when enabled, but exclude TCP/IP headers, acknowledgements, retransmissions and final cleanup; CPU time is not energy and process RSS peaks are not simultaneous total memory.',
        'Optional peer delay is an ordered, backpressured byte-stream delay in each direction, including TLS negotiation; it does not emulate TCP connection setup, IP packets, loss, retransmission or a bandwidth cap.',
        'Two concurrent model processes on this host; representative hardware and cold first-download experience remain unmeasured.'] };
  } catch (error) {
    failure = error;
    report = { measuredAt: new Date().toISOString(), completed: false, scenarioCompleted: false, checkpoints, applicationMemory, concurrentSearches, apiTimings, faultCooldownMs, historyTransport,
      capture: { parentComplete: captureComplete, parentFrameCount: frameCount, parentFrameLimit: captureFrameLimit }, transport: network.snapshot(),
      failure: { name: error instanceof Error ? error.name : 'UnknownError' } };
  } finally {
    for (const child of processes.reverse()) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        if (child.connected) child.send('stop'); else child.kill('SIGTERM');
      });
    }
    const errors: unknown[] = [];
    for (const close of cleanup.reverse()) { try { await close(); } catch (error) { errors.push(error); } }
    WebSocket.prototype.send = originalSend;
    if (errors.length) throw new AggregateError(errors, `Evaluation cleanup failed; retain ${directory}`);
    rmSync(directory, { recursive: true, force: true });
  }
  assert(report);
  if (values.out) {
    const output = resolve(root, values.out); assert(output.endsWith('.json')); mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ output, completed: report.completed, scenarioCompleted: report.scenarioCompleted,
      checkpoints: checkpoints.length, failure: report.failure, resources: report.resources }, null, 2));
  } else console.log(JSON.stringify(report, null, 2));
  if (failure) throw failure;
  if (!concurrencyPassed) process.exitCode = 1;
}

/** Bounded real entry/destination + owner/requester launch comparison. Never a qualification workload. */
import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { publicVerif } from '@cloudflare/privacypass-ts';
import { stageCompiled } from './dec026-stage-compiled.mjs';
import { stageBundled } from './dec026-stage-bundled.mjs';
import { readMemoryMaps } from './dec026-memory-maps.mjs';

assert.equal(process.platform, 'linux', 'Compare against frozen Linux memory, not a cross-platform substitution');
const source = resolve(process.env.DEC026_LAUNCH_SOURCE ?? '.');
const root = mkdtempSync(join(tmpdir(), 'dec026-launch-'));
const compiled = join(root, 'compiled');
const stage = stageCompiled(source, compiled);
const { IntegratedEvidenceJournal } = await import(pathToFileURL(join(compiled, 'packages/eval/src/client-held-integrated-evidence.js')));
const core = await import(pathToFileURL(join(compiled, 'packages/core/src/index.js')));
const useNativeFixtureSigner = process.env.DEC026_NATIVE_FIXTURE_SIGNER === '1';
const nativeSignerModule = useNativeFixtureSigner ? await import(pathToFileURL(join(compiled, 'packages/eval/src/client-held-fixture-issuer.js'))) : undefined;
const policyApi = await import(pathToFileURL(join(compiled, 'packages/core/src/admission-policy.js')));
const expectedTokens = Number(process.env.DEC026_REQUESTER_TOKENS ?? '256');
const modes = (process.env.DEC026_LAUNCH_MODES ?? 'bundled-size64,bundled-size64,bundled-size64,bundled-size64').split(',');
const bundled = join(root, 'bundled');
const bundleStage = modes.some(mode => mode.startsWith('bundled')) ? stageCompiled(source, bundled) : undefined;
const bundle = bundleStage ? await stageBundled(bundled) : undefined;
const sized = join(root, 'sized');
const sizedStage = modes.some(mode => (mode.startsWith('bundled-size') || mode === 'bundled-jitless64')) ? stageCompiled(source, sized) : undefined;
const sizeBundle = sizedStage ? await stageBundled(sized, { minify: true }) : undefined;
const graphRoot = join(root, 'graph');
const graphStage = modes.includes('bundled-graph64') ? stageCompiled(source, graphRoot) : undefined;
const graphBundle = graphStage ? await stageBundled(graphRoot, { minify: true, compactGraph: true, includeEvaluator: true }) : undefined;
const backends = (process.env.DEC026_KDF_BACKENDS ?? 'native,native,native,native').split(',');
assert(backends.length === modes.length && backends.every(value => ['wasm', 'native'].includes(value)));
const initModes = (process.env.DEC026_INIT_MODES ?? 'concurrent,queued,queued,concurrent').split(',');
assert(initModes.length === modes.length && initModes.every(value => ['concurrent', 'queued'].includes(value)));
const storeBackends = (process.env.DEC026_STORE_BACKENDS ?? modes.map(() => 'wasm').join(',')).split(',');
assert(storeBackends.length === modes.length && storeBackends.every(value => ['wasm', 'native'].includes(value)));
const output = process.env.DEC026_LAUNCH_OUTPUT;
assert(output); assert(modes.every(mode => ['tsx', 'compiled', 'bundled', 'bundled-size64', 'bundled-size32', 'bundled-graph64', 'bundled-jitless64'].includes(mode)));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function table() {
  const rows = new Map();
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const raw = readFileSync(`/proc/${name}/stat`, 'utf8');
      const fields = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
      if (['Z', 'X'].includes(fields[0])) continue;
      rows.set(Number(name), { parent: Number(fields[1]), born: fields[19], rss: Number(fields[21]) * 4096 });
    } catch (error) { if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error; }
  }
  return rows;
}
assert.equal(Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' }).trim()), 4096, 'Explicit page-size assumption');
async function reserve(host) {
  const server = createServer(); server.listen(0, host); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
function start(mode, role, env, workers) {
  const base = mode === 'bundled-graph64' ? graphRoot : mode === 'tsx' ? source : mode === 'bundled' ? bundled : (mode.startsWith('bundled-size') || mode === 'bundled-jitless64') ? sized : compiled;
  const nodeFlags = (mode.startsWith('bundled-size') || mode === 'bundled-jitless64') || mode === 'bundled-graph64' ? [`--max-old-space-size=${mode.endsWith('64') ? 64 : 32}`, '--max-semi-space-size=1', '--optimize-for-size'] : mode === 'tsx' ? ['--import', 'tsx'] : [];
  const fixture = role === 'owner' || role === 'requester' ? 'packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process'
    : 'packages/eval/src/fixtures/client-held-integrated-relay';
  if (mode === 'bundled-jitless64') nodeFlags.push('--jitless');
  nodeFlags.push('--import', join(source, 'scripts/dec026-kdf-observer.mjs'));
  const token = randomBytes(32).toString('base64url');
  const child = fork(join(base, fixture + (mode === 'tsx' ? '.ts' : '.js')), [], {
    cwd: base, execArgv: nodeFlags,
    env: { ...process.env, ...env, RESONANCE_INTEGRATED_TOKEN: token, NODE_TLS_REJECT_UNAUTHORIZED: undefined,
      NODE_EXTRA_CA_CERTS: join(source, 'packages/relay/src/__tests__/fixtures/tls/test-ca.crt') },
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'] });
  const worker = { child, role, token, nodeFlags, nativeKdfRequested: env.RESONANCE_EXPERIMENTAL_NATIVE_IDENTITY_KDF === '1', nativeStoreRequested: env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE === '1', apiTimings: [], kdfEvents: [], rootBorn: table().get(child.pid)?.born, rootPidReuseObserved: false, oomObserved: false, next: 0, pending: new Map(), peak: 0, helperPeak: 0, helperCountPeak: 0 };
  workers.push(worker);
  let readyResolve, readyReject;
  worker.ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  let text = '', errors = '';
  const readyTimer = setTimeout(() => readyReject(new Error(`Ready timeout: ${role}: ${errors.slice(-1500)}`)), 60000);
  child.stderr.on('data', data => { errors = (errors + data).slice(-4096); worker.oomObserved ||= /heap out of memory|Reached heap limit/.test(errors); });
  child.stdout.on('data', data => {
    text = (text + data).slice(-4096);
    const match = /RESONANCE_READY:(\d+)/.exec(text);
    if (match) { worker.base = `http://127.0.0.1:${match[1]}`; clearTimeout(readyTimer); readyResolve(); }
  });
  child.on('message', message => {
    if (message.event === 'kdf-interval') { worker.kdfEvents.push({ id: message.id, kind: message.kind, atMicros: message.atMicros }); return; }
    if (message.event === 'ready') { worker.descriptor = message.descriptor; clearTimeout(readyTimer); readyResolve(); }
    if (message.event === 'failed') { clearTimeout(readyTimer); readyReject(new Error(message.error)); }
    const pending = worker.pending.get(message.id);
    if (pending) { worker.pending.delete(message.id); clearTimeout(pending.timer); message.error ? pending.reject(new Error(message.error)) : pending.resolve(message.result); }
  });
  child.once('error', readyReject);
  child.once('exit', (code, signal) => {
    clearTimeout(readyTimer); readyReject(new Error(`${role} exited: ${code}/${signal}: ${errors.slice(-1500)}`));
    for (const pending of worker.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error(`${role} exited`)); }
    worker.pending.clear();
  });
  worker.call = (command, extra = {}) => new Promise((resolve, reject) => {
    const id = ++worker.next;
    const timer = setTimeout(() => { worker.pending.delete(id); reject(new Error(`${role} command timeout: ${command}`)); }, 30000);
    worker.pending.set(id, { resolve, reject, timer }); child.send({ id, token, command, ...extra });
  });
  return worker;
}
async function api(worker, path, body, auth = true) {
  const began = performance.now(), startedMicros = Number(process.hrtime.bigint() / 1000n); let status;
  try {
  const response = await fetch(worker.base + path, { method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(auth && worker.sessionToken ? { authorization: `Bearer ${worker.sessionToken}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20000) });
  status = response.status; return { status, body: await response.json() };
  } finally { worker.apiTimings.push({ path, startedMicros, durationMs: performance.now() - began, status: status ?? null }); }
}
async function arm(mode, index) {
  const kdfBackend = backends[index], initMode = initModes[index];
  const armBegan = performance.now(); let desktopsBegan, bothConfiguredMs, firstWorkCompletedMs;
  let authTail = Promise.resolve();
  const authIntervals = [];
  const auth = (role, work) => {
    const interval = { role, queuedMicros: Number(process.hrtime.bigint() / 1000n), startedMicros: null, completedMicros: null }; authIntervals.push(interval);
    const execute = async () => { interval.startedMicros = Number(process.hrtime.bigint() / 1000n); try { return await work(); } finally { interval.completedMicros = Number(process.hrtime.bigint() / 1000n); } };
    if (initMode === 'concurrent') return execute();
    const next = authTail.then(execute); authTail = next.catch(() => {}); return next;
  };
  const workers = [], checkpoints = [], ancestry = new Map();
  const launch = (role, env) => start(mode, role, { ...env, RESONANCE_EXPERIMENTAL_NATIVE_IDENTITY_KDF: kdfBackend === 'native' ? '1' : '0', RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE: storeBackends[index] === 'native' ? '1' : '0' }, workers);
  const folder = join(root, `arm-${index}`); mkdirSync(folder);
  let peak = 0, sampled = 0, errors = 0, maxScanMs = 0, last;
  let maxGapMs = 0, receipt, phase = 'startup';
  const observe = () => {
    const started = performance.now();
    try {
      const rows = table();
      for (const worker of workers) {
        const row = rows.get(worker.child.pid);
        if (!row) continue;
        if (worker.rootBorn === undefined && row.parent === process.pid && worker.child.exitCode === null && worker.child.signalCode === null) worker.rootBorn = row.born;
        if (row.born !== worker.rootBorn) { worker.rootPidReuseObserved = true; continue; }
        ancestry.set(worker.child.pid, { born: worker.rootBorn, worker });
      }
      let changed = true;
      while (changed) {
        changed = false;
        for (const [pid, row] of rows) {
          const parent = ancestry.get(row.parent), old = ancestry.get(pid);
          if (parent && rows.get(row.parent)?.born === parent.born && (!old || old.born !== row.born)) {
            ancestry.set(pid, { born: row.born, worker: parent.worker }); changed = true;
          }
        }
      }
      const units = workers.map(worker => ({ role: worker.role, rootBytes: rows.get(worker.child.pid)?.born === worker.rootBorn ? rows.get(worker.child.pid)?.rss ?? 0 : 0, helperBytes: 0, helpers: 0 }));
      for (const [pid, { born, worker }] of ancestry) if (pid !== worker.child.pid && rows.get(pid)?.born === born) {
        const unit = units[workers.indexOf(worker)]; unit.helperBytes += rows.get(pid).rss; unit.helpers++;
      }
      units.forEach((unit, i) => { workers[i].peak = Math.max(workers[i].peak, unit.rootBytes); workers[i].helperPeak = Math.max(workers[i].helperPeak, unit.helperBytes); workers[i].helperCountPeak = Math.max(workers[i].helperCountPeak, unit.helpers); });
      const parentBytes = rows.get(process.pid)?.rss ?? 0;
      const total = units.reduce((sum, unit) => sum + unit.rootBytes + unit.helperBytes, parentBytes);
      peak = Math.max(peak, total); sampled++; if (last !== undefined) maxGapMs = Math.max(maxGapMs, started - last); last = started;
      maxScanMs = Math.max(maxScanMs, performance.now() - started);
      return { parentBytes, totalBytes: total, units };
    } catch { errors++; return null; }
  };
  const timer = setInterval(observe, 50);
  const checkpoint = async name => {
    phase = name;
    const reported = await Promise.all(workers.map(async worker => ({ role: worker.role, sample: await worker.call('sample') })));
    const observed = observe(); assert(observed);
    checkpoints.push({ name, ...observed, memoryMaps: workers.map(worker => ({ role: worker.role, ...readMemoryMaps(worker.child.pid) })), reported: reported.map(({ role, sample }) => ({ role, rssBytes: sample.rssBytes, moduleEntryRssBytes: sample.moduleEntryRssBytes, memory: sample.memory, gc: sample.gc ? { count: sample.gc.count, durationMs: sample.gc.durationMs } : undefined,
      unlocked: sample.unlocked, configuredWallet: sample.wallet?.configured, walletTokens: sample.wallet?.total,
      runtimeDefaultOn: sample.clientHeldDefaultOn })) });
  };
  try {
    const entryPort = await reserve('127.0.0.1'), destinationPort = await reserve('::1');
    const urls = [`wss://127.0.0.1:${entryPort}/`, `wss://[::1]:${destinationPort}/`];
    const rsa = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, { modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) });
    const authorityKeys = core.generateSigningKeyPair(), authority = Buffer.from(authorityKeys.publicKey).toString('base64url');
    const scope = { issuer: 'community:launch-memory', community: 'public', epoch: `bounded-${index}` };
    const pem = `-----BEGIN PUBLIC KEY-----\n${Buffer.from(await crypto.subtle.exportKey('spki', rsa.publicKey)).toString('base64')}\n-----END PUBLIC KEY-----\n`;
    const now = Date.now(), day = 86400000;
    const policy = await policyApi.signAdmissionPolicy({ version: 1, kind: 'admission-policy', revision: 1, issuedAt: now - 1000, expiresAt: now + 29 * day,
      activeKey: policyApi.admissionKeyFingerprint(pem), keys: [{ profile: { version: 1, scope, issuerPublicKey: pem, relayUrls: [urls[1]] }, notBefore: now - 1000,
        issueUntil: now + day, spendUntil: now + 14 * day, retryUntil: now + 29 * day }] }, authority, authorityKeys.secretKey);
    const issuer = nativeSignerModule ? new nativeSignerModule.IntegratedNativeFixtureIssuer(scope.issuer, rsa) : new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, rsa.privateKey, rsa.publicKey);
    const entry = launch('entry', { RESONANCE_INTEGRATED_RELAY: JSON.stringify({ role: 'entry', port: entryPort, host: '127.0.0.1', endpoint: urls[0], persistDir: join(folder, 'entry') }) });
    const destination = launch('destination', { RESONANCE_INTEGRATED_RELAY: JSON.stringify({ role: 'destination', port: destinationPort, host: '::1', endpoint: urls[1], persistDir: join(folder, 'destination'), authority, policy, encryptionKey: randomBytes(32).toString('base64') }) });
    await Promise.all([entry.ready, destination.ready]); assert.notEqual(entry.descriptor.relayId, destination.descriptor.relayId);
    assert.equal(await entry.call('observe', { descriptor: destination.descriptor }), 'accepted');
    await checkpoint('relays-ready');
    desktopsBegan = performance.now();
    const desktops = ['owner', 'requester'].map(role => launch(role, { RESONANCE_DATA_DIR: join(folder, role), RESONANCE_PORT: '0', RESONANCE_RELAY: urls[1], RESONANCE_DESKTOP_IPC: '1',
      RESONANCE_EXPERIMENTAL_PRIVATE_ENTRY_URLS: urls[0], RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS: urls.join(','), RESONANCE_INTEGRATED_SCOPE: JSON.stringify(scope), RESONANCE_CLIENT_HELD: undefined }));
    await Promise.all(desktops.map(worker => worker.ready)); await checkpoint('desktops-ready');
    const identities = new Map();
    const initialize = async desktop => {
      phase = `${desktop.role}-initializing`;
      assert.equal((await api(desktop, '/api/items', undefined, false)).status, 401);
      await auth(desktop.role, async () => {
      const initialized = await api(desktop, '/api/init', { password: 'real-launch-memory-fixture' }, false); assert.equal(initialized.status, 200); identities.set(desktop.role, initialized.body.did);
      await checkpoint(`${desktop.role}-after-init`);
      const unlocked = await api(desktop, '/api/unlock', { password: 'real-launch-memory-fixture' }, false); assert.equal(unlocked.status, 200); desktop.sessionToken = unlocked.body.token;
      await checkpoint(`${desktop.role}-after-unlock`);
      });
      assert.equal((await api(desktop, '/api/admission-wallet/policy', { policy, authority })).status, 200);
      await checkpoint(`${desktop.role}-after-policy`);
      const count = desktop.role === 'owner' ? 64 : expectedTokens;
      for (let offset = 0; offset < count; offset += 256) {
        const tokens = [];
        for (let i = 0; i < Math.min(256, count - offset); i++) {
          const blinded = await core.createBlindAdmissionRequestV2(scope, rsa.publicKey);
          tokens.push(await blinded.finalize(await core.issueBlindAdmissionRequestV2(issuer, blinded.request)));
        }
        const imported = await api(desktop, '/api/admission-wallet/import', { tokens }); assert.equal(imported.status, 200, `Token import failed at ${offset}: ${imported.body.error}`); assert.equal(imported.body.imported, tokens.length);
      }
      const sample = await desktop.call('sample'); assert(sample.unlocked && sample.clientHeldDefaultOn && sample.wallet.configured);
      assert.equal(sample.wallet.total, count); await checkpoint(`${desktop.role}-unlocked-configured`);
    };
    await Promise.all(desktops.map(initialize));
    bothConfiguredMs = performance.now() - desktopsBegan;
    await checkpoint('both-unlocked-configured');
    assert.equal(new Set(identities.values()).size, 2);
    const requester = desktops[1];
    if (process.env.DEC026_CHECK_TOKEN_CAPACITY === '1' && expectedTokens === 256) {
      const blinded = await core.createBlindAdmissionRequestV2(scope, rsa.publicKey);
      const extra = await blinded.finalize(await core.issueBlindAdmissionRequestV2(issuer, blinded.request));
      const rejected = await api(requester, '/api/admission-wallet/import', { tokens: [extra] });
      assert.equal(rejected.status, 409); assert.equal(rejected.body.error, 'Admission wallet has room for at most 256 available tokens');
    }
    phase = 'real-private-search';
    const searches = await Promise.all(desktops.map(desktop => api(desktop, '/api/search', { text: 'DEC-025 fixed launch derivation control', type: 'need', delivery: 'send' })));
    for (const search of searches) { assert.equal(search.status, 200); assert.equal(search.body.results.length, 0); }
    firstWorkCompletedMs = performance.now() - desktopsBegan;
    const evidence = new IntegratedEvidenceJournal([cursor => destination.call('evidence', { cursor })]);
    await evidence.collect();
    assert(evidence.snapshot().filter(row => row.kind === 'admission' && row.status === 'accepted').length >= 2);
    await checkpoint('after-real-private-search');
    const previous = requester.sessionToken;
    assert.equal((await api(requester, '/api/lock', {})).status, 200);
    assert.equal((await api(requester, '/api/items')).status, 401);
    const restored = await api(requester, '/api/unlock', { password: 'real-launch-memory-fixture' }, false); assert.equal(restored.status, 200);
    assert.equal(restored.body.did, identities.get('requester')); requester.sessionToken = restored.body.token; assert.notEqual(previous, requester.sessionToken);
    await checkpoint('after-lock-reunlock');
    for (const desktop of desktops) await desktop.call('quiesce');
    await checkpoint('quiesced');
    receipt = { completed: true, mode, fixtureSignerBackend: useNativeFixtureSigner ? 'native-openssl' : 'sdk', kdfBackend, initMode, authIntervals, chargedTiming: { armElapsedMs: performance.now() - armBegan, beforeDesktopForkToBothConfiguredMs: bothConfiguredMs, beforeDesktopForkToFirstRealWorkMs: firstWorkCompletedMs }, arm: index, requesterTokenCount: expectedTokens, ownerTokenCount: 64, independentDesktops: 2, independentRelays: 2,
      fixedModel: 'unchanged integrated fixture fixedEmbedding; real model weights/activation memory excluded in BOTH arms',
      controls: { independentIdentityAndStores: true, unauthenticatedReadsRejected: true, realPolicyAndTokenImport: true, realPrivateSearchAndAdmission: true, lockRevokesToken: true, persistedIdentityReopened: true },
      checkpoints, simultaneousObservedPeakBytes: peak, samples: sampled, samplingErrors: errors, maximumSampleGapMs: maxGapMs, maximumScanMs: maxScanMs,
      perRoleObservedHighWaters: workers.map(worker => ({ role: worker.role, rootBytes: worker.peak, helperBytes: worker.helperPeak, helpers: worker.helperCountPeak })) };
    return receipt;
  } catch (error) {
    receipt = { completed: false, mode, fixtureSignerBackend: useNativeFixtureSigner ? 'native-openssl' : 'sdk', kdfBackend, initMode, arm: index, phase, failure: { name: error?.name ?? 'Error', code: error?.code ?? null }, checkpoints };
    return receipt;
  } finally {
    observe();
    for (const worker of [...workers].reverse()) {
      if (worker.child.exitCode !== null || worker.child.signalCode !== null) continue;
      if (['entry', 'destination'].includes(worker.role)) await worker.call('stop').catch(() => {});
      const exited = once(worker.child, 'exit'); worker.child.kill('SIGTERM');
      const force = setTimeout(() => worker.child.kill('SIGKILL'), 5000); await exited; clearTimeout(force);
    }
    observe(); clearInterval(timer);
    if (receipt?.chargedTiming) receipt.chargedTiming.fullLifecycleElapsedMs = performance.now() - armBegan;
    if (receipt) Object.assign(receipt, { processes: workers.map(worker => ({ role: worker.role, nodeFlags: worker.nodeFlags, nativeKdfRequested: worker.nativeKdfRequested, nativeStoreRequested: worker.nativeStoreRequested, rootPidReuseObserved: worker.rootPidReuseObserved, kdfEvents: worker.kdfEvents, oomObserved: worker.oomObserved, exitCode: worker.child.exitCode, signal: worker.child.signalCode, apiTimings: worker.apiTimings })), simultaneousObservedPeakBytes: peak, samples: sampled, samplingErrors: errors, maximumSampleGapMs: maxGapMs, maximumScanMs: maxScanMs,
      perRoleObservedHighWaters: workers.map(worker => ({ role: worker.role, rootBytes: worker.peak, helperBytes: worker.helperPeak, helpers: worker.helperCountPeak })) });
  }
}
const results = [];
for (const mode of modes) results.push(await arm(mode, results.length));
const sourceFiles = ['scripts/dec026-launch-memory.mjs', 'scripts/dec026-stage-compiled.mjs', 'scripts/dec026-stage-bundled.mjs', 'packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process.ts', 'packages/eval/src/fixtures/client-held-integrated-relay.ts', 'packages/app/src/server/start.ts', 'packages/app/scripts/bundle-server.sh', 'packages/core/src/crypto.ts', 'scripts/dec026-kdf-observer.mjs', 'scripts/dec026-memory-maps.mjs', 'packages/node/src/store.ts', 'packages/node/src/local-store-database.ts', 'packages/eval/src/client-held-fixture-issuer.ts'];
writeFileSync(output, JSON.stringify({ kind: 'bounded-independent-launch-memory-control', node: process.version, platform: process.platform, architecture: process.arch,
  candidate: JSON.parse(readFileSync(join(source, 'candidate-source.json'), 'utf8')),
  source: sourceFiles.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(join(source, path))).digest('hex') })),
  stage, bundleStage, bundle, sizedStage, sizeBundle, graphStage, graphBundle, processBoundary: '50ms Linux procfs RSS sum of each actual child and observed descendants; controller measured separately; no forced GC or cache clearing',
  qualification: false, results }, null, 2) + '\n', { flag: 'wx' });

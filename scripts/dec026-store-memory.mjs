/** Isolated real LocalStore stage attribution; excludes authentication, app and qualification. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { stageCompiled } from './dec026-stage-compiled.mjs';
import { readMemoryMaps } from './dec026-memory-maps.mjs';
assert.equal(process.platform, 'linux');
if (process.argv[2] === 'child') {
  const root = mkdtempSync(join(tmpdir(), 'dec026-store-child-'));
  const points = [], began = performance.now();
  const checkpoint = phase => points.push({ phase, elapsedMs: performance.now() - began, memory: process.memoryUsage(), maps: readMemoryMaps(process.pid) });
  checkpoint('module-entry');
  const base = process.env.DEC026_STORE_STAGE;
  const { openStoreAsync } = await import(pathToFileURL(join(base, 'packages/node/src/store.js')));
  const core = await import(pathToFileURL(join(base, 'packages/core/src/index.js')));
  checkpoint('imported');
  const key = randomBytes(32), file = join(root, 'encrypted-fields.db');
  let store = await openStoreAsync(file, key); checkpoint('opened');
  const keys = core.generatePublicationKeyMaterial();
  const record = core.createPublicationRecord({ groupId: 'public', fingerprintEpoch: 'pilot-static-v1', fingerprint: new Uint8Array(64).fill(77), itemType: 'need', createdAt: 1800000000000, expiresAt: 1800086400000 }, keys);
  const rawText = 'private real publication original ☃';
  const embedding = new Float32Array(Array.from({ length: 768 }, (_, i) => (i + 1) / 8192));
  store.insertItem({ id: 'one', type: 'need', rawText, embedding, privacyLevel: 'medium' });
  store.insertPublication('one', record, keys); store.updateItemStatus('one', 'published');
  checkpoint('written'); store.close(); checkpoint('closed');
  assert(!readFileSync(file).includes(Buffer.from(rawText)));
  store = await openStoreAsync(file, key);
  assert.equal(store.getItem('one').rawText, rawText);
  assert.deepEqual(store.getItem('one').embedding, embedding);
  assert.deepEqual(store.getPublicationForItem('one').record, record);
  checkpoint('reopened'); store.close(); checkpoint('reclosed');
  await new Promise(resolve => setTimeout(resolve, 150)); checkpoint('settled-150ms');
  rmSync(root, { recursive: true, force: true });
  process.send({ completed: true, backend: process.env.RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE === '1' ? 'native' : 'wasm', points });
} else {
  const source = resolve('.'), root = mkdtempSync(join(tmpdir(), 'dec026-store-stage-'));
  const stage = stageCompiled(source, join(root, 'compiled')), arms = [];
  const flags = ['--max-old-space-size=64', '--max-semi-space-size=1', '--optimize-for-size'];
  for (const backend of ['wasm', 'native', 'native', 'wasm']) {
    const began = performance.now();
    const child = fork(new URL(import.meta.url), ['child'], { execArgv: flags, env: { ...process.env, DEC026_STORE_STAGE: join(root, 'compiled'), RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE: backend === 'native' ? '1' : '0' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    const samples = []; let receipt, stderr = '', samplingErrors = 0;
    const timer = setInterval(() => { const maps = readMemoryMaps(child.pid); if (maps.complete) samples.push({ elapsedMs: performance.now() - began, rssBytes: maps.rssBytes }); else samplingErrors++; }, 10);
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-2000); });
    child.on('message', message => { receipt = message; });
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); }); clearInterval(timer);
    assert.equal(code, 0, stderr); assert(receipt?.completed);
    arms.push({ ...receipt, elapsedMs: performance.now() - began, sampledPeakBytes: Math.max(...samples.map(x => x.rssBytes)), samplingErrors, samples });
  }
  const paths = ['scripts/dec026-store-memory.mjs', 'packages/node/src/store.ts', 'packages/node/src/local-store-database.ts'];
  writeFileSync(process.env.DEC026_STORE_OUTPUT, JSON.stringify({ schema: 1, node: process.version, platform: process.platform, arch: process.arch, flags, stage, sources: paths.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })), arms }, null, 2));
  rmSync(root, { recursive: true, force: true });
}

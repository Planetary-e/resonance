// Run only with node --import tsx. Every timed comparison gets a new process.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, loadavg, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '@huggingface/transformers';
import { InferenceSession } from 'onnxruntime-node';
import { EmbeddingEngine, EMBEDDING_CONFIG, getSharedProjectionMatrix, hashEmbedding } from '@resonance/core';
import { benchmarkEmbeddingInit } from '../packages/eval/src/benchmarks/embedding-init.ts';
import { benchmarkEmbeddingLatency } from '../packages/eval/src/benchmarks/embedding-latency.ts';

const profiles = {
  stock: {}, one: { intraOpNumThreads: 1 }, two: { intraOpNumThreads: 2 }, three: { intraOpNumThreads: 3 },
  twoNoSpin: { intraOpNumThreads: 2, extra: { 'session.intra_op.allow_spinning': '0' } },
};
const profileNames = Object.keys(profiles);
const script = fileURLToPath(import.meta.url);
const manifest = JSON.parse(readFileSync('docs/evals/embedding-resources-2026-10-18.json'));
const datasetBytes = readFileSync('packages/eval/fixtures/dataset.json');
const dataset = JSON.parse(datasetBytes);
const modelDir = join(env.cacheDir, EMBEDDING_CONFIG.modelId);
const modelPath = join(modelDir, 'onnx/model.onnx');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const now = () => performance.now();
const cpuMs = since => { const { user, system } = process.cpuUsage(since); return (user + system) / 1000; };
assert.equal(EMBEDDING_CONFIG.modelId, manifest.model);
assert.equal(manifest.dtype, 'fp32');
assert.equal(sha(datasetBytes), manifest.datasetSha256);

async function checkWeights() {
  for (const { file, sha256 } of manifest.modelArtifacts) {
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(join(modelDir, file))) digest.update(chunk);
    assert.equal(digest.digest('hex'), sha256, `Changed model artifact ${file}`);
  }
}

// The official initialization and all inference stay inside the regular EmbeddingEngine.
// This hook is process-local, affects session construction only, and verifies the opened model.
// Transformers.js forwards its public `session_options` to this same native create call.
async function worker(profile) {
  assert(Object.hasOwn(profiles, profile));
  env.allowRemoteModels = false;
  const nativeCreate = InferenceSession.create;
  let sessions = 0;
  InferenceSession.create = function (file, options) {
    assert.equal(typeof file, 'string');
    assert.equal(resolve(file), resolve(modelPath));
    assert.deepEqual(options.executionProviders, ['cpu']);
    assert(!Object.hasOwn(options, 'intraOpNumThreads') && !Object.hasOwn(options, 'extra'));
    sessions++;
    return nativeCreate.call(this, file, profile === 'stock' ? options : { ...options, ...profiles[profile] });
  };
  const engine = new EmbeddingEngine();
  try {
    const bootstrap = await benchmarkEmbeddingInit(); // The real quick eval opens and disposes its first engine.
    const initStart = now();
    await engine.initialize();
    const secondInitMs = now() - initStart;
    assert.equal(sessions, 2);
    InferenceSession.create = nativeCreate;
    // Time only the first (untimed) warmup call. All 50 measured calls use the original method.
    const embed = engine.embed;
    let firstInferenceMs;
    engine.embed = async function (...args) {
      delete this.embed;
      const start = now();
      const vector = await embed.apply(this, args);
      firstInferenceMs = now() - start;
      return vector;
    };
    const benchCpu = process.cpuUsage();
    const latency = await benchmarkEmbeddingLatency(engine);
    const benchmarkCpuMs = cpuMs(benchCpu);
    assert(Number.isFinite(firstInferenceMs));
    const vectorHash = createHash('sha256'), fingerprintHash = createHash('sha256');
    const matrix = getSharedProjectionMatrix();
    const corpusStarted = now();
    let vectors = 0;
    for (const pair of [...dataset.positive_pairs, ...dataset.negative_pairs]) {
      for (const role of ['need', 'offer']) {
        const vector = await engine.embedForMatching(pair[role], role);
        assert.equal(vector.length, 768);
        assert(vector.every(Number.isFinite));
        vectorHash.update(Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength));
        fingerprintHash.update(hashEmbedding(vector, matrix));
        vectors++;
      }
    }
    assert.equal(vectors, manifest.texts);
    return { profile, sessions, bootstrap, secondInitMs, firstInferenceMs, latency, benchmarkCpuMs,
      corpusMs: now() - corpusStarted, vectors, vectorSha256: vectorHash.digest('hex'),
      fingerprintSha256: fingerprintHash.digest('hex'), maxRssKiB: process.resourceUsage().maxRSS };
  } finally { InferenceSession.create = nativeCreate; await engine.dispose(); }
}

function child(...args) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', script, ...args], {
    encoding: 'utf8', timeout: 240_000, maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error(`${args.join(' ')} failed: ${result.error ?? result.stderr.slice(-3000)}`);
  return result;
}

async function capability() {
  env.allowRemoteModels = false;
  // The installed binding supports flat string values. Reject an ignored/incorrect representation.
  await assert.rejects(async () => {
    const ignored = await InferenceSession.create(modelPath, { extra: { 'session.intra_op.allow_spinning': 0 } });
    await ignored.release();
  }, /extra value must be a string/);
  const s = await InferenceSession.create(modelPath, { ...profiles.twoNoSpin, executionProviders: ['cpu'], logSeverityLevel: 0 });
  await s.release();
}

function physicalCpuCount() {
  const probe = spawnSync('sysctl', ['-n', 'hw.physicalcpu'], { encoding: 'utf8' });
  if (process.env.GITHUB_ACTIONS) assert.equal(probe.status, 0, 'Hosted physical CPU count is required');
  return probe.status === 0 ? Number(probe.stdout.trim()) : null;
}

function command(name, args) {
  return execFileSync(name, args, { encoding: 'utf8' }).trim();
}

async function experiment(outputDirectory, hostIndex) {
  assert.equal(process.platform, 'darwin'); assert.equal(process.arch, 'arm64');
  assert(Number.isInteger(hostIndex) && hostIndex >= 0 && hostIndex <= 2);
  mkdirSync(outputDirectory, { recursive: true });
  const output = join(outputDirectory, 'ort-diagnostic.json');
  const order = Array.from({ length: profileNames.length }, (_, round) => profileNames.map((_, position) => {
    const slot = hostIndex % 2 ? profileNames.length - 1 - position : position;
    return profileNames[(slot + round + hostIndex) % profileNames.length];
  }));
  const report = { commit: command('git', ['rev-parse', 'HEAD']), model: manifest.model, dtype: manifest.dtype,
    artifacts: manifest.modelArtifacts, datasetSha256: manifest.datasetSha256, profiles, order,
    machine: { hostIndex, node: process.version, os: command('sw_vers', []), kernel: release(), arch: process.arch,
      cpu: cpus()[0]?.model, logical: cpus().length, physical: physicalCpuCount(),
      availableParallelism: availableParallelism(), memoryBytes: totalmem(), runnerImage: process.env.ImageOS,
      imageVersion: process.env.ImageVersion, run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
      transformers: JSON.parse(readFileSync('node_modules/@huggingface/transformers/package.json')).version,
      ort: JSON.parse(readFileSync('node_modules/onnxruntime-node/package.json')).version },
    initiallyCachedFiles: manifest.modelArtifacts.filter(({ file }) => existsSync(join(modelDir, file))).map(({ file }) => file),
    limitations: ['Warm host filesystem after one ordinary model bootstrap. First inference is from the real five warmups.',
      'Dedicated hosted runners do not replay the preceding general CI test load.',
      'A verbose native session verifies accepted spin configuration; worker idle behavior is not directly instrumented.',
      'Three short CPU thread counts include possible oversubscription on smaller VMs. Results apply only to observed machine configurations.'],
    results: [], complete: false };
  const save = () => writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  save();
  const prime = child('--prime'); // Separate process; this is the only permitted remote model access.
  report.initialCacheBootstrapMs = JSON.parse(prime.stdout).initMs;
  await checkWeights();
  const probe = child('--capability');
  const trace = probe.stderr.split('\n').find(line => line.includes('TraceSessionOptions') && line.includes('Session Options'));
  assert(trace && /intra_op_param:.*?thread_pool_size: 2 /.test(trace) && /config_options:.*session\.intra_op\.allow_spinning: 0/.test(trace), 'Missing native thread/spin trace');
  report.nativeTrace = trace;
  report.nativeRejectedNumericConfigValue = true;
  save();
  for (const [round, names] of order.entries()) {
    for (const [position, profile] of names.entries()) {
      const loadBefore = loadavg(), started = now();
      const result = JSON.parse(child('--worker', profile).stdout);
      report.results.push({ round: round + 1, position: position + 1, loadBefore, loadAfter: loadavg(),
        childLifetimeMs: now() - started, ...result });
      console.log(`${round + 1}.${position + 1} ${profile} bootstrap ${result.bootstrap.actual} p95 ${result.latency.actual} pass ${result.latency.passed}`);
      save();
    }
  }
  const stock = report.results.find(row => row.profile === 'stock');
  for (const row of report.results) {
    row.sameVectors = row.vectorSha256 === stock.vectorSha256;
    row.sameFingerprints = row.fingerprintSha256 === stock.fingerprintSha256;
  }
  report.complete = true;
  save();
  assert(report.results.every(row => row.sameVectors && row.sameFingerprints), 'Corpus agreement failed; retain every trial');
}

const [mode, arg, host] = process.argv.slice(2);
if (mode === '--worker') console.log(JSON.stringify(await worker(arg)));
else if (mode === '--capability') await capability();
else if (mode === '--prime') {
  const e = new EmbeddingEngine(), start = now();
  try { await e.initialize(); console.log(JSON.stringify({ initMs: now() - start })); }
  finally { await e.dispose(); }
} else if (mode === '--run' && arg && host !== undefined) await experiment(arg, Number(host));
else throw new Error('Use --run OUTPUT_DIRECTORY HOST_INDEX');

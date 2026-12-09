/** Linux-only primitive control. Fixed public inputs, identical Argon2id parameters. */
const assert = require('node:assert/strict');
const { fork, execFileSync } = require('node:child_process');
const { argon2, createHash } = require('node:crypto');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');

const localRequire = createRequire(process.cwd() + '/package.json');
const password = 'développement🔑\u0000fixture';
const salt = Buffer.alloc(16, 113);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function worker(backend) {
  const wasm = backend === 'wasm' ? localRequire('hash-wasm').argon2id : undefined;
  process.send('ready');
  for (let index = 0; index < 3; index++) {
    await once(process, 'message');
    const start = performance.now();
    const key = wasm
      ? await wasm({ password, salt, parallelism: 1, iterations: 3, memorySize: 65536, hashLength: 32, outputType: 'binary' })
      : await new Promise((resolve, reject) => {
        argon2('argon2id', { message: password, nonce: salt, parallelism: 1, passes: 3, memory: 65536, tagLength: 32 },
          (error, output) => error ? reject(error) : resolve(output));
      });
    const derivationMs = performance.now() - start;
    const fixtureKeyDigest = createHash('sha256').update(key).digest('hex');
    key.fill(0);
    process.send({ derivationMs, fixtureKeyDigest });
  }
  await once(process, 'message');
  process.disconnect();
}

async function arm(backend, pageBytes) {
  const child = fork(__filename, [backend], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exit = once(child, 'exit');
  const rss = () => Number(readFileSync('/proc/' + child.pid + '/statm', 'utf8').split(' ')[1]) * pageBytes;
  let sampledPeakBytes = 0;
  let samplingError;
  const timer = setInterval(() => {
    try { sampledPeakBytes = Math.max(sampledPeakBytes, rss()); } catch (error) { samplingError = error; }
  }, 5);
  async function response() {
    return Promise.race([once(child, 'message').then(([value]) => value),
      exit.then(() => { throw new Error('KDF control exited before replying'); })]);
  }
  try {
    assert.equal(await response(), 'ready');
    const baselineBytes = rss();
    const calls = [];
    for (let i = 0; i < 3; i++) {
      const done = response();
      child.send('derive');
      const result = await done;
      const atCompletionBytes = rss();
      await pause(150);
      calls.push({ ...result, atCompletionBytes, after150msBytes: rss() });
    }
    clearInterval(timer);
    if (samplingError) throw samplingError;
    child.send('finish');
    assert.deepEqual(await exit, [0, null]);
    return { backend, baselineBytes, sampledPeakBytes, calls };
  } finally {
    clearInterval(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
}

async function main() {
  if (process.send) return worker(process.argv[2]);
  assert.equal(process.platform, 'linux');
  const pageBytes = Number(execFileSync('getconf', ['PAGESIZE'], { encoding: 'utf8' }).trim());
  assert.ok(Number.isInteger(pageBytes) && pageBytes > 0);
  const arms = [];
  for (const backend of ['wasm', 'native', 'native', 'wasm']) arms.push(await arm(backend, pageBytes));
  assert.equal(new Set(arms.flatMap(result => result.calls.map(call => call.fixtureKeyDigest))).size, 1);
  console.log(JSON.stringify({ node: process.version, platform: process.platform, architecture: process.arch,
    backendPackage: localRequire('hash-wasm/package.json').version, sampledIntervalMs: 5, pageBytes, arms }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });

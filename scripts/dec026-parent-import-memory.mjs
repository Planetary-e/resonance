/** Actual evaluator import graph only: stop before argument parsing or workload setup. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { stageCompiled } from './dec026-stage-compiled.mjs';
import { stageBundled } from './dec026-stage-bundled.mjs';
import { readMemoryMaps } from './dec026-memory-maps.mjs';
assert.equal(process.platform, 'linux');
const root = mkdtempSync(join(tmpdir(), 'dec026-parent-import-')), arms = [];
for (const mode of ['compiled', 'workspace-bundle', 'graph-bundle']) {
  const stageRoot = join(root, mode), stage = stageCompiled(process.cwd(), stageRoot);
  const entry = join(stageRoot, 'packages/eval/src/client-held-integrated-resources.js');
  const source = readFileSync(entry, 'utf8'), marker = 'const { values: args } = parseArgs(';
  assert(source.includes(marker));
  // All original static imports evaluate. All original later code remains in the graph.
  const probe = "if (process.env.DEC026_PARENT_IMPORT_ONLY === '1') { process.send({ event:'imports-ready', memory:process.memoryUsage() }); await new Promise(resolve => process.once('message',resolve)); process.exit(0); }\n";
  writeFileSync(entry, source.replace(marker, probe + marker));
  const bundle = mode === 'compiled' ? null : await stageBundled(stageRoot, { minify: true, compactGraph: mode === 'graph-bundle', includeEvaluator: true });
  const start = performance.now();
  const child = fork(entry, [], { execArgv: ['--max-old-space-size=64', '--max-semi-space-size=1', '--optimize-for-size'], env: { ...process.env, DEC026_PARENT_IMPORT_ONLY: '1' }, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let errors = ''; child.stderr.on('data', data => { errors = (errors + data).slice(-2000); });
  const timeout = setTimeout(() => child.kill('SIGKILL'), 30000);
  let measured;
  child.on('message', message => { assert.equal(message.event, 'imports-ready'); measured = { memory: message.memory, maps: readMemoryMaps(child.pid), elapsedMs: performance.now() - start }; child.send({ done: true }); });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); }); clearTimeout(timeout);
  assert.equal(code, 0, errors); assert(measured?.maps.complete);
  arms.push({ mode, stage, bundle, ...measured });
}
writeFileSync(process.env.DEC026_PARENT_IMPORT_OUTPUT, JSON.stringify({ qualification: false, boundary: 'Actual evaluator static imports, before argument parsing/setup; not configured parent, no pool or workload', node: process.version, arms }, null, 2), { flag: 'wx' });
rmSync(root, { recursive: true, force: true });

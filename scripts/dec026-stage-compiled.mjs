/** Disposable deployment layout of existing tsc outputs; no tree shaking or runtime loader. */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

export function stageCompiled(source, target) {
  source = resolve(source); target = resolve(target);
  assert(!existsSync(target), 'Compiled stage must be fresh');
  mkdirSync(join(target, 'node_modules', '@resonance'), { recursive: true });
  writeFileSync(join(target, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  const identities = [];
  const copy = (from, to, select) => {
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const a = join(from, entry.name), b = join(to, entry.name);
      if (entry.isDirectory()) { mkdirSync(b, { recursive: true }); copy(a, b, select); }
      else if (select(entry.name)) {
        mkdirSync(to, { recursive: true }); cpSync(a, b);
        identities.push({ path: b.slice(target.length + 1), sha256: createHash('sha256').update(readFileSync(a)).digest('hex') });
      }
    }
  };
  for (const name of ['core', 'node', 'relay', 'eval', 'app']) {
    const from = join(source, 'packages', name), to = join(target, 'packages', name);
    mkdirSync(join(to, 'src'), { recursive: true });
    const manifest = JSON.parse(readFileSync(join(from, 'package.json')));
    const rewrite = value => typeof value === 'string' ? value.replace(/\.ts$/, '.js')
      : Array.isArray(value) ? value.map(rewrite) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v)])) : value;
    for (const key of ['main', 'exports', 'bin']) if (manifest[key]) manifest[key] = rewrite(manifest[key]);
    writeFileSync(join(to, 'package.json'), JSON.stringify(manifest, null, 2));
    // Keep source-relative assets and the logical source layout referenced by emitted imports.
    copy(join(from, 'src'), join(to, 'src'), file => !/\.(tsx?|map)$/.test(file));
    const output = join(from, name === 'app' ? 'dist-server' : 'dist');
    assert(existsSync(output), `Run npm run build first: ${output}`);
    copy(output, join(to, name === 'app' ? 'src/server' : 'src'), file => /\.(js|json)$/.test(file));
    symlinkSync(to, join(target, 'node_modules', '@resonance', name), 'dir');
  }
  for (const name of readdirSync(join(source, 'node_modules'))) {
    if (name === '@resonance' || name === '.bin') continue;
    symlinkSync(join(source, 'node_modules', name), join(target, 'node_modules', name), 'dir');
  }
  const metadata = { kind: 'existing-tsc-output-layout', source, packageLockSha256: createHash('sha256').update(readFileSync(join(source, 'package-lock.json'))).digest('hex'),
    codeTransformation: 'none after tsc; deployment package entry metadata .ts to .js only',
    treeShaking: false, dependencies: 'same installed third-party closure via symlinks; workspace JS copied into independent package layout',
    files: identities.length, emittedTreeSha256: createHash('sha256').update(JSON.stringify(identities)).digest('hex') };
  writeFileSync(join(target, 'stage-identity.json'), JSON.stringify(metadata, null, 2));
  return metadata;
}
if (process.argv[1]?.endsWith('/dec026-stage-compiled.mjs')) console.log(JSON.stringify(stageCompiled(process.argv[2] ?? '.', process.argv[3]), null, 2));

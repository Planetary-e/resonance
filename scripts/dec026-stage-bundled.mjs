/** Experimental workspace bundling of an already staged tsc deployment. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { build, stop } from 'esbuild';

export async function stageBundled(root, { minify = false, includeEvaluator = false } = {}) {
  const results = [];
  try {
    const entries = ['packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process.js',
      'packages/eval/src/fixtures/client-held-integrated-relay.js'];
    if (includeEvaluator) entries.push('packages/eval/src/client-held-integrated-resources.js');
    for (const relative of entries) {
      const entry = join(root, relative);
      const output = await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', target: 'node24',
        treeShaking: true, minify, write: false, metafile: true, outfile: entry,
        plugins: [{ name: 'retain-third-party-closure', setup(api) {
          api.onResolve({ filter: /^[^./]/ }, args => args.path.startsWith('@resonance/') ? undefined : { path: args.path, external: true });
        } }, { name: 'preserve-module-asset-location', setup(api) {
          api.onLoad({ filter: /\.js$/ }, args => ({ contents: readFileSync(args.path, 'utf8').replaceAll('import.meta.url', JSON.stringify(pathToFileURL(args.path).href)), loader: 'js' }));
        } }] });
      const bytes = output.outputFiles[0].contents;
      writeFileSync(entry, bytes);
      results.push({ entry: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), inputModules: Object.keys(output.metafile.inputs).length });
    }
  } finally { stop(); }
  return { kind: 'tree-shaken-workspace-only', minify, thirdPartyDependencies: 'unchanged external installed closure', moduleAssetLocations: 'original staged module URL retained, including lazy module paths', results };
}

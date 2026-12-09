/** Experimental workspace bundling of an already staged tsc deployment. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { build, stop } from 'esbuild';

export async function stageBundled(root, { minify = false, includeEvaluator = false, compactGraph = false } = {}) {
  const results = [];
  try {
    const entries = ['packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process.js',
      'packages/eval/src/fixtures/client-held-integrated-relay.js'];
    if (includeEvaluator) entries.push('packages/eval/src/client-held-integrated-resources.js');
    for (const relative of entries) {
      const entry = join(root, relative);
      const output = await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', target: 'node24',
        banner: compactGraph ? { js: "import { createRequire as __graphCreateRequire } from 'node:module'; const require = __graphCreateRequire(import.meta.url);" } : undefined,
        treeShaking: true, minify, write: false, metafile: true, outfile: entry,
        plugins: [{ name: 'retain-third-party-closure', setup(api) {
          api.onResolve({ filter: /^[^./]/ }, args => {
            const bundled = compactGraph && /^(?:@cloudflare\/|@hpke\/|(?:rfc4648|quicvarint|asn1js|asn1-parser|pvutils|pvtsutils|sjcl|tslib)(?:\/|$))/.test(args.path);
            return args.path.startsWith('@resonance/') || bundled ? undefined : { path: args.path, external: true };
          });
        } }, { name: 'preserve-module-asset-location', setup(api) {
          api.onLoad({ filter: /\.js$/ }, args => {
            let contents = readFileSync(args.path, 'utf8');
            if (compactGraph && args.path.endsWith('/fixtures/client-held-integrated-relay.js')) {
              const from = "import { IntegratedSemanticEventSink } from '@resonance/node';";
              if (!contents.includes(from)) throw new Error('Expected diagnostic sink import not found');
              contents = contents.replace(from, "import { IntegratedSemanticEventSink } from '../../../node/src/client-held-semantic-event-sink.js';");
            }
            if (compactGraph && args.path.endsWith('/client-held-integrated-resources.js')) {
              const from = "import { LeasedIndexStore } from '@resonance/relay';";
              if (!contents.includes(from)) throw new Error('Expected parent store import not found');
              contents = contents.replace(from, "import { LeasedIndexStore } from '../../relay/src/leased-index-store.js';");
            }
            return { contents: contents.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(args.path).href)), loader: 'js' };
          });
        } }] });
      const bytes = output.outputFiles[0].contents;
      writeFileSync(entry, bytes);
      results.push({ entry: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), inputModules: Object.keys(output.metafile.inputs).length, externalImports: output.metafile.outputs[Object.keys(output.metafile.outputs)[0]].imports.filter(value => value.external).map(value => value.path) });
    }
  } finally { stop(); }
  return { kind: compactGraph ? 'tree-shaken-workspace-and-selected-dependencies' : 'tree-shaken-workspace-only', minify, compactGraph, thirdPartyDependencies: compactGraph ? 'same installed closure; selected JS crypto dependencies bundled; native/assets external' : 'unchanged external installed closure', moduleAssetLocations: 'original staged module URL retained, including lazy module paths', results };
}

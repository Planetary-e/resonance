import { bundleModel } from './scripts/bundle-model.mjs';
import { build as bundle } from 'esbuild';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const runtime = dirname(require.resolve('onnxruntime-web'));
let replicaPolicy = 'legacy';
export default defineConfig({
  resolve: { alias: [
    { find: './signatures-node.js', replacement: join(import.meta.dirname, 'src/signatures-browser.ts') },
    { find: './model-file-cache.js', replacement: join(import.meta.dirname, 'src/model-cache-browser.ts') },
  ] },
  build: { target: 'es2022' },
  plugins: [{
    name: 'bundle-local-inference-runtime',
    configResolved(config) {
      replicaPolicy = config.env.VITE_RESONANCE_REPLICA_PQ ?? 'legacy';
      if (!['legacy', 'require-hybrid'].includes(replicaPolicy)) throw new Error('Invalid mobile receipt policy');
      const channel = config.env.VITE_RESONANCE_CHANNEL_PQ;
      if (channel !== undefined && channel !== 'require-hybrid') throw new Error('Invalid mobile channel policy');
    },
    async writeBundle(options) { await bundleModel(options.dir!); },
    async generateBundle() {
      const worker = await bundle({
        entryPoints: [join(import.meta.dirname, 'src/overnight-worker.ts')], bundle: true, write: false,
        define: { 'import.meta.env.VITE_RESONANCE_REPLICA_PQ': JSON.stringify(replicaPolicy) },
        format: 'iife', external: ['node:crypto'], target: 'es2022', minify: true,
        plugins: [{ name: 'browser-signatures', setup(build) {
          build.onResolve({ filter: /signatures-node\.js$/ }, () => ({ path: join(import.meta.dirname, 'src/signatures-browser.ts') }));
        } }],
      });
      this.emitFile({type:'asset', fileName:'ios-runtime.js', source:readFileSync(join(import.meta.dirname, 'src/ios-runtime.js'))});
      this.emitFile({ type:'asset', fileName:'overnight.js', source:worker.outputFiles[0].text });
      for (const ext of ['wasm', 'mjs']) {
        const name = 'ort-wasm-simd-threaded.' + ext;
        this.emitFile({ type: 'asset', fileName: 'runtime/' + name, source: readFileSync(join(runtime, name)) });
      }
    },
  }],
});

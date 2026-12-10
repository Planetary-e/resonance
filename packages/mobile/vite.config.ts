import { bundleModel } from './scripts/bundle-model.mjs';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const runtime = dirname(require.resolve('onnxruntime-web'));
export default defineConfig({
  resolve: { alias: [
    { find: './signatures-node.js', replacement: join(import.meta.dirname, 'src/signatures-browser.ts') },
    { find: './model-file-cache.js', replacement: join(import.meta.dirname, 'src/model-cache-browser.ts') },
  ] },
  build: { target: 'es2022' },
  plugins: [{
    name: 'bundle-local-inference-runtime',
    async writeBundle(options) { await bundleModel(options.dir!); },
    generateBundle() {
      for (const ext of ['wasm', 'mjs']) {
        const name = 'ort-wasm-simd-threaded.' + ext;
        this.emitFile({ type: 'asset', fileName: 'runtime/' + name, source: readFileSync(join(runtime, name)) });
      }
    },
  }],
});

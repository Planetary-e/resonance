import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const file = path => fileURLToPath(new URL(path, import.meta.url));
await build({ entryPoints:[file('./overnight.ts')], bundle:true, format:'iife', target:'es2022',
  external:['node:crypto'], outfile:process.argv[2],
  plugins:[{name:'browser-signatures', setup(builder) {
    builder.onResolve({filter:/signatures-node\.js$/}, () => ({path:file('../../src/signatures-browser.ts')}));
  }}],
});

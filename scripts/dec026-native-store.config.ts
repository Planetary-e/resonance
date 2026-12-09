import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const alias: { find: string; replacement: string }[] = [];
for (const name of ['core', 'node', 'relay']) {
  const directory = resolve(`packages/${name}`);
  const exports = JSON.parse(readFileSync(`${directory}/package.json`, 'utf8')).exports;
  for (const [key, value] of Object.entries(exports)) {
    alias.push({ find: `@resonance/${name}${key === '.' ? '' : key.slice(1)}`, replacement: resolve(directory, value as string) });
  }
}
alias.sort((a, b) => b.find.length - a.find.length);
export default defineConfig({ resolve: { alias }, test: { maxWorkers: 1, testTimeout: 30_000,
  include: ['packages/node/src/__tests__/store.test.ts', 'packages/node/src/__tests__/store-matches.test.ts', 'packages/node/src/__tests__/store-publications.test.ts', 'packages/node/src/__tests__/native-store-compatibility.test.ts'] } });

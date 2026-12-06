/** Isolated fixture modules for the two canonical envelope representations. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import type * as original from '../packages/core/src/private-envelope.js';

const require = createRequire(import.meta.url);
const url = (p: string) => pathToFileURL(resolve(p)).href;

export async function loadFixtureEnvelopeModules() {
  // Only the reversible AEAD plaintext adapter changes. Exported parser bodies and
  // all destination/response crypto remain original. Generated module is deleted.
  const source = readFileSync('packages/core/src/private-envelope.ts', 'utf8');
  let instrumented = source;
  const replacements = [
    ["from '@hpke/core'", `from '${pathToFileURL(require.resolve('@hpke/core')).href}'`],
    ["from './crypto.js'", `from '${url('packages/core/src/crypto.ts')}'`],
    ["const ENTRY_INFO = decodeUTF8('resonance:private-transport:v1:entry');", "const ENTRY_INFO = decodeUTF8('resonance:private-transport:v1:entry:offline-packed-v2');"],
    ["const padded = stage === 'destination' ? padPlaintext(plaintext) : plaintext;", "const padded = stage === 'destination' ? padPlaintext(plaintext) : packEntry(plaintext);"],
    ["return stage === 'destination' ? unpadPlaintext(bytes, MAX_PRIVATE_FRAME_BYTES) : bytes;", "return stage === 'destination' ? unpadPlaintext(bytes, MAX_PRIVATE_FRAME_BYTES) : unpack(bytes);"],
  ];
  for (const [before, after] of replacements) { assert.equal(instrumented.split(before).length, 2); instrumented = instrumented.replace(before, after); }
  instrumented = `import { packEntry, unpack, padDestination, unpadDestination } from '${url('scripts/dec026-offline-envelope-codec.ts')}';\n` + instrumented;
  const temp = mkdtempSync(join(tmpdir(), 'dec026-offline-envelope-'));
  let packedModule: typeof original, compactModule: typeof original;
  const compactSource = instrumented
    .replace("resonance:private-transport:v1:destination'", "resonance:private-transport:v1:destination:offline-packed-v2'")
    .replace("padPlaintext(plaintext) : packEntry(plaintext)", "padDestination(plaintext) : packEntry(plaintext)")
    .replace("unpadPlaintext(bytes, MAX_PRIVATE_FRAME_BYTES) : unpack(bytes)", "unpadDestination(bytes) : unpack(bytes)");
  try { const file = join(temp, 'envelope.ts'); writeFileSync(file, instrumented); packedModule = await import(pathToFileURL(file).href);
    const compactFile = join(temp, 'compact.ts'); writeFileSync(compactFile, compactSource); compactModule = await import(pathToFileURL(compactFile).href); }
  finally { rmSync(temp, { recursive: true, force: true }); }
  const body = (s: string, name: string, next: string) => s.slice(s.indexOf(`export async function ${name}`), s.indexOf(`export ${next}`, s.indexOf(`export async function ${name}`) + 1));
  assert.equal(body(source, 'openPrivateEntryRequestV1', 'async function openPrivateDestinationRequestV1'), body(instrumented, 'openPrivateEntryRequestV1', 'async function openPrivateDestinationRequestV1'));
  assert.equal(body(source, 'openPrivateDestinationRequestV1', 'async function createPrivateResponseV1'), body(instrumented, 'openPrivateDestinationRequestV1', 'async function createPrivateResponseV1'));
  for (const [name,next] of [['openPrivateEntryRequestV1','async function openPrivateDestinationRequestV1'],['openPrivateDestinationRequestV1','async function createPrivateResponseV1']]) assert.equal(body(source,name,next),body(compactSource,name,next));
  return { packedModule, compactModule, source, instrumented, compactSource, replacements };
}

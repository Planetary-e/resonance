import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import manifest from './model-manifest.json' with { type: 'json' };

const cache = fileURLToPath(new URL('../.model-cache/', import.meta.url));

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function ensureFile(name, expected) {
  const file = join(cache, manifest.model, name);
  try {
    if (await digest(file) === expected) return file;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await mkdir(dirname(file), { recursive: true });
  const url = `https://huggingface.co/${manifest.model}/resolve/${manifest.revision}/${name}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Model download failed for ${name} (HTTP ${response.status})`);
  const temporary = file + '.' + randomUUID();
  try {
    await pipeline(response.body, createWriteStream(temporary));
    if (await digest(temporary) !== expected) throw new Error('Model checksum mismatch: ' + name);
    await rename(temporary, file);
  } finally { await rm(temporary, { force: true }); }
  return file;
}

export async function bundleModel(outDir) {
  const target = join(outDir, 'models', manifest.model);
  for (const [name, expected] of Object.entries(manifest.files)) {
    const source = await ensureFile(name, expected);
    await mkdir(dirname(join(target, name)), { recursive: true });
    await copyFile(source, join(target, name));
  }
  await copyFile(new URL('./model-LICENSE.txt', import.meta.url), join(target, 'LICENSE.txt'));
}

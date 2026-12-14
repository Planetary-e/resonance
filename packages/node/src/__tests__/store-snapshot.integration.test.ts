import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { openStoreAsync } from '../store.js';

it.each(['before', 'after'])('recovers receipts after process death %s atomic snapshot publication', async boundary => {
  const root = mkdtempSync(join(tmpdir(), 'store-snapshot-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'test.db');
  const open = () => openStoreAsync(path, new Uint8Array(32));
  const initial = await open();
  initial.recordMailboxReceipt('original', 'synthetic', 'application-operation');
  initial.close();
  const worker = fileURLToPath(new URL('./fixtures/store-snapshot-crash.ts', import.meta.url));
  const result = spawnSync(process.execPath, ['--import', 'tsx', worker, path, boundary], { timeout: 10000 });
  expect(result.signal, result.stderr?.toString()).toBe('SIGKILL');
  const interrupted = () => readdirSync(root).filter(name => name.startsWith('.test.db.store-'));
  expect(interrupted()).toHaveLength(boundary === 'before' ? 1 : 0);
  const recovered = await open();
  expect(interrupted()).toHaveLength(0);
  try {
    expect(recovered.hasMailboxReceipt('original')).toBe(true);
    expect(recovered.hasMailboxReceipt('candidate')).toBe(boundary === 'after');
  } finally { recovered.close(); }
}, 15000);

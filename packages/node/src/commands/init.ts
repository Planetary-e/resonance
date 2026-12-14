/**
 * resonance init — Initialize identity, download model, create local database.
 */

import { log } from '../cli-logger.js';
import { createInterface } from 'node:readline';
import { EmbeddingEngine } from '@resonance/core';
import { ensureDataDir, getDataDir, getDbPath, deriveStoreKey } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { openStoreAsync } from '../store.js';

async function promptPassword(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

export async function initCommand(options: { password?: string }): Promise<void> {
  const mgr = createIdentityManager();

  if (mgr.exists()) {
    log('identity_exists');
    return;
  }

  const password = options.password ?? await promptPassword('Set a password for your identity: ');
  if (!password) {
    log('empty_password');
    process.exitCode = 1;
    return;
  }

  // 1. Create data directory
  ensureDataDir();

  // 2. Generate and save identity
  const identity = await mgr.create(password);
  try {
    // 3. Initialize embedding engine (downloads model on first run)
    log('model_loading');
    const engine = new EmbeddingEngine();
    await engine.initialize();
    log('model_ready');

    // 4. Create database with schema
    const store = await openStoreAsync(getDbPath(), deriveStoreKey(identity));
    store.close();
    log('database_created');

    console.log('\nResonance initialized successfully.');
    console.log(`  DID: ${identity.did}`);
    console.log(`  Data: ${getDataDir()}`);
  } finally {
    identity.secretKey.fill(0);
  }
}

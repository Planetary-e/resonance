/** Withdraw a protocol v2 publication with its publication-scoped key. */

import { log } from '../cli-logger.js';
import { createInterface } from 'node:readline';
import { createPublicationTombstone } from '@resonance/core';
import { deriveStoreKey, getDbPath } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { deliverPublication, printPublicationRelays } from './publication-delivery.js';
import { openStoreAsync } from '../store.js';

async function promptPassword(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => rl.question(prompt, (answer) => {
    rl.close();
    resolve(answer);
  }));
}

export async function withdrawCommand(
  itemId: string,
  options: { password?: string; relay?: string | string[] },
): Promise<void> {
  const manager = createIdentityManager();
  if (!manager.exists()) {
    log('identity_missing');
    process.exitCode = 1;
    return;
  }

  const password = options.password ?? await promptPassword('Password: ');
  const identity = await manager.load(password);
  const store = await openStoreAsync(getDbPath(), deriveStoreKey(identity));
  try {
    const publication = store.getPublicationForItem(itemId);
    if (!publication) {
      log('publication_missing');
      process.exitCode = 1;
      return;
    }

    const tombstone = publication.tombstone ?? createPublicationTombstone(
      publication.record,
      'withdrawn',
      publication.keys.signingKeyPair,
      Date.now(),
    );
    if (!publication.tombstone) store.setPublicationTombstone(itemId, tombstone);
    store.updateItemStatus(itemId, 'withdrawn');

    const relays = await deliverPublication(store, itemId, tombstone, options.relay);
    const pending = relays.filter(r => r.withdraw !== 'acknowledged').length;
    printPublicationRelays(relays, true);
    if (pending) {
      log('withdrawal_failed');
      process.exitCode = 1;
    } else {
      console.log('All tracked relays acknowledged withdrawal.');
    }
  } catch {
    log('withdrawal_failed');
    process.exitCode = 1;
  } finally {
    store.close();
  }
}

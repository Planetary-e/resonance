import { hybridPublicKey } from '@resonance/core';
/**
 * resonance status — Show node status summary.
 */

import { createInterface } from 'node:readline';
import { getDataDir, getDbPath, deriveStoreKey } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { printPublicationRelays } from './publication-delivery.js';
import { openStoreAsync } from '../store.js';

async function promptPassword(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => { rl.close(); resolve(answer); });
  });
}

export async function statusCommand(options: { password?: string; relays?: boolean; hybridIdentity?: boolean }): Promise<void> {
  const mgr = createIdentityManager();
  if (!mgr.exists()) {
    console.log('Not initialized. Run "resonance init" first.');
    return;
  }

  const password = options.password ?? await promptPassword('Password: ');
  const identity = await mgr.load(password);
  if (options.hybridIdentity) {
    try { console.log(JSON.stringify({ did: identity.did, mlDsa65: hybridPublicKey(identity) })); }
    finally { identity.secretKey.fill(0); }
    return;
  }
  const store = await openStoreAsync(getDbPath(), deriveStoreKey(identity));

  try {
    const items = store.listItems();
    const matches = store.listMailboxMatches();
    const channels = store.listPairwiseChannels();

    const localItems = items.filter(i => i.status === 'local').length;
    const publishedItems = items.filter(i => i.status === 'published').length;
    const withdrawnItems = items.filter(i => i.status === 'withdrawn').length;

    console.log(`\nResonance Node Status`);
    console.log(`${'─'.repeat(40)}`);
    console.log(`  DID:        ${identity.did}`);
    console.log(`  Data dir:   ${getDataDir()}`);
    console.log('');
    console.log(`  Items:      ${items.length} total`);
    if (items.length > 0) {
      console.log(`              ${publishedItems} published, ${localItems} local, ${withdrawnItems} withdrawn`);
    }
    console.log(`  Matches:    ${matches.length} total`);
    console.log(`  Channels:   ${channels.length} total`);
    if (!options.relays) return;
    for (const item of items) {
      const relays = store.getPublicationRelays(item.id);
      if (!relays.length) continue;
      console.log(`  Item ${item.id} (last replies)`);
      printPublicationRelays(relays, item.status === 'withdrawn');
    }
  } finally {
    store.close({ persist: false });
  }
}

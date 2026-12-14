/**
 * resonance matches [--all] — Review local protocol v2 match notifications.
 */

import { log } from '../cli-logger.js';
import { createInterface } from 'node:readline';
import { getDbPath, deriveStoreKey } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { openStoreAsync } from '../store.js';

async function promptPassword(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => { rl.close(); resolve(answer); });
  });
}

export async function matchesCommand(options: { password?: string; all?: boolean }): Promise<void> {
  const mgr = createIdentityManager();
  if (!mgr.exists()) {
    log('identity_missing');
    process.exitCode = 1;
    return;
  }

  const password = options.password ?? await promptPassword('Password: ');
  const identity = await mgr.load(password);
  const store = await openStoreAsync(getDbPath(), deriveStoreKey(identity));

  let matches;
  try {
    matches = store.listMatchNotifications({ all: options.all });
  } finally {
    // Never overwrite a newer inbox snapshot just to display history.
    store.close({ persist: false });
  }

  if (matches.length === 0) {
    console.log(options.all ? 'No matches found.' : 'No pending matches. Run "resonance matches --all" to review history.');
    return;
  }

  console.log(`\n${matches.length} match(es):\n`);
  for (const m of matches) {
    console.log(`  ${m.matchId}`);
    console.log(`    Status:     ${m.status}`);
    console.log(`    Partner:    ${m.partnerPublicationId}`);
    console.log(`    Similarity: ${m.similarity.toFixed(3)}`);
    console.log(`    Created:    ${m.createdAt}`);
    console.log('');
  }
}

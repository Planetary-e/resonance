/**
 * resonance channel <channelId> — Interactive session on an active channel.
 * Supports protocol v2 disclosure, synchronization, close, and status.
 */

import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { log } from '../cli-logger.js';
import { getDbPath, deriveStoreKey } from '../config.js';
import { createIdentityManager } from '../identity.js';
import { openStoreAsync } from '../store.js';
import { createRelayClient } from '../relay-client.js';
import { createPairwiseChannelManagerV2 } from '../pairwise-channel-v2.js';

async function promptPassword(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => { rl.close(); resolve(answer); });
  });
}

export async function channelCommand(
  channelId: string,
  options: { password?: string; relay?: string; ice?: string; cancelAndClose?: boolean },
): Promise<void> {
  const mgr = createIdentityManager();
  if (!mgr.exists()) {
    log('identity_missing');
    process.exitCode = 1;
    return;
  }

  const password = options.password ?? await promptPassword('Password: ');
  const identity = await mgr.load(password);
  const store = await openStoreAsync(getDbPath(), deriveStoreKey(identity));

  const relayUrl = (options.cancelAndClose ? undefined : options.relay) ?? 'ws://localhost:9090';
  const client = createRelayClient({ relayUrl, identity });
  const pairwise = createPairwiseChannelManagerV2(store, client);
  try {
    const pairwiseChannel = pairwise.getByChannelId(channelId);
    if (!pairwiseChannel) {
      log('channel_missing');
      process.exitCode = 1;
      return;
    }
    if (options.cancelAndClose) {
      const prior = pairwise.cancelAndClose(channelId);
      console.log(prior === 'not-sent'
        ? 'Cancelled locally before dispatch. Close queued for the next sync.'
        : 'Cancelled locally. Prior delivery is unknown. Close queued for the next sync.');
      return;
    }
    try {
      await pairwise.syncMailboxes(options.ice === undefined ? undefined : {
        publicationIds: [], relationshipIds: [pairwiseChannel.localKeys.relationshipId], receiveOnly: true,
      });
    } catch {
      if (options.ice !== undefined) {
        log('sync_failed');
        process.exitCode = 1;
        return;
      }
      log('sync_unavailable');
    }
    if (options.ice !== undefined) {
      try {
        const config = JSON.parse(await readFile(options.ice, 'utf8'));
        const path = await pairwise.openDirect(channelId, config, message => {
          if (message.content) console.log(`  Partner [${message.content.level}]: ${message.content.text}`);
          else console.log('  Partner closed the channel.');
        });
        console.log(path === 'relay-bridged'
          ? 'ICE negotiation failed. Using the encrypted relay mailbox.'
          : `Channel ${channelId} — protocol v2 ICE (${path})`);
      } catch {
        log('ice_unavailable');
        process.exitCode = 1;
        return;
      }
    } else {
      console.log(`Channel ${channelId} — protocol v2 encrypted mailbox`);
    }
    for (const message of pairwise.listMessages(channelId)) {
      if (message.kind === 'close') {
        console.log(`  ${message.direction === 'sent' ? 'You' : 'Partner'} closed the channel.`);
      } else {
        console.log(`  ${message.direction === 'sent' ? 'You' : 'Partner'} [${message.content!.level}]: ${message.content!.text}`);
      }
    }
    console.log('Commands: /disclose <general|specific|identifying> <text>, /sync, /close, /status\n');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let inputClosed = false;
    rl.once('close', () => { inputClosed = true; });
    rl.setPrompt('> ');
    rl.prompt();
    // Keep diagnostics and the store open until the last command settles, even on EOF.
    for await (const line of rl) {
      try {
        const trimmed = line.trim();
        if (trimmed.startsWith('/disclose ')) {
          const parts = trimmed.slice(10).split(' ');
          const level = parts[0] as 'general' | 'specific' | 'identifying';
          const text = parts.slice(1).join(' ');
          if (!['general', 'specific', 'identifying'].includes(level) || !text) {
            console.log('Usage: /disclose <general|specific|identifying> <text>');
          } else {
            await pairwise.sendDisclosure(channelId, text, level);
            const mode = pairwise.getTransportQuality(channelId)?.lastMode;
            console.log(`  Sent [${level}, ${mode}]: ${text}`);
          }
        } else if (trimmed === '/sync') {
          const result = await pairwise.syncMailboxes();
          console.log(`  Processed ${result.channelOperationsProcessed} channel operation(s).`);
        } else if (trimmed === '/close') {
          await pairwise.close(channelId);
          console.log('  Channel closed.');
          rl.close();
          return;
        } else if (trimmed === '/status') {
          console.log(`  State: ${pairwise.getByChannelId(channelId)?.status ?? 'unknown'}`);
          const quality = pairwise.getTransportQuality(channelId);
          if (quality) {
            console.log(`  Last delivery: ${quality.lastMode ?? 'unconfirmed'}. Direct failures: ${quality.directFailures}/${quality.directAttempts}. Relay failures: ${quality.relayFailures}.`);
          }
        } else if (trimmed) {
          console.log('Unknown command. Use /disclose, /sync, /close, or /status');
        }
      } catch {
        log('channel_operation_failed');
      }
      if (!inputClosed) rl.prompt();
    }
  } finally {
    pairwise.disconnectDirect(channelId);
    client.disconnect();
    store.close();
  }
}

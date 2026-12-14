import type { PublicationOperation } from '@resonance/core';
import { createRelayClient } from '../relay-client.js';
import { publicationUrls, type PublicationRelay, type RelayOutcome } from '../publication-relays.js';
import type { LocalStore } from '../store.js';

async function submit(relayUrl: string, operation: PublicationOperation): Promise<RelayOutcome> {
  const client = createRelayClient({ relayUrl });
  try {
    // The direct client checks the signed envelope, ACK schema and publication ID.
    const ack = await client.submitPublicationOperation(operation);
    return ack.status === 'ok' ? 'acknowledged' : 'rejected';
  } catch {
    // A missing or invalid reply doesn't prove that the relay missed the write.
    return 'unconfirmed';
  } finally {
    client.disconnect();
  }
}

export async function deliverPublication(
  store: LocalStore, itemId: string, operation: PublicationOperation, requested?: string | string[],
): Promise<PublicationRelay[]> {
  const action = operation.kind === 'publication' ? 'publish' : 'withdraw';
  const history = store.getPublicationRelays(itemId);
  const selected = requested === undefined && action === 'withdraw' && history.length
    ? history.map(r => r.url)
    : publicationUrls(requested);
  const urls = selected.filter(url => !history.some(r => r.url === url && r[action] === 'acknowledged'));
  if (!urls.length) return history;
  publicationUrls([...history.map(r => r.url), ...urls]); // Bound the cumulative set across retries.

  // Persist every potential copy before opening any socket. A retry or an
  // explicit single-target withdrawal must preserve the other destinations.
  const targets = urls.map(url => {
    let relay = history.find(r => r.url === url);
    if (!relay) {
      relay = { url };
      history.push(relay);
    }
    relay[action] = 'unconfirmed';
    return relay;
  });
  store.setPublicationRelays(itemId, history);
  await Promise.all(targets.map(async relay => {
    relay[action] = await submit(relay.url, operation);
  }));
  store.setPublicationRelays(itemId, history);
  return history;
}

export function printPublicationRelays(relays: PublicationRelay[], withdrawn: boolean): void {
  for (const relay of relays) {
    const publish = relay.publish ?? 'unknown';
    const withdrawal = withdrawn ? `, withdrawal ${relay.withdraw ?? 'pending'}` : '';
    console.log(`    ${relay.url}  publication ${publish}${withdrawal}`);
  }
}

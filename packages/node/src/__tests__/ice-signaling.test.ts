import { expect, it, vi } from 'vitest';
import { setTimeout as delay } from 'node:timers/promises';
import { exchangeIce, type IceDescription } from '../ice-signaling.js';
import type { LocalStore, StoredPairwiseChannel } from '../store.js';
import type { RelayClient } from '../relay-client.js';

vi.mock('node:timers/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:timers/promises')>(),
  setTimeout: vi.fn().mockResolvedValue(undefined),
}));

function silentPeer() {
  const channel = { status: 'active', channelId: 'test' } as StoredPairwiseChannel;
  const store = { getPairwiseChannelByMatchId: () => channel } as unknown as LocalStore;
  const fetch = vi.fn(async () => ({ envelopes: [] }));
  const relay = { fetchRelationshipMailbox: fetch } as unknown as RelayClient;
  const controller = new AbortController();
  const connect = () => exchangeIce(channel, store, relay, {} as IceDescription, false, false, controller.signal);
  return { connect, controller, fetch };
}

it('reserves at least 18 of 30 default reads for consent and delivery across two silent ICE rounds', async () => {
  vi.mocked(delay).mockClear();
  const { connect, fetch } = silentPeer();
  for (let round = 0; round < 2; round++) {
    await expect(connect()).rejects.toThrow('No matching ICE response');
    expect(vi.mocked(delay).mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 4000, 5000, 7000]);
    vi.mocked(delay).mockClear();
  }
  expect(fetch).toHaveBeenCalledTimes(12);
});

it('does not read again if consent is cancelled during backoff', async () => {
  const { connect, controller, fetch } = silentPeer();
  vi.mocked(delay).mockImplementationOnce(async () => { controller.abort(new Error('cancelled')); });
  await expect(connect()).rejects.toThrow('cancelled');
  expect(fetch).toHaveBeenCalledTimes(1);
});

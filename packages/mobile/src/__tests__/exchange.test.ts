import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelayServer } from '@resonance/relay';
import { connect, makePost, recover, stopMatching, type Post } from '../exchange';

it.each(['need', 'offer'] as const)('recovers an offline %s and completes mutual consent without push', async first => {
  const port = 42000 + Math.floor(Math.random() * 10000);
  const dir = await mkdtemp(join(tmpdir(), 'mobile-pilot-'));
  const server = createRelayServer({ host: '127.0.0.1', port, persistDir: dir });
  await server.start();
  try {
    const relay = 'ws://127.0.0.1:' + port;
    const fingerprint = new Uint8Array(64).fill(42);
    const firstPost = makePost('Bike pump', first, fingerprint, relay);
    const secondPost = makePost('Bike pump', first === 'need' ? 'offer' : 'need', fingerprint, relay);
    const disk = new Map<string, Post>();
    const save = (post: Post) => { disk.set(post.record.publicationId, structuredClone(post)); };
    await recover(firstPost, save);
    await recover(secondPost, save);
    const restored = disk.get(firstPost.record.publicationId)!;
    expect(restored.matches).toHaveLength(0);
    // Failing to commit locally must leave the match recoverable.
    await expect(recover(structuredClone(restored), () => { throw new Error('device full'); })).rejects.toThrow('device full');
    await recover(restored, save);
    expect(restored.matches).toHaveLength(1);
    await connect(restored, restored.matches[0], save);
    await recover(secondPost, save);
    expect(secondPost.matches[0].incoming?.matchId).toBe(restored.matches[0].notice.matchId);
    expect(secondPost.matches[0].connected).toBeUndefined();
    await connect(secondPost, secondPost.matches[0], save);
    await recover(restored, save);
    expect(restored.matches[0].connected).toBe(true);
    expect(secondPost.matches[0].connected).toBe(true);
    await stopMatching(restored, save);
    expect(disk.get(restored.record.publicationId)?.withdrawn).toBe(true);
    expect(restored.matches).toHaveLength(1);
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

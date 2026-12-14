// One loopback relay and one source IP. This checks discovery admission only.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createRelayContactHintV1 } from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { discoverRelayContactV1, RelayContactDiscoveryError } from '../packages/relay/src/relay-discovery-client.js';

async function main() {
  const output = process.argv[2];
  if (!output) throw new Error('Supply a new JSON output path');
  const dir = await mkdtemp(join(tmpdir(), 'resonance-dec027-probe-'));
  const server = createRelayServer({
    host: '127.0.0.1', port: 0, persistDir: dir,
    relayDiscovery: { endpoints: ['ws://127.0.0.1:0/'], reachability: 'direct', supportedGroups: ['public'],
      storage: { capacityBytes: 1000000, availableBytes: 900000 } },
  });
  try {
    await server.start();
    const hint = createRelayContactHintV1('configured', 'ws://127.0.0.1:' + server.getListeningPort() + '/');
    const start = performance.now();
    const counts = { verified: 0, limited: 0, other: 0 };
    async function probe() {
      try {
        await discoverRelayContactV1(hint);
        counts.verified++;
      } catch (error) {
        if (error instanceof RelayContactDiscoveryError && error.rateLimited) counts.limited++;
        else counts.other++;
      }
    }
    for (let batch = 0; batch < 32; batch++) await Promise.all(Array.from({ length: 16 }, probe));
    const burstMs = Math.round(performance.now() - start);
    await wait(61_000);
    const recovered = await discoverRelayContactV1(hint);
    await writeFile(output, JSON.stringify({ attempts: 512, concurrency: 16, burstMs, ...counts,
      verifiedAfterCooldown: Boolean(recovered.responder.relayId) }, null, 2) + '\n', { flag: 'wx' });
  } finally {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

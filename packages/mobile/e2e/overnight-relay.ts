// Exits successfully only after an admitted phone signs for a publication
// published before the phone connects. Both paths use the real TLS listener.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { createRelayServer } from '@resonance/relay';
import { makePost, recover } from '../src/exchange';

// On a failed exchange log protocol stage, close code and clock offset only.
const close = WebSocket.prototype.close;
WebSocket.prototype.close = function (code, reason) {
  console.log('Controller socket close', code, String(reason ?? '').replace(/[^a-z0-9_:]/g, '').slice(0, 60));
  return close.call(this, code, reason);
};
const [id] = process.argv.slice(2);
if (!id?.startsWith('did:')) throw new Error('Provide the enrolled volunteer DID');
const port = 43728;
const endpoint = 'wss://127.0.0.1:' + port + '/';
const certs = process.env.OVERNIGHT_TLS_FIXTURE ?? fileURLToPath(new URL('../../relay/src/__tests__/fixtures/tls/', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'overnight-relay-'));
const createController = (round: string) => createRelayServer({ host:'127.0.0.1', port, persistDir:join(dir, round), inboundReplicaTargetIds:[id],
  identityPassphrase:'local-fixture-passphrase', replicaRepairIntervalMs:250,
  tls:{ cert:readFileSync(join(certs,'localhost.crt')), key:readFileSync(join(certs,'localhost.key')) },
  relayDiscovery:{endpoints:[endpoint], reachability:'direct', supportedGroups:['public'],
    storage:{capacityBytes:1000000, availableBytes:800000}},
});
const post = makePost('Overnight repair fixture', 'offer', new Uint8Array(64).fill(42), endpoint);
async function round(expected: 'stored' | 'already-stored') {
  const relay = createController(expected);
  try {
    await relay.start();
    post.published = false;
    await recover(post, () => {});
    if (!post.published || relay.getRelayLinkStatus().inboundRelayIds.length) throw new Error('Fixture must precede the worker');
    console.log('READY for background repair');
    const deadline = Date.now() + 85_000;
    while (true) {
      const receipt = relay.getReplicaReceipts(post.record.publicationId).find(r =>
        r.responderRelayId === id && r.operationSignature === post.record.signature);
      if (receipt) {
        // The operation was generated in this process, after enrollment. A
        // repair retry may reach the phone after commit but before the first
        // receipt reached the controller. After restart only a retained copy passes.
        const firstPlacement = expected === 'stored' && receipt.status === 'already-stored';
        if (receipt.status !== expected && !firstPlacement) throw new Error('Unexpected receipt status ' + receipt.status);
        console.log('Verified signed background replica receipt', receipt.status);
        break;
      }
      if (Date.now() >= deadline) throw new Error('Missing signed background replica receipt');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  } finally { await relay.stop(); }
}
try {
  await round('stored');
  if (process.argv.includes('--restart-check')) {
    const killed = once(process.stdin, 'data');
    console.log('RESTART volunteer process');
    await killed;
    process.stdin.pause();
    await round('already-stored');
  }
} finally { rmSync(dir, {recursive:true, force:true}); }

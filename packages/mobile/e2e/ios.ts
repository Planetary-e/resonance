// Run only against two explicitly selected, booted iOS simulators.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { openWakeTicket } from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { build } from 'vite';

const [requester, helper] = process.argv.slice(2);
if (!requester || !helper || requester === helper) throw new Error('Supply two different booted simulator IDs.');
// Exercise WebKit HPKE and the real relay without registering a device
// or contacting Apple. Deliberately drop the resulting wake.
const gateway = process.argv.includes('--wake')
  ? await crypto.subtle.generateKey({name:'ECDH', namedCurve:'P-256'}, true, ['deriveBits']) : undefined;
const push = gateway ? {
  publicKey: Buffer.from(await crypto.subtle.exportKey('raw', gateway.publicKey)).toString('base64'),
  address: {provider:'apns', token:'ab'.repeat(32)},
} : undefined;
const tickets: string[] = [];
const mobile = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = await mkdtemp(join(tmpdir(), 'resonance-mobile-e2e-'));
const app = join(dir, 'Exchange.app');
const nonce = randomUUID();
const bundleId = 'earth.planetary.resonance.simulator-exchange.run-' + nonce;
const messages: { role: string; result: string; matchId?: string; volunteerId?: string; publicationId?: string }[] = [];
const receiver = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/' + nonce) { res.writeHead(404).end(); return; }
  let body = '';
  for await (const chunk of req) body += chunk;
  try { messages.push(JSON.parse(body)); res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }).end(); }
  catch { res.writeHead(400).end(); }
});
receiver.listen(0, '127.0.0.1');
await once(receiver, 'listening');
const evidence = 'http://127.0.0.1:' + (receiver.address() as AddressInfo).port + '/' + nonce;
const port = 42000 + Math.floor(Math.random() * 10000);
let relay: ReturnType<typeof createRelayServer> | undefined;
const endpoint = 'ws://127.0.0.1:' + port + '/';

function sim(...args: string[]) { execFileSync('xcrun', ['simctl', ...args], { stdio: 'inherit' }); }
async function install(device: string, role: string) {
  await writeFile(join(app, 'public/scenario.json'), JSON.stringify({ evidence, role, relay: endpoint, push: role === 'need' ? push : undefined }));
  execFileSync('codesign', ['-f', '-s', '-', app]);
  sim('install', device, app);
}
async function phase(device: string, role: string, expected: string) {
  sim('launch', '--terminate-running-process', device, bundleId);
  const deadline = Date.now() + 180000;
  while (!messages.length && Date.now() < deadline) await new Promise(r => setTimeout(r, 250));
  const result = messages.shift();
  if (result?.role !== role || result.result !== expected) throw new Error('Unexpected outcome: ' + JSON.stringify(result));
  console.log(role, expected, result.matchId ?? '');
  return result;
}
try {
  execFileSync('xcodebuild', ['-quiet', '-project', join(mobile, 'ios/App/App.xcodeproj'), '-scheme', 'App',
    '-destination', 'id=' + requester, '-derivedDataPath', join(dir, 'build'), 'build'], { stdio: 'inherit' });
  await cp(join(dir, 'build/Build/Products/Debug-iphonesimulator/App.app'), app, { recursive: true });
  execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleIdentifier ' + bundleId, join(app, 'Info.plist')]);
  await mkdir(join(app, 'public'), { recursive: true });
  await build({ root: join(mobile, 'e2e/simulator'), configFile: join(mobile, 'vite.config.ts'),
    build: { outDir: join(app, 'public'), emptyOutDir: true } });
  await install(requester, 'need');
  await install(helper, 'offer');
  // A new app container, no relay listener, and a simulator-only policy
  // blocking internet fetches exercise first-run preparation without a cache.
  const { volunteerId } = await phase(requester, 'need', 'saved offline');
  if (!volunteerId) throw new Error('Missing volunteer identity');
  relay = createRelayServer({ host:'127.0.0.1', port, persistDir:join(dir, 'relay'),
    mobileWake: gateway ? async ticket => { tickets.push(ticket); } : undefined,
    inboundReplicaTargetIds:[volunteerId], replicaRepairIntervalMs:250,
    relayDiscovery:{endpoints:[endpoint], reachability:'direct', supportedGroups:['public'],
      storage:{capacityBytes:1000000, availableBytes:800000}},
  });
  await relay.start();
  await phase(requester, 'need', 'published');
  sim('terminate', requester, bundleId);
  const {matchId: match, publicationId} = await phase(helper, 'offer', 'requested');
  if (gateway && push) {
    if (tickets.length !== 1) throw new Error('Expected one coalesced wake');
    const address = await openWakeTicket(gateway.privateKey, tickets[0], Date.now());
    if (address.provider !== 'apns' || address.token !== push.address.token) throw new Error('Wrong wake recipient');
    console.log('Verified and dropped one opaque wake while requester was terminated');
  }
  if (!match || (await phase(requester, 'need', 'connected')).matchId !== match ||
      (await phase(helper, 'offer', 'connected')).matchId !== match) throw new Error('The devices disagree about the connection.');
  if (!publicationId) throw new Error('Missing helper publication');
  const deadline = Date.now() + 20000;
  while (!relay.getReplicaReceipts(publicationId).some(receipt => receipt.responderRelayId === volunteerId &&
      (receipt.status === 'stored' || receipt.status === 'already-stored'))) {
    if (Date.now() >= deadline) throw new Error('Phone did not store the other device’s publication');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  console.log('Verified phone replica for the other device’s publication');
} finally {
  for (const device of [requester, helper]) {
    try { sim('uninstall', device, bundleId); } catch { /* Installation may have failed. */ }
  }
  receiver.close();
  await relay?.stop();
  await rm(dir, { recursive: true, force: true });
}

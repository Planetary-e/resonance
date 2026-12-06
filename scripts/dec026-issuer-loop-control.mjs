import { fork } from 'node:child_process';
import { createConnection, createServer } from 'node:net';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { publicVerif } from '@cloudflare/privacypass-ts';
import { createBlindAdmissionRequestV2, issueBlindAdmissionRequestV2 } from '@resonance/core';
import { IntegratedIssuanceQueue } from '../packages/eval/src/client-held-integrated-issuance.ts';

const now = () => performance.now();
async function probe(port) {
  const started = now();
  const socket = createConnection(port, '127.0.0.1');
  socket.setTimeout(20_000, () => socket.destroy(Error('probe timeout')));
  try {
    await once(socket, 'data');
    return now() - started;
  } finally { socket.destroy(); }
}

async function observe(port) {
  const results = [];
  let inFlight = 0, skipped = 0;
  const launch = () => {
    if (inFlight >= 8) { skipped++; return; }
    inFlight++;
    results.push(probe(port).then(ms => ({ ms }), () => ({ failed: true })).finally(() => inFlight--));
  };
  const stop = once(process, 'message');
  launch();
  const timer = setInterval(launch, 15);
  process.send('ready');
  await stop;
  clearInterval(timer);
  const completed = await Promise.all(results);
  const values = completed.filter(x => !x.failed).map(x => x.ms).sort((a,b) => a-b);
  process.send({ offered: results.length, skippedAtEightOutstanding: skipped, failed: completed.length - values.length,
    p95Ms: values[Math.ceil(values.length * .95) - 1], maxMs: values.at(-1), overTwoSeconds: values.filter(ms => ms > 2000).length });
  process.disconnect();
}

async function compare() {
  const scope = { issuer: 'dec025-integrated-configured', community: 'public', epoch: '2026-12' };
  const keys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS, { modulusLength: 2048,
    publicExponent: new Uint8Array([1,0,1]) });
  const issuer = new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS, scope.issuer, keys.privateKey, keys.publicKey);
  const issueOne = async () => {
    const blind = await createBlindAdmissionRequestV2(scope, keys.publicKey);
    return blind.finalize(await issueBlindAdmissionRequestV2(issuer, blind.request));
  };
  const results = [];
  for (const mode of ['batch', 'cooperative', 'cooperative', 'batch']) {
    const server = createServer(socket => { socket.on('error', () => {}); socket.end('x'); });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const child = fork(fileURLToPath(import.meta.url), ['probe', String(server.address().port)], { stdio: ['ignore','ignore','inherit','ipc'] });
    try {
      await once(child, 'message');
      const queue = new IntegratedIssuanceQueue();
      const started = now();
      const tokens = (await Promise.all(Array.from({ length: 4 }, () =>
        mode === 'batch' ? Promise.all(Array.from({ length: 8 }, issueOne)) : queue.issue(8, issueOne)))).flat();
      const elapsedMs = now() - started;
      const observed = once(child, 'message');
      child.send('end');
      const [service] = await observed;
      if (new Set(tokens).size !== 32 || service.offered < 1 || service.failed) throw Error('Incomplete token/socket control');
      results.push({ mode, tokens: tokens.length, elapsedMs, service });
    } finally { child.kill(); await new Promise(resolve => server.close(resolve)); }
  }
  console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
    boundary: 'independent host loopback TCP probes during four real eight-token wallets; signed request and finalize costs included', results }, null, 2));
}

if (process.argv[2] === 'probe') await observe(Number(process.argv[3]));
else await compare();

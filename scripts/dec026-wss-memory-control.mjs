// Existing TLS/WebSocket implementation only. This control does not create private sessions.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:https';
import { fileURLToPath } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';

const certDir = 'packages/relay/src/__tests__/fixtures/tls/';
const source = fileURLToPath(import.meta.url);
const maxFrame = 512 * 1024;
const sample = () => ({ rss: process.memoryUsage.rss(), peak: process.resourceUsage().maxRSS * 1024 });

async function runArm(count, active) {
  const cert = readFileSync(certDir + 'localhost.crt'), key = readFileSync(certDir + 'localhost.key');
  const ca = readFileSync(certDir + 'test-ca.crt');
  const server = createServer({ cert, key });
  const wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: maxFrame });
  const peers = [];
  wss.on('connection', socket => {
    peers.push(socket);
    socket.on('message', data => socket.send(data));
  });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  const baseline = sample();
  const clients = [];
  try {
    for (let i = 0; i < count; i++) {
      const client = new WebSocket('wss://127.0.0.1:' + server.address().port, { ca, perMessageDeflate: false, maxPayload: maxFrame });
      clients.push(client);
      await once(client, 'open');
    }
    assert.equal(peers.length, count);
    const open = sample();
    const waves = [];
    // Exercise every socket each wave, with at most "active" messages in flight.
    // The following wave reuses connections after their maximum-size transfer.
    for (const size of [8192, maxFrame, maxFrame]) {
      for (let first = 0; first < clients.length; first += active) {
        await Promise.all(clients.slice(first, first + active).map(async (socket, offset) => {
          const payload = Buffer.alloc(size, first + offset + 1);
          const echo = once(socket, 'message');
          socket.send(payload);
          const [received] = await echo;
          assert.ok(received.equals(payload));
        }));
      }
      waves.push({ bytesPerSocket: size, ...sample() });
    }
    return { count, active, baseline, open, waves };
  } finally {
    const closes = clients.map(socket => once(socket, 'close'));
    for (const socket of clients) socket.close();
    await Promise.all(closes);
    await new Promise(resolve => wss.close(resolve));
    await new Promise(resolve => server.close(resolve));
  }
}

if (process.argv[2] === '--arm') {
  const count = Number(process.argv[3]);
  assert.ok([0, 2, 4, 6, 8, 12, 16, 32, 64].includes(count));
  const active = Number(process.argv[4]);
  assert.ok(Number.isInteger(active) && active <= count && (count === 0 ? active === 0 : active > 0));
  console.log(JSON.stringify(await runArm(count, active)));
} else {
  const runs = [];
  const configurations = process.argv[2] === '--small-pool'
    ? [[0, 0], [2, 2], [4, 2], [4, 4], [6, 2], [6, 4], [8, 2], [8, 4], [8, 8], [12, 2], [16, 2]]
    : [[0, 0], [8, 8], [32, 8], [32, 32], [64, 2], [64, 8], [64, 64]];
  for (const [count, active] of [...configurations, ...configurations.slice().reverse()]) {
    const child = spawnSync(process.execPath, [source, '--arm', String(count), String(active)], { timeout: 45_000, encoding: 'utf8' });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, child.stderr);
    runs.push(JSON.parse(child.stdout));
  }
  const maxima = configurations.map(([count, active]) => {
    const same = runs.filter(arm => arm.count === count && arm.active === active);
    return { count, active,
      peakOpenOverBaselineRss: Math.max(...same.map(arm => arm.open.peak - arm.baseline.rss)),
      peakLoadedOverBaselineRss: Math.max(...same.map(arm => Math.max(...arm.waves.map(w => w.peak)) - arm.baseline.rss)) };
  });
  console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
    ws: JSON.parse(readFileSync('node_modules/ws/package.json')).version,
    sourceSha256: createHash('sha256').update(readFileSync(source)).digest('hex'),
    endpointPairsPerProcess: true, gcForced: false, privateSessionImplementation: false,
    maxFrameBytes: maxFrame, maxima, runs }, null, 2));
}

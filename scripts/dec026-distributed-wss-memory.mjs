// Existing WSS echo sockets only. Measure transient and retained connections with the same peers and bytes.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { fileURLToPath } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';

const script = fileURLToPath(import.meta.url);
const fixture = 'packages/relay/src/__tests__/fixtures/tls/';
const cap = 512 * 1024;
const memory = () => ({ rss: process.memoryUsage.rss(), peak: process.resourceUsage().maxRSS * 1024 });

async function endpoint(role) {
  const ca = readFileSync(fixture + 'test-ca.crt');
  const held = new Map();
  let received = 0, sent = 0;
  let server, wss;
  if (role !== 'desktop') {
    server = createServer({ cert: readFileSync(fixture + 'localhost.crt'), key: readFileSync(fixture + 'localhost.key') });
    wss = new WebSocketServer({ server, perMessageDeflate: false, maxPayload: cap });
    wss.on('connection', socket => socket.on('message', data => { received += data.length; socket.send(data); }));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  async function connect(port) {
    const socket = new WebSocket('wss://127.0.0.1:' + port, { ca, perMessageDeflate: false, maxPayload: cap });
    await once(socket, 'open');
    return socket;
  }
  async function close(socket) {
    const closed = once(socket, 'close');
    socket.close();
    await closed;
  }
  process.on('message', async ({ command, port, size }) => {
    try {
      if (command === 'open') {
        assert(!held.has(port));
        held.set(port, await connect(port));
      } else if (command === 'send') {
        const socket = held.get(port) ?? await connect(port);
        const body = Buffer.alloc(size, 37);
        const response = once(socket, 'message');
        socket.send(body);
        const [echo] = await response;
        assert(echo.equals(body));
        sent += size;
        if (!held.has(port)) await close(socket);
      } else if (command === 'drain') {
        await Promise.all([...held.values()].map(close));
        held.clear();
      } else if (command === 'stop') {
        assert.equal(held.size, 0);
        if (wss) await new Promise(resolve => wss.close(resolve));
        if (server) await new Promise(resolve => server.close(resolve));
      } else assert.equal(command, 'sample');
      process.send({ ...memory(), received, sent, open: held.size }, () => {
        if (command === 'stop') process.disconnect();
      });
    } catch (error) {
      process.send({ error: error.name + ': ' + error.message });
    }
  });
  process.send({ port: server?.address().port });
}

async function start(role, children) {
  const child = fork(script, ['--endpoint', role], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  children.push(child);
  async function next() {
    return await new Promise((resolve, reject) => {
      const cleanup = () => { child.off('message', message); child.off('exit', exit); child.off('error', error); };
      const message = value => { cleanup(); value.error ? reject(new Error(value.error)) : resolve(value); };
      const exit = code => { cleanup(); reject(new Error('Endpoint exited before response (' + code + ')')); };
      const error = e => { cleanup(); reject(e); };
      child.once('message', message); child.once('exit', exit); child.once('error', error);
    });
  }
  const { port } = await next();
  return { role, child, port, async call(command, fields = {}) {
    const result = next();
    child.send({ command, ...fields });
    return await result;
  } };
}

async function arm(mode, frontWidth, backWidth) {
  const children = [];
  let timer;
  try {
    const workers = await Promise.all(['desktop','desktop','desktop','desktop','entry','entry','entry',
      'destination','destination','destination','destination','destination'].map(role => start(role, children)));
    const links = [];
    function layer(sources, targets, width) {
      for (let offset = 0; offset < width; offset++)
        for (let i = 0; i < sources.length; i++)
          links.push({ endpoint: sources[i], port: targets[(i + offset) % targets.length].port });
    }
    layer(workers.slice(0,4),workers.slice(4,7),frontWidth);
    layer(workers.slice(4,7),workers.slice(7),backWidth);
    async function all(command) { return await Promise.all(workers.map(w => w.call(command))); }
    const groupBytes = () => workers.reduce((sum,w) => {
      const stat = readFileSync('/proc/' + w.child.pid + '/status', 'utf8');
      return sum + Number(/^VmRSS:\s+(\d+) kB$/m.exec(stat)[1]) * 1024;
    },0);
    // Warm both arms with identical transient TLS+application traffic on every pair.
    async function wave(size, command = 'send') {
      for (let i = 0; i < links.length; i += 2) {
        const batch = links.slice(i,i+2);
        // Keep one command at a time on each IPC endpoint, including layer boundaries.
        if (batch.length === 2 && batch[0].endpoint === batch[1].endpoint) {
          for (const link of batch) await link.endpoint.call(command,{ port:link.port,size });
        } else await Promise.all(batch.map(link => link.endpoint.call(command,{ port:link.port,size })));
      }
    }
    await wave(8192);
    const baseline = groupBytes();
    const before = await all('sample');
    let peak = baseline, samples = 0;
    const observe = () => { peak = Math.max(peak, groupBytes()); samples++; };
    timer = setInterval(observe,10);
    if (mode === 'retained') await wave(0, 'open');
    observe();
    const waves = [];
    for (const size of [8192, cap, cap]) {
      await wave(size);
      observe();
      const states = await all('sample');
      assert.equal(states.reduce((sum,r) => sum+r.open,0), mode === 'retained' ? links.length : 0);
      waves.push({ size, rss:groupBytes(), sumEndpointLifetimeHighWaters:states.reduce((sum,r) => sum+r.peak,0) });
    }
    const after = await all('sample');
    const flow = key => after.reduce((sum,r,i) => sum + r[key] - before[i][key],0);
    const expected = links.length * (8192 + 2*cap);
    assert.equal(flow('sent'),expected); assert.equal(flow('received'),expected);
    clearInterval(timer); timer = undefined;
    await all('drain');
    await all('stop');
    return { mode,frontWidth,backWidth,pairs:links.length,baseline,peak,peakAboveBaseline:peak-baseline,samples,waves,
      roundTripPayloadBytes:2*expected };
  } finally {
    clearInterval(timer);
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }));
  }
}

if (process.argv[2] === '--endpoint') await endpoint(process.argv[3]);
else {
  assert.equal(process.platform,'linux');
  const results = [];
  for (const width of [2,3])
    for (const mode of ['transient','retained','retained','transient'])
      results.push(await arm(mode,width,width));
  console.log(JSON.stringify({ node:process.version,ws:JSON.parse(readFileSync('node_modules/ws/package.json')).version,
    sourceSha256:createHash('sha256').update(readFileSync(script)).digest('hex'),
    endpointProcesses:{ desktops:4, entries:3, destinations:5 }, peakBoundary:'10ms sampled sum of live endpoint VmRSS; warmed with transient traffic',
    activeExchanges:2,privateSessionImplementation:false,results },null,2));
}

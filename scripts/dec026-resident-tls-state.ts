/** Standalone warm TLS/socket resident-state sensitivity. No product routing or packet work. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, fstatSync } from 'node:fs';
import { createServer } from 'node:https';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';

const SLACK = 99_315_712;
const POINTS = [1, 8, 16, 32, 64];
const sourcePath = 'scripts/dec026-resident-tls-state.ts';
const fixturePath = 'packages/relay/src/__tests__/fixtures/tls/';
const creds = { cert: readFileSync(fixturePath+'localhost.crt'), key: readFileSync(fixturePath+'localhost.key') };
const ca = readFileSync(fixturePath+'test-ca.crt');

async function child() {
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
  const gc = (globalThis as any).gc as (() => void) | undefined;
  assert(gc, 'Use --expose-gc for the explicitly GC-assisted steady samples');
  const fdPath = existsSync('/proc/self/fd') ? '/proc/self/fd' : '/dev/fd';
  const fd = () => {
    const entries = readdirSync(fdPath).filter(name => /^\d+$/.test(name));
    let sockets = 0, nonSockets = 0, vanishedDuringScan = 0;
    for (const name of entries) {
      try { if(fstatSync(Number(name)).isSocket()) sockets++; else nonSockets++; }
      catch { vanishedDuringScan++; }
    }
    return { total: entries.length, sockets, nonSockets, vanishedDuringScan };
  };
  const quietGC = async () => { gc(); await new Promise<void>(resolve => setImmediate(resolve)); gc(); };
  let phase = 'cold', peakRss = 0, samples = 0, maxSampleGapMs = 0, lastSample = performance.now();
  const phasePeaks: Record<string, number> = {};
  const observe = () => {
    const at = performance.now(); maxSampleGapMs = Math.max(maxSampleGapMs, at-lastSample); lastSample = at;
    const rss = process.memoryUsage().rss; peakRss = Math.max(peakRss,rss); phasePeaks[phase] = Math.max(phasePeaks[phase]??0,rss); samples++;
  };
  const sample = (label: string, logicalScopes: number) => {
    observe(); const memory = process.memoryUsage();
    return { label, logicalScopes, tcpConnections: 2*logicalScopes, retainedSocketEnds: 4*logicalScopes,
      memory, fdCount: fd(), cumulativeResourceMaxRSSKiB: process.resourceUsage().maxRSS };
  };
  const cold = sample('cold-before-listeners',0);
  const servers = [createServer(creds),createServer(creds)];
  const wss = servers.map(server => new WebSocketServer({ server, perMessageDeflate:false, maxPayload:8192 }));
  const peers = new Set<WebSocket>(), clients = new Set<WebSocket>();
  const openSockets = new Set<WebSocket>();
  const rows: unknown[] = [];
  let createdConnections = 0, closedSocketEnds = 0, watchdogFired = false;
  const closeCodes: Record<string, number> = {};
  const timer = setInterval(observe,10);
  const watchdog = setTimeout(() => { watchdogFired = true; for(const socket of openSockets) socket.terminate(); },30000);
  const urls: string[] = [];
  const payload = Buffer.alloc(64,17);
  const track = (socket: WebSocket, set: Set<WebSocket>) => {
    set.add(socket); openSockets.add(socket);
    socket.on('error',()=>{});
    const closed = new Promise<void>(resolve => socket.once('close',code=>{
      closeCodes[code] = (closeCodes[code]??0)+1;
      set.delete(socket); openSockets.delete(socket); closedSocketEnds++; resolve();
    }));
    return closed;
  };
  type Leg = { client: WebSocket; peer: WebSocket; closed: Promise<void> };
  const scopes: Leg[][] = [];
  const createScope = async () => {
    const legs: Leg[] = [];
    for(let i=0;i<2;i++) {
      const accepted = once(wss[i],'connection',{signal:AbortSignal.timeout(5000)});
      const client = new WebSocket(urls[i],{ca,agent:false,rejectUnauthorized:true,perMessageDeflate:false,followRedirects:false,
        handshakeTimeout:5000,maxPayload:8192});
      const clientClosed = track(client,clients);
      const [[peer]] = await Promise.all([accepted,once(client,'open',{signal:AbortSignal.timeout(5000)})]);
      const remote = peer as WebSocket;
      const peerClosed = track(remote,peers);
      assert.equal((client as any)._socket.isSessionReused(),false);
      assert.equal((client as any)._socket.authorized,true);
      const received = once(remote,'message'); client.send(payload);
      const [bytes,binary] = await received; assert.equal(binary,true); assert(Buffer.from(bytes).equals(payload));
      const echoed = once(client,'message'); remote.send(bytes,{binary:true});
      const [echo,echoBinary] = await echoed; assert.equal(echoBinary,true); assert(Buffer.from(echo).equals(payload));
      legs.push({client,peer:remote,closed:Promise.all([clientClosed,peerClosed]).then(()=>{})});
      createdConnections++;
    }
    return legs;
  };
  const retire = async (rows: Leg[][]) => {
    const legs = rows.flat();
    for(const leg of legs) leg.client.close(1000);
    await Promise.race([Promise.all(legs.map(leg=>leg.closed)),new Promise<never>((_,reject)=>{
      const t=setTimeout(()=>reject(new Error('Natural WebSocket/TCP close timed out')),5000);t.unref();
    })]);
    assert.equal(openSockets.size,0);
  };
  try {
    for(const server of servers) {
      await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
      urls.push(`wss://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    }
    phase='one-scope-warmup'; const warm = [await createScope()]; await retire(warm); warm.length=0;
    await quietGC();
    const baseline = sample('warm-baseline-after-one-scope-close-and-GC',0);
    const baselineFD = baseline.fdCount;
    for(const point of POINTS) {
      phase='allocate-'+point;
      while(scopes.length<point) scopes.push(await createScope());
      const beforeGC = sample('open-before-GC',point);
      await quietGC();
      const steady = sample('open-after-GC',point);
      assert.equal(clients.size,2*point); assert.equal(peers.size,2*point);
      assert.equal(openSockets.size,4*point);
      assert.equal(steady.fdCount.sockets-baselineFD.sockets,4*point,'independent OS socket descriptors match two legs and both ends');
      rows.push({point,beforeGC,steady,rssDeltaFromWarmBaseline:steady.memory.rss-baseline.memory.rss,
        heapUsedDelta:steady.memory.heapUsed-baseline.memory.heapUsed,externalDelta:steady.memory.external-baseline.memory.external,
        fdDelta:steady.fdCount.total-baselineFD.total,socketFDDelta:steady.fdCount.sockets-baselineFD.sockets,nonSocketFDDelta:steady.fdCount.nonSockets-baselineFD.nonSockets,conditionalSlackBytes:SLACK,
        deltaMinusConditionalSlackBytes:steady.memory.rss-baseline.memory.rss-SLACK});
    }
    phase='natural-close-retaining-js-references';
    await retire(scopes); const afterCloseWithReferences = sample('all-network-ends-closed-references-retained',0);
    assert.equal(afterCloseWithReferences.fdCount.sockets,baselineFD.sockets);
    scopes.length=0; phase='drop-references-and-GC'; await quietGC();
    const afterDropGC = sample('all-network-ends-closed-after-dropping-references-and-GC',0);
    assert.equal(afterDropGC.fdCount.sockets,baselineFD.sockets);
    assert.equal(clients.size,0); assert.equal(peers.size,0);
    for(const listener of wss) await new Promise<void>(resolve=>listener.close(()=>resolve()));
    for(const server of servers) await new Promise<void>(resolve=>server.close(()=>resolve()));
    phase='listeners-closed'; await quietGC(); const final = sample('listeners-and-sockets-closed',0);
    assert.equal(final.fdCount.sockets,baselineFD.sockets-2);
    assert.equal(createdConnections,2+2*POINTS.at(-1)!);
    assert.equal(closedSocketEnds,2*createdConnections);
    assert.equal(watchdogFired,false);
    assert.deepEqual(closeCodes,{'1000':closedSocketEnds});
    return {platform:process.platform,arch:process.arch,node:process.version,openssl:process.versions.openssl,
      fdBoundary:fdPath+' enumeration + fstat socket classification. Total FD drift is retained separately; listing can include a vanished transient directory FD.',
      cold,baseline,rows,afterCloseWithReferences,afterDropGC,final,createdConnections,closedSocketEnds,
      liveSocketEnds:openSockets.size,remainingLogicalScopes:scopes.length,watchdogFired,closeCodes,
      sampledPeakRss:peakRss,samples,maxSampleGapMs,phasePeaks,
      peakMinusWarmBaseline:peakRss-baseline.memory.rss};
  } finally {
    clearInterval(timer); clearTimeout(watchdog);
    for(const socket of openSockets) socket.terminate();
    for(const listener of wss) listener.close();
    for(const server of servers) server.close();
  }
}

if(process.argv.includes('--child')) {
  console.log(JSON.stringify(await child()));
} else {
  const replicates = [];
  for(let i=0;i<3;i++) {
    const result = spawnSync(process.execPath,['--expose-gc','--import','tsx',fileURLToPath(import.meta.url),'--child'],
      {cwd:process.cwd(),env:{...process.env,NODE_OPTIONS:''},encoding:'utf8',timeout:45000,maxBuffer:2*1024*1024});
    assert.equal(result.error,undefined);
    assert.equal(result.status,0,result.stderr);
    replicates.push({replicate:i+1,...JSON.parse(result.stdout)});
  }
  const source = [sourcePath,'package-lock.json','docs/handover/2026-12-06/dec026-publication-vector-six-65dbe0b/README.md']
    .map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
  console.log(JSON.stringify({kind:'isolated-warm-resident-two-leg-WSS-sensitivity',qualified:false,productChanges:0,
    logicalScopes:POINTS,cleanSequentialChildReplicates:3,conditionalPriorSlackBytes:SLACK,
    boundary:'Both ends of two independent verified fresh TLS/WSS connections per logical scope in one host process, two reused HTTPS listeners,64B echo warmup only. No private routing, application state, admission, bytes-per-operation or packet work.',
    biases:['Warm baseline retains allocator/TLS caches from one closed scope; incremental RSS is path-dependent, not marginal allocation proof.',
      'Open points are cumulative and sampled with/without explicit GC; peak timer can miss transient work. Closing FDs does not require RSS to fall.',
      'One process reuses listeners/certificates/CA/module heaps; actual distributed processes, distinct identities, Linux/JITless profile, buffers, churn and useful-work RSS differ.',
      'The prior99315712B is conditional replication slack from another run, not available memory attestation. No linear extrapolation, hard peak bound or full workload pass.'],
    replicates,source},null,2));
}

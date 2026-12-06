/** Measure idle control traffic in the same encrypted TCP boundary as the two-leg reference. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket, { WebSocketServer } from 'ws';
import { createRelayTestEndpoints } from '../packages/relay/src/__tests__/fixtures/relay-test-endpoint.js';

const dir = 'packages/relay/src/__tests__/fixtures/tls/';
const tls = { key: readFileSync(dir+'localhost.key'), cert: readFileSync(dir+'localhost.crt') };
const ca = readFileSync(dir+'test-ca.crt');
const endpoints = await createRelayTestEndpoints(2);
const servers = endpoints.map(() => createServer(tls));
const listeners = servers.map(server => new WebSocketServer({ server, perMessageDeflate: false }));
const clients: WebSocket[] = [], peers: WebSocket[] = [];
const signal = AbortSignal.timeout(15_000);
const snapshot = () => endpoints.map(endpoint => {
  const {clientToServerBytes,serverToClientBytes} = endpoint.traffic();
  return { clientToServerBytes, serverToClientBytes };
});
type Sample = ReturnType<typeof snapshot>;
const delta = (a: Sample, b: Sample) => b.map((v,i) => ({
  up: v.clientToServerBytes-a[i].clientToServerBytes, down: v.serverToClientBytes-a[i].serverToClientBytes }));
async function pulse() {
  await Promise.all(clients.map(async ws => {
    const reply = once(ws,'pong',{signal});
    ws.ping(Buffer.alloc(0));
    const [payload] = await reply;
    assert.equal(payload.length,0);
  }));
}
try {
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
  for (const [i,server] of servers.entries()) {
    const ready = once(server,'listening',{signal});
    server.listen(0,'127.0.0.1');
    await ready;
    endpoints[i].forwardTo((server.address() as AddressInfo).port);
    const accepted = once(listeners[i],'connection',{signal});
    const client = new WebSocket('wss://127.0.0.1:'+endpoints[i].port,{ca, rejectUnauthorized:true,agent:false,perMessageDeflate:false});
    clients.push(client);
    const [[peer]] = await Promise.all([accepted,once(client,'open',{signal})]);
    peers.push(peer as WebSocket);
  }
  await pulse(); // Flush handshake tickets and validate every measured path.
  const baseline = snapshot();
  await delay(500);
  const idle = delta(baseline,snapshot());
  assert(idle.every(v => v.up===0 && v.down===0));
  const rows = [];
  for (let i=0;i<8;i++) {
    const before = snapshot();
    await pulse();
    const hops = delta(before,snapshot());
    assert(hops.every(v => v.up>0 && v.down>0));
    rows.push({hops,bytes:hops.reduce((n,h)=>n+h.up+h.down,0)});
  }
  const drain = Promise.all([...peers,...clients].map(ws => once(ws,'close',{signal})));
  for (const client of clients) client.close();
  await drain;
  console.log(JSON.stringify({ kind:'two-independent-wss-leg-control-frames',qualified:false,
    setupIncludingFirstPing:baseline,idleObservationMs:500,idle,rounds:rows,
    maxBytesPerTwoLegHeartbeat:Math.max(...rows.map(r=>r.bytes)),throughWebSocketClose:snapshot(),
    boundary:'TCP payload as observed by independent loopback proxies. Empty client ping and automatic pong per TLS leg. No routing, packet headers, OS keepalive, NAT, cover traffic or mailbox reads.'},null,2));
} finally {
  for (const ws of [...peers,...clients]) if (ws.readyState!==WebSocket.CLOSED) ws.terminate();
  await Promise.all(endpoints.map(e=>e.close()));
  await Promise.all(listeners.map(s=>new Promise<void>(resolve=>s.close(()=>resolve()))));
  await Promise.all(servers.map(s=>new Promise<void>(resolve=>s.close(()=>resolve()))));
}

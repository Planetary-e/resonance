/** Ordinary WSS links for the bounded 5-destination, 3-entry, 16-desktop feed comparison. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';
import { assertClosedStream, closedStreamProxy } from './dec026-closed-stream-proxy.js';

const dir = 'packages/relay/src/__tests__/fixtures/tls/';
async function listen() {
  const server = createServer({cert:readFileSync(dir+'localhost.crt'),key:readFileSync(dir+'localhost.key')});
  const wss = new WebSocketServer({server,perMessageDeflate:false});
  const ready = once(server,'listening');
  server.listen(0,'127.0.0.1');
  await ready;
  return {server,wss,port:(server.address() as AddressInfo).port};
}
async function connect(target: Awaited<ReturnType<typeof listen>>) {
  const proxy = await closedStreamProxy(target.port);
  const accepted = once(target.wss,'connection',{signal:AbortSignal.timeout(10_000)});
  const client = new WebSocket('wss://127.0.0.1:'+proxy.port,{ca:readFileSync(dir+'test-ca.crt'),agent:false,
    rejectUnauthorized:true,perMessageDeflate:false});
  const [[server]] = await Promise.all([accepted,once(client,'open',{signal:AbortSignal.timeout(10_000)})]);
  return {client,server:server as WebSocket,proxy};
}
type Link = Awaited<ReturnType<typeof connect>>;

export async function openGeometryFeed(width:number, receive:(desktop:number,bytes:Buffer)=>void) {
  const servers = await Promise.all(Array.from({length:8},listen));
  const links: Link[] = [], upstream: Link[][] = [], downstream: Link[][] = [[],[],[]];
  const visited = Array<number>(16).fill(0);
  const delivered = Array.from({length:16},()=>[] as Buffer[]);
  let failure: unknown;
  const guard = (body:()=>void) => { try { body(); } catch(error) { failure ??= error; } };
  async function close() {
    try {
      const closed = Promise.all(links.flatMap(link=>[link.client,link.server].map(socket=>
        once(socket,'close',{signal:AbortSignal.timeout(10_000)}))));
      for (const link of links) link.client.close(1000);
      assert((await closed).every(([code])=>code===1000));
      const rows = await Promise.all(links.map(link=>link.proxy.finished()));
      rows.forEach(assertClosedStream);
      return {connections:rows.length,encryptedTcpBytes:rows.reduce((n,r)=>n+r.frontend.apiRead+r.backend.apiRead,0)};
    } finally {
      for (const {client,server} of links) {client.terminate();server.terminate();}
      await Promise.all(links.map(link=>link.proxy.close()));
      await Promise.all(servers.map(({wss})=>new Promise<void>(r=>wss.close(()=>r()))));
      await Promise.all(servers.map(({server})=>new Promise<void>(r=>server.close(()=>r()))));
    }
  }
  try {
    for(let entry=0;entry<3;entry++) {
      const queues = Array.from({length:5},()=>[] as Buffer[]);
      const hops: Link[] = [];
      for(let front=0;front<5;front++) {
        const link=await connect(servers[front]); links.push(link); hops.push(link);
        link.client.on('message',(data,binary)=>guard(()=>{
          const frame=Buffer.from(data as Buffer);
          assert(binary && frame.length===64*width);
          queues[front].push(frame);
          while(queues.every(q=>q.length)) {
            const batch=Buffer.concat(queues.map(q=>q.shift()!));
            for(const desktop of downstream[entry]) desktop.server.send(batch);
          }
        }));
      }
      upstream.push(hops);
    }
    for(let id=0;id<16;id++) {
      const entry=id%3, link=await connect(servers[5+entry]); links.push(link); downstream[entry].push(link);
      link.client.on('message',(data,binary)=>guard(()=>{
        const frame=Buffer.from(data as Buffer);
        assert(binary && frame.length===5*64*width);
        visited[id]++; delivered[id].push(frame);
        receive(id,frame);
      }));
    }
    return {
      publish(frames:Buffer[]) {
        assert(frames.length===5 && frames.every(frame=>frame.length===64*width));
        for(const entry of upstream) entry.forEach((hop,front)=>hop.server.send(frames[front]));
      },
      verify(ticks:number) {
        if(failure) throw failure;
        assert(visited.every(v=>v===ticks),'all clients received every scheduled batch');
        for(const frames of delivered) frames.forEach((frame,i)=>assert(frame.equals(delivered[0][i]),'identical ingress contents across all clients'));
      },
      bytes:()=>links.reduce((n,l)=>n+l.proxy.transferred(),0),
      closed:close,
    };
  } catch(error) {await close();throw error;}
}

/** Ordinary WSS links for the bounded 5-destination, 3-entry, 16-desktop feed comparison. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import WebSocket, { WebSocketServer } from 'ws';
import { compactFeedReader } from './dec026-two-origin-compact-feed.js';
import type { LiveCustody } from './dec026-two-origin-live-custody.js';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';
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

export interface PartialFeed {
  pairedCustody?:import('./dec026-selector-paired-feed.js').PairedFeedCustody;
  available:(front:number)=>boolean;
  mark?:(desktop:number,round:number,present:readonly boolean[])=>void;
  periodicCompact?:boolean;
  publicReanchor?:boolean;
  // Diagnostic transport fault, independent of signed record contents.
  observe?:(event:'sent'|'received'|'cutoff',entry:number,front:number,round:number,wire?:Buffer)=>void;
  delayMs?:(entry:number,front:number,round:number)=>number;
}

// Full public anchors recur even if an earlier anchor was missed. A verified current
// record authorizes this round only. Unseen history remains the caller's obligation.
function partialReader(front:number, size:number, decode:(f:number,t:number,b:Buffer)=>Buffer) {
  let header:Buffer|undefined;
  return (round:number,wire:Buffer):Buffer|undefined=>{
    if(wire.every(byte=>byte===0))return;
    if(wire.length!==size && !header)return;
    const prefix=Buffer.from(header??Buffer.alloc(16));
    prefix.writeUInt32BE(round,8);
    const record=wire.length===size?wire:Buffer.concat([prefix,wire]);
    try {decode(front,round,record);} catch {return;}
    header=Buffer.from(record.subarray(0,16));
    return record;
  };
}

export async function openGeometryFeed(width:number, receive:(desktop:number,bytes:Buffer)=>void, preserveOrigin=false, custody?:LiveCustody, compact=false, partial?:PartialFeed) {
  const codec=custody?.codec ?? (preserveOrigin?fixtureOriginBatches(width):undefined);
  const paired=partial?.pairedCustody;
  const awaiting=Array.from({length:5},()=>[] as {sequence:number;record:Buffer}[]);
  let reverseBaseline=0;
  const reverse=()=>upstream.reduce((sum,entry)=>sum+entry.reduce((n,hop)=>n+hop.proxy.clientToServerBytes(),0),0);
  const recordSize=codec?.recordSize??64*width;
  const payloadSize=codec?recordSize-16-64:64*width;
  assert(!compact || (codec && custody));
  assert(!partial || (codec && custody));
  const begins:((round:number)=>void)[]=[];
  const timers=new Set<ReturnType<typeof setTimeout>>();
  let expiredCustodyRows=0;
  const lastSent=Array<number>(5).fill(0);
  const shortened=(round:number)=>partial ? Boolean(partial.periodicCompact && (round-1)%32!==0) : compact && round>1;
  let published=0;
  let beforeTick=0;
  const tickBytes:number[]=[];
  const servers = await Promise.all(Array.from({length:8},listen));
  const links: Link[] = [], upstream: Link[][] = [], downstream: Link[][] = [[],[],[]];
  const visited = Array<number>(16).fill(0);
  const delivered = Array.from({length:16},()=>[] as Buffer[]);
  let failure: unknown;
  const traffic=()=>links.reduce((n,l)=>n+l.proxy.transferred(),0);
  function closeTick() {
    if(!custody || !published || tickBytes.length===published)return;
    assert(visited.every(n=>n===published) && (partial || custody.stats().verified.every(n=>n===published)),'tick still in flight');
    tickBytes.push(traffic()-beforeTick);
  }
  const guard = (body:()=>void) => { try { body(); } catch(error) { failure ??= error; } };
  async function close() {
    for(const timer of timers) clearTimeout(timer);
    try {
      const closed = Promise.all(links.flatMap(link=>[link.client,link.server].map(socket=>
        once(socket,'close',{signal:AbortSignal.timeout(10_000)}))));
      for (const link of links) link.client.close(1000);
      assert((await closed).every(([code])=>code===1000));
      const rows = await Promise.all(links.map(link=>link.proxy.finished()));
      rows.forEach(assertClosedStream);
      return {connections:rows.length,encryptedTcpBytes:rows.reduce((n,r)=>n+r.frontend.apiRead+r.backend.apiRead,0)};
    } finally {
      paired?.close();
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
      let served=0;
      let openRound=0;
      const announced:(Buffer|undefined)[]=Array(5);
      let sendAnchor=false;
      const slots:(Buffer|undefined)[]=Array(5);
      if(partial)begins.push(round=>{
        assert.equal(openRound,0);
        openRound=round;slots.fill(undefined);sendAnchor=round===1;
        const timer=setTimeout(()=>guard(()=>{
          timers.delete(timer);
          const small=partial.publicReanchor ? !sendAnchor : shortened(round);
          const unit=recordSize-(small?16:0);
          const batch=Buffer.concat(slots.map(row=>row ? row.subarray(recordSize-unit) : Buffer.alloc(unit)));
          if(partial.observe)slots.forEach((row,f)=>partial.observe!('cutoff',entry,f,round,row));
          openRound=0;
          for(const desktop of downstream[entry])desktop.server.send(batch);
          if(paired && round%2===0)hops.forEach((hop,f)=>{
            if(entry===f%3)hop.client.send(paired.seal(f,round));
          });
        }),150);
        timers.add(timer);
      });
      for(let front=0;front<5;front++) {
        const link=await connect(servers[front]); links.push(link); hops.push(link);
        let receivedSequence=0;
        const readCompact=compact && codec?compactFeedReader(front,0,recordSize,codec.decode):undefined;
        const readPartial=partial && codec?partialReader(front,recordSize,codec.decode):undefined;
        if(custody && entry===front%3)link.server.on('message',(data,binary)=>guard(()=>{
          assert(binary);
          const signature=Buffer.from(data as Buffer), queue=awaiting[front];
          if(paired){paired.accept(front,signature);return;}
          const index=partial?queue.findIndex(p=>custody.check(front,p.record,signature)):0;
          if(partial && index<0)return; // Late, repeated or unauthentic receipt cannot release a binding.
          const [pending]=queue.splice(index,1);
          assert(pending,'unexpected custody acknowledgment');
          custody.acknowledged(front,pending.sequence,pending.record,signature,!!partial);
        }));
        link.client.on('message',(data,binary)=>guard(()=>{
          const wire=Buffer.from(data as Buffer);
          if(readPartial) {
            assert(binary);
            partial?.observe?.('received',entry,front,openRound,wire);
            if(!openRound || slots[front])return;
            const row=readPartial(openRound,wire);
            if(!row)return;
            slots[front]=row;
            if(partial?.publicReanchor && !announced[front]?.equals(row.subarray(0,8))) {
              announced[front]=Buffer.from(row.subarray(0,8));sendAnchor=true;
            }
            if(entry===front%3){
              if(paired)paired.persist(front,openRound,row);
              else if(custody)link.client.send(custody.persist(front,openRound,row,true));
            }
            return;
          }
          const frame=readCompact?readCompact(wire):wire;
          assert(binary && frame.length===recordSize);
          codec?.decode(front,++receivedSequence,frame);
          if(custody && entry===front%3) {
            const receipt=custody.persist(front,receivedSequence,frame);
            link.client.send(receipt);
          }
          queues[front].push(frame);
          while(queues.every(q=>q.length)) {
            const round=++served;
            const batch=Buffer.concat(queues.map(q=>{
              const record=q.shift()!;
              return compact && round>1 ? record.subarray(16) : record;
            }));
            for(const desktop of downstream[entry]) desktop.server.send(batch);
          }
        }));
      }
      upstream.push(hops);
    }
    for(let id=0;id<16;id++) {
      const entry=id%3, link=await connect(servers[5+entry]); links.push(link); downstream[entry].push(link);
      const readers=compact&&codec?Array.from({length:5},(_,f)=>compactFeedReader(f,0,recordSize,codec.decode)):undefined;
      const partialReaders=partial && codec?Array.from({length:5},(_,f)=>partialReader(f,recordSize,codec.decode)):undefined;
      link.client.on('message',(data,binary)=>guard(()=>{
        const raw=Buffer.from(data as Buffer), unit=partial?.publicReanchor?raw.length/5:shortened(visited[id]+1)?recordSize-16:recordSize;
        assert(unit===recordSize || unit===recordSize-16);
        assert(binary && raw.length===5*unit);
        if(partialReaders && codec) {
          const round=++visited[id];
          const rows=partialReaders.map((read,f)=>read(round,raw.subarray(f*unit,(f+1)*unit)));
          delivered[id].push(raw);
          partial?.mark?.(id,round,rows.map(Boolean));
          receive(id,Buffer.concat(rows.map((row,f)=>row?codec.decode(f,round,row):Buffer.alloc(payloadSize))));
          return;
        }
        const frame=readers?Buffer.concat(readers.map((read,f)=>read(raw.subarray(f*unit,(f+1)*unit)))):raw;
        visited[id]++; delivered[id].push(frame);
        const payload=codec?Buffer.concat(Array.from({length:5},(_,front)=>
          codec.decode(front,visited[id],frame.subarray(front*recordSize,(front+1)*recordSize)))):frame;
        receive(id,payload);
      }));
    }
    reverseBaseline=reverse();
    return {
      tickBytes:()=>{closeTick();return [...tickBytes];},
      receiptStreamBytes:()=>reverse()-reverseBaseline,
      custodyLosses:()=>({expiredCustodyRows,outstandingByOrigin:awaiting.map(q=>q.length)}),
      publish(frames:Buffer[]) {
        assert(frames.length===5 && frames.every(frame=>frame.length===payloadSize));
        closeTick();beforeTick=traffic();published++;
        const records=frames.map((data,front)=>partial && !partial.available(front)?undefined:codec?codec.encode(front,published,data):data);
        paired?.publish(published,records);
        for(const begin of begins)begin(published);
        if(custody && !paired)records.forEach((record,front)=>{
          if(partial)while(awaiting[front].length && awaiting[front][0].sequence<=published-4) {
            awaiting[front].shift();expiredCustodyRows++;
          }
          if(!record)return;

          assert(awaiting[front].length<4,'bounded outstanding custody ticks');
          awaiting[front].push({record,sequence:published});
        });
        upstream.forEach((entry,index)=>entry.forEach((hop,front)=>{
          const row=records[front];
          if(!row)return;
          const small=partial?.publicReanchor ? (published-1)%4!==0 && lastSent[front]===published-1 : shortened(published);
          const wire=small?row.subarray(16):row;
          const ms=partial?.delayMs?.(index,front,published)??0;
          const round=published;
          const send=()=>{partial?.observe?.('sent',index,front,round,wire);hop.server.send(wire);};
          if(!ms){send();return;}
          const timer=setTimeout(()=>{timers.delete(timer);send();},ms);
          timers.add(timer);
        }));
        records.forEach((row,f)=>{if(row)lastSent[f]=published;});
      },
      verify(ticks:number) {
        if(failure) throw failure;
        assert(visited.every(v=>v===ticks),'all clients received every scheduled batch');
        for(const [id,frames] of delivered.entries())frames.forEach((frame,i)=>
          assert(frame.equals(delivered[partial?id%3:0][i]),'identical contents for clients on the same public ingress'));
      },
      bytes:()=>links.reduce((n,l)=>n+l.proxy.transferred(),0),
      closed:close,
    };
  } catch(error) {await close();throw error;}
}

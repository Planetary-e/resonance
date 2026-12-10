/** Fixture-only common public interval transfer. Original verified WSS/strict proxy path, no protected selector. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { performance } from 'node:perf_hooks';
import type { AddressInfo } from 'node:net';
import WebSocket,{WebSocketServer} from 'ws';
import { closedStreamProxy,assertClosedStream,type ClosedStream } from './dec026-closed-stream-proxy.js';
const tlsRoot='packages/relay/src/__tests__/fixtures/tls/';
const ca=readFileSync(tlsRoot+'test-ca.crt');
export async function openSharedPageEndpoint(rows:readonly Buffer[],baseSequence=0){
 assert(Number.isSafeInteger(baseSequence)&&baseSequence>=0);
 assert(rows.length>0&&rows.length<=719&&rows.every(r=>r.length>0&&r.length<=65536));
 const https=createServer({cert:readFileSync(tlsRoot+'localhost.crt'),key:readFileSync(tlsRoot+'localhost.key')});
 const wss=new WebSocketServer({server:https,perMessageDeflate:false,maxPayload:4096});
 const peers=new Set<WebSocket>();let requests=0,sendFailures=0;
 wss.on('connection',ws=>{
  peers.add(ws);ws.once('close',()=>peers.delete(ws));let used=false;
  ws.on('error',()=>{sendFailures++;});
  ws.on('message',(data,binary)=>{
   if(used||binary){ws.close(1008,'invalid-public-range');return;}used=true;
   let q:{after:number;through:number};try{
    q=JSON.parse(data.toString('utf8'));assert(Object.keys(q).sort().join()===['after','through'].sort().join());
    assert(Number.isSafeInteger(q.after)&&Number.isSafeInteger(q.through)&&q.after>=baseSequence&&q.after<q.through&&q.through<=baseSequence+rows.length);
   }catch{ws.close(1008,'invalid-public-range');return;}
   requests++;
   void(async()=>{for(const row of rows.slice(q.after-baseSequence,q.through-baseSequence)){
    assert(ws.readyState===WebSocket.OPEN);await new Promise<void>((resolve,reject)=>ws.send(row,{binary:true},e=>e?reject(e):resolve()));
   }})().catch(()=>{sendFailures++;if(ws.readyState===WebSocket.OPEN)ws.close(1011,'public-page-send-failed');});
  });
 });
 await new Promise<void>(resolve=>https.listen(0,'127.0.0.1',resolve));
 return{port:(https.address() as AddressInfo).port,stats:()=>({requests,sendFailures}),
  async close(){for(const peer of peers)peer.terminate();await new Promise<void>(r=>wss.close(()=>r()));await new Promise<void>(r=>https.close(()=>r()));}};
}
export async function transferSharedPages(input:{port:number;after:number;through:number;expected:readonly Buffer[];
 verify(bytes:Buffer,sequence:number):void;onVerified?(bytes:Buffer,sequence:number):void}){
 assert(input.expected.length===input.through-input.after&&input.expected.length>0);
 const proxy=await closedStreamProxy(input.port),began=performance.now();
 const client=new WebSocket('wss://127.0.0.1:'+proxy.port,{ca,agent:false,rejectUnauthorized:true,perMessageDeflate:false,
  handshakeTimeout:10000,maxPayload:input.expected[0].length});
 let accepted=0,received=0,acceptedBodyBytes=0,receivedBodyBytes=0,failure:string|null=null,closeCategory='unknown',freshVerifiedTLS=false,stream:ClosedStream|null=null;
 client.on('error',()=>{failure??='socket-error';});
 const closed=once(client,'close',{signal:AbortSignal.timeout(60000)});void closed.catch(()=>{});
 client.on('message',(raw,binary)=>{
  const bytes=Buffer.from(raw as Buffer);received++;receivedBodyBytes+=bytes.length;if(failure)return;
  try{
   assert(binary&&accepted<input.expected.length&&bytes.equals(input.expected[accepted]),'exact requested common page occurrence');
   input.verify(bytes,input.after+accepted+1);input.onVerified?.(bytes,input.after+accepted+1);
   accepted++;acceptedBodyBytes+=bytes.length;if(accepted===input.expected.length)client.close(1000);
  }catch{failure='signature-or-range-or-bytes';client.close(1008,'invalid-public-page');}
 });
 const query=JSON.stringify({after:input.after,through:input.through});
 try{
  await once(client,'open',{signal:AbortSignal.timeout(10000)});
  freshVerifiedTLS=!!(client as any)._socket.authorized&&!(client as any)._socket.isSessionReused();assert(freshVerifiedTLS);
  client.send(query);const [code]=await closed;closeCategory=code===1000?'normal':code===1008?'invalid-public-range':'other';
  if(accepted!==input.expected.length||closeCategory!=='normal')failure??='incomplete-public-interval';
 }catch{failure??='bounded-transfer-failed';}
 try{stream=await proxy.finished();}catch{failure??='natural-teardown-missing';}
 let naturalClosePass=false;if(stream){try{assertClosedStream(stream);naturalClosePass=true;}catch{}}
 const elapsedMs=performance.now()-began,observedBeforeCleanupBytes=proxy.transferred();
 client.terminate();await proxy.close();
 return{complete:failure===null&&accepted===input.expected.length,after:input.after,through:input.through,lastVerifiedSequence:input.after+accepted,
  acceptedPages:accepted,receivedPages:received,acceptedBodyBytes,receivedBodyBytes,publicRequestBytes:Buffer.byteLength(query),
  freshVerifiedTLS,closeCategory,naturalClosePass,failure,elapsedMs,stream,
  encryptedTcpUpBytes:stream?.frontend.apiRead??null,encryptedTcpDownBytes:stream?.backend.apiRead??null,
  encryptedTcpBytes:stream?stream.frontend.apiRead+stream.backend.apiRead:null,observedBeforeCleanupBytes};
}

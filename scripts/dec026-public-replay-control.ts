/** Finite public-replay transport control; no protected query or grant implementation. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash,randomBytes } from 'node:crypto';
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:https';
import { performance } from 'node:perf_hooks';
import WebSocket,{WebSocketServer} from 'ws';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';
import { FixturePublicReplayLog } from './dec026-public-replay-log.js';
import { closedStreamProxy,assertClosedStream } from './dec026-closed-stream-proxy.js';
const root=mkdtempSync(join(tmpdir(),'bounded-public-replay-')),start=performance.now();
const dir='packages/relay/src/__tests__/fixtures/tls/',ca=readFileSync(dir+'test-ca.crt');
const tls={cert:readFileSync(dir+'localhost.crt'),key:readFileSync(dir+'localhost.key')};
const codec=fixtureOriginBatches(2),otherEpoch=fixtureOriginBatches(2),batchBytes=5*codec.recordSize;
const logs=Array.from({length:3},()=>new FixturePublicReplayLog(codec));
for(let seq=1;seq<=200;seq++){
 const bytes=Buffer.concat(Array.from({length:5},(_,front)=>codec.encode(front,seq,randomBytes(128))));
 logs.forEach(log=>log.append(seq,bytes));
}
for(let i=0;i<3;i++){const file=join(root,'entry-'+i);writeFileSync(file,logs[i].snapshot());logs[i]=FixturePublicReplayLog.reopen(codec,readFileSync(file));assert.deepEqual(logs[i].bounds(),{first:81,last:200,count:120});}
const expected=logs[0].read(80,200),expectedHash=createHash('sha256').update(Buffer.concat(expected)).digest('hex');
assert.throws(()=>logs[0].read(79,200));assert.throws(()=>logs[0].read(201,201));
const missingSnapshot=Buffer.concat([expected[0],...expected.slice(2)]);assert.throws(()=>FixturePublicReplayLog.reopen(codec,missingSnapshot));
const servers:any[]=[],peers=new Set<WebSocket>();let ordinal=0;
const modes=['healthy','outside-window','missing-origin','corrupt-payload','mixed-epoch','altered-signature','missing-tick'] as const;
type Mode=typeof modes[number];
async function server(entry:number){
 const https=createServer(tls),wss=new WebSocketServer({server:https,perMessageDeflate:false,maxPayload:4096});
 wss.on('connection',ws=>{peers.add(ws);ws.once('close',()=>peers.delete(ws));let used=false;
  ws.on('message',(raw,binary)=>{
   assert(!used&&!binary);used=true;const query=JSON.parse(raw.toString());
   assert.deepEqual(Object.keys(query).sort(),['after','mode','through']);assert(modes.includes(query.mode));
   let rows:Buffer[];try{rows=logs[entry].read(query.after,query.through);}catch{ws.close(1008,'outside-retention');return;}
   if(query.mode==='missing-origin')rows[0]=rows[0].subarray(codec.recordSize);
   if(query.mode==='corrupt-payload'){rows[0]=Buffer.from(rows[0]);rows[0][20]^=1;}
   if(query.mode==='mixed-epoch')rows[0]=Buffer.concat([otherEpoch.encode(0,81,randomBytes(128)),rows[0].subarray(codec.recordSize)]);
   if(query.mode==='altered-signature'){rows[0]=Buffer.from(rows[0]);rows[0][codec.recordSize-1]^=1;}
   if(query.mode==='missing-tick')rows.splice(1,1);
   for(const row of rows)ws.send(row,{binary:true});
  });
 });
 await new Promise<void>(resolve => https.listen(0, '127.0.0.1', resolve));
 const address = https.address();
 assert(address && typeof address !== 'string', 'public replay server must bind a TCP port');
 const result = { https, wss, port: address.port };
 servers.push(result);
 return result;
}
async function receive(entry:number,mode:Mode){
 const proxy=await closedStreamProxy(servers[entry].port),client=new WebSocket('wss://127.0.0.1:'+proxy.port,{ca,agent:false,rejectUnauthorized:true,perMessageDeflate:false,handshakeTimeout:5000,maxPayload:4096});
 const closed=once(client,'close',{signal:AbortSignal.timeout(10000)});let accepted=0,rejected=false,bodyBytes=0,allBytes=0;
 const hash=createHash('sha256');
 client.on('message',(raw,binary)=>{
  const bytes=Buffer.from(raw as Buffer);allBytes+=bytes.length;if(rejected)return;
  try{
   assert(binary&&bytes.length===batchBytes);const seq=81+accepted;
   for(let f=0;f<5;f++)codec.decode(f,seq,bytes.subarray(f*codec.recordSize,(f+1)*codec.recordSize));
   assert(bytes.equals(expected[accepted]),'every desktop receives the identical retained public interval');
   hash.update(bytes);accepted++;bodyBytes+=bytes.length;if(accepted===120)client.close(1000);
  }catch{rejected=true;client.close(1008,'invalid-public-batch');}
 });
 try{
  await once(client,'open',{signal:AbortSignal.timeout(5000)});assert((client as any)._socket.authorized&&!((client as any)._socket.isSessionReused()));
  const request=JSON.stringify({after:mode==='outside-window'?79:80,through:200,mode});client.send(request);
  const [code]=await closed;
  if(mode==='healthy'){assert.equal(code,1000);assert.equal(accepted,120);assert.equal(hash.digest('hex'),expectedHash);assert(!rejected);}
  else{assert.equal(code,1008);assert(accepted<120);if(mode!=='outside-window')assert(rejected);else assert.equal(allBytes,0);}
  const stream=await proxy.finished();assertClosedStream(stream);
  return{ordinal:ordinal++,entry,mode,acceptedTicks:accepted,acceptedOriginRecords:accepted*5,acceptedBodyBytes:bodyBytes,receivedBodyBytes:allBytes,publicRequestBytes:Buffer.byteLength(request),closeCode:code,rejected:mode!=='healthy',naturalClose:true,stream,encryptedTcpBytes:stream.frontend.apiRead+stream.backend.apiRead};
 }finally{client.terminate();await proxy.close();}
}
try{
 for(let entry=0;entry<3;entry++)await server(entry);
 const began=performance.now(),healthy=await Promise.all(Array.from({length:16},(_,i)=>receive(i%3,'healthy'))),replayElapsedMs=performance.now()-began;
 const negative=[];for(const mode of modes.slice(1))negative.push(await receive(0,mode));
 assert.equal(healthy.reduce((n,r)=>n+r.acceptedBodyBytes,0),16*120*5*208);
 const sources=['scripts/dec026-public-replay-control.ts','scripts/dec026-public-replay-log.ts','scripts/dec026-feed-origin-batch.ts','scripts/dec026-closed-stream-proxy.ts'];
 console.log(JSON.stringify({kind:'finite-identical-signed-public-replay',qualified:false,capacityTicks:120,retained:{first:81,last:200},logicalCadenceMs:1000,realCadenceWait:false,originRecordBytes:208,batchBytes,entryCaches:3,snapshotBytesPerEntry:logs[0].snapshot().length,totalSnapshotBodyBytes:logs.reduce((n,l)=>n+l.snapshot().length,0),clients:16,healthy,negative,healthyTotals:{connections:healthy.length,publicRequestBytes:healthy.reduce((n,r)=>n+r.publicRequestBytes,0),acceptedReplayDataBytes:healthy.reduce((n,r)=>n+r.acceptedBodyBytes,0),encryptedTcpBytes:healthy.reduce((n,r)=>n+r.encryptedTcpBytes,0),replayElapsedMs},wholeControlBeforeTeardownMs:performance.now()-start,source:sources.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')})),limits:['Existing five-origin signing helper and preinstalled epoch/verification keys; original grant authority not implemented or waived.','The120ticks are replayed as a burst; TLS record coalescing differs from a live1Hzfeed. Actual cold verified TLS, request, WS and natural close are included.','This measures entry-to-desktop replay only. Original front-to-entry delivery and ongoingfeed remain charged in the base; no duplicate original-feed subtraction.','The expected interval/head and verification context are fixed in the control. This is not a fresh-global-head, liveness or absence proof.','No protected query, ACK or grant issuance is performed. Acting on eligible tickets, pending-obligation durability and ordinary scoped reconciliation retain their original authorizations/deadlines and extra costs.','Outside-window or epoch changes fail closed. Beyond-retention, cold/corrupt cache and missed publication-to-log atomicity require separate unqualified reconciliation; the720-read scenario is not automatically deleted.','Snapshot reopen verifies all records under the still-known public verification context; no process/key restart or power-loss durability claim.','Payloads are synthetic public random cells; no K6, traffic-analysis or full workload/memory qualification.']},null,2));
}finally{
 for(const peer of peers)peer.terminate();for(const s of servers){await new Promise<void>(r=>s.wss.close(()=>r()));await new Promise<void>(r=>s.https.close(()=>r()));}rmSync(root,{recursive:true,force:true});
}

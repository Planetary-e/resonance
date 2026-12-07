/** Explicit fixture-only live overlap and nonce-bound finish-head experiment. No production authority. */
import assert from 'node:assert/strict';
import { createHash,createHmac,randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync,mkdtempSync,rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { AddressInfo } from 'node:net';
import WebSocket,{WebSocketServer} from 'ws';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';
import { FixtureTicketIndex,FixtureTicketJournal,wakeTicket } from './dec026-feed-tickets.js';
import { closedStreamProxy,assertClosedStream,type ClosedStream } from './dec026-closed-stream-proxy.js';
import { openSharedPageEndpoint,transferSharedPages } from './dec026-shared-page-wire.js';
import { preparePrefixHandoff,persistPrefixHandoff,resumePendingLive } from './dec026-live-catchup-handoff.js';
assert.equal(process.argv.length,2,'no hidden mode or retry');assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
const tlsRoot='packages/relay/src/__tests__/fixtures/tls/',ca=readFileSync(tlsRoot+'test-ca.crt');
const root=mkdtempSync(join(tmpdir(),'dec026-live-catchup-'));
const codec=fixtureOriginBatches(2),base=22319,historyTicks=719,clients=16,cap=8;
const checks:string[]=[];function check(v:unknown,label:string){assert(v,label);checks.push(label);}
const domain=Buffer.alloc(24);domain.write('fixture-live-head-v1');
const key=randomBytes(32),ticket=wakeTicket(key,1);let ticketOwnerHeadSequence:number|null=null,postHeadTicketEncoded=0;
const tuple=(sequence:number,first=false)=>Buffer.concat(Array.from({length:5},(_,front)=>{const payload=randomBytes(128);if(first&&front===0)ticket.copy(payload);if(ticketOwnerHeadSequence!==null&&sequence===ticketOwnerHeadSequence+1&&front===0){wakeTicket(key,2).copy(payload);postHeadTicketEncoded++;}return codec.encode(front,sequence,payload);}));
const decode=(bytes:Buffer,sequence:number)=>{assert.equal(bytes.length,1040);return Array.from({length:5},(_,f)=>codec.decode(f,sequence,bytes.subarray(f*208,(f+1)*208)));};
const history=Array.from({length:historyTicks},(_,i)=>tuple(base-historyTicks+i+1)),initial=tuple(base);
function headBytes(sequence:number,nonce:Buffer,issued=Date.now()){
 const payload=Buffer.alloc(128);domain.copy(payload);nonce.copy(payload,24);payload.writeDoubleBE(issued,56);payload.writeUInt32BE(sequence,64);
 return Buffer.concat(Array.from({length:5},(_,f)=>codec.encode(f,sequence,payload)));
}
function verifyHead(bytes:Buffer,nonce:Buffer,now=Date.now()){
 assert.equal(bytes.length,1040);const seq=bytes.readUInt32BE(8),payloads=decode(bytes,seq);
 let issued:number|undefined;
 for(const p of payloads){assert(p.subarray(0,24).equals(domain)&&p.subarray(24,56).equals(nonce));assert.equal(p.readUInt32BE(64),seq);assert(p.subarray(68).every(b=>b===0));
  const t=p.readDoubleBE(56);assert(Number.isSafeInteger(t)&&t<=now&&now-t<=2000);issued??=t;assert.equal(issued,t);}
 assert(seq>=base&&seq<=base+cap);return{sequence:seq,issuedAt:issued!};
}
function continuous(rows:readonly Buffer[],head:number,deadline:number,now=performance.now()){
 assert(now<deadline,'original active deadline');assert(rows.length<=cap,'bounded suffix');assert.equal(rows.length,head-base,'hole or queued work beyond authenticated head');
 rows.forEach((b,i)=>decode(b,base+i+1));
}
async function server(handler:(ws:WebSocket,data:Buffer,binary:boolean)=>void){
 const https=createServer({cert:readFileSync(tlsRoot+'localhost.crt'),key:readFileSync(tlsRoot+'localhost.key')});
 const wss=new WebSocketServer({server:https,perMessageDeflate:false,maxPayload:4096}),peers=new Set<WebSocket>();
 wss.on('connection',ws=>{peers.add(ws);ws.on('error',()=>{});ws.once('close',()=>peers.delete(ws));ws.on('message',(d,b)=>{try{handler(ws,Buffer.from(d as Buffer),b);}catch{ws.close(1008,'invalid-public-request');}});});
 await new Promise<void>(r=>https.listen(0,'127.0.0.1',r));
 return{port:(https.address() as AddressInfo).port,close:async()=>{for(const ws of peers)ws.terminate();await new Promise<void>(r=>wss.close(()=>r()));await new Promise<void>(r=>https.close(()=>r()));}};
}
async function stream(port:number,deadline:number,onMessage:(bytes:Buffer,binary:boolean)=>void){
 const proxy=await closedStreamProxy(port),began=performance.now();
 const ws=new WebSocket('wss://127.0.0.1:'+proxy.port,{ca,agent:false,rejectUnauthorized:true,perMessageDeflate:false,handshakeTimeout:10000,maxPayload:1040});
 let ingestionStopped=false;let failure:string|null=null,frames=0,bodyBytes=0;ws.on('error',()=>{failure??='socket-error';});
 ws.on('message',(d,b)=>{if(ingestionStopped){failure??='message-after-closed-ingestion';return;}frames++;bodyBytes+=(d as Buffer).length;try{onMessage(Buffer.from(d as Buffer),b);}catch{failure??='invalid-signed-message';ws.close(1008,'invalid-signed-message');}});
 const closed=once(ws,'close');void closed.catch(()=>{});
 const abort=()=>{failure??='original-deadline';ws.close(1008,'original-deadline');};
 const timer=setTimeout(abort,Math.max(1,deadline-performance.now()));
 await once(ws,'open',{signal:AbortSignal.timeout(Math.max(1,Math.floor(deadline-performance.now())))});
 const freshVerifiedTLS=!!(ws as any)._socket.authorized&&!(ws as any)._socket.isSessionReused();assert(freshVerifiedTLS);
 return{ws,get failure(){return failure;},async finish(){
  if(ws.readyState===WebSocket.OPEN)ws.close(1000);
  try{await Promise.race([closed,new Promise((_,reject)=>setTimeout(()=>reject(new Error('close timeout')),2000).unref())]);}catch{failure??='close-timeout';}
  ingestionStopped=true;let value:ClosedStream|null=null;try{value=await proxy.finished();}catch{failure??='natural-close-missing';}
  let strict=false;if(value)try{assertClosedStream(value);strict=true;}catch{}
  clearTimeout(timer);const observedBeforeCleanupBytes=proxy.transferred();ws.terminate();await proxy.close();
  return{failure,frames,bodyBytes,freshVerifiedTLS,naturalClosePass:strict,elapsedMs:performance.now()-began,stream:value,
   upBytes:value?.frontend.apiRead??null,downBytes:value?.backend.apiRead??null,totalTcpBytes:value?value.frontend.apiRead+value.backend.apiRead:null,observedBeforeCleanupBytes};
 }};
}
let replayServer:Awaited<ReturnType<typeof openSharedPageEndpoint>>|undefined,liveServer:Awaited<ReturnType<typeof server>>|undefined,headServer:Awaited<ReturnType<typeof server>>|undefined;
const livePeers=new Set<WebSocket>();let publisherOverflow=false;let current=base,started=0,timer:ReturnType<typeof setInterval>|undefined,maxPublishLatenessMs=0;
function advance(){if(!started)return;const now=performance.now(),due=Math.floor((now-started)/1000);if(due>cap)publisherOverflow=true;while(current<base+Math.min(due,cap)){
 const sequence=++current;maxPublishLatenessMs=Math.max(maxPublishLatenessMs,now-(started+(sequence-base)*1000));const row=tuple(sequence,sequence===base+1);
 for(const ws of livePeers)if(ws.readyState===WebSocket.OPEN)ws.send(row,{binary:true});
}}
const liveStreams:Awaited<ReturnType<typeof stream>>[]=[];
try{
 const revoked=new FixtureTicketIndex<string>();revoked.register(0,key,'revoked',()=>false);check(!revoked.eligible(0,ticket),'withdrawn ticket authority doesnot match');
 const nonce=randomBytes(32),goodHead=headBytes(base+2,nonce),suffix=[tuple(base+1,true),tuple(base+2)];
 check(verifyHead(goodHead,nonce).sequence===base+2,'fresh original-signer head binds challenge and sequence');
 for(const [label,work] of [
  ['wrong challenge',()=>verifyHead(goodHead,randomBytes(32))],['stale head',()=>verifyHead(headBytes(base,nonce,Date.now()-2001),nonce)],
  ['future issued time',()=>verifyHead(headBytes(base,nonce,Date.now()+10000),nonce)],['missing boundary tick',()=>continuous(suffix.slice(1),base+2,performance.now()+1000)],
  ['duplicate boundary tick',()=>continuous([suffix[0],suffix[0]],base+2,performance.now()+1000)],['direct cursor advancement through extra live ticks',()=>continuous(suffix,base+1,performance.now()+1000)],
  ['expired unchanged deadline',()=>continuous(suffix,base+2,performance.now()-1)],['queue cap',()=>continuous(Array(9).fill(suffix[0]),base+9,performance.now()+1000)]
 ] as const){assert.throws(work);checks.push(label+' rejects');}
 replayServer=await openSharedPageEndpoint(history,base-historyTicks);
 liveServer=await server((ws,data,binary)=>{assert(!binary&&!livePeers.has(ws));assert.deepEqual(JSON.parse(data.toString()),{after:base});assert(!started,'cohort registration before clock starts');livePeers.add(ws);ws.once('close',()=>livePeers.delete(ws));ws.send(initial,{binary:true});});
 headServer=await server((ws,data,binary)=>{assert(!binary);const q=JSON.parse(data.toString());assert.deepEqual(Object.keys(q),['nonce']);const n=Buffer.from(q.nonce,'base64');assert(n.length===32&&n.toString('base64')===q.nonce);advance();assert(!publisherOverflow,'publisher bounded backlog');ws.send(headBytes(current,n),{binary:true});});
 const activeStarted=performance.now(),deadline=activeStarted+10000;
 const queues=Array.from({length:clients},()=>[] as Buffer[]),ready=Array.from({length:clients},()=>({resolve:()=>{}})),waiters=Array.from({length:clients},()=>[] as (()=>void)[]);
 const readyPromises=ready.map(x=>new Promise<void>(r=>{x.resolve=r;}));
 await Promise.all(Array.from({length:clients},async(_,id)=>{
  let first=true;const s=await stream(liveServer!.port,deadline,(bytes,binary)=>{
   assert(binary);if(first){decode(bytes,base);assert(bytes.equals(initial));first=false;ready[id].resolve();return;}
   assert(queues[id].length<cap);decode(bytes,base+queues[id].length+1);queues[id].push(bytes);for(const r of waiters[id].splice(0))r();
  });liveStreams[id]=s;s.ws.send(JSON.stringify({after:base}));
 }));
 await Promise.race([Promise.all(readyPromises),new Promise((_,reject)=>setTimeout(()=>reject(new Error('registration deadline')),Math.max(1,deadline-performance.now())) .unref())]);
 started=performance.now();timer=setInterval(advance,1000);
 const replayStart=performance.now();
 const results=await Promise.all(Array.from({length:clients},async(_,id)=>{
  const index=new FixtureTicketIndex<string>(),journal=new FixtureTicketJournal(join(root,'client-'+id+'.json'));let active=true,consumed=0,firstTicketConsumptions=0,resumedTicketConsumptions=0,cursor=base-historyTicks;
  if(id===0)index.register(0,key,'authorized-live-scope',()=>active);
  const consumeRows=(rows:readonly Buffer[],resuming=false)=>{
   for(const row of rows)for(let front=0;front<5;front++){
    const seq=row.readUInt32BE(8),payload=codec.decode(front,seq,row.subarray(front*208,(front+1)*208));
    for(let offset=0;offset<128;offset+=32){const hit=index.eligible(front,payload.subarray(offset,offset+32));if(!hit)continue;
     assert.equal(id,0);assert(hit.ordinal===1||hit.ordinal===2);if(journal.claim('authorized-live-scope',hit.ordinal)){hit.consume();consumed++;if(hit.ordinal===1)firstTicketConsumptions++;if(resuming)resumedTicketConsumptions++;}
    }
   }
  };
  const replay=await transferSharedPages({port:replayServer!.port,after:base-historyTicks,through:base,expected:history,verify(bytes,sequence){assert(performance.now()<deadline);decode(bytes,sequence);cursor=sequence;}});
  let verifiedHeadProof:Buffer|undefined,headNonce:Buffer|undefined;let verifiedHead:{sequence:number;issuedAt:number}|undefined,headTransfer:Awaited<ReturnType<Awaited<ReturnType<typeof stream>>['finish']>>|undefined,complete=false,failure:string|null=null,matchedBeforeAdvance=false,readyToCommit=false,forcedRaceWaitMs=0;
  try{
   assert(replay.complete&&cursor===base&&performance.now()<deadline);
   // This bounded arm deliberately observes the first real live tick, including its legitimate ticket.
   while(queues[id].length===0)await Promise.race([new Promise<void>(r=>waiters[id].push(r)),new Promise((_,reject)=>setTimeout(()=>reject(new Error('first live tick absent')),Math.max(1,deadline-performance.now())).unref())]);
   let headReady!:()=>void;const headReceived=new Promise<void>(r=>{headReady=r;}),n=randomBytes(32);headNonce=Buffer.from(n);
   const h=await stream(headServer!.port,deadline,(bytes,binary)=>{assert(binary&&!verifiedHead);verifiedHead=verifyHead(bytes,n);verifiedHeadProof=Buffer.from(bytes);if(id===0)ticketOwnerHeadSequence=verifiedHead.sequence;headReady();});
   h.ws.send(JSON.stringify({nonce:n.toString('base64')}));
   try{await Promise.race([headReceived,new Promise((_,reject)=>setTimeout(()=>reject(new Error('head absent')),Math.max(1,deadline-performance.now())).unref())]);}finally{headTransfer=await h.finish();}
   assert(verifiedHead&&headTransfer.failure===null);const acceptedHead=verifiedHead;
   while(queues[id].length<acceptedHead.sequence-base){await Promise.race([new Promise<void>(r=>waiters[id].push(r)),new Promise((_,reject)=>setTimeout(()=>reject(new Error('bounded suffix absent')),Math.max(1,Math.min(deadline-performance.now(),acceptedHead.issuedAt+2000-Date.now()))).unref())]);}
   if(id===0){
    const waitStarted=performance.now(),wanted=verifiedHead.sequence-base+1;
    while(queues[id].length<wanted)await Promise.race([new Promise<void>(r=>waiters[id].push(r)),new Promise((_,reject)=>setTimeout(()=>reject(new Error('forced post-head tick absent')),Math.max(1,Math.min(deadline-performance.now(),verifiedHead!.issuedAt+2000-Date.now()))).unref())]);
    forcedRaceWaitMs=performance.now()-waitStarted;assert.equal(queues[id].length,wanted,'exactly one naturally scheduled post-head tick at race barrier');
   }
   const prefix=queues[id].slice(0,verifiedHead.sequence-base);
   continuous(prefix,verifiedHead.sequence,deadline);assert(Date.now()-verifiedHead.issuedAt<=2000);assert(liveStreams[id].failure===null);
   // Only the signed prefix is consumed now. Extra verified ticks wait for the durable ordinary-live handoff.
   consumeRows(prefix);
   matchedBeforeAdvance=id!==0||firstTicketConsumptions===1&&journal.state('authorized-live-scope').pending;
   assert(matchedBeforeAdvance);if(id===0)assert(!index.eligible(0,ticket),'consumed ticket cannot match twice');readyToCommit=true;
  }catch{failure='incomplete-or-late-catchup';}
  const live=await liveStreams[id].finish();
  let checkpointFileBytes=0;let visibleHandoffCheckpoint=false,durableHandoffCommitted=false,handoffReopenVerified=false,retainedPendingLiveTicks=0,resumedPendingLiveTicks=0;
  if(readyToCommit)try{
   assert(verifiedHead&&verifiedHeadProof&&headNonce&&live.naturalClosePass&&live.failure===null);const stoppedRows=queues[id].map(row=>Buffer.from(row));
   const scopeReference='local-client-'+id+'-grant-1';
   const authorityContext=createHmac('sha256',key).update('fixture-catchup-pinned-authority-v1').update(initial).update(scopeReference).digest();
   const verify={authorityContext,scopeReferences:[scopeReference],head:(bytes:Buffer,n:Buffer,t:number)=>{assert(bytes.equals(verifiedHeadProof!)&&n.equals(headNonce!)&&t===verifiedHead!.issuedAt);return verifyHead(bytes,n,t);},record:(bytes:Buffer,seq:number)=>{decode(bytes,seq);}};
   const prepared=preparePrefixHandoff({replayThrough:base,headSequence:verifiedHead.sequence,headIssuedAtMs:verifiedHead.issuedAt,
    headProof:verifiedHeadProof,challenge:headNonce,stoppedRows,scopedObligations:[{reference:scopeReference,...journal.state('authorized-live-scope')}]},verify);
   const saved=persistPrefixHandoff(join(root,'handoff-'+id+'.json'),prepared,verify,{originalDeadlineMs:deadline,headFreshnessMs:2000,clock:()=>({mono:performance.now(),wall:Date.now()})});
   checkpointFileBytes=saved.checkpointBytes;visibleHandoffCheckpoint=saved.committed;durableHandoffCommitted=saved.durable;assert.equal(saved.kind,'committed');assert(saved.state);handoffReopenVerified=true;
   retainedPendingLiveTicks=saved.state.pendingLive.length;if(id===0)assert.equal(retainedPendingLiveTicks,1,'forced race has exactly one durable post-head record');cursor=saved.state.cursor;assert.equal(cursor,verifiedHead.sequence);
   const resumed=resumePendingLive(saved.state,verify,row=>consumeRows([row],true));resumedPendingLiveTicks=resumed.deliveredRecords;
   assert.equal(resumed.cursor,cursor);assert.equal(resumed.retainedPendingRecords,retainedPendingLiveTicks);if(id===0)assert.equal(resumedTicketConsumptions,1,'post-head ordinal2 reaches ordinary local matcher once');
   assert(performance.now()<deadline&&Date.now()-verifiedHead.issuedAt<=2000);complete=true;
  }catch{failure='incomplete-or-late-durable-handoff';}
  active=false;
  return{client:id,complete,failure,activeMs:performance.now()-activeStarted,cursorAdvancedBeyondReplay:cursor>base,replay,live,head:headTransfer??null,
   bufferedTicks:queues[id].length,forcedPostHeadRace:id===0,forcedRaceWaitMs,authenticatedHeadSequence:verifiedHead?.sequence??null,headAgeAtFinishMs:verifiedHead?Date.now()-verifiedHead.issuedAt:null,
   localTicketConsumptions:consumed,firstTicketConsumptions,resumedTicketConsumptions,visibleHandoffCheckpoint,durableHandoffCommitted,handoffReopenVerified,retainedPendingLiveTicks,resumedPendingLiveTicks,checkpointFileBytes,pendingLiveBytesRetained:handoffReopenVerified,inMemoryCursorThrough:cursor,pendingScopedObligation:journal.state('authorized-live-scope').pending,matchedBeforeAdvance,protectedReadOrAckExecuted:false};
 }));
 clearInterval(timer);timer=undefined;
 const streams=results.flatMap(r=>[r.replay,r.live,...r.head?[r.head]:[]]);
 const phase=(name:'replay'|'live'|'head')=>{const rows=results.flatMap(r=>r[name]?[r[name]]:[]);return{connections:rows.length,strictCloseFailures:rows.filter(r=>!r.naturalClosePass).length,
  totalTcpBytes:rows.every(r=>('totalTcpBytes'in r?r.totalTcpBytes:r.encryptedTcpBytes)!==null)?rows.reduce((n,r)=>n+('totalTcpBytes'in r?r.totalTcpBytes!:r.encryptedTcpBytes!),0):null,
  upBytes:rows.every(r=>('upBytes'in r?r.upBytes:r.encryptedTcpUpBytes)!==null)?rows.reduce((n,r)=>n+('upBytes'in r?r.upBytes!:r.encryptedTcpUpBytes!),0):null,downBytes:rows.every(r=>('downBytes'in r?r.downBytes:r.encryptedTcpDownBytes)!==null)?rows.reduce((n,r)=>n+('downBytes'in r?r.downBytes!:r.encryptedTcpDownBytes!),0):null};};
 const boundaryTicketQualified=results.reduce((n,r)=>n+r.firstTicketConsumptions,0)===1&&results[0].matchedBeforeAdvance&&results[0].pendingScopedObligation;
 const complete=results.every(r=>r.complete)&&boundaryTicketQualified,strict=streams.every(r=>r.naturalClosePass);
 if(boundaryTicketQualified){checks.push('first buffered real live ticket claimed exactly once');checks.push('pending original scoped obligation precedes public cursor commit');}
 else checks.push('actual boundary ticket proof incomplete; no complete success inferred');
 const sources=['scripts/dec026-live-catchup-control.ts','scripts/dec026-live-catchup-handoff.ts','scripts/dec026-shared-page-wire.ts','scripts/dec026-closed-stream-proxy.ts','scripts/dec026-feed-origin-batch.ts','scripts/dec026-feed-tickets.ts'];
 console.log(JSON.stringify({kind:'fixture-live-clock-finish-head-catchup',qualified:false,completionMeaning:'Signed head prefix checkpoint plus durable pending ordinary-live suffix; no coverage claim beyond head.',complete,allMeasuredStreamsStrictClosed:strict,checks,assertions:checks.length,
  geometry:{clients,historyTicks,liveTickMs:1000,originalActiveMs:10000,headFreshnessMs:2000,bufferTickCap:cap,headIsPrefixFence:true,pendingSuffixDurable:true,forcedRaceClientOrdinal:0,firstLiveTickBarrier:true,sourceCadenceWallClock:true,syntheticPreinstalledHistory:true},
  replayAndCatchupElapsedMs:performance.now()-replayStart,maxPublishLatenessMs,publisherOverflow,postHeadTicketEncoded,headAuthority:'NEW fixture-only nonce-bound current-origin signed challenge, not existing production/cache authority',
  phases:{replay:phase('replay'),subscription:phase('live'),headAcquisition:phase('head')},results,
  limits:['No summary/checkpoint-to-live cut binding, paid protected fetch or ACK, global inbox coverage, production authority, K6 or DEC026 GO.','Head cursor plus exact pending suffix and prior scoped obligations are one fsynced atomic file; reopen/resume is tested, not machine power-loss. Pending bytes are retained and protected obligations remain unresolved.','One finite16client loopback sample, freshTLS; source/cache live distribution already charged elsewhere, no sixhour idle/cadence or native packet bound.'],
  source:sources.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))},null,2));
 if(!complete||!strict)process.exitCode=1;
}finally{
 if(timer)clearInterval(timer);for(const s of liveStreams)if(s?.ws.readyState===WebSocket.OPEN)s.ws.terminate();
 await replayServer?.close();await liveServer?.close();await headServer?.close();key.fill(0);rmSync(root,{recursive:true,force:true});
}

/** Measure a page-only baseline, durable independent receipts and actual source failure/reconnect geometry. */
import assert from 'node:assert/strict';
import {generateIdentity,type Identity} from '../packages/core/src/index.js';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {createServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import WebSocket,{WebSocketServer} from 'ws';
import {assertClosedStream,closedStreamProxy} from './dec026-closed-stream-proxy.js';
import {openSharedPageEndpoint,transferSharedPages} from './dec026-shared-page-wire.js';
import {decodeSummaryPage,encodeSummaryPage,matchSummaryRange,SUMMARY_INTERVAL_MS,SUMMARY_RETENTION_MS,SUMMARY_FRESHNESS_GRACE_MS,SUMMARY_PAGE_BYTES} from './dec026-recovery-summary.js';
import {openTwoOriginCache,verifyCacheReceipt,type CacheOriginPin} from './dec026-two-origin-cache.js';

const root=mkdtempSync(join(tmpdir(),'res-id-cache-')),tlsDir='packages/relay/src/__tests__/fixtures/tls/';
const tls={cert:readFileSync(tlsDir+'localhost.crt'),key:readFileSync(tlsDir+'localhost.key')},ca=readFileSync(tlsDir+'test-ca.crt');
const sha=(raw:Buffer)=>createHash('sha256').update(raw).digest('hex');
const inputBytes=readFileSync(process.argv[2]);
const input=JSON.parse(inputBytes.toString()) as {version:number;cutoff:number;originMs:number;sequence:number;origins:{front:number;signer:string;epoch:string;page:string;localExpectedToken:string;survivedBeforeRestart:boolean}[]};
assert(input.version===1&&input.sequence===1&&input.cutoff-input.originMs===SUMMARY_INTERVAL_MS);
const fronts=[0,1,2,3,4],replicas=[0,1,2],readers=Array.from({length:16},(_,i)=>i);
const pins:CacheOriginPin[]=[],pages:Buffer[]=[],localTokens:Buffer[]=[],cacheKeys=replicas.map(()=>randomBytes(32)),cacheIds=replicas.map(()=>generateIdentity());
for(const f of fronts){
  if(f<3){
    const id=generateIdentity(),epoch=randomBytes(16);pins.push({front:f,signer:id.did,epoch,initialFrom:input.originMs});
    pages[f]=encodeSummaryPage({identity:id,epoch,sequence:1,from:input.originMs,to:input.cutoff,issuedAt:input.cutoff,expiresAt:input.cutoff+SUMMARY_RETENTION_MS+SUMMARY_FRESHNESS_GRACE_MS,
      previousDigest:Buffer.alloc(32),complete:true,tickets:[]});
  }else{
    const origin=input.origins.find(o=>o.front===f);assert(origin&&origin.survivedBeforeRestart===(f===3));
    pins.push({front:f,signer:origin.signer,epoch:Buffer.from(origin.epoch,'hex'),initialFrom:input.originMs});
    pages[f]=Buffer.from(origin.page,'base64');localTokens[f]=Buffer.from(origin.localExpectedToken,'hex');assert.equal(localTokens[f].length,32);
    const page=decodeSummaryPage(pages[f],origin.signer);assert(page.epoch.equals(pins[f].epoch)&&page.from===input.originMs&&page.to===input.cutoff&&page.complete);
  }
}
const start=performance.now(),logicalStart=Math.max(...pages.map((p,f)=>decodeSummaryPage(p,pins[f].signer).issuedAt));
const replay=process.argv[3]==='--replay';const now=()=>replay?logicalStart+Math.floor(performance.now()-start):Date.now();
const open=(i:number,mode:'create-new'|'open-existing')=>openTwoOriginCache({directory:join(root,'cache-'+i),identity:cacheIds[i],storageKey:cacheKeys[i],origins:pins,mode});
const caches=replicas.map(i=>open(i,'create-new'));
const phaseRows:{front:number;cache:number;kind:string;success:boolean;failure:string|null;activeBytes:number;elapsedMs:number;storageMs:number;reopenedPage:boolean}[]=[];
const links:Awaited<ReturnType<typeof connect>>[]=[],lifecycle:{front:number;cache:number;setupBytes:number;closedBytes:number;strict:boolean;elapsedMs:number;state:unknown}[]=[];
const receipts=new Map<string,Buffer>();const waiter=()=>AbortSignal.timeout(10000);
async function connect(front:number,cache:number){
  const https=createServer(tls),wss=new WebSocketServer({server:https,perMessageDeflate:false,maxPayload:2048});const begin=performance.now();
  await new Promise<void>(r=>https.listen(0,'127.0.0.1',r));const proxy=await closedStreamProxy((https.address() as AddressInfo).port);
  const peer=once(wss,'connection',{signal:waiter()});const sub=new WebSocket('wss://127.0.0.1:'+proxy.port,{ca,agent:false,rejectUnauthorized:true,perMessageDeflate:false,handshakeTimeout:10000});
  const [[server]]=await Promise.all([peer,once(sub,'open',{signal:waiter()})]);const source=server as WebSocket;
  assert((sub as any)._socket.authorized&&!(sub as any)._socket.isSessionReused());const setupBytes=proxy.transferred();let closed=false;
  async function send(kind:'baseline'|'custody'|'retry',fault?:'before-durable'|'after-durable'){
    assert(!closed);
    const before=proxy.transferred(),began=performance.now(),arrives=once(sub,'message',{signal:waiter()});
    const reply=kind==='baseline'||fault?undefined:once(source,'message',{signal:waiter()});
    source.send(pages[front],{binary:true});
    const [data,binary]=await arrives;const raw=Buffer.from(data);assert(binary&&raw.equals(pages[front]));decodeSummaryPage(raw,pins[front].signer);
    let failure:string|null=null,storageMs=0;
    if(kind!=='baseline'){
      const diskAt=performance.now();try{
        const receipt=caches[cache].put(front,raw,now(),fault);storageMs=performance.now()-diskAt;
        assert(!fault);sub.send(receipt,{binary:true});const [ack,binary]=await reply!;assert(binary);
        const received=Buffer.from(ack);verifyCacheReceipt(received,cacheIds[cache].did,front,raw,pins[front].signer);
        receipts.set(front+'/'+cache,received);
      }catch(e){if(!fault)throw e;failure=e instanceof Error?e.message:'failed';
        assert.equal(failure,fault==='before-durable'?'fault before durable cache write':'fault after durable cache write before receipt');storageMs=performance.now()-diskAt;
        // The source waits on the actual socket; a timeout cannot become a positive custody result.
        await assert.rejects(once(source,'message',{signal:AbortSignal.timeout(250)}),(e:Error)=>e.name==='AbortError');
      }
    }
    let reopenedPage=false;try{reopenedPage=caches[cache].range(front,0,1,now())[0].equals(raw);}catch{/* missing before durable write */}
    phaseRows.push({front,cache,kind,success:failure===null,failure,activeBytes:proxy.transferred()-before,elapsedMs:performance.now()-began,storageMs,reopenedPage});
    return reopenedPage;
  }
  async function close(){
    if(closed)return;closed=true;const closedSockets=Promise.all([source,sub].map(s=>once(s,'close',{signal:waiter()})));sub.close(1000);
    assert((await closedSockets).every(([c])=>c===1000));const state=await proxy.finished();let strict=true;try{assertClosedStream(state);}catch{strict=false;}
    lifecycle.push({front,cache,setupBytes,closedBytes:state.frontend.apiRead+state.backend.apiRead,strict,elapsedMs:performance.now()-begin,state});
    await proxy.close();await new Promise<void>(r=>wss.close(()=>r()));await new Promise<void>(r=>https.close(()=>r()));
  }
  return {front,cache,send,close};
}
const reconnectCosts:{stage:string;client:number;cache:number;known:number[];unknown:number[];localHits:number[];stream:Awaited<ReturnType<typeof transferSharedPages>>}[]=[];
async function reconnect(stage:string,clients:number[],missing:boolean){
  const rows=replicas.map(c=>Buffer.concat(fronts.map(f=>{
    try{return caches[c].range(f,0,1,now())[0];}catch{assert(missing&&f===4);return Buffer.alloc(SUMMARY_PAGE_BYTES);}
  })));
  assert(rows.every(r=>r.equals(rows[0])));
  const servers=await Promise.all(rows.map(row=>openSharedPageEndpoint([row])));
  try{
    await Promise.all(clients.map(async id=>{
      const c=id%3,hasLocalGrant=id<8;let known:number[]=[],unknown:number[]=[],localHits:number[]=[];
      const stream=await transferSharedPages({port:servers[c].port,after:0,through:1,expected:[rows[c]],verify:(raw,seq)=>{
        assert(seq===1&&raw.length===5*SUMMARY_PAGE_BYTES);
        const available=fronts.map(f=>{const part=raw.subarray(f*SUMMARY_PAGE_BYTES,(f+1)*SUMMARY_PAGE_BYTES);return part.equals(Buffer.alloc(SUMMARY_PAGE_BYTES))?null:[part];});
        const plan=matchSummaryRange<number>({pages:available,expected:{signers:pins.map(p=>p.signer),checkpoints:pins.map(p=>({sequence:0,digest:Buffer.alloc(32),epoch:p.epoch})),
          afterSequence:0,throughSequence:1,originMs:input.originMs,nowMs:now()},lookup:(f,t)=>hasLocalGrant&&localTokens[f]?.equals(t)?{id:'local-'+f,scope:f,direction:'inbox',ordinal:1}:undefined,
          fallbackScopes:fronts.map(f=>f<3||!hasLocalGrant?[]:[{id:'local-'+f,scope:f,direction:'inbox'}])});
        known=plan.origins.filter(o=>o.kind==='summary').map(o=>o.front);unknown=plan.origins.filter(o=>o.kind==='scoped-recovery').map(o=>o.front);
        localHits=plan.origins.filter(o=>o.kind==='summary'&&o.required.length).map(o=>o.front);
        assert.deepEqual(unknown,missing?[4]:[]);assert.deepEqual(localHits,hasLocalGrant?(missing?[3]:[3,4]):[]);assert.equal(plan.allSummariesComplete,!missing);
      }});
      reconnectCosts.push({stage,client:id,cache:c,known,unknown,localHits,stream});assert(stream.complete);
    }));
  }finally{await Promise.all(servers.map(s=>s.close()));}
}
let error:string|null=null,adverse:Record<string,unknown>|null=null;
try{
  for(const f of [0,1,2,3])for(const c of replicas)links.push(await connect(f,c));
  await Promise.all(links.map(l=>l.send('baseline')));
  await Promise.all(links.map(l=>l.send('custody',l.front===2&&l.cache===0?'before-durable':l.front===2&&l.cache===1?'after-durable':undefined)));
  const failures=phaseRows.filter(r=>!r.success);assert(failures.length===2&&failures.find(r=>r.cache===0)?.reopenedPage===false&&failures.find(r=>r.cache===1)?.reopenedPage);
  assert(!receipts.has('2/0')&&!receipts.has('2/1')&&replicas.every(c=>receipts.has('3/'+c)));
  for(const c of replicas){caches[c].close();caches[c]=open(c,'open-existing');}
  await Promise.all(links.filter(l=>l.front===2&&l.cache<2).map(l=>l.send('retry')));
  await Promise.all(links.filter(l=>l.front===3).map(l=>l.close()));
  await reconnect('covered-and-unknown',readers,true);
  for(const c of replicas)links.push(await connect(4,c));
  const recovered=links.filter(l=>l.front===4);await Promise.all(recovered.map(l=>l.send('baseline')));await Promise.all(recovered.map(l=>l.send('custody')));
  for(const c of replicas){caches[c].close();caches[c]=open(c,'open-existing');}
  await reconnect('after-source-recovery',replicas,false);
  const good=receipts.get('3/0')!;assert.throws(()=>verifyCacheReceipt(good,cacheIds[1].did,3,pages[3],pins[3].signer));
  assert.throws(()=>verifyCacheReceipt(good,cacheIds[0].did,4,pages[4],pins[4].signer));
  assert.throws(()=>caches[0].range(3,0,2,now()));assert.throws(()=>caches[0].range(3,0,1,input.cutoff+SUMMARY_RETENTION_MS+SUMMARY_FRESHNESS_GRACE_MS));
  adverse={sourceLostAfterReceipts:3,unknownUntilRestart:4,wrongReplicaReceiptRefused:true,crossOriginReceiptRefused:true,unsealedNextIntervalRefused:true,expiredPageRefused:true,retainedFailures:2};
}catch(e){error=e instanceof Error?e.message:'fixture failed';}
finally{
  await Promise.all(links.map(l=>l.close()));for(const c of caches)c.close();rmSync(root,{recursive:true,force:true});
  const sum=(rows:{activeBytes:number}[])=>rows.reduce((a,r)=>a+r.activeBytes,0);
  const baseline=phaseRows.filter(r=>r.kind==='baseline'),success=phaseRows.filter(r=>r.kind!=='baseline'&&r.success);
  const result={complete:!error,qualified:false,error,inputSha256:sha(inputBytes),cutoff:input.cutoff,clock:replay?'replay-with-real-elapsed':'real-wall-clock',logicalReplayStart:logicalStart,wallAgeAtCompletionMs:Date.now()-input.cutoff,
    sourcePages:pins.map((p,i)=>({front:i,hash:sha(pages[i]),signedLength:pages[i].length})),phaseRows,lifecycle,reconnectCosts,adverse,
    totals:{baselineCopies:baseline.length,baselineActiveBytes:sum(baseline),receiptConfirmedCopies:success.length,confirmedCopyActiveBytes:sum(success),receiptIncrementalBytes:sum(success)-sum(baseline),
      failedCopies:phaseRows.filter(r=>!r.success).length,failedCopyActiveBytes:sum(phaseRows.filter(r=>!r.success)),actualArchiveActiveBytes:sum(phaseRows.filter(r=>r.kind!=='baseline')),
      sourceConnections:lifecycle.length,sourceLifecycleTcpBytes:lifecycle.reduce((a,r)=>a+r.closedBytes,0),sourceStrictFailures:lifecycle.filter(l=>!l.strict).length,
      reconnect: ['covered-and-unknown','after-source-recovery'].map(stage=>{const rows=reconnectCosts.filter(r=>r.stage===stage);return {stage,readers:rows.length,tcpBytes:rows.reduce((a,r)=>a+(r.stream.encryptedTcpBytes??0),0),maxMs:Math.max(...rows.map(r=>r.stream.elapsedMs)),strictFailures:rows.filter(r=>!r.stream.naturalClosePass).length};})},
    sources:Object.fromEntries(['scripts/dec026-two-origin-cache.ts','scripts/dec026-two-origin-cache-wire.ts','scripts/dec026-recovery-summary.ts','scripts/dec026-shared-page-wire.ts','scripts/dec026-closed-stream-proxy.ts'].map(p=>[p,sha(readFileSync(p))]))};
  console.log(JSON.stringify(result,null,2));if(error)process.exitCode=1;
}

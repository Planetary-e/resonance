/** Diagnostic only: fixed-route public SDK operations and signed packed feed. */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates,setDefaultCACertificates } from 'node:tls';
import { performance } from 'node:perf_hooks';
import WebSocket from 'ws';
import { createLeasedIndexV1,generateLeasedIndexKeyMaterialV1,createOriginalCommitmentV1,generateOriginalCommitmentKeyV1,serializeLeasedIndexOperationV1,createOfflineFetchRequestV1,createOfflineAckFetchRequestV1,parseOfflineDiscoveryDepositV1,parseOfflineDiscoveryAckV1,createRelayPeerRequestV1,createRelayPeerRequestFrameV1,relayTlsClientOptions } from '../packages/core/src/index.js';
import { createRelayServer,RateLimiter } from '../packages/relay/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createRelayClient } from '../packages/node/src/relay-client.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { waitForFeedCapacity } from './dec026-feed-admission-wait.js';
import { openFixtureRpcProxy } from './dec026-feed-rpc-proxy.js';
import { openGeometryFeed } from './dec026-feed-geometry-wire.js';
import { FixtureTicketIndex,FixtureTicketJournal,wakeTicket,deriveTicketKey } from './dec026-feed-tickets.js';
const n=Number(process.argv[2]??1);assert([1,2,8].includes(n));
const ordinaryTiming=process.argv[3]==='--ordinary-timing';
assert(process.argv[3]===undefined||ordinaryTiming,'unknown comparator option');
assert(!ordinaryTiming||[1,2].includes(n),'ordinary-timing comparison is bounded to one or two pairs');
const root=mkdtempSync(join(tmpdir(),'paced-feed-')),wholeStart=performance.now();
const ca=readFileSync('packages/relay/src/__tests__/fixtures/tls/test-ca.crt');
setDefaultCACertificates([...rootCertificates,ca]);
const tls={cert:readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.crt'),key:readFileSync('packages/relay/src/__tests__/fixtures/tls/localhost.key')};
const output=process.stdout.write.bind(process.stdout);process.stdout.write=((_:unknown,a?:any,b?:any)=>{(typeof a==='function'?a:b)?.();return true;}) as typeof process.stdout.write;
const elapsed=()=>Math.round(performance.now()-wholeStart);
const sleep=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
const relays:ReturnType<typeof createRelayServer>[]=[];
const proxies:Awaited<ReturnType<typeof openFixtureRpcProxy>>[]=[];
const fronts:any[]=[],entries:any[]=[],jobs:Promise<void>[]=[],rpcRows:any[]=[],rateRows:any[]=[],offers:any[]=[];
let calibrating:number|undefined,failure:string|undefined,phase='setup',tick=0;
const labels=new WeakMap<RateLimiter,number>(),snapshots=new Map<number,{limiter:RateLimiter,key:string,expiry:number,usage:Record<string,number>}>();
const nativeRate=RateLimiter.prototype.checkMany;
RateLimiter.prototype.checkMany=function(key,action,units){
 let role=labels.get(this);if(role===undefined){assert(calibrating!==undefined,'unattributed actual limiter');role=calibrating;labels.set(this,role);}
 const accepted=nativeRate.call(this,key,action,units),expiry=this.windowExpiresAt(key)!;
 let snap=snapshots.get(role);if(!snap||snap.expiry!==expiry){snap={limiter:this,key,expiry,usage:{}};snapshots.set(role,snap);}
 assert(snap.key===key,'unexpected additional source');if(accepted)snap.usage[action]=(snap.usage[action]??0)+units;
 rateRows.push({role,phase,action,units,accepted,atMs:elapsed(),windowExpiresInMs:expiry-Date.now()});return accepted;
};
const pairs=Array.from({length:n},(_,id)=>{
 const keys=generateLeasedIndexKeyMaterialV1(),index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'paced-feed',fingerprintEpoch:'pilot-static-v1',fingerprint:randomBytes(64),originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),createdAt:Date.now()-1000,expiresAt:Date.now()+600000},keys);
 const ownerOpts={path:join(root,'owner'+id),encryptionKey:randomBytes(32)},senderOpts={path:join(root,'sender'+id),encryptionKey:randomBytes(32)};
 const owner=OfflineRequestStore.open(ownerOpts),sender=OfflineRequestStore.open(senderOpts);owner.retainGeneration(index,keys);
 return {id,index,keys,owner,sender,ownerOpts,senderOpts,requestId:'',ack:'',start:0,done:0,commits:[] as number[],acks:[] as number[],receives:[] as number[],senderAck:0,settling:undefined as Promise<void>|undefined,clients:new Set<ReturnType<typeof createRelayClient>>(),keysByDirection:[Array.from({length:5},()=>randomBytes(32)),Array.from({length:5},()=>randomBytes(32))]};
});
const queues=Array.from({length:5},()=>[] as Buffer[]);
const originalDeposit=MailboxGenerationStore.prototype.depositPreauthorized,originalAck=MailboxGenerationStore.prototype.acknowledge;
function frontOf(store:any){const f=fronts.findIndex(f=>f.id===store.options.relayIdentity.did);assert(f>=0);return f;}
MailboxGenerationStore.prototype.depositPreauthorized=function(...args){const result=originalDeposit.apply(this,args);if(result.status==='stored'){
 const p=pairs.find(p=>p.requestId===parseOfflineDiscoveryDepositV1(args[0]).requestId);if(p){const f=frontOf(this);p.commits.push(elapsed());queues[f].push(wakeTicket(p.keysByDirection[0][f],1));}}
 return result;};
MailboxGenerationStore.prototype.acknowledge=function(...args){const result=originalAck.apply(this,args);if(result.status==='acknowledged'){
 const p=pairs.find(p=>p.requestId===parseOfflineDiscoveryAckV1(args[0]).requestId);if(p){const f=frontOf(this);p.acks.push(elapsed());queues[f].push(wakeTicket(p.keysByDirection[1][f],1));}}
 return result;};
async function rpc<T>(p:typeof pairs[number],f:number,sender:boolean,method:string,fn:(c:ReturnType<typeof createRelayClient>)=>Promise<T>){
 assert(p.start&&elapsed()-p.start<10000,'original operation deadline before dispatch');
 const c=createRelayClient({relayUrl:fronts[f].endpoint,privateEntryUrls:[entries[f%3].endpoint],fallbackUrls:[],...(ordinaryTiming?{}:{privateTraffic:{batchWindowMs:10,jitterMs:0}}),admissionCapabilityProvider:sender?fronts[f].funding.senderProvider:fronts[f].funding.receiverProvider});
 p.clients.add(c);const row:any={pair:p.id,front:f,entry:f%3,method,startedMs:elapsed(),finishedMs:0,ok:false};rpcRows.push(row);
 try{const result=await fn(c);assert(elapsed()-p.start<10000,'original operation deadline after reply');row.ok=true;if(result&&typeof result==='object'&&'status' in result){const status=String((result as any).status);row.status=['stored','already-stored','acknowledged','ok','pending','not_found','error','rejected'].includes(status)?status:'other';}return result;}
 catch(error){const message=error instanceof Error?error.message:'';row.failureKind=/rate.limit|cooldown|capacity/i.test(message)?'rate-or-capacity':/expir|deadline|timeout/i.test(message)?'deadline-or-expiry':/admission|capability|token/i.test(message)?'admission':/TLS|certificate/i.test(message)?'tls':'other';throw error;}
 finally{row.finishedMs=elapsed();c.disconnect();p.clients.delete(c);}
}
function ackQuery(p:typeof pairs[number]){const r=p.sender.listOutbox().find(r=>r.requestId===p.requestId)!;const secret=Buffer.from(r.senderSecretKey,'base64url');return createOfflineAckFetchRequestV1({offlineRequestId:r.requestId,clientLeaseId:r.clientLeaseId,generationId:r.generations[0].generationId,createdAt:Date.now(),expiresAt:Date.now()+Math.max(1,10000-(elapsed()-p.start))},{secretKey:secret,publicKey:secret.subarray(32)});}
async function react(p:typeof pairs[number],f:number,sender:boolean){
 if(sender){if(p.senderAck)return;if(p.settling)return p.settling;p.settling=(async()=>{const result=await rpc(p,f,true,'sender-ack-fetch',c=>c.fetchOfflineDiscoveryAck(ackQuery(p)));assert(result.status==='acknowledged'&&result.ackBytes===p.ack);p.sender.recordGenerationAck(p.requestId,result.ackBytes);p.senderAck=elapsed();})();try{await p.settling;}finally{p.settling=undefined;}return;}
 const createdAt=Date.now(),q=createOfflineFetchRequestV1({index:p.index,createdAt,expiresAt:createdAt+Math.max(1,10000-(elapsed()-p.start))},p.keys);
 const deposits=await rpc(p,f,false,'recipient-fetch',c=>c.fetchOfflineDiscovery(q));assert.equal(deposits.length,1);
 const got=p.owner.receive(deposits[0],Date.now(),{relayId:fronts[f].id,relayUrl:fronts[f].endpoint});if(p.ack)assert.equal(got.ackBytes,p.ack);p.ack=got.ackBytes;p.receives.push(elapsed());
 const ack=await rpc(p,f,false,'recipient-ack',c=>c.acknowledgeOfflineDiscovery(got.ackBytes));assert.equal(ack.status,'ok');if(p.owner.pendingAcks().includes(got.ackBytes))p.owner.markAcknowledged(got.ackBytes);else assert(p.owner.listInbox().some(row=>row.requestId===p.requestId&&row.deliveredAcks?.includes(got.ackBytes)),'exact already-retired local ACK required');
}
const caches=Array.from({length:16},()=>new FixtureTicketIndex<{p:typeof pairs[number],f:number,sender:boolean}>()),journals=Array.from({length:16},(_,i)=>new FixtureTicketJournal(join(root,'journal'+i)));
let wire:Awaited<ReturnType<typeof openGeometryFeed>>|undefined,timer:ReturnType<typeof setInterval>|undefined;
function receive(id:number,frame:Buffer){for(let offset=0;offset<frame.length;offset+=32){const f=Math.floor(offset/128),hit=caches[id].eligible(f,frame.subarray(offset,offset+32));if(!hit)continue;
 const scope=String(f);if(!journals[id].claim(scope,hit.ordinal))continue;hit.consume();const job=react(hit.scope.p,f,hit.scope.sender).then(()=>journals[id].completed(scope,hit.ordinal)).catch(()=>{failure??='routed-reaction-failed';});jobs.push(job);}}
const reservation=[21,21,12,8,8,8,8,8],held=Array(8).fill(0),admissionRows:any[]=[];
function room(){return reservation.every((r,i)=>{const s=snapshots.get(i)!;const used=Date.now()>=s.expiry?0:(s.usage.discovery??0);const search=Date.now()>=s.expiry?0:(s.usage.search??0);return used+held[i]+r<=60&&search+(i>=3?2:0)<=30;});}
async function offer(p:typeof pairs[number]){
 p.start=elapsed();const row={pair:p.id,offeredMs:offers[0]?.offeredMs??p.start,admittedMs:p.start,completedMs:0,ok:false};offers.push(row);
 const timeout=setTimeout(()=>{failure??='original-ten-second-deadline';for(const c of p.clients)c.disconnect();},10000);
 try{
 const made=p.sender.createDeposit({index:p.index,requestNonce:randomBytes(16),payload:'bounded routed wave',replyCapability:'bounded reply',createdAt:Date.now(),expiresAt:Date.now()+60000,destinations:fronts.map(f=>({relayId:f.id,relayUrl:f.endpoint})),reserveAdmission:r=>{const f=fronts.find(f=>f.endpoint===r.relayUrl)!;return f.funding.senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding});}});p.requestId=made.requestId;
 const send=p.sender.beginSend(made.requestId,made.generationId);
 await Promise.all(fronts.map(async(f,i)=>{const result=await rpc(p,i,true,'deposit',c=>c.depositOfflineDiscoveryReserved(send.depositBytes,p.sender.reservationFor(made.requestId,made.generationId,f.id,f.endpoint)));assert(result.status==='stored'&&result.receipt);p.sender.recordReceipt(made.requestId,result.receipt);}));
 while(!failure&&(!p.senderAck||p.acks.length<5||p.receives.length<5||p.clients.size))await sleep(5);
 assert(!failure);p.done=elapsed();assert(p.done-p.start<10000);row.ok=true;
 }catch{failure??='routed-offer-failed';}finally{clearTimeout(timeout);row.completedMs=elapsed();for(let i=0;i<8;i++)held[i]-=reservation[i];}
}
try{
 for(let i=0;i<8;i++){
 const host=i<3?'127.0.0.1':'::1',proxy=await openFixtureRpcProxy(host),endpoint=proxy.endpoint,path=join(root,'relay'+i);proxies.push(proxy);
 if(i>=3){const leased=new LeasedIndexStore();for(const p of pairs)assert.equal(leased.apply(serializeLeasedIndexOperationV1(p.index),Date.now()).status,'accepted');leased.save(join(path,'client-held'));}
 const funding=i>=3?await createHandoffAdmission(join(root,'funding'+i),endpoint,Math.max(3,3*n)):undefined;
 const relay=createRelayServer({port:0,host,persistDir:path,identityPassphrase:'bounded routed fixture',tls,...(ordinaryTiming?{}:{privateEntryMix:false,privateReplyMix:false}),admissionVerifier:funding?.destinationVerifier,relayDiscovery:{endpoints:[endpoint],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}}});relays.push(relay);await relay.start();proxy.forward(relay.getListeningPort()!);
 const data={endpoint,id:relay.getRelayDescriptor()!.relayId,funding,relay};(i<3?entries:fronts).push(data);
 calibrating=i;const ws=new WebSocket(endpoint,{...relayTlsClientOptions,ca,agent:false,rejectUnauthorized:true,perMessageDeflate:false});await once(ws,'open');const response=once(ws,'message',{signal:AbortSignal.timeout(5000)});ws.send(JSON.stringify(createRelayPeerRequestFrameV1(createRelayPeerRequestV1({supportedGroups:['public']}))));await response;ws.close();await once(ws,'close');assert(snapshots.has(i));calibrating=undefined;
 }
 for(const e of entries)for(const f of fronts)assert.equal(e.relay.observeRelayDescriptor(f.relay.getRelayDescriptor()!),'accepted');
 for(const p of pairs)for(let direction=0;direction<2;direction++)for(let f=0;f<5;f++){
 p.keysByDirection[direction][f]=deriveTicketKey(p.keysByDirection[direction][f],fronts[f].id,p.index.signature,String(direction),'fixed-route-'+f%3,p.index.expiresAt);
 const id=p.id+direction*8;caches[id].register(f,p.keysByDirection[direction][f],{p,f,sender:!!direction},()=>Date.now()<p.index.expiresAt&&!!p.start&&elapsed()-p.start<10000);}
 wire=await openGeometryFeed(2,receive,true);phase='offered';for(const proxy of proxies)proxy.phase('offered-and-recovery');const offeredAt=elapsed(),waveOrigin=performance.now();
 timer=setInterval(()=>{tick++;wire!.publish(queues.map(q=>Buffer.concat(Array.from({length:4},()=>q.shift()??randomBytes(32)))));},1000);
 const active=new Set<Promise<void>>();
 for(const p of pairs){while(!failure&&!room()){
 const expiry=Math.min(...[...snapshots.values()].filter(s=>s.expiry>Date.now()).map(s=>s.expiry));const wait=Math.max(1,expiry-Date.now());admissionRows.push({pair:p.id,atMs:elapsed(),waitUntilMs:Number.isFinite(wait)?elapsed()+wait:null,waitReason:Number.isFinite(wait)?'native-window-or-active-release':'active-release-only',held:[...held]});
 await waitForFeedCapacity(active,wait);
 }
 if(failure)break;for(let i=0;i<8;i++)held[i]+=reservation[i];const job=offer(p);active.add(job);void job.finally(()=>active.delete(job));}
 await Promise.all(active);await Promise.all(jobs);clearInterval(timer);timer=undefined;await sleep(100);wire.verify(tick);const closed=await wire.closed();wire=undefined;
 const rpcStreams=await Promise.all(proxies.map(async(proxy,role)=>({role,records:await proxy.audit(false)})));
 for(const row of offers)row.offeredMs=offeredAt;
 const reopened=pairs.filter(p=>p.done).map(p=>{p.owner.close();p.sender.close();const owner=OfflineRequestStore.open(p.ownerOpts),sender=OfflineRequestStore.open(p.senderOpts);try{return{pair:p.id,inboxRows:owner.listInbox().length,pendingAcks:owner.pendingAcks().length,exactSenderAck:sender.listOutbox().some(r=>r.state==='acknowledged'&&r.generations[0].ackBytes===p.ack)};}finally{owner.close();sender.close();}});
 output(JSON.stringify({kind:ordinaryTiming?'paced-signed-packed-feed-ordinary-timing':'paced-signed-packed-feed-real-two-hop',...(ordinaryTiming?{timingProfile:{relayEntryMix:'ordinary default (option omitted)',relayReplyMix:'ordinary default (option omitted)',sdkTraffic:'ordinary default (option omitted)'},comparatorSource:'cac132a',baselineEvidence:'816ec45'}:{}),qualified:false,pairs:n,failure:failure??null,wholeElapsedMs:elapsed(),offeredElapsedMs:Math.round(performance.now()-waveOrigin),offers,admissionRows,rpcRows,rateRows,rpcStreams,postCommitCounts:pairs.map(p=>({pair:p.id,deposits:p.commits.length,recipientReceives:p.receives.length,relayAcks:p.acks.length,senderAck:p.senderAck,activeMs:p.done?p.done-p.start:null})),reopened,feed:{ticks:tick,remainingQueuedTickets:queues.map(q=>q.length),...closed},admissions:fronts.map(f=>f.funding.stats()),reservationPerEntryAndDestination:reservation,source:['scripts/dec026-paced-feed-path.ts','packages/relay/src/private-entry-mix.ts','packages/node/src/private-traffic-scheduler.ts','scripts/dec026-feed-geometry-wire.ts','scripts/dec026-feed-origin-batch.ts','packages/relay/src/rate-limiter.ts','packages/relay/src/server.ts','packages/node/src/private-relay-client.ts','packages/node/src/relay-client.ts','scripts/dec026-feed-tickets.ts','scripts/dec026-feed-rpc-proxy.ts','scripts/dec026-feed-admission-wait.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'].map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')})),limits:'Controlled fixed routes f%3, not independent random qualification. One-process real relays/stores/wallets/clients; initial publication and wake grants locally preinstalled. Feed31proxy streams signed and naturally closed; transient RPC proxy bytes include setup and all closed streams; strict natural-close failures retained, not packet upper bounds. Real rate gate includes calibration. Conservative complete-operation discovery reservation, no rate changes. No full workload, content, lifetime/replay/issuer/physical qualification.'},null,2)+'\n');
}finally{
 if(timer)clearInterval(timer);for(const p of pairs)for(const c of p.clients)c.disconnect();if(wire)await wire.closed();for(const r of relays.reverse())await r.stop({graceful:false});for(const proxy of proxies)await proxy.close();for(const f of fronts)await f.funding.close();for(const p of pairs){p.owner.close();p.sender.close();}RateLimiter.prototype.checkMany=nativeRate;MailboxGenerationStore.prototype.depositPreauthorized=originalDeposit;MailboxGenerationStore.prototype.acknowledge=originalAck;process.stdout.write=output;rmSync(root,{recursive:true,force:true});
}

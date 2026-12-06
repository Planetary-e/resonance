/** Component qualification only: real WSS wake, original durable sender ACK path, no product changes. */
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
 generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,
 createLeasedIndexV1,createOriginalCommitmentV1,serializeLeasedIndexOperationV1,
 createOfflineAckFetchRequestV1,verifyOfflineAckFetchRequestV1,createOfflineFetchRequestV1,
 createAdmissionRequestBindingV2,parseOfflineDiscoveryDepositV1,parseOfflineDiscoveryAckV1,
 parseClientHeldFrameV1,OFFLINE_ACK_FETCH_FRAME_TYPE,OFFLINE_FETCH_FRAME_TYPE,OFFLINE_ACK_FRAME_TYPE,
 createMessage,serializeMessage,parseMessage,verifyMessage,
} from '../packages/core/src/index.js';
import { RateLimiter } from '../packages/relay/src/rate-limiter.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { openFixtureWakeWire } from './dec026-wake-wire-fixture.js';
const root=mkdtempSync(join(tmpdir(),'dec026-sender-wake-')),senderKey=randomBytes(32),ownerKey=randomBytes(32);
let now=Date.now(),assertions=0;const controls:string[]=[],events:{stage:string;ordinal:number}[]=[];
const check=(x:unknown,label:string)=>{assert.ok(x,label);assertions++;controls.push(label);};
const event=(stage:string)=>events.push({stage,ordinal:events.length});
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const identity=generateIdentity(),keys=generateLeasedIndexKeyMaterialV1(),endpoint='wss://known-ack-front.example.test/';
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'sender-wake-fixture',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(7),originalCommitment:createOriginalCommitmentV1(Buffer.from('synthetic own record'),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:now+600000},keys);
const leased=new LeasedIndexStore();assert(leased.apply(serializeLeasedIndexOperationV1(index),now).status==='accepted');
const credentials=await createHandoffAdmission(join(root,'funding'),endpoint,16);
const options={directory:join(root,'mailbox'),relayIdentity:identity,currentIndex:(_:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(index.clientLeaseId),authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),verifyAdmission:()=>false};
let store=new MailboxGenerationStore(options),sender=OfflineRequestStore.open({path:join(root,'sender.json'),encryptionKey:senderKey,now:()=>now});
let owner=OfflineRequestStore.open({path:join(root,'owner.json'),encryptionKey:ownerKey,now:()=>now});owner.retainGeneration(index,keys);
const wire=await openFixtureWakeWire();let wireClosed=false;async function closeWire(){if(wireClosed)return;wireClosed=true;await wire.close();}let listener:any,online=true,consent=true,lastHint='';
const senderRate=new RateLimiter();
const counts={senderSearchGateUnits:0,deposits:0,ownerScopedFetches:0,ownerACKCommits:0,duplicateOwnerACKs:0,senderRegistrations:0,registrationReadsCharged:0,registrationPendingChecks:0,targetedACKFetches:0,pendingACKReads:0,notFoundACKReads:0,senderACKCommits:0,duplicateSenderACKChecks:0,hintsPrepared:0,hintsAccepted:0,hintsRejected:0,wakesDroppedBeforeSend:0,settledRegistrationSkipped:0,idleTicks:0,periodicQueries:0,globalInboxScans:0};
function entry(requestId:string){const row=sender.listOutbox().find(x=>x.requestId===requestId);assert(row,'original sender outbox exists');return row;}
function requestScope(requestId:string){const row=entry(requestId),original=JSON.parse(row.originalRequestBytes),secretKey=Uint8Array.from(Buffer.from(row.senderSecretKey,'base64url'));return createOfflineAckFetchRequestV1({offlineRequestId:requestId,clientLeaseId:row.clientLeaseId,generationId:row.generations[0].generationId,createdAt:now,expiresAt:Math.min(original.expiresAt,now+10000)},{secretKey,publicKey:secretKey.slice(32)});}
function valid(q:any){
 if(!online||!consent||!verifyOfflineAckFetchRequestV1(q)||now<q.createdAt||now>=q.expiresAt)return false;
 const row=sender.listOutbox().find(x=>x.requestId===q.offlineRequestId),gen=row?.generations.find(g=>g.generationId===q.generationId);
 if(!row||!gen||gen.ackBytes||row.clientLeaseId!==q.clientLeaseId||q.senderRequestKey!==Buffer.from(row.senderSecretKey,'base64url').subarray(32).toString('base64'))return false;
 return JSON.parse(row.originalRequestBytes).expiresAt>now;
}
async function paidACKRead(q:any,registration=false,foreignKeyControl=false){
 assert(verifyOfflineAckFetchRequestV1(q)&&now>=q.createdAt&&now<q.expiresAt);if(!foreignKeyControl)assert(valid(q),'exact pending sender generation remains authorized');
 const admission=credentials.senderProvider({relayUrl:endpoint,action:'mailbox-fetch',requestBinding:createAdmissionRequestBindingV2('mailbox-fetch',q)});
 const frame=parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FETCH_FRAME_TYPE,request:q,admission})) as any;
 const decision=await credentials.destinationVerifier.verifyAndSpend(frame.admission,{action:'mailbox-fetch',requestBinding:createAdmissionRequestBindingV2('mailbox-fetch',frame.request),now});assert(decision.status==='accepted');
 if(!foreignKeyControl)assert(valid(q));if(registration)counts.registrationReadsCharged++;else counts.targetedACKFetches++;
 assert(senderRate.check('fixture-sender','search'),'unchanged original ACK-fetch search gate');counts.senderSearchGateUnits++;const result=store.fetchAck(frame.request,now);if(result.status==='pending')counts.pendingACKReads++;if(result.status==='not_found')counts.notFoundACKReads++;
 return result;
}
function signedHint(scope:any,signer=identity,scopeOverride?:string){return serializeMessage(createMessage('fixture-sender-ack-wake',{version:1,scope:scopeOverride??hash(JSON.stringify(scope)),expiresAt:scope.expiresAt},signer));}
async function acceptHint(l:any,raw:string){
 if(Buffer.byteLength(raw)>2048){counts.hintsRejected++;return false;}
 try{const m=parseMessage(raw),p=m.payload as any;
  if(listener!==l||!l.active||!valid(l.request)||!verifyMessage(m)||m.from!==identity.did||m.type!=='fixture-sender-ack-wake'||Object.keys(p).sort().join()!=='expiresAt,scope,version'||p.version!==1||p.scope!==hash(JSON.stringify(l.request))||p.expiresAt!==l.request.expiresAt){counts.hintsRejected++;return false;}
  l.active=false;listener=undefined;counts.hintsAccepted++;event('authenticated-sender-hint-accepted');
  const q=requestScope(l.request.offlineRequestId),result=await paidACKRead(q);if(result.status!=='acknowledged'){event('hint-had-no-durable-ACK');return false;}
  const ack=parseOfflineDiscoveryAckV1(result.ackBytes);assert(ack.requestId===q.offlineRequestId&&ack.clientLeaseId===q.clientLeaseId&&ack.generationId===q.generationId);
  sender.recordGenerationAck(q.offlineRequestId,result.ackBytes);counts.senderACKCommits++;event('sender-exact-generation-ACK-durable');
  sender.close();sender=OfflineRequestStore.open({path:join(root,'sender.json'),encryptionKey:senderKey,now:()=>now});
  check(entry(q.offlineRequestId).state==='acknowledged'&&entry(q.offlineRequestId).generations[0].ackBytes===result.ackBytes,'reopened original sender store has exact original durable ACK');event('sender-reopened-exact-ACK');return true;
 }catch{counts.hintsRejected++;return false;}
}
async function wake(drop=false){
 const l=listener;if(!l?.active||!valid(l.request))return;
 const present=store.fetchAck(l.request,now);if(present.status!=='acknowledged')return;
 const reopened=new MailboxGenerationStore(options),again=reopened.fetchAck(l.request,now);check(again.status==='acknowledged'&&again.ackBytes===present.ackBytes,'relay journal reopens exact ACK before wake');event('relay-ACK-reopened-before-wake');
 lastHint=signedHint(l.request);counts.hintsPrepared++;event('sender-wake-prepared');
 if(drop){l.active=false;listener=undefined;wire.disconnect(0);counts.wakesDroppedBeforeSend++;return;}
 assert(await wire.push(0,lastHint),'authentic sender wake must complete exact ACK path');
}
async function register(requestId:string,beforeInstall?:()=>Promise<void>){
 if(entry(requestId).generations.every(g=>g.ackBytes)){counts.settledRegistrationSkipped++;return;}
 const request=requestScope(requestId);await paidACKRead(request,true);if(beforeInstall)await beforeInstall();assert(valid(request));
 if(listener)listener.active=false;const l={request,active:true};
 await wire.bind(0,raw=>acceptHint(l,raw));listener=l;counts.senderRegistrations++;event('sender-listener-installed');
 // Install + synchronous durable check closes the local commit/registration gap.
 const present=store.fetchAck(request,now);counts.registrationPendingChecks++;event('sender-durable-pending-check');if(present.status==='acknowledged')await wake();return l;
}
async function createAndCommit(){
 const made=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'synthetic bounded incoming request',replyCapability:'bounded reply',createdAt:now,expiresAt:now+60000,destinations:[{relayId:identity.did,relayUrl:endpoint}],reserveAdmission:r=>credentials.senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding})});
 const send=sender.beginSend(made.requestId,made.generationId),reservation=send.reservations[0],deposit=parseOfflineDiscoveryDepositV1(send.depositBytes);
 const decision=await credentials.destinationVerifier.verifyAndSpend(reservation.admission,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',deposit),now});assert(decision.status==='accepted');
 const result=store.depositPreauthorized(send.depositBytes,reservation.admission,now);assert(result.status==='stored'&&result.receipt);sender.recordReceipt(made.requestId,result.receipt);counts.deposits++;return made;
}
async function ownerReceiveAndACK(made:any,emit=true,drop=false){
 const q=createOfflineFetchRequestV1({index,createdAt:now,expiresAt:now+10000},keys),admission=credentials.receiverProvider({relayUrl:endpoint,action:'mailbox-fetch',requestBinding:createAdmissionRequestBindingV2('mailbox-fetch',q)});
 const f=parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_FETCH_FRAME_TYPE,request:q,admission})) as any;
 const decision=await credentials.destinationVerifier.verifyAndSpend(f.admission,{action:'mailbox-fetch',requestBinding:createAdmissionRequestBindingV2('mailbox-fetch',f.request),now});assert(decision.status==='accepted');counts.ownerScopedFetches++;
 check(store.fetch(q.mailboxId,now).includes(made.depositBytes),'original scoped owner fetch contains exact deposit');
 const received=owner.receive(made.depositBytes,now,{relayId:identity.did,relayUrl:endpoint});check(received.status==='committed','owner durably receives before ACK');event('owner-inbox-durable');
 const frame=parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FRAME_TYPE,ackBytes:received.ackBytes})) as any;
 check(store.acknowledge(frame.ackBytes,now).status==='acknowledged','original recipient-signed ACK durably accepted');counts.ownerACKCommits++;event('relay-original-ACK-durable');owner.markAcknowledged(received.ackBytes);
 if(emit)await wake(drop);return received.ackBytes;
}
try{
 now=Date.now();const A=await createAndCommit(),B=await createAndCommit();
 const pre=await paidACKRead(requestScope(A.requestId));check(pre.status==='pending'&&entry(A.requestId).generations[0].ackBytes===null,'paid sender read remains pending before owner ACK');
 const first=await register(A.requestId);const frames=wire.counts.serverPushFrames;await wake();check(wire.counts.serverPushFrames===frames,'pending state cannot manufacture ACK wake');
 const idle={reads:counts.targetedACKFetches,frames:wire.counts.serverPushFrames};await new Promise(r=>setTimeout(r,200));for(let i=0;i<100;i++)counts.idleTicks++;
 check(counts.targetedACKFetches===idle.reads&&wire.counts.serverPushFrames===idle.frames,'idle awaiting original ACK causes no repeated reads or messages');
 const originalA=await ownerReceiveAndACK(A);check(entry(A.requestId).state==='acknowledged','correct exact original generation completes sender');
 assert.throws(()=>sender.recordGenerationAck(B.requestId,originalA));assertions++;controls.push('original sender guard rejects correct signature bound to another request');check(entry(B.requestId).generations[0].ackBytes===null,'wrong binding cannot complete pending request');
 const reads=counts.targetedACKFetches;check(!await wire.push(0,lastHint)&&counts.targetedACKFetches===reads,'duplicate WSS wake dispatches no fresh ACK read');
 check(store.acknowledge(originalA,now).status==='duplicate','original duplicate recipient ACK guard');counts.duplicateOwnerACKs++;await wake();
 sender.recordGenerationAck(A.requestId,originalA);counts.duplicateSenderACKChecks++;check(entry(A.requestId).generations[0].ackBytes===originalA,'exact sender ACK commit is idempotent');
 const beforeSkipped=wire.counts.clientInitiatedConnections;await register(A.requestId);check(wire.counts.clientInitiatedConnections===beforeSkipped,'already settled generation requires no new registration');
 const second=await register(B.requestId);assert(second);const beforeWrongHints=counts.targetedACKFetches;check(!await wire.push(0,signedHint(second.request,identity,hash(JSON.stringify(first!.request)))),'signed wake with wrong binding refused');
 check(!await wire.push(0,signedHint(second.request,generateIdentity())),'wrong signer wake refused');check(counts.targetedACKFetches===beforeWrongHints,'wrong hint binding/signer cannot spend a fresh ACK read');
 const foreign=generateSigningKeyPair(),q=requestScope(B.requestId),wrongKey=createOfflineAckFetchRequestV1({offlineRequestId:q.offlineRequestId,clientLeaseId:q.clientLeaseId,generationId:q.generationId,createdAt:now,expiresAt:now+10000},foreign);
 check(!valid(wrongKey),'local scope requires exact archived sender key');check((await paidACKRead(wrongKey,false,true)).status==='not_found','original relay ACK read guard rejects another signed sender key');
 const originalB=await ownerReceiveAndACK(B,true,true);check(entry(B.requestId).generations[0].ackBytes===null,'dropped wake leaves sender honestly pending despite durable relay ACK');
 online=false;wire.reset();sender.close();sender=OfflineRequestStore.open({path:join(root,'sender.json'),encryptionKey:senderKey,now:()=>now});store=new MailboxGenerationStore(options);
 check(entry(A.requestId).generations[0].ackBytes===originalA&&entry(B.requestId).generations[0].ackBytes===null,'restart preserves completed A and unresolved B independently');
 online=true;await register(B.requestId);check(entry(B.requestId).generations[0].ackBytes===originalB,'reconnect install plus pending check recovers exact ACK without scan');
 const C=await createAndCommit(),obsolete=await register(C.requestId);assert(obsolete);now=obsolete.request.expiresAt;await assert.rejects(paidACKRead(obsolete.request));assertions++;controls.push('expired original read scope refuses before fresh funding');const afterExpiry=wire.counts.serverPushFrames;await wake();check(wire.counts.serverPushFrames===afterExpiry,'expired subscription cannot emit ACK hint');
 if(listener)listener.active=false;listener=undefined;wire.reset();
 check(counts.senderSearchGateUnits===counts.registrationReadsCharged+counts.targetedACKFetches,'all paid ACK reads preserve original search gate');
 check(sender.listInbox().length===0&&counts.globalInboxScans===0&&counts.periodicQueries===0,'sender ACK flow never scans unrelated inboxes');
 check(entry(C.requestId).generations[0].ackBytes===null,'unacknowledged deposit stays unresolved');
 owner.close();owner=OfflineRequestStore.open({path:join(root,'owner.json'),encryptionKey:ownerKey,now:()=>now});check(owner.listInbox().length===2&&owner.pendingAcks().length===0,'owner exact durable ACK state survives restart');
 await closeWire();check(wire.counts.serverPushFrames===wire.counts.clientReceivedFrames&&wire.counts.clientApplicationFrames===0,'all actual signed wake frames observed with no reverse application messages');
 const completed=events.map((e,i)=>e.stage==='sender-exact-generation-ACK-durable'?i:-1).filter(i=>i>=0);check(completed.length===2&&completed.every(i=>{const accepted=events.slice(0,i).map(e=>e.stage).lastIndexOf('authenticated-sender-hint-accepted');const reopened=events.slice(0,accepted).map(e=>e.stage).lastIndexOf('relay-ACK-reopened-before-wake');return reopened>=0&&accepted>reopened&&i>accepted;}),'both observed sender commits follow reopened relay ACK and authenticated wake');
 const sourcePaths=['scripts/dec026-sender-ack-wake-control.ts','scripts/dec026-wake-wire-fixture.ts','packages/node/src/offline-request-store.ts','packages/relay/src/mailbox-generation-store.ts','packages/relay/src/rate-limiter.ts','packages/core/src/client-held-rpc-v1.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
 console.log(JSON.stringify({kind:'isolated-sender-ACK-wake-control',qualified:false,componentControlPassed:true,productChanges:0,assertions,controls,counts,events,wire:wire.counts,realSocketShutdownJoined:wireClosed,
  scope:{knownACKHoldingFronts:1,maximumListeners:1,oneUsePerListener:true,registrationLifetimeMs:10000,initialTokensPerRole:16},
  durable:{exactCompletedGenerations:2,pendingGenerations:1,ownerInboxRecords:2},admission:credentials.stats(),inventory:credentials.inventory(),
  registrationAuthority:'fresh scoped read charging is a fixture assumption, not existing remote subscription permission',
  boundary:'actual client-initiated trusted local WSS carries signed wakes only; admission/fetch/store/ACK calls are in-process, not private-routing or physical-wire qualification',
  savedFiveFrontReadsClaimed:0,quotaThresholdChanges:0,source:sourcePaths.map(path=>({path,sha256:hash(readFileSync(path,'utf8'))}))},null,2));
}finally{if(listener)listener.active=false;await closeWire();owner.close();sender.close();await credentials.close();rmSync(root,{recursive:true,force:true});}

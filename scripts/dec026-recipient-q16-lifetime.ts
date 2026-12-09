/** Independent healthy q16 lifetime. No product protocol/limits or cross-front read shortcut. */
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
 generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,publicKeyToDid,
 createLeasedIndexV1,createLeasedIndexGenerationIdV1,createOriginalCommitmentV1,serializeLeasedIndexOperationV1,isLeasedIndexActiveV1,
 createLeasedIndexLookupRequestV1,createOfflineFetchRequestV1,createOfflineAckFetchRequestV1,
 createOfflineDiscoveryRequestV1,encryptOfflineDiscoveryRequestV1,createOfflineDiscoveryDepositV1,serializeOfflineDiscoveryDepositV1,
 createAdmissionRequestBindingV2,parseOfflineDiscoveryDepositV1,parseClientHeldFrameV1,verifyOfflineDiscoveryAckForDepositV1,parseOfflineDiscoveryAckV1,
 LEASED_INDEX_LOOKUP_FRAME_TYPE,LEASED_INDEX_OPERATION_FRAME_TYPE,OFFLINE_FETCH_FRAME_TYPE,OFFLINE_ACK_FRAME_TYPE,
 createMessage,serializeMessage,parseMessage,verifyMessage,
} from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { issueFixtureWakeCoupon } from './dec026-fixture-wake-coupon.js';
import { openFixtureWakeWire } from './dec026-wake-wire-fixture.js';
assert(process.argv.slice(2).every(arg=>arg==='--lost-hint'),'unknown q16 control option');
const lostHint=process.argv.includes('--lost-hint');
const root=mkdtempSync(join(tmpdir(),'dec026-q16-')),ownerKey=randomBytes(32),senderKey=randomBytes(32),keys=generateLeasedIndexKeyMaterialV1();
const ordinaryAllocations=[25,25,25,24,24],fronts:any[]=[],records:any[]=[],rows:any[]=[];let now=Date.now(),assertions=0;
const controls:string[]=[];const check=(x:unknown,label:string)=>{assert.ok(x,label);assertions++;controls.push(label);};
const hash=(raw:string)=>createHash('sha256').update(raw).digest('hex');
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'q16-lifetime',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(7),originalCommitment:createOriginalCommitmentV1(Buffer.from('synthetic own record'),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:now+600000},keys);
let owner=OfflineRequestStore.open({path:join(root,'owner.json'),encryptionKey:ownerKey,now:()=>now});owner.retainGeneration(index,keys);
let sender=OfflineRequestStore.open({path:join(root,'sender.json'),encryptionKey:senderKey,now:()=>now});
const wire=await openFixtureWakeWire();let wireClosed=false;async function closeWire(){if(wireClosed)return;wireClosed=true;await wire.close();}
const counts={receivedHintFrames:0,discardedHintFrames:0,acceptedHintFrames:0,gappedSequencesAccepted:0,rejectedHintFrames:0,relayPendingChecks:0,relayRetryFrames:0,capClosures:0,paidCatchups:0,emptyPaidReads:0,nonemptyPaidReads:0,grantRenewals:0,publicationSetupAdmissions:0,wakeCouponsVerifiedAndBound:0,routeRegistrations:0,deposits:0,paidTargetedFetches:0,receiveCalls:0,committedReceives:0,duplicateReceives:0,durableACKs:0,exactPerFrontACKVerifications:0,globalInboxScans:0,perSuccessRegistrations:0};
async function admit(front:any,ownerRole:boolean,action:any,request:any){now=Date.now();const provider=ownerRole?front.credentials.receiverProvider:front.credentials.senderProvider;const admission=provider({relayUrl:front.endpoint,action,requestBinding:createAdmissionRequestBindingV2(action,request)});const result=await front.credentials.destinationVerifier.verifyAndSpend(admission,{action,requestBinding:createAdmissionRequestBindingV2(action,request),now});assert(result.status==='accepted');return admission;}
async function setup(front:any){
 for(const stage of ['absent','write','readback']){
  if(stage==='write'){
   const admission=await admit(front,true,'publication-write',index);parseClientHeldFrameV1(JSON.stringify({type:LEASED_INDEX_OPERATION_FRAME_TYPE,operationBytes:serializeLeasedIndexOperationV1(index),admission}));
   assert(front.leased.apply(serializeLeasedIndexOperationV1(index),now).status==='accepted');
  }else{
   const q=createLeasedIndexLookupRequestV1({publicationId:index.publicationId,createdAt:now,expiresAt:now+10000},generateSigningKeyPair());
   const admission=await admit(front,true,'search',q);parseClientHeldFrameV1(JSON.stringify({type:LEASED_INDEX_LOOKUP_FRAME_TYPE,request:q,admission}));const raw=front.leased.getExactBytes(index.publicationId)??null;
   check(stage==='absent'?raw===null:raw===serializeLeasedIndexOperationV1(index),'real initial lookup/write/readback preserves exact publication');
  }
  counts.publicationSetupAdmissions++;
 }
}
function grantActive(front:any){const g=front.grant.payload;return front.paid&&verifyMessage(front.grant)&&front.grant.from===publicKeyToDid(keys.signingKeyPair.publicKey)&&g.publication===index.publicationId&&g.generation===createLeasedIndexGenerationIdV1(index)&&g.front===front.identity.did&&g.attempts===16&&now>=g.start&&now<g.end&&isLeasedIndexActiveV1(index,now)&&front.leased.currentByPublication(index.publicationId)?.signature===index.signature;}
function freshSequence(sequence:unknown,highWater:number){return Number.isSafeInteger(sequence)&&Number(sequence)>highWater&&Number(sequence)<=16;}
async function fetchAndACK(front:any){
 now=Date.now();assert(grantActive(front),'current grant before paid catch-up/read');
 const q=createOfflineFetchRequestV1({index,createdAt:now,expiresAt:Math.min(now+10000,index.expiresAt)},keys),admission=await admit(front,true,'mailbox-fetch',q);
 parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_FETCH_FRAME_TYPE,request:q,admission}));assert(grantActive(front)&&now<q.expiresAt);counts.paidTargetedFetches++;
 const deposits=front.store.fetch(q.mailboxId,now);check(deposits.length<=1,'each independent front fetch is bounded to its current committed arrival');
 if(deposits.length)counts.nonemptyPaidReads++;else counts.emptyPaidReads++;
 for(const bytes of deposits){const deposit=parseOfflineDiscoveryDepositV1(bytes),known=records.find(r=>r.requestId===deposit.requestId);assert(known&&known.depositBytes===bytes);
  const received=owner.receive(bytes,now,{relayId:front.identity.did,relayUrl:front.endpoint});counts.receiveCalls++;
  if(received.status==='committed')counts.committedReceives++;else counts.duplicateReceives++;
  if(!known.ackBytes)known.ackBytes=received.ackBytes;check(known.ackBytes===received.ackBytes,'all fronts receive exact original owner ACK despite local duplicate guard');
  const ackFrame=parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FRAME_TYPE,ackBytes:received.ackBytes})) as any;
  check(front.store.acknowledge(ackFrame.ackBytes,now).status==='acknowledged','each independent front durably accepts original ACK');counts.durableACKs++;owner.markAcknowledged(received.ackBytes);
 }
}
function receive(front:any,raw:string):Promise<boolean>{
 let accepted=false;counts.receivedHintFrames++;
 const job=front.handling.then(async()=>{
  now=Date.now();const message=parseMessage(raw),p=message.payload as any;
  if(!grantActive(front)||!verifyMessage(message)||message.from!==front.identity.did||message.type!=='fixture-q16-wake'||!p||Object.keys(p).sort().join()!=='receipt,sequence'||p.receipt!==front.receipt||!freshSequence(p.sequence,front.accepted)){counts.rejectedHintFrames++;return;}
  if(lostHint&&!front.firstDiscarded){front.firstDiscarded=true;counts.discardedHintFrames++;return;}
  if(p.sequence>front.accepted+1){check(p.sequence!==front.accepted+1,'real authenticated post-loss sequence would fail old contiguous-only predicate');counts.gappedSequencesAccepted++;}
  await fetchAndACK(front);front.accepted=p.sequence;counts.acceptedHintFrames++;accepted=true;
 });
 front.handling=job.catch(()=>{});return job.then(()=>accepted);
}
async function drainPending(front:any){
 let sent=0;
 while(grantActive(front)&&!front.disconnected){
  now=Date.now();counts.relayPendingChecks++;if(!front.store.fetch(index.mailbox.id,now,1).length)break;
  if(front.attempts>=16){counts.capClosures++;await wire.retire(front.ordinal,4008);assert(front.catchup,'cap close must trigger one bounded paid catch-up');await front.catchup;break;}
  front.attempts++;if(sent++)counts.relayRetryFrames++;
  const raw=serializeMessage(createMessage('fixture-q16-wake',{receipt:front.receipt,sequence:front.attempts},front.identity));
  // Retry only from the relay's durable pending state, never the receive callback's result.
  await wire.sendOnly(front.ordinal,raw);await delay(100);await front.handling;if(front.error)throw front.error;
 }
 check(front.store.fetch(index.mailbox.id,Date.now()).length===0,'bounded loss recovery leaves no pending deposit at the active front');
}

try{
 check(freshSequence(2,0)&&!freshSequence(2,2),'noncontiguous fresh sequence accepted while replay is refused');
 check([0,-1,.5,17,NaN,Infinity].every(n=>!freshSequence(n,0)),'malformed/out-of-budget sequence cannot be newly accepted');
 for(let ordinal=0;ordinal<5;ordinal++){
  const identity=generateIdentity(),leased=new LeasedIndexStore(),endpoint=`wss://q16-front${ordinal}.example.test/`,credentials=await createHandoffAdmission(join(root,'front-'+ordinal,'funding'),endpoint,ordinaryAllocations[ordinal]);
  const options={directory:join(root,'front-'+ordinal,'mailbox'),relayIdentity:identity,currentIndex:(_:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(index.clientLeaseId),authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),verifyAdmission:()=>false};
  const front={ordinal,identity,leased,endpoint,credentials,options,store:new MailboxGenerationStore(options),attempts:0,accepted:0,paid:false,grant:undefined as any,receipt:'',firstDiscarded:false,disconnected:false,handling:Promise.resolve(),catchup:undefined as Promise<void>|undefined,error:undefined as unknown};fronts.push(front);await setup(front);
  const coupon=await issueFixtureWakeCoupon();now=Date.now();front.grant=createMessage('fixture-q16-wake-grant',{publication:index.publicationId,generation:createLeasedIndexGenerationIdV1(index),front:identity.did,start:now,end:Math.min(now+120000,index.expiresAt),attempts:16,couponHash:hash(coupon.coupon),route:randomBytes(24).toString('base64url')},{...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)});
  check(await coupon.verify(coupon.coupon)&&verifyMessage(front.grant),'one distinct cryptographically valid coupon and signed q16 permission per front');front.paid=true;front.receipt=hash(serializeMessage(front.grant));assert(grantActive(front));counts.wakeCouponsVerifiedAndBound++;
  await wire.bind(ordinal,raw=>receive(front,raw),error=>{front.error=error;},code=>{front.disconnected=true;if(lostHint&&code===4008&&grantActive(front)&&!front.catchup){front.catchup=front.handling.then(async()=>{if(grantActive(front)){counts.paidCatchups++;await fetchAndACK(front);}});void front.catchup.catch(error=>{front.error=error;});}});counts.routeRegistrations++;
 }
 check(ordinaryAllocations.reduce((a,b)=>a+b,0)+5===128,'recipient allocation including five dedicated wake coupons capped at128');
 for(let ordinal=0;ordinal<16;ordinal++){
  now=Date.now();const made=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'synthetic bounded incoming request',replyCapability:'bounded reply',createdAt:now,expiresAt:now+60000,destinations:fronts.map(f=>({relayId:f.identity.did,relayUrl:f.endpoint})),reserveAdmission:r=>{const f=fronts.find(f=>f.endpoint===r.relayUrl);assert(f);return f.credentials.senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding});}});
  records.push(made);const send=sender.beginSend(made.requestId,made.generationId),deposit=parseOfflineDiscoveryDepositV1(send.depositBytes);
  for(const front of fronts){
   now=Date.now();const cap=sender.reservationFor(made.requestId,made.generationId,front.identity.did,front.endpoint).admission;
   const decision=await front.credentials.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',deposit),now});assert(decision.status==='accepted');
   const result=front.store.depositPreauthorized(send.depositBytes,cap,now);if(result.status!=='stored')throw Error('Original mailbox quota or admission refused lifetime deposit: '+result.status);
   assert(result.receipt);sender.recordReceipt(made.requestId,result.receipt);counts.deposits++;
   const reopened=new MailboxGenerationStore(front.options);check(reopened.fetch(index.mailbox.id,now).includes(send.depositBytes),'durable per-front deposit precedes q16 wake');
   if(lostHint)await drainPending(front);else{assert(grantActive(front)&&front.attempts<16);front.attempts++;
   const raw=serializeMessage(createMessage('fixture-q16-wake',{receipt:front.receipt,sequence:front.attempts},front.identity));check(await wire.push(front.ordinal,raw),'actual WSS wake completes independent paid fetch and ACK');}
  }
  rows.push({incomingOrdinal:ordinal+1,localInbox:owner.listInbox().length,paidFetches:counts.paidTargetedFetches,durableACKs:counts.durableACKs,routeRegistrations:counts.routeRegistrations});
  check(owner.listInbox().length===ordinal+1&&counts.durableACKs===5*(ordinal+1),'each logical arrival adds one durable inbox record and five durable ACKs');
 }
 owner.close();owner=OfflineRequestStore.open({path:join(root,'owner.json'),encryptionKey:ownerKey,now:()=>now});check(owner.listInbox().length===16&&owner.pendingAcks().length===0,'restarted original owner store retains16 requests and no pending ACK');
 for(const front of fronts){front.store=new MailboxGenerationStore(front.options);check(front.store.fetch(index.mailbox.id,now).length===0,'reopened independent mailbox has no pending payload');
  for(const record of records){const row=sender.listOutbox().find(r=>r.requestId===record.requestId)!;const secretKey=Uint8Array.from(Buffer.from(row.senderSecretKey,'base64url'));const q=createOfflineAckFetchRequestV1({offlineRequestId:row.requestId,clientLeaseId:row.clientLeaseId,generationId:record.generationId,createdAt:now,expiresAt:now+10000},{secretKey,publicKey:secretKey.slice(32)});
   const result=front.store.fetchAck(q,now);check(result.status==='acknowledged'&&result.ackBytes===record.ackBytes&&verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(result.ackBytes),parseOfflineDiscoveryDepositV1(record.depositBytes),index),'exact correct ACK present on every reopened front');counts.exactPerFrontACKVerifications++;
  }
 }
 const probeKey=generateSigningKeyPair(),probe=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:now,expiresAt:now+60000,payload:'synthetic quota boundary probe',replyCapability:'bounded reply'},index,probeKey),probeRaw=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(probe),probe,probeKey));
 const beyond=fronts.map(f=>f.store.preflightDeposit(probeRaw,now).status);check(beyond.every(s=>s==='request_limit'),'unchanged original logical-request quota rejects17th while preserving16 accepted requests');
 check(counts.nonemptyPaidReads===80&&counts.paidTargetedFetches>=80&&counts.durableACKs===80&&counts.exactPerFrontACKVerifications===80,'all80 reads and ACKs independently exercised');
 check(counts.committedReceives===16&&counts.duplicateReceives===64&&counts.receiveCalls===80,'local duplicate handling never skips a front read or ACK');
 check(counts.publicationSetupAdmissions===15&&counts.wakeCouponsVerifiedAndBound===5&&counts.routeRegistrations===5,'one q16 route each,15 setup admissions, no per-success registration');
 check(fronts.every(f=>f.accepted===16&&f.attempts===16),'each q16 permission preserves its emission cap and monotonic high-water mark');
 if(lostHint)check(counts.discardedHintFrames===5&&counts.gappedSequencesAccepted>=5&&counts.relayRetryFrames>=5&&counts.capClosures===5&&counts.paidCatchups===5&&fronts.every(f=>f.disconnected),'first real frame lost on each live link, durable retry and capped close/catch-up recover all sixteen');
 else check(counts.discardedHintFrames===0&&counts.capClosures===0&&counts.paidCatchups===0&&counts.emptyPaidReads===0,'healthy original q16 arm has no loss, catch-up or empty paid read');
 await closeWire();check(wire.counts.clientInitiatedConnections===5&&wire.counts.serverPushFrames===80&&wire.counts.clientReceivedFrames===80&&wire.counts.clientApplicationFrames===0,'five original connections carry80 actual signed wakes');
 const ownerOrdinarySpent=fronts.reduce((sum,f)=>sum+f.credentials.inventory()[0].reserved,0);const ownerCost=ownerOrdinarySpent+5;check(ownerOrdinarySpent===15+counts.paidTargetedFetches&&ownerCost<=128,'actual owner spend includes all setup and paid recovery within original allocation');
 if(!lostHint)check(ownerCost===100,'healthy q16 cost100 preserved');
 const sourcePaths=['scripts/dec026-recipient-q16-lifetime.ts','scripts/dec026-fixture-wake-coupon.ts','scripts/dec026-wake-wire-fixture.ts','packages/relay/src/mailbox-generation-store.ts','packages/node/src/offline-request-store.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
 console.log(JSON.stringify({kind:'isolated-recipient-q16-lifetime',qualified:false,componentHealthyDataPathPassed:!lostHint,componentLostHintDataPathPassed:lostHint,lostHintArm:lostHint,productChanges:0,assertions,controls,counts,rows,wire:wire.counts,socketsJoined:wireClosed,
  scope:{incomingRequests:16,fronts:5,ordinaryOwnerAllocations:ordinaryAllocations,distinctWakeCoupons:5,totalOwnerAllocation:128,q16AssumedPrice:1,ownerCostIncludingSetup:ownerCost,ownerUnusedUnits:128-ownerCost},
  originalStandingQ6Cap:6,q16AlternativeAssumedAdmissionContract:true,standingRestartControlsBorrowedSeparately:true,lossModel:lostHint?'first actual WSS frame discarded per front, durable-state retries, one paid cap-close catch-up each, no re-funded grant':'healthy comparator',grantRenewalCount:counts.grantRenewals,quotaThresholdChanges:0,extraQuotaProbeStatuses:beyond,
  ACKPresenceChecks:'white-box signed-request verification of reopened fixture-owned stores, not additional requester service reads',
  admission:fronts.map(f=>f.credentials.stats()),inventory:fronts.map(f=>f.credentials.inventory()),source:sourcePaths.map(path=>({path,sha256:hash(readFileSync(path,'utf8'))}))},null,2));
}finally{await closeWire();owner.close();sender.close();for(const f of fronts)await f.credentials.close();rmSync(root,{recursive:true,force:true});}

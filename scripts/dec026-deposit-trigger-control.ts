/** Store-level trigger experiment only. No product push wire, session or periodic inbox scan. */
import assert from 'node:assert/strict';
import { exerciseStandingWake } from './dec026-standing-wake-control.js';
import { openFixtureWakeWire } from './dec026-wake-wire-fixture.js';
import { createHash,randomBytes } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
 generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,
 createLeasedIndexV1,createLeasedIndexGenerationIdV1,createOriginalCommitmentV1,serializeLeasedIndexOperationV1,createLeasedIndexWithdrawalV1,isLeasedIndexActiveV1,
 createOfflineDiscoveryRequestV1,encryptOfflineDiscoveryRequestV1,createOfflineDiscoveryDepositV1,serializeOfflineDiscoveryDepositV1,parseOfflineDiscoveryDepositV1,
 createOfflineFetchRequestV1,verifyOfflineFetchRequestV1,createAdmissionRequestBindingV2,offlineDiscoveryAdmissionBindingV1,
 createMessage,serializeMessage,parseMessage,verifyMessage,parseClientHeldFrameV1,OFFLINE_FETCH_FRAME_TYPE,OFFLINE_ACK_FRAME_TYPE,
} from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
const root=mkdtempSync(join(tmpdir(),'dec026-deposit-trigger-')),key=randomBytes(32),keys=generateLeasedIndexKeyMaterialV1();
let now=Date.now(),assertions=0;const controls:string[]=[],events:{stage:string;ordinal:number}[]=[];
const check=(x:unknown,label:string)=>{assert.ok(x,label);assertions++;controls.push(label);};
const event=(stage:string)=>events.push({stage,ordinal:events.length});
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'trigger-control',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(7),originalCommitment:createOriginalCommitmentV1(Buffer.from('synthetic own publication'),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:now+600000},keys);
let owner=OfflineRequestStore.open({path:join(root,'owner.json'),encryptionKey:key,now:()=>now});owner.retainGeneration(index,keys);
const fronts:any[]=[],listeners=new Map<number,any>(),pendingJobs:Promise<unknown>[]=[],rows:any[]=[];
const counts={registrations:0,registrationReadsCharged:0,registrationPendingChecks:0,targetedFetches:0,ackWrites:0,committedDeposits:0,duplicates:0,deniedDeposits:0,hintsEmitted:0,hintsAccepted:0,hintsRejected:0,wakesLost:0,pendingReplayWakes:0,idleTicks:0,periodicInboxQueries:0,duplicateReceives:0};
let online=true,consent=true,skipAck=false,lastAck:string|undefined,lastHint:string|undefined;
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
function scope(){return createOfflineFetchRequestV1({index,createdAt:now,expiresAt:Math.min(index.expiresAt,now+10000)},keys);}
const standing = process.argv.includes('--standing');
const wire = standing || process.argv.includes('--wss-hints') ? await openFixtureWakeWire() : undefined;
let idleWireObservation: { minimumDurationMs: number; storeFetchCalls: number; serverPushFrames: number; clientApplicationFrames: number } | undefined;
let continuingFront: number | undefined;
let rearmed: Promise<unknown> | undefined;
function valid(front:any,request:any){
 if(!online||!consent||!verifyOfflineFetchRequestV1(request)||now<request.createdAt||now>=request.expiresAt)return false;
 const current=front.leased.currentByPublication(request.publicationId);
 return !!current&&isLeasedIndexActiveV1(current,now)&&createLeasedIndexGenerationIdV1(current)===request.generationId&&current.mailbox.id===request.mailboxId&&current.publicationKey===request.publicationKey;
}
function freshFrame(front:any,request:any){const admission=front.credentials.receiverProvider({relayUrl:front.endpoint,action:'mailbox-fetch',requestBinding:createAdmissionRequestBindingV2('mailbox-fetch',request)});return parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_FETCH_FRAME_TYPE,request,admission})) as any;}
async function readAuthorized(front:any,request:any,registration=false){
 assert(valid(front,request),'active exact owner scope before admission');const frame=freshFrame(front,request);
 const decision=await front.credentials.destinationVerifier.verifyAndSpend(frame.admission,{action:'mailbox-fetch',requestBinding:createAdmissionRequestBindingV2('mailbox-fetch',frame.request),now});
 assert(decision.status==='accepted');assert(valid(front,request),'active exact owner scope after admission');
 if(registration)counts.registrationReadsCharged++;else counts.targetedFetches++;
 return frame;
}
async function fetchTarget(front:any){
 const request=scope();await readAuthorized(front,request);event('targeted-fetch-authorized');
 const raw=front.store.fetch(request.mailboxId,now);for(const bytes of raw){
  const received=owner.receive(bytes,now,{relayId:front.identity.did,relayUrl:front.endpoint});event('owner-inbox-durable');if(received.status==='duplicate')counts.duplicateReceives++;
  if(skipAck){lastAck=received.ackBytes;continue;}
  const parsed=parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FRAME_TYPE,ackBytes:received.ackBytes})) as any;
  const result=front.store.acknowledge(parsed.ackBytes,now);check(result.status==='acknowledged'||result.status==='duplicate','original durable relay ACK guard accepts exact owner ACK');event('relay-ACK-durable');counts.ackWrites++;
  owner.markAcknowledged(received.ackBytes);event('owner-ACK-confirmation-durable');
 }
}
async function acceptHint(front:any,listener:any,raw:string){
 try{
  const message=parseMessage(raw),p=message.payload as any;
  if(Buffer.byteLength(raw)>2048||Object.keys(p).sort().join()!=='expiresAt,scope,version'||listeners.get(front.ordinal)!==listener||!verifyMessage(message)||message.from!==front.identity.did||message.type!=='fixture-mailbox-wake'||p.version!==1||p.scope!==hash(JSON.stringify(listener.request))||p.expiresAt!==listener.request.expiresAt||!listener.active||!online||!consent||now>=p.expiresAt){counts.hintsRejected++;return false;}
  listener.active=false;listeners.delete(front.ordinal);counts.hintsAccepted++;event('authenticated-hint-accepted');
  await fetchTarget(front);return true;
 }catch{counts.hintsRejected++;return false;}
}
async function wake(front:any,reason:'commit'|'pending-check',drop=false){
 const listener=listeners.get(front.ordinal);if(!listener||!listener.active||!valid(front,listener.request))return;
 const raw=serializeMessage(createMessage('fixture-mailbox-wake',{version:1,scope:hash(JSON.stringify(listener.request)),expiresAt:listener.request.expiresAt},front.identity));
 counts.hintsEmitted++;if(reason==='pending-check')counts.pendingReplayWakes++;lastHint=raw;event('postcommit-hint-emitted');
 if(drop){wire?.disconnect(front.ordinal);counts.wakesLost++;listener.active=false;listeners.delete(front.ordinal);return;}
 if (wire) assert(await wire.push(front.ordinal,raw), 'WSS receiver rejected the postcommit hint');
 else await acceptHint(front,listener,raw);
}
async function register(front:any,beforeInstall?:()=>Promise<void>){
 const request=scope();assert(valid(front,request));await readAuthorized(front,request,true);
 if(beforeInstall)await beforeInstall();assert(valid(front,request),'authority remains current at listener install');
 assert(listeners.size<5||listeners.has(front.ordinal),'bounded one scope per front');const prior=listeners.get(front.ordinal);if(prior)prior.active=false;const listener={request,active:true};if (wire) {
   await wire.bind(front.ordinal, async raw => {
     const accepted = await acceptHint(front, listener, raw);
     if (accepted && continuingFront === front.ordinal) {
       // The client's receipt event schedules re-registration after the current
       // message callback. No idle timer or UI request drives the next receive.
       rearmed = new Promise<void>(done => setImmediate(done)).then(() => register(front));
       void rearmed.catch(() => {}); // The owning control awaits this job below.
     }
     return accepted;
   });
   assert(valid(front, request), 'registration still current after TLS establishment');
 }
 listeners.set(front.ordinal,listener);counts.registrations++;event('listener-installed');
 // In this single-process fixture, no await separates install and durable pending read.
 const pending=front.store.fetch(request.mailboxId,now);counts.registrationPendingChecks++;event('durable-pending-check');
 if(pending.length)await wake(front,'pending-check');return listener;
}
function cancelAll(){wire?.reset();for(const listener of listeners.values())listener.active=false;listeners.clear();}
function newDeposit(){const sender=generateSigningKeyPair(),request=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:now,expiresAt:now+60000,payload:'synthetic bounded incoming request',replyCapability:'bounded reply'},index,sender);const deposit=createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(request),request,sender);return{deposit,raw:serializeOfflineDiscoveryDepositV1(deposit)};}
async function deposit(front:any,value:ReturnType<typeof newDeposit>,emit=true,drop=false,deny=false,onStored?:()=>void){
 const before=front.store.quota(index.clientLeaseId).logicalRequests;const preflight=front.store.preflightDeposit(value.raw,now);
 if(preflight.status==='duplicate'){counts.duplicates++;check(front.store.quota(index.clientLeaseId).logicalRequests===before,'duplicate deposit does not consume quota or trigger');return preflight;}
 if(preflight.status!=='admission_required'){counts.deniedDeposits++;return preflight;}
 const binding=offlineDiscoveryAdmissionBindingV1(value.deposit);
 const cap=front.credentials.senderProvider({relayUrl:front.endpoint,action:deny?'search':'mailbox-deposit',requestBinding:deny?createAdmissionRequestBindingV2('search',{synthetic:'wrong action'}):binding});
 const decision=await front.credentials.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',requestBinding:binding,now});
 if(decision.status!=='accepted'){counts.deniedDeposits++;check(front.store.quota(index.clientLeaseId).logicalRequests===before,'denied admission does not commit or change quota');return{status:'admission_rejected'};}
 const result=front.store.depositPreauthorized(value.raw,cap,now);
 if(result.status==='stored'){
  counts.committedDeposits++;event('deposit-returned-stored');
  const reopened=new MailboxGenerationStore(front.options);check(reopened.fetch(index.mailbox.id,now).includes(value.raw),'reopened real mailbox journal proves commit before wake');event('relay-commit-reopened');
  onStored?.();
  if(emit)await wake(front,'commit',drop);
 }else counts.deniedDeposits++;
 return result;
}
function snapshot(name:string){rows.push({name,counts:{...counts},inboxEntries:owner.listInbox().length,pendingAcks:owner.pendingAcks().length,activeListeners:listeners.size,perFrontPending:fronts.map(f=>f.store.fetch(index.mailbox.id,now).length)});}
try{
 for(let ordinal=0;ordinal<(standing?1:5);ordinal++){
  const identity=generateIdentity(),leased=new LeasedIndexStore();assert(leased.apply(serializeLeasedIndexOperationV1(index),now).status==='accepted');
  const endpoint=`wss://front${ordinal}.example.test/`,credentials=await createHandoffAdmission(join(root,'front-'+ordinal,'funding'),endpoint,standing?7:8);
  const options={directory:join(root,'front-'+ordinal,'mailbox'),relayIdentity:identity,currentIndex:(_:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(index.clientLeaseId),authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),verifyAdmission:()=>false};
  fronts.push({ordinal,identity,leased,endpoint,credentials,options,store:new MailboxGenerationStore(options)});
 }
 now=Date.now();
 if (standing && wire) {
   const front = fronts[0];
   const receipt = await exerciseStandingWake({
     index, ownerKey: keys.signingKeyPair, relay: front.identity, front: front.ordinal, journal: join(root,'wake-grant.json'), wire,
     now: () => now, advance: ms => { now += ms; },
     current: () => { const current = front.leased.currentByPublication(index.publicationId);
       return !!current && isLeasedIndexActiveV1(current,now) && createLeasedIndexGenerationIdV1(current) === createLeasedIndexGenerationIdV1(index); },
     pending: () => front.store.fetch(index.mailbox.id,now,1).length > 0,
     commit: async notify => { assert.equal((await deposit(front,newDeposit(),false,false,false,notify)).status,'stored'); },
     receive: () => fetchTarget(front), inbox: () => owner.listInbox().length, paidReads: () => counts.targetedFetches,
   });
   console.log(JSON.stringify({ ...receipt, admission: front.credentials.stats(), durableRelayAcks:counts.ackWrites }, null, 2));
 } else {
 const first=fronts[0],value=newDeposit(),listener=await register(first);check(owner.listInbox().length===0,'registration pending check initially empty');
 const emitted=counts.hintsEmitted;check((await deposit(first,value)).status==='stored','accepted committed deposit triggers targeted receive');
 check(counts.hintsEmitted===emitted+1&&owner.listInbox().length===1,'one postcommit hint delivers one durable original inbox request');
 const writes=counts.ackWrites;await deposit(first,value);check(counts.hintsEmitted===emitted+1&&counts.ackWrites===writes,'duplicate deposit neither wakes nor ACKs again');
 const fetches=counts.targetedFetches;check(!await acceptHint(first,listener,lastHint!)&&counts.targetedFetches===fetches,'replayed consumed hint dispatches no fresh fetch');
 const denied=newDeposit();check((await deposit(first,denied,true,false,true)).status==='admission_rejected','original admission denial has no successful trigger');snapshot('commit-and-duplicate-denial');
 cancelAll();for(const f of fronts)await register(f);const idle={fetches:counts.targetedFetches,pendingChecks:counts.registrationPendingChecks};for(let i=0;i<100;i++){counts.idleTicks++;now++;}
 check(counts.targetedFetches===idle.fetches&&counts.registrationPendingChecks===idle.pendingChecks&&counts.periodicInboxQueries===0,'empty idle performs zero repeated inbox queries');
 if (wire) {
   // Count calls at the actual mailbox store boundary. The explicit local
   // control read precedes the idle observation and verifies the probe works.
   let reads = 0;
   const originals = fronts.map(front => front.store.fetch);
   try {
     fronts.forEach((front,i) => { front.store.fetch = function (...args: unknown[]) {
       reads++;
       return originals[i].apply(this,args);
     }; });
     fronts[0].store.fetch(index.mailbox.id,now);
     assert.equal(reads,1);
     const before = { reads, pushed:wire.counts.serverPushFrames, sent:wire.counts.clientApplicationFrames };
     await new Promise<void>(done => setTimeout(done,250));
     idleWireObservation = { minimumDurationMs:250, storeFetchCalls:reads-before.reads,
       serverPushFrames:wire.counts.serverPushFrames-before.pushed,
       clientApplicationFrames:wire.counts.clientApplicationFrames-before.sent };
     check(idleWireObservation.storeFetchCalls===0 && idleWireObservation.serverPushFrames===0
       && idleWireObservation.clientApplicationFrames===0,'five armed scopes stayed idle without wire messages or store fetches');
   } finally { fronts.forEach((front,i) => { front.store.fetch=originals[i]; }); }
 }
 const fifth=fronts[4],singleton=newDeposit();await deposit(fifth,singleton);check(owner.listInbox().length===2&&fronts.slice(0,4).every(f=>!f.store.fetch(index.mailbox.id,now).includes(singleton.raw)),'singleton fifth-front deposit is received without assuming other replicas');snapshot('all-five-listeners-singleton-fifth');
 cancelAll();const missed=newDeposit();await register(fifth);await deposit(fifth,missed,true,true);check(owner.listInbox().length===2&&fifth.store.fetch(index.mailbox.id,now).includes(missed.raw),'missed wake remains pending, never empty success');
 online=false;cancelAll();check(!valid(fifth,scope()),'offline receiver has no valid delivery scope');online=true;await register(fifth);check(owner.listInbox().length===3&&fifth.store.fetch(index.mailbox.id,now).length===0,'reconnect register plus durable pending check recovers missed wake');snapshot('missed-wake-reconnect');
 cancelAll();const interrupted=newDeposit();await register(fifth,async()=>{await deposit(fifth,interrupted,true);});
 check(owner.listInbox().length===4&&fifth.store.fetch(index.mailbox.id,now).length===0,'commit before listener install recovered by install-then-pending-check');snapshot('commit-before-install');
 cancelAll();skipAck=true;const uncertain=newDeposit();await register(first);await deposit(first,uncertain);check(owner.listInbox().length===5&&owner.pendingAcks().length===1,'owner receive durable before deliberately lost ACK');
 owner.close();owner=OfflineRequestStore.open({path:join(root,'owner.json'),encryptionKey:key,now:()=>now});skipAck=false;const retainedAck=lastAck;
 await register(first);check(counts.duplicateReceives===1&&owner.listInbox().length===5&&owner.pendingAcks().length===0,'reconnect exact replay uses original durable duplicate guard');
 check(first.store.acknowledge(retainedAck!,now).status==='duplicate','same durable ACK accepted idempotently');snapshot('durable-receive-restart-and-exact-ACK');
 cancelAll();const staleFront=fronts[2],staleListener=await register(staleFront);now=staleListener.request.expiresAt;check(!valid(staleFront,staleListener.request),'expired listener authority rejected at equality');
 const hintBefore=counts.hintsEmitted;await wake(staleFront,'commit');check(counts.hintsEmitted===hintBefore,'expired scope cannot emit hint');await assert.rejects(readAuthorized(staleFront,staleListener.request));assertions++;controls.push('actual scoped read refuses expiry before token allocation');cancelAll();
 const obsolete=await register(staleFront);const refreshed=createLeasedIndexV1({leaseSequence:1,semanticRevision:1,groupId:index.groupId,itemType:index.itemType,derivationId:index.derivationId+'-next',fingerprintEpoch:index.fingerprint.epoch,fingerprint:Buffer.from(index.fingerprint.value,'base64'),originalCommitment:index.original.commitment,createdAt:now,expiresAt:index.expiresAt+10000},keys);
 check(staleFront.leased.apply(serializeLeasedIndexOperationV1(refreshed),now).status==='accepted','real signed successor generation installed');await wake(staleFront,'commit');check(counts.hintsEmitted===hintBefore,'obsolete but signed unexpired scope cannot emit hint');await assert.rejects(readAuthorized(staleFront,obsolete.request));assertions++;controls.push('actual scoped read refuses obsolete current-generation authority');cancelAll();
 const withdrawnFront=fronts[3];await register(withdrawnFront);const withdrawal=createLeasedIndexWithdrawalV1(index,keys,now);assert(withdrawnFront.leased.apply(serializeLeasedIndexOperationV1(withdrawal),now).status==='accepted');withdrawnFront.store.withdraw(withdrawal);
 await wake(withdrawnFront,'commit');check(counts.hintsEmitted===hintBefore,'withdrawn current generation cannot emit hint');
 await assert.rejects(readAuthorized(withdrawnFront,scope()));assertions++;controls.push('fresh targeted read refuses withdrawn current generation');cancelAll();
 const wrongFront=fronts[1],fresh=await register(wrongFront),forged=serializeMessage(createMessage('fixture-mailbox-wake',{version:1,scope:hash(JSON.stringify(fresh.request)),expiresAt:fresh.request.expiresAt},first.identity));
 check(!await acceptHint(wrongFront,fresh,forged),'wrong signer cannot trigger scoped fetch');await register(wrongFront);const oldHint=serializeMessage(createMessage('fixture-mailbox-wake',{version:1,scope:hash(JSON.stringify(fresh.request)),expiresAt:fresh.request.expiresAt},wrongFront.identity));check(!await acceptHint(wrongFront,fresh,oldHint),'replaced registration rejects an authenticated late old hint');consent=false;const beforeConsent=counts.targetedFetches;await wake(wrongFront,'commit');check(counts.targetedFetches===beforeConsent,'withdrawn local consent cannot deliver or fetch');consent=true;cancelAll();snapshot('expired-withdrawn-wrong-signer-consent');
 owner.close();owner=OfflineRequestStore.open({path:join(root,'owner.json'),encryptionKey:key,now:()=>now});check(owner.listInbox().length===5&&owner.pendingAcks().length===0,'five original inbox records and completed ACKs survive final restart');
 check(listeners.size===0&&counts.periodicInboxQueries===0,'bounded cleanup and no global periodic inbox scan');
 if (wire) {
   // Front 1 has sufficient independently issued tokens remaining for the
   // two extra deposits, two event reads and three one-use registrations.
   const participant = fronts[1];
   continuingFront = participant.ordinal;
   await register(participant);
   for (let i=0; i<2; i++) {
     rearmed = undefined;
     const previous = owner.listInbox().length;
     await deposit(participant,newDeposit());
     assert(rearmed, 'incoming message must re-arm receipt without user activity');
     await rearmed;
     check(owner.listInbox().length === previous + 1, 'subsequent push produces one new durable inbox row');
   }
   continuingFront = undefined;
   cancelAll();
   check(wire.counts.serverPushFrames === wire.counts.clientReceivedFrames && wire.counts.clientReceivedFrames === counts.hintsAccepted,
     'all delivered WSS hints reached an authenticated client handler');
   check(wire.counts.clientApplicationFrames === 0, 'client emitted zero mailbox queries on wake connections');
   check(wire.counts.peakOpenScopes === 5, 'five independent scope connections were open for singleton delivery');
   snapshot('wss-rearm-after-two-successive-commits');
 }
 const sourcePaths=['scripts/dec026-deposit-trigger-control.ts','packages/relay/src/mailbox-generation-store.ts','packages/node/src/offline-request-store.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts','packages/relay/src/server.ts'];
 if (wire) sourcePaths.push('scripts/dec026-wake-wire-fixture.ts');
 console.log(JSON.stringify({kind:wire?'fixture-only-signed-wss-deposit-hints':'fixture-only-deposit-trigger-store-control',qualified:false,productChanges:0,
  ...(wire?{wakeWire:wire.counts,idleWireObservation}:{realNetworkSockets:0}),assertions,controls,counts,rows,events,
  scope:{fronts:5,residentPublications:1,maximumListeners:5,oneUsePerListener:true,registrationLifetimeMs:10000,inboxPageLimitUnchanged:64,initialTokensPerRolePerFront:8},
  registrationCharging:'fixture cost assumption: original fresh signed scoped mailbox-fetch admission; not an existing subscription permission',
  callbackBoundary:wire?'Signed wake frames only travel on client-initiated loopback TLS connections. Scope registration, authorized data reads and ACKs are fixture calls. No two-hop routing or physical byte audit.':'signed process-local fixture hint, not a product push transport or protected-metadata authorization proof',
  reconnect:'install listener then synchronous durable pending check; missed hint alone supplies no liveness guarantee',
  coverageQualified:false,quotaThresholdChanges:0,source:sourcePaths.map(path=>({path,sha256:hash(readFileSync(path,'utf8'))})),
  admission:fronts.map(f=>f.credentials.stats()),inventory:fronts.map(f=>f.credentials.inventory())},null,2));
 }
}finally{await wire?.close();owner.close();for(const f of fronts)await f.credentials.close();rmSync(root,{recursive:true,force:true});}

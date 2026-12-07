/** Bounded real-journal recovery; protected service is in-process, never claimed as WSS. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, truncateSync } from 'node:fs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,
  createOriginalCommitmentV1,createLeasedIndexV1,createLeasedIndexGenerationIdV1,serializeLeasedIndexOperationV1,
  createOfflineDiscoveryRequestV1,encryptOfflineDiscoveryRequestV1,createOfflineDiscoveryDepositV1,serializeOfflineDiscoveryDepositV1,
  createOfflineFetchRequestV1,createOfflineAckFetchRequestV1,createAdmissionRequestBindingV2,parseOfflineDiscoveryDepositV1,
  parseOfflineDiscoveryAckV1,parseClientHeldFrameV1,OFFLINE_FETCH_FRAME_TYPE,OFFLINE_ACK_FRAME_TYPE,OFFLINE_ACK_FETCH_FRAME_TYPE,
} from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { wakeTicket } from './dec026-feed-tickets.js';
import { openRecoveryWitness,readRecoveryBounded,RECOVERY_MAX_JOURNAL_BYTES } from './dec026-recovery-witness.js';
import { SUMMARY_INTERVAL_MS,SUMMARY_RETENTION_MS,SUMMARY_FRESHNESS_GRACE_MS,SUMMARY_MAX_GRANTS_PER_FRONT,
  encodeSummaryPage,decodeSummaryPage,summaryDigest,recoveryTicket,buildSummaryLookup,matchSummaryRange,SummaryRecoveryProgress,
  openSummaryPublisher,type ProducerGrant,type SummaryCheckpoint,type SummaryScope,type SummaryNeed } from './dec026-recovery-summary.js';
export const SUMMARY_TRANSFER_HOOK=Symbol.for('resonance.dec026.recovery-summary-transfer');
type Transfer=(pages:Buffer[],context:{signers:string[];sequence:number;originMs:number;nowMs:number})=>Promise<Buffer[]>;
export async function runRecoverySummaryControl(options:{transfer?:Transfer}={}){
  const directory=mkdtempSync(join(tmpdir(),'dec026-summary-')),base=Date.now();let now=base;
  const originMs=base+1-SUMMARY_INTERVAL_MS,checks:string[]=[];
  const check=(value:unknown,label:string)=>{assert(value,label);checks.push(label);};
  const keys=generateLeasedIndexKeyMaterialV1(),shortKeys=generateLeasedIndexKeyMaterialV1();
  function indexFor(material:typeof keys,label:string){return createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'recovery-summary-'+label,
    fingerprintEpoch:'pilot-static-v1',fingerprint:randomBytes(64),originalCommitment:createOriginalCommitmentV1(Buffer.from(label),generateOriginalCommitmentKeyV1()),createdAt:base-1000,expiresAt:base+8*3600000},material);}
  const index=indexFor(keys,'main'),shortIndex=indexFor(shortKeys,'short'),generation=createLeasedIndexGenerationIdV1(index);
  const ownerOptions={path:join(directory,'owner'),encryptionKey:randomBytes(32),now:()=>now},senderOptions={path:join(directory,'sender'),encryptionKey:randomBytes(32),now:()=>now};
  let owner=OfflineRequestStore.open(ownerOptions),sender=OfflineRequestStore.open(senderOptions);owner.retainGeneration(index,keys);
  const fronts:any[]=[],publishers:ReturnType<typeof openSummaryPublisher>[]=[],counts={deposits:0,ownerProtectedReads:0,senderProtectedReads:0,durableACKs:0,localMatchMailboxQueries:0,scopedFallbackReads:0};
  const sourcePaths=['scripts/dec026-recovery-summary.ts','scripts/dec026-recovery-witness.ts','scripts/dec026-recovery-summary-control.ts','scripts/dec026-recovery-summary-crash-child.ts','packages/relay/src/mailbox-generation-store.ts','packages/node/src/offline-request-store.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
  let planned:any[]=[],primary:any;const witnessWork:any[]=[];
  function witnessRun<T>(front:any,kind:'deposit'|'ack',raw:string,mutate:()=>T):T{const before=front.witness.stats();const result=front.witness.run(kind,raw,mutate);const after=front.witness.stats();const delta=Object.fromEntries(Object.keys(after).map(key=>[key,after[key]-before[key]]));check(delta.writes===2&&delta.fileFlushes===2&&delta.directoryFlushes===2,'each healthy mutation pays two witness writes and four explicit flushes');witnessWork.push({front:front.ordinal,kind,...delta});return result;}
  async function spend(front:any,ownerRole:boolean,action:any,request:any){const provider=ownerRole?front.funding.receiverProvider:front.funding.senderProvider;
    const cap=provider({relayUrl:front.endpoint,action,requestBinding:createAdmissionRequestBindingV2(action,request)});assert(cap);
    const result=await front.funding.destinationVerifier.verifyAndSpend(cap,{action,requestBinding:createAdmissionRequestBindingV2(action,request),now});assert.equal(result.status,'accepted');return cap;}
  function makeRequest(front:any,payload:string){return sender.createDeposit({index,requestNonce:randomBytes(16),payload,replyCapability:'bounded recovery proof',createdAt:now,expiresAt:base+2*3600000,
    destinations:[{relayId:front.identity.did,relayUrl:front.endpoint}],reserveAdmission:reservation=>front.funding.senderProvider({relayUrl:reservation.relayUrl,action:'mailbox-deposit',requestBinding:reservation.requestBinding})});}
  async function deposit(front:any,made:any){const send=sender.beginSend(made.requestId,made.generationId),reservation=send.reservations[0],parsed=parseOfflineDiscoveryDepositV1(send.depositBytes);
    assert.equal((await front.funding.destinationVerifier.verifyAndSpend(reservation.admission,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',parsed),now})).status,'accepted');
    const result=witnessRun(front,'deposit',send.depositBytes,()=>front.store.depositPreauthorized(send.depositBytes,reservation.admission,now));assert(result.status==='stored'&&result.receipt);sender.recordReceipt(made.requestId,result.receipt);counts.deposits++;return send;}
  async function ownerRead(front:any,limit=Infinity,fallback=false){const createdAt=now,query=createOfflineFetchRequestV1({index,createdAt,expiresAt:createdAt+10000},keys);
    assert(front.leased.currentByPublication(index.publicationId)?.signature===index.signature&&now<index.expiresAt);
    const cap=await spend(front,true,'mailbox-fetch',query);parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_FETCH_FRAME_TYPE,request:query,admission:cap}));
    assert(now<query.expiresAt&&front.leased.currentByPublication(index.publicationId)?.signature===index.signature);counts.ownerProtectedReads++;if(fallback)counts.scopedFallbackReads++;
    const rows=front.store.fetch(query.mailboxId,now);let acked=0;
    for(const raw of rows){const received=owner.receive(raw,now,{relayId:front.identity.did,relayUrl:front.endpoint});
      if(acked>=limit)continue;parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FRAME_TYPE,ackBytes:received.ackBytes}));
      const result=witnessRun(front,'ack',received.ackBytes,()=>front.store.acknowledge(received.ackBytes,now));assert.equal(result.status,'acknowledged');owner.markAcknowledged(received.ackBytes);counts.durableACKs++;acked++;}
    return{authenticated:true,current:true,complete:acked===rows.length,lastPageCount:rows.length,queryCreatedAt:createdAt,queryExpiresAt:query.expiresAt,completedAt:now,operationDeadline:createdAt+10000};}
  async function senderRead(front:any,made:any){const row=sender.listOutbox().find(row=>row.requestId===made.requestId)!,secret=Buffer.from(row.senderSecretKey,'base64url'),createdAt=now;
    const query=createOfflineAckFetchRequestV1({offlineRequestId:row.requestId,clientLeaseId:row.clientLeaseId,generationId:made.generationId,createdAt,expiresAt:createdAt+10000},{secretKey:secret,publicKey:secret.subarray(32)});
    const cap=await spend(front,false,'mailbox-fetch',query);parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FETCH_FRAME_TYPE,request:query,admission:cap}));const result=front.store.fetchAck(query,now);assert(result.status==='acknowledged');
    assert.equal(parseOfflineDiscoveryAckV1(result.ackBytes).requestId,made.requestId);sender.recordGenerationAck(made.requestId,result.ackBytes);counts.senderProtectedReads++;
    return{authenticated:true,current:true,complete:true,lastPageCount:0,queryCreatedAt:createdAt,queryExpiresAt:query.expiresAt,completedAt:now,operationDeadline:createdAt+10000};}
  function publisher(front:any,mode:'create-new'|'open-existing',fault?:'after-pending'|'after-page'){
    return openSummaryPublisher({directory:join(directory,'summary'+front.ordinal),key:front.publisherKey,identity:front.identity,store:front.store,journalPath:front.journalPath,witnessPath:front.witnessPath,
      grants:front.grants,originMs,mode,fault});}
  try{
    for(let ordinal=0;ordinal<5;ordinal++){
      const identity=generateIdentity(),leased=new LeasedIndexStore(),path=join(directory,'front'+ordinal),endpoint=`wss://summary-front${ordinal}.invalid/`;
      for(const value of [index,shortIndex])assert.equal(leased.apply(serializeLeasedIndexOperationV1(value),now).status,'accepted');leased.save(join(path,'client-held'));
      const funding=await createHandoffAdmission(join(path,'funding'),endpoint,ordinal===4?17:3);
      const storeOptions={directory:join(path,'mailbox'),relayIdentity:identity,currentIndex:(lease:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(lease),authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(g:string)=>leased.byGeneration(g),verifyAdmission:()=>false};
      const front:any={ordinal,identity,leased,path,endpoint,funding,storeOptions,store:new MailboxGenerationStore(storeOptions),publisherKey:randomBytes(32),grants:[] as ProducerGrant[],ownerKey:randomBytes(32),shortKey:randomBytes(32)};
      front.journalPath=join(path,'mailbox','generation-mailbox.ndjson');front.witnessPath=join(path,'commit-witness.json');front.witness=openRecoveryWitness({path:front.witnessPath,journalPath:front.journalPath,store:front.store,mode:'create-new'});
      front.grants.push({id:'inbox',key:front.ownerKey,direction:'inbox',clientLeaseId:index.clientLeaseId,generationId:generation,active:()=>now<index.expiresAt&&leased.currentByPublication(index.publicationId)?.signature===index.signature});
      front.grants.push({id:'short',key:front.shortKey,direction:'inbox',clientLeaseId:shortIndex.clientLeaseId,generationId:createLeasedIndexGenerationIdV1(shortIndex),active:()=>now<base+10});fronts.push(front);
    }
    primary=makeRequest(fronts[4],'genuine fifth-front only');planned=Array.from({length:14},(_,i)=>makeRequest(fronts[4],'dense'+i));
    for(const made of [primary,...planned])fronts[4].grants.push({id:'ack-'+made.requestId,key:randomBytes(32),direction:'sender-ack',clientLeaseId:index.clientLeaseId,generationId:generation,requestId:made.requestId,active:()=>now<base+2*3600000});
    // A real short-lived unrelated record, already represented by a sealed prefix, makes compaction observable.
    const shortSender=generateSigningKeyPair(),shortRequest=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:now,expiresAt:base+10,payload:'unrelated expiring original',replyCapability:'none'},shortIndex,shortSender);
    const shortBytes=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(shortRequest),shortRequest,shortSender));
    const shortCap=await spend(fronts[4],false,'mailbox-deposit',parseOfflineDiscoveryDepositV1(shortBytes));assert.equal(witnessRun(fronts[4],'deposit',shortBytes,()=>fronts[4].store.depositPreauthorized(shortBytes,shortCap,now)).status,'stored');
    for(const front of fronts)publishers.push(publisher(front,'create-new'));
    const checkpoints:SummaryCheckpoint[]=publishers.map(p=>({sequence:0,digest:Buffer.alloc(32),epoch:p.epoch()}));
    const localScopes:SummaryScope<string>[]=fronts.map(front=>({id:'owner-'+front.ordinal,scope:'owner',front:front.ordinal,frontSigner:front.identity.did,key:front.ownerKey,direction:'inbox',active:()=>now<index.expiresAt}));
    const ackGrant=fronts[4].grants.find((g:ProducerGrant)=>g.requestId===primary.requestId)!;localScopes.push({id:'sender-primary',scope:'sender',front:4,frontSigner:fronts[4].identity.did,key:ackGrant.key,direction:'sender-ack',active:()=>now<base+2*3600000});
    const lookup=buildSummaryLookup(localScopes);
    const fallbackScopes=():SummaryNeed<string>[][]=>fronts.map(front=>localScopes.filter(scope=>scope.front===front.ordinal&&scope.active()&&(scope.direction!=='sender-ack'||sender.listOutbox().find(row=>row.requestId===primary.requestId)?.state!=='acknowledged')).map(scope=>({id:scope.id,scope:scope.scope,direction:scope.direction,current:scope.active})));
    const match=(pages:(Buffer[]|null)[],after:number,through:number,cp:SummaryCheckpoint[]=checkpoints)=>matchSummaryRange({pages,expected:{signers:fronts.map(f=>f.identity.did),checkpoints:cp,afterSequence:after,throughSequence:through,originMs,nowMs:now},lookup,fallbackScopes:fallbackScopes()});
    // Parent verifies the admission; child performs the original fsynced commit and dies before witness completion/sealing.
    const send=sender.beginSend(primary.requestId,primary.generationId),cap=send.reservations[0].admission;
    assert.equal((await fronts[4].funding.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',parseOfflineDiscoveryDepositV1(send.depositBytes)),now})).status,'accepted');
    const input=join(directory,'child-private.json');writeFileSync(input,JSON.stringify({leasedDirectory:join(fronts[4].path,'client-held'),mailboxDirectory:fronts[4].storeOptions.directory,journalPath:fronts[4].journalPath,witnessPath:fronts[4].witnessPath,
      identity:{did:fronts[4].identity.did,publicKey:Buffer.from(fronts[4].identity.publicKey).toString('base64'),secretKey:Buffer.from(fronts[4].identity.secretKey).toString('base64')},depositBytes:send.depositBytes,admission:cap,now}),{mode:0o600});
    const child=fork(resolve('scripts/dec026-recovery-summary-crash-child.ts'),[input],{execArgv:['--import','tsx'],stdio:['ignore','ignore','pipe','ipc']});
    const exited=once(child,'exit');const [message]=await once(child,'message',{signal:AbortSignal.timeout(10000)});const [,signal]=await exited;assert.equal(signal,'SIGKILL');assert.equal((message as any).status,'stored');sender.recordReceipt(primary.requestId,(message as any).receipt);counts.deposits++;rmSync(input);
    check(fronts[4].witness.read().pending!==null&&publishers.every(p=>p.head()===0),'real SIGKILL follows original commit before witness finalization and any seal');
    for(const p of publishers)p.close();publishers.length=0;fronts[4].store=new MailboxGenerationStore(fronts[4].storeOptions);fronts[4].witness=openRecoveryWitness({path:fronts[4].witnessPath,journalPath:fronts[4].journalPath,store:fronts[4].store,mode:'open-existing'});
    check(fronts[4].witness.recoverPending(),'reopen completes intent only from exact original validated append');
    check(fronts.slice(0,4).every(f=>f.store.fetch(index.mailbox.id,now).length===0)&&fronts[4].store.fetch(index.mailbox.id,now).length===1,'legitimate singleton exists only on fifth front');
    for(const front of fronts)publishers.push(publisher(front,'open-existing'));
    now=base+1;let sealed=publishers.map(p=>p.seal(now));let pages=sealed.map(row=>[row.bytes]);
    const directPages=pages.map(rows=>rows[0]);const transferred=options.transfer?await options.transfer(directPages.map(raw=>Buffer.from(raw)),{signers:fronts.map(f=>f.identity.did),sequence:1,originMs,nowMs:now}):directPages;
    check(transferred.length===5&&transferred.every((raw,i)=>raw.equals(directPages[i])),'optional transfer returns exact five actual signed pages');pages=transferred.map(raw=>[raw]);
    let plan=match(pages,0,1),progress=new SummaryRecoveryProgress(plan.origins);
    check(plan.allSummariesComplete&&plan.origins[4].required.length===1&&plan.origins.slice(0,4).every(o=>!o.required.length),'local common-page matching isolates fifth-front owner without mailbox polling');
    check(!progress.frontierComplete(),'matched event does not advance before original protected service');
    const missingBeforeReceive=pages.map((row,i)=>i===4?null:row),missingPending=match(missingBeforeReceive,0,1);check(missingPending.origins[4].required.some(scope=>scope.id==='sender-primary')&&missingPending.origins[4].required.some(scope=>scope.id==='owner-4'),'failed origin retains both pending sender and owner scopes without borrowing summary absence');
    const ownerProof=await ownerRead(fronts[4]);check(progress.record(4,'owner-4',ownerProof)&&progress.frontierComplete(),'genuine configured paid fetch and original durable ACK complete matched scope');
    for(let f=0;f<5;f++)checkpoints[f]=progress.checkpoint(f);
    const replay=match(pages,0,1,checkpoints);check(new SummaryRecoveryProgress(replay.origins).frontierComplete(),'already covered signed interval is idempotently complete');
    owner.close();owner=OfflineRequestStore.open(ownerOptions);check(owner.listInbox().length===1&&owner.pendingAcks().length===0,'real owner inbox and original ACK reopen exactly once');
    // Tail rollback: same old sealed prefix, different independent committed witness.
    now=base+2;const rollbackSender=generateSigningKeyPair(),rollbackRequest=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:now,expiresAt:base+10,payload:'rollback witness',replyCapability:'none'},shortIndex,rollbackSender);
    const rollbackBytes=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(rollbackRequest),rollbackRequest,rollbackSender));
    const rollbackCap=await spend(fronts[0],false,'mailbox-deposit',parseOfflineDiscoveryDepositV1(rollbackBytes));const before=Buffer.alloc(0);
    assert.equal(witnessRun(fronts[0],'deposit',rollbackBytes,()=>fronts[0].store.depositPreauthorized(rollbackBytes,rollbackCap,now)).status,'stored');now=base+11;fronts[0].store.compact(now);
    check(readRecoveryBounded(fronts[0].journalPath,RECOVERY_MAX_JOURNAL_BYTES,true).equals(before)&&fronts[0].witness.read().journalBytes>0,'legal expired-tail compaction restores exact sealed bytes but not independent committed head');
    now=base+1+SUMMARY_INTERVAL_MS;sealed=publishers.map(p=>p.seal(now));pages=sealed.map(row=>[row.bytes]);plan=match(pages,1,2);progress=new SummaryRecoveryProgress(plan.origins);
    check(sealed[0].reason==='commit-witness-mismatch'&&plan.origins[0].kind==='scoped-recovery'&&plan.origins.slice(1).every(o=>o.kind==='summary'),'only rollback origin fails closed; four independent origins keep summary coverage');
    const mixed=checkpoints.map((cp,f)=>f===4?cp:{sequence:2,digest:summaryDigest(pages[f][0]),epoch:decodeSummaryPage(pages[f][0],fronts[f].identity.did).epoch});
    const mixedPlan=match(pages,1,2,mixed);check(mixedPlan.origins.slice(1,4).every(o=>new SummaryRecoveryProgress(mixedPlan.origins).covered(o.front)),'mixed restarted checkpoints keep already-covered complete origins');
    check(plan.origins[4].required.some(scope=>scope.id==='sender-primary'),'new recovery-domain ACK ticket matches original sender scope');
    const senderProof=await senderRead(fronts[4],primary);progress.record(4,'sender-primary',senderProof);
    check(!progress.frontierComplete(),'sender proof does not silently cover incomplete independent origin');
    const fallback0=await ownerRead(fronts[0],Infinity,true);progress.record(0,'owner-0',fallback0);check(progress.frontierComplete(),'one funded owner reconcile covers only failed origin after fresh valid anchor');
    check(now>base+10000,'recovery does not relabel the already-expired original foreground offer as on-time');
    for(let f=0;f<5;f++)checkpoints[f]=progress.checkpoint(f);
    sender.close();sender=OfflineRequestStore.open(senderOptions);check(sender.listOutbox().find(row=>row.requestId===primary.requestId)?.state==='acknowledged','original sender exact signed ACK is durable after reopen');
    // 27 ACTUAL durable eligible events, not a toy hint array: fourteen deposits plus thirteen ACKs.
    now++;for(const made of planned)await deposit(fronts[4],made);const denseRead=await ownerRead(fronts[4],13);check(denseRead.lastPageCount===14&&!denseRead.complete,'actual dense journal is built from fourteen paid deposits and thirteen original ACKs');
    now=base+1+2*SUMMARY_INTERVAL_MS;sealed=publishers.map(p=>p.seal(now));pages=sealed.map(row=>[row.bytes]);plan=match(pages,2,3);progress=new SummaryRecoveryProgress(plan.origins);
    check(sealed[4].realTickets===27&&sealed[4].reason==='overflow'&&!decodeSummaryPage(sealed[4].bytes,fronts[4].identity.did).complete,'explicit26-slot list refuses real27-ticket density without truncating to empty success');
    check(progress.record(4,'owner-4',{...denseRead,queryCreatedAt:now,queryExpiresAt:now+10000,completedAt:now,operationDeadline:now+10000,lastPageCount:64,complete:true})===false,'a full64 stock page never grants exhaustive coverage');
    const denseFallback=await ownerRead(fronts[4],Infinity,true);check(denseFallback.lastPageCount===1&&progress.record(4,'owner-4',denseFallback),'overflow coalesces to one actual funded inbox reconcile for that scope');
    check(plan.origins[4].required.length===1,'many known event hints never multiply one scope into repeated paid reads');
    // Origin0 remains sticky incomplete until an explicit source repair, so no whole-frontier claim here.
    check(!progress.frontierComplete(),'unrepaired rollback origin prevents whole frontier claim');
    for(let f=1;f<5;f++)checkpoints[f]=progress.checkpoint(f);
    // Original legal compaction removes the sealed short record; source/witness mismatch is explicit.
    fronts[4].store.compact(now);now=base+1+3*SUMMARY_INTERVAL_MS;sealed=publishers.map(p=>p.seal(now));pages=publishers.map(p=>p.range(2,4).pages);plan=match(pages,2,4,checkpoints);
    check(sealed[4].reason==='source-prefix-changed'||sealed[4].reason==='commit-witness-mismatch','compaction cannot inherit complete absence from an old cursor');
    check(plan.origins[4].kind==='scoped-recovery','compaction requires fresh scoped recovery, never a successful empty summary');
    // Pure receiver negatives keep exact source receipts untouched.
    const validFirst=directPages.map(raw=>[raw]),initial=fronts.map((_,f)=>({sequence:0,digest:Buffer.alloc(32),epoch:decodeSummaryPage(directPages[f],fronts[f].identity.did).epoch}));
    const negative=(label:string,changed:(Buffer[]|null)[],at:number,after=0,through=1)=>{const saved=now;now=at;const result=match(changed,after,through,initial);now=saved;check(result.origins[4].kind==='scoped-recovery'&&result.origins.slice(0,4).every(o=>o.kind==='summary'),label);return result;};
    const missing=[...validFirst];missing[4]=null as any;negative('missing fifth origin preserves separate four-origin completeness',missing,base+1);
    const tampered=validFirst.map(rows=>rows.map(raw=>Buffer.from(raw)));tampered[4][0][200]^=1;negative('tampered fifth signature cannot be relabeled empty coverage',tampered,base+1);
    const wrongInterval:Buffer[][]=validFirst.map(rows=>rows.map(raw=>Buffer.from(raw)));wrongInterval[4]=[encodeSummaryPage({...decodeSummaryPage(directPages[4],fronts[4].identity.did),identity:fronts[4].identity,sequence:2,from:base+1,to:base+1+SUMMARY_INTERVAL_MS,issuedAt:base+1+SUMMARY_INTERVAL_MS,expiresAt:base+1+SUMMARY_INTERVAL_MS+SUMMARY_RETENTION_MS+SUMMARY_FRESHNESS_GRACE_MS,tickets:[]})];negative('signed incomplete range is not accepted for requested interval',wrongInterval,base+1);
    const saved=now;now=base+1+SUMMARY_FRESHNESS_GRACE_MS+1;check(match(validFirst,0,1,initial).origins.every(o=>o.kind==='scoped-recovery'),'stale end anchor cannot prove fresh coverage');now=saved;
    const live=wakeTicket(fronts[4].ownerKey,1),recovery=recoveryTicket(fronts[4].ownerKey,{front:fronts[4].identity.did,direction:'inbox',interval:1,ordinal:1});
    check(!live.equals(recovery)&&!summaryDigest(live).equals(recovery),'recovery representation never reuses live ticket or its public hash');
    check(!recovery.equals(recoveryTicket(fronts[4].ownerKey,{front:fronts[4].identity.did,direction:'inbox',interval:2,ordinal:1})),'recovery interval context produces distinct unlinkable-to-live tags');
    // Fully durable mature key registry: metadata capacity, not272 authorized protected publications.
    const mature=Array.from({length:SUMMARY_MAX_GRANTS_PER_FRONT},(_,i):ProducerGrant=>({id:'mature-'+i,key:randomBytes(32),direction:i<144?'inbox':'sender-ack',clientLeaseId:'lease_'+randomBytes(32).toString('base64url'),generationId:'gen_'+randomBytes(32).toString('base64url'),...(i>=144?{requestId:'oreq_'+randomBytes(32).toString('base64url')}:{}),active:()=>false}));
    const matureDir=join(directory,'mature'),matureOptions={directory:matureDir,key:randomBytes(32),identity:fronts[3].identity,store:fronts[3].store,journalPath:fronts[3].journalPath,witnessPath:fronts[3].witnessPath,grants:mature,originMs,mode:'create-new' as const};
    let maturePublisher=openSummaryPublisher(matureOptions);maturePublisher.close();maturePublisher=openSummaryPublisher({...matureOptions,mode:'open-existing'});check(maturePublisher.head()===0,'all272encrypted grant keys and bindings reopen within the existing snapshot bound');maturePublisher.close();const matureCheckpointBytes=statSync(join(matureDir,'checkpoint')).size;
    // Independent publisher transaction interruptions: the already-signed pending page is immutable.
    for(const fault of ['after-pending','after-page'] as const){
      const faultOptions={...matureOptions,directory:join(directory,fault),originMs:now-SUMMARY_INTERVAL_MS,grants:[],fault};
      let interrupted=openSummaryPublisher(faultOptions);assert.throws(()=>interrupted.seal(now),/injected crash/);interrupted.close();
      const pendingPath=join(faultOptions.directory,'page-00000001.bin');const durableBefore=fault==='after-page'?readRecoveryBounded(pendingPath,1024):undefined;
      interrupted=openSummaryPublisher({...faultOptions,mode:'open-existing',fault:undefined});const recovered=interrupted.range(0,1);
      check(interrupted.head()===1&&!recovered.gap&&recovered.pages.length===1&&(!durableBefore||durableBefore.equals(recovered.pages[0])),fault+' reopens one exact signed page before advancing head');interrupted.close();
    }
    const oversized=join(directory,'oversized-source');writeFileSync(oversized,'');truncateSync(oversized,RECOVERY_MAX_JOURNAL_BYTES+1);
    assert.throws(()=>readRecoveryBounded(oversized,RECOVERY_MAX_JOURNAL_BYTES),/bounded regular file before open/);checks.push('oversized source is rejected before payload allocation');
    // Aliases on different origins cannot lend each other eligibility, nor survive withdrawal after matching.
    let stillActive=true;const guardedLookup=buildSummaryLookup(localScopes.map(scope=>({...scope,id:scope.direction==='inbox'?'same-local-id':scope.id,active:()=>scope.front===4&&stillActive})));
    const guardedPlan=matchSummaryRange({pages:validFirst,expected:{signers:fronts.map(f=>f.identity.did),checkpoints:initial,afterSequence:0,throughSequence:1,originMs,nowMs:base+1},lookup:guardedLookup,fallbackScopes:fallbackScopes()});
    check(guardedPlan.origins[4].required.some(hit=>hit.eligible===true),'same local id at another origin cannot lend or remove matched-front eligibility');
    stillActive=false;const guardedProgress=new SummaryRecoveryProgress(guardedPlan.origins);
    check(!guardedProgress.record(4,'same-local-id',ownerProof),'scope withdrawal after match rejects progress before consumption');
    assert.throws(()=>buildSummaryLookup([localScopes[0],localScopes[0]]));checks.push('same-front duplicate grant aliases fail closed');
    const representativePage=decodeSummaryPage(directPages[4],fronts[4].identity.did);const listReject=Buffer.from(directPages[4]);listReject[4]=2;assert.throws(()=>decodeSummaryPage(listReject,fronts[4].identity.did));checks.push('list decoder never accepts an opaque v2 format');
    const pageMetrics={pageBytes:1024,headerBytes:128,bodyBytes:832,signatureBytes:64,tickets:26,intervalMs:SUMMARY_INTERVAL_MS,retainedPages:36,candidateSixHourDownloadPayload16Clients:36*5*1024*16,rejected60SecondDownloadPayload16Clients:360*5*1024*16,matureGrants:272,matureCheckpointBytes};
    return{kind:'bounded-real-journal-signed-recovery-summary',qualified:false,checks:checks.length,passed:checks,counts,pageMetrics,transferApplied:!!options.transfer,
      originalForegroundDeadlineMs:base+10000,recoveredSenderAtMs:base+1+SUMMARY_INTERVAL_MS,originalForegroundOnTime:false,
      originalJournalSIGKILL:true,writeAheadIntentRecovered:true,sourcePrefixOnlyAbsenceRejected:true,firstPages:directPages.map(raw=>raw.toString('base64')),
      firstPageSigners:fronts.map(f=>f.identity.did),firstPageContext:{sequence:1,originMs,nowMs:base+1,epochs:directPages.map((raw,i)=>decodeSummaryPage(raw,fronts[i].identity.did).epoch.toString('hex'))},
      localMatcher:lookup.stats(),witnessHealthyMutationWork:witnessWork,witness:fronts.map(f=>({front:f.ordinal,...f.witness.stats()})),funding:fronts.map(f=>f.funding.stats()),
      finalOwnerRows:owner.listInbox().length,finalOwnerPendingACKs:owner.pendingAcks().length,
      scope:'Real store+SIGKILL+journal/witness+configured in-process paid service and original signed ACKs. Transfer callback absent in primary control; no WSS/native/full workload/permission or privacy qualification.',
      assumptions:['Honest origin follows scan and complete active grant inventory; one signature does not prevent malicious omission.','Separate witness survives original journal compaction; rollback of both durable files is not detected without independent external authority.','Public unusable bit leaks coarse density/maintenance; new recovery HMAC domain avoids direct live-tag intersection only.','Signed public current end anchor, retained pages/grant authority, actual original read/deadline and complete<64 scope reconciliation are mandatory.','Compaction or unresolved witness corruption stays explicit scoped-recovery until source repair; no implicit grant/key reset.','272-key metadata storage tested, not272real registrations or universal client heap/CPU capacity.','Each healthy original mutation adds two witness snapshot writes/filefsyncs+two directoryfsyncs; old healthy latency excludes this work.'],
      source:sourcePaths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))};
  }finally{for(const publisher of publishers)publisher.close();owner.close();sender.close();for(const f of fronts)await f.funding.close();rmSync(directory,{recursive:true,force:true});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const transfer=(globalThis as any)[SUMMARY_TRANSFER_HOOK] as Transfer|undefined;
  console.log(JSON.stringify(await runRecoverySummaryControl({transfer}),null,2));
}

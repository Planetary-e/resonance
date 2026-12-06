/** Independent host-only durable feed/recovery control. No product or subscription protocol. */
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import {
 generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,publicKeyToDid,
 createLeasedIndexV1,createLeasedIndexGenerationIdV1,createOriginalCommitmentV1,serializeLeasedIndexOperationV1,isLeasedIndexActiveV1,
 createLeasedIndexWithdrawalV1,createOfflineFetchRequestV1,verifyOfflineFetchRequestV1,createOfflineAckFetchRequestV1,
 createAdmissionRequestBindingV2,parseOfflineDiscoveryDepositV1,parseOfflineDiscoveryAckV1,verifyOfflineDiscoveryAckForDepositV1,
 parseClientHeldFrameV1,OFFLINE_FETCH_FRAME_TYPE,OFFLINE_ACK_FRAME_TYPE,OFFLINE_ACK_FETCH_FRAME_TYPE,
 createMessage,verifyMessage,
} from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { RateLimiter } from '../packages/relay/src/rate-limiter.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { openFeed,readPage,openCell } from './dec026-feed-recovery-journal.js';
assert(process.argv.length===2,'no control options');
const checks:string[]=[];function check(value:unknown,label:string){assert(value,label);checks.push(label);}
const hash=(raw:string|Buffer)=>createHash('sha256').update(raw).digest('hex');
const sourcePaths=['scripts/dec026-feed-recovery-control.ts','scripts/dec026-feed-recovery-journal.ts','packages/relay/src/mailbox-generation-store.ts','packages/node/src/offline-request-store.ts','packages/core/src/local-encrypted-state.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
const rows=[];
for(const slots of [2,4] as const){
 const directory=mkdtempSync(join(tmpdir(),'dec026-feed-recovery-')),ownerKey=randomBytes(32),senderKey=randomBytes(32),checkpointKey=randomBytes(32),producerKey=randomBytes(32);
 const start=performance.now(),relative=()=>Number((performance.now()-start).toFixed(3));let now=Date.now();
 const keys=generateLeasedIndexKeyMaterialV1(),producerIdentity=generateIdentity();
 const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'feed-recovery',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(7),originalCommitment:createOriginalCommitmentV1(Buffer.from('synthetic own record'),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:now+600000},keys);
 let owner=OfflineRequestStore.open({path:join(directory,'owner'),encryptionKey:ownerKey,now:()=>now});owner.retainGeneration(index,keys);
 let sender=OfflineRequestStore.open({path:join(directory,'sender'),encryptionKey:senderKey,now:()=>now});
 const fronts:any[]=[],records:any[]=[],counts={registrationReadCostAssumptions:0,ownerFreshPaidReads:0,senderFreshPaidAckReads:0,deposits:0,received:0,duplicateReceives:0,durableACKs:0,exactACKs:0,gapScopedReads:0,emptyReads:0,automaticReadRefusals:0,duplicatePages:0,cellTrials:0,globalPeriodicInboxScans:0,operatorJournalChecks:0,senderSearchGateDebits:0,duplicateDeposits:0,publicPages:0};
 type Checkpoint={version:1;cursor:number;watermarks:number[]};
 const openCheckpoint=(mode:'create-new'|'open-existing')=>openEncryptedLocalState<Checkpoint>({path:join(directory,'checkpoint'),key:checkpointKey,domain:'fixture:feed:receiver:v1',maxBytes:32768,mode,initial:{version:1,cursor:0,watermarks:[0,0,0,0,0]},validate:(v:unknown):v is Checkpoint=>{
  const s=v as Checkpoint;return !!s&&Object.keys(s).sort().join()===['version','cursor','watermarks'].sort().join()&&s.version===1&&Number.isSafeInteger(s.cursor)&&s.cursor>=0&&Array.isArray(s.watermarks)&&s.watermarks.length===5&&s.watermarks.every(n=>Number.isSafeInteger(n)&&n>=0);
 }});
 let checkpoint=openCheckpoint('create-new');let feed:ReturnType<typeof openFeed>|undefined;let feedClosed=false,consent=true;
 const active=(f:any)=>consent&&f.registered&&verifyMessage(f.permission)&&f.permission.from===publicKeyToDid(keys.signingKeyPair.publicKey)&&f.permission.payload.front===f.identity.did&&f.permission.payload.generation===createLeasedIndexGenerationIdV1(index)&&f.permission.payload.publication===index.publicationId&&f.permission.payload.keyHash===hash(f.scope.key)&&Date.now()<f.permission.payload.expiresAt&&isLeasedIndexActiveV1(index,Date.now())&&f.leased.currentByPublication(index.publicationId)?.signature===index.signature;
 async function admit(f:any,ownerRole:boolean,action:any,request:any){
  now=Date.now();const binding=createAdmissionRequestBindingV2(action,request),provider=ownerRole?f.credentials.receiverProvider:f.credentials.senderProvider;
  const capability=provider({relayUrl:f.endpoint,action,requestBinding:binding});
  const result=await f.credentials.destinationVerifier.verifyAndSpend(capability,{action,requestBinding:binding,now});assert.equal(result.status,'accepted');return capability;
 }
 async function read(f:any,reason:'registration'|'wake'|'gap'){
  now=Date.now();if(reason!=='registration'&&!active(f)){counts.automaticReadRefusals++;return false;}
  const q=createOfflineFetchRequestV1({index,createdAt:now,expiresAt:now+10000},keys);
  assert(verifyOfflineFetchRequestV1(q));
  // Original server's current publication + owner signature checks, on BOTH sides of async admission.
  const eligible=()=>consent&&isLeasedIndexActiveV1(index,Date.now())&&f.leased.currentByPublication(index.publicationId)?.signature===index.signature&&(reason==='registration'||active(f));
  if(!eligible()){counts.automaticReadRefusals++;return false;}
  const admission=await admit(f,true,'mailbox-fetch',q);parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_FETCH_FRAME_TYPE,request:q,admission}));
  if(!eligible()||Date.now()>=q.expiresAt){counts.automaticReadRefusals++;return false;}
  counts.ownerFreshPaidReads++;if(reason==='registration')counts.registrationReadCostAssumptions++;if(reason==='gap')counts.gapScopedReads++;
  const pending=f.store.fetch(q.mailboxId,now);if(!pending.length)counts.emptyReads++;
  for(const raw of pending){
   const deposit=parseOfflineDiscoveryDepositV1(raw),r=records.find(r=>r.requestId===deposit.requestId);assert(r&&r.front===f.ordinal&&r.depositBytes===raw);
   r.fetchMs??=relative();const received=owner.receive(raw,now,{relayId:f.identity.did,relayUrl:f.endpoint});r.ownerDurableMs??=relative();counts.received++;
   if(received.status==='duplicate')counts.duplicateReceives++;
   if(r.ackBytes)assert.equal(received.ackBytes,r.ackBytes);else r.ackBytes=received.ackBytes;
   const frame=parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FRAME_TYPE,ackBytes:received.ackBytes})) as any;
   check(f.store.acknowledge(frame.ackBytes,now).status==='acknowledged','original exact owner ACK durably committed');counts.durableACKs++;r.relayAckMs=relative();owner.markAcknowledged(received.ackBytes);
   const archived=sender.listOutbox().find(row=>row.requestId===r.requestId)!;const secret=Uint8Array.from(Buffer.from(archived.senderSecretKey,'base64url'));
   now=Date.now();const ackQuery=createOfflineAckFetchRequestV1({offlineRequestId:r.requestId,clientLeaseId:archived.clientLeaseId,generationId:r.generationId,createdAt:now,expiresAt:now+10000},{secretKey:secret,publicKey:secret.slice(32)});
   const ackCap=await admit(f,false,'mailbox-fetch',ackQuery);parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FETCH_FRAME_TYPE,request:ackQuery,admission:ackCap}));counts.senderFreshPaidAckReads++;assert(f.limiter.check('fixture-requester-source','search'));counts.senderSearchGateDebits++;
   const result=f.store.fetchAck(ackQuery,now);assert(result.status==='acknowledged');
   check(result.ackBytes===r.ackBytes&&verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(result.ackBytes),deposit,index),'original sender verifies exact deposit-bound ACK');
   sender.recordGenerationAck(r.requestId,result.ackBytes);r.senderDurableAckMs=relative();counts.exactACKs++;
  }
  return true;
 }
 async function offer(front:number,label:string){
  const f=fronts[front],offerMs=relative();now=Date.now();
  const made=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'synthetic bounded incoming request '+label,replyCapability:'bounded reply',createdAt:now,expiresAt:now+120000,destinations:[{relayId:f.identity.did,relayUrl:f.endpoint}],reserveAdmission:r=>f.credentials.senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding})});
  const begun=sender.beginSend(made.requestId,made.generationId),deposit=parseOfflineDiscoveryDepositV1(begun.depositBytes),cap=sender.reservationFor(made.requestId,made.generationId,f.identity.did,f.endpoint).admission;
  const decision=await f.credentials.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',deposit),now});assert.equal(decision.status,'accepted');
  const result=f.store.depositPreauthorized(begun.depositBytes,cap,now);assert.equal(result.status,'stored');assert(result.receipt);sender.recordReceipt(made.requestId,result.receipt);
  let sourceSequence=0;for(let cursor=0;;){const page=f.store.syncEvents(cursor,1);assert(page.events.length);const event=page.events[0];if(event.kind==='deposit'&&event.deposit.requestId===made.requestId){sourceSequence=page.nextCursor;break;}assert(page.nextCursor>cursor);cursor=page.nextCursor;}
  const r={...made,sourceSequence,depositBytes:begun.depositBytes,front,label,offerMs,relayCommitMs:relative()} as any;records.push(r);counts.deposits++;
  check(new MailboxGenerationStore(f.options).fetch(index.mailbox.id,now).includes(begun.depositBytes),'real deposit journal survives reopen before any signal');return r;
 }
 let lastTick=0;
 async function publish(wait=true){if(wait)await delay(Math.max(0,lastTick+1000-performance.now()));lastTick=performance.now();now=Date.now();const raw=feed!.publish(now),p=readPage(raw,producerIdentity.did,slots);counts.publicPages++;
  for(const r of records){if(!r.batchMs&&p.cells.some(c=>openCell(c,fronts[r.front].scope)===r.sourceSequence))r.batchMs=relative();}return raw;}
 async function receive(raw:string){
  const p=readPage(raw,producerIdentity.did,slots),old=checkpoint.read();if(p.epoch<=old.cursor){counts.duplicatePages++;return;}
  check(p.epoch===old.cursor+1,'receiver refuses missing public interval rather than empty success');
  const marks=[...old.watermarks];const selected=new Set<number>();
  for(const cell of p.cells)for(const f of fronts){counts.cellTrials++;const sequence=openCell(cell,f.scope);if(sequence!==null&&sequence>marks[f.ordinal]&&active(f)){marks[f.ordinal]=sequence;selected.add(f.ordinal);}}
  for(const ordinal of selected){assert(await read(fronts[ordinal],'wake'));}
  checkpoint.write({version:1,cursor:p.epoch,watermarks:marks});
 }
 try{
  for(let ordinal=0;ordinal<5;ordinal++){
   const identity=generateIdentity(),leased=new LeasedIndexStore(),endpoint=`wss://feed-front${ordinal}.example.test/`,credentials=await createHandoffAdmission(join(directory,'front'+ordinal,'funding'),endpoint,8);
   now=Date.now();assert.equal(leased.apply(serializeLeasedIndexOperationV1(index),now).status,'accepted');
   const options={directory:join(directory,'front'+ordinal,'mailbox'),relayIdentity:identity,currentIndex:(_:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(index.clientLeaseId),authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),verifyAdmission:()=>false};
   const f:any={ordinal,identity,leased,endpoint,credentials,options,store:new MailboxGenerationStore(options),registered:false,limiter:new RateLimiter(),mailboxId:index.mailbox.id};
   const feedKey=randomBytes(32);f.permission=createMessage('fixture-common-feed-key-permission',{keyHash:hash(feedKey),front:identity.did,publication:index.publicationId,generation:createLeasedIndexGenerationIdV1(index),expiresAt:Date.now()+120000},{...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)});
   f.scope={key:feedKey,expiresAt:f.permission.payload.expiresAt,active:()=>active(f)};fronts.push(f);
   assert(await read(f,'registration'));f.registered=true;check(active(f),'fresh paid initial scope check plus distinct fixture-only signed feed permission');
  }
  feed=openFeed(join(directory,'feed'),producerKey,producerIdentity,slots,fronts,'create-new');
  const permission=fronts[0].permission,key=fronts[0].scope.key;const noSpend=counts.ownerFreshPaidReads;
  fronts[0].scope.key=randomBytes(32);check(!await read(fronts[0],'wake'),'signed feed permission cannot be reused with a substituted key');fronts[0].scope.key=key;
  fronts[0].permission=createMessage('fixture-common-feed-key-permission',{...permission.payload,front:fronts[1].identity.did},{...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)});check(!await read(fronts[0],'wake'),'fresh correctly signed permission for another front cannot authorize this scope');
  fronts[0].permission=createMessage('fixture-common-feed-key-permission',{...permission.payload,generation:'gen_wrong'},{...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)});check(!await read(fronts[0],'wake'),'signed wrong-generation permission is refused');fronts[0].permission=permission;check(counts.ownerFreshPaidReads===noSpend,'authority failures create no service read or wallet reservation');
  const a=await offer(4,'crash-before-signal');const duplicate=fronts[4].store.depositPreauthorized(a.depositBytes,sender.reservationFor(a.requestId,a.generationId,fronts[4].identity.did,fronts[4].endpoint).admission,Date.now());check(duplicate.status==='duplicate','duplicate committed deposit is idempotent without fresh funding');counts.duplicateDeposits++;check(fronts.slice(0,4).every(f=>f.store.fetch(index.mailbox.id,Date.now()).length===0),'singleton exists only at fifth front');
  feed.close();fronts[4].store=new MailboxGenerationStore(fronts[4].options);feed=openFeed(join(directory,'feed'),producerKey,producerIdentity,slots,fronts,'open-existing');
  const first=await publish();feed.close();feed=openFeed(join(directory,'feed'),producerKey,producerIdentity,slots,fronts,'open-existing');check(feed.replay(0).pages[0]===first,'durable page and mailbox checkpoints survive restart before receiver signal');await receive(first);check(owner.listInbox().length===1&&a.senderDurableAckMs>=a.relayCommitMs,'producer restart recovers actual committed deposit through exact sender ACK');
  const b=await offer(4,'receiver-disconnected'),second=await publish();
  checkpoint.close();owner.close();checkpoint=openCheckpoint('open-existing');owner=OfflineRequestStore.open({path:join(directory,'owner'),encryptionKey:ownerKey,now:()=>now});
  const replay=feed.replay(checkpoint.read().cursor);check(!replay.gap&&replay.pages.length===1,'restarted receiver requests retained common interval without target label');for(const raw of replay.pages)await receive(raw);
  const paidBefore=counts.ownerFreshPaidReads;await receive(second);check(counts.ownerFreshPaidReads===paidBefore&&b.senderDurableAckMs,'duplicate public replay spends no fresh read');
  await offer(0,'pruned-gap');await publish();await publish();await publish();await publish();
  const gap=feed.replay(checkpoint.read().cursor);check(gap.gap&&gap.pages.length===0,'pruned common interval stays explicit gap');const pinned=gap.head;
  let concurrent:any;
  for(const f of fronts){assert(await read(f,'gap'));if(f.ordinal===0){concurrent=await offer(0,'during-gap-reconciliation');await publish();}}
  checkpoint.write({...checkpoint.read(),cursor:pinned});check(checkpoint.read().cursor<feed.head(),'gap reconciliation pins preceding head and cannot skip a concurrent deposit');
  const afterGap=feed.replay(checkpoint.read().cursor);check(!afterGap.gap,'pinned catch-up interval remains retained');for(const raw of afterGap.pages)await receive(raw);check(concurrent.senderDurableAckMs,'real concurrent deposit survives paid reconciliation cursor advancement');
  // Four actual journal deposits, not a toy hint array: capacity2 leaves two source events queued.
  const burst=[];for(let i=0;i<4;i++)burst.push(await offer(3,'burst'+i));
  const burstFirst=await publish(),firstCells=readPage(burstFirst,producerIdentity.did,slots).cells.filter(c=>openCell(c,fronts[3].scope)!==null).length;
  check(firstCells===slots,'fixed page capacity is applied to actual durable source deposit events');
  const burstSecond=await publish(),secondCells=readPage(burstSecond,producerIdentity.did,slots).cells.filter(c=>openCell(c,fronts[3].scope)!==null).length;
  check(secondCells===4-slots,'source cursor does not pass events omitted by a full page');
  await receive(burstFirst);await receive(burstSecond);check(burst.every(r=>r.senderDurableAckMs),'all burst requests reach original inbox and sender ACK through bounded targeted fetch');
  // Current authority is checked again after the page already exists. Old retained key still opens old cell.
  await offer(1,'withdrawn-before-open');const withdrawn=await publish();now=Date.now();const withdrawal=createLeasedIndexWithdrawalV1(index,keys,now);
  assert.equal(fronts[1].leased.apply(serializeLeasedIndexOperationV1(withdrawal),now).status,'accepted');fronts[1].store.withdraw(withdrawal);
  check(readPage(withdrawn,producerIdentity.did,slots).cells.some(c=>openCell(c,fronts[1].scope)!==null),'retained secret can decrypt historical membership: no cryptographic revocation claim');
  await receive(withdrawn);check(!await read(fronts[1],'wake'),'withdrawn current publication refuses protected automatic read');
  await offer(2,'expired-before-open');const expiry=Date.now()+1250;fronts[2].scope.expiresAt=expiry;fronts[2].permission=createMessage('fixture-common-feed-key-permission',{...fronts[2].permission.payload,expiresAt:expiry},{...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)});const expiring=await publish();check(Date.now()<expiry,'signed expiring watch is genuinely live when original wake is published');await delay(Math.max(0,expiry-Date.now()+1));
  await receive(expiring);check(!await read(fronts[2],'wake'),'expired signed scope refuses protected automatic read');
  consent=false;check(!await read(fronts[0],'wake'),'withdrawn local consent refuses automatic read');consent=true;
  const exactDuplicate=records[0];check(fronts[4].store.acknowledge(exactDuplicate.ackBytes,Date.now()).status==='duplicate','exact repeated ACK does not create another durable delivery');
  check(owner.listInbox().length===8&&owner.pendingAcks().length===0,'original durable recipient store has exactly eight complete requests and no pending ACK');
  check(sender.listOutbox().filter(r=>r.state==='acknowledged').length===8,'original durable sender outbox has exactly eight exact ACK completions');
  owner.close();owner=OfflineRequestStore.open({path:join(directory,'owner'),encryptionKey:ownerKey,now:()=>now});sender.close();sender=OfflineRequestStore.open({path:join(directory,'sender'),encryptionKey:senderKey,now:()=>now});
  check(owner.listInbox().length===8&&sender.listOutbox().filter(r=>r.state==='acknowledged').length===8,'original inbox/outbox exact completion survives restart');
  for(const f of fronts)f.store=new MailboxGenerationStore(f.options);
  for(const r of records.filter(r=>r.ackBytes)){
   const row=sender.listOutbox().find(x=>x.requestId===r.requestId)!,secret=Uint8Array.from(Buffer.from(row.senderSecretKey,'base64url'));
   const q=createOfflineAckFetchRequestV1({offlineRequestId:r.requestId,clientLeaseId:row.clientLeaseId,generationId:r.generationId,createdAt:Date.now(),expiresAt:Date.now()+10000},{secretKey:secret,publicKey:secret.slice(32)}),result=fronts[r.front].store.fetchAck(q,Date.now());
   check(result.status==='acknowledged'&&result.ackBytes===r.ackBytes,'reopened source journal retains exact original ACK');
  }
  check(fronts[2].store.fetch(index.mailbox.id,Date.now()).length===1&&records.filter(r=>!r.ackBytes).length===2,'expiry/withdrawal negatives are incomplete and never manufacture delivery success');
  const beforeIdle=counts.ownerFreshPaidReads;await receive(await publish());await receive(await publish());check(counts.ownerFreshPaidReads===beforeIdle,'empty idle feed ticks cause zero repeated client queries');
  const current=checkpoint.read().cursor;check(feed.replay(current+1).gap,'future cursor fails closed');
  check(openCell(readPage(first,producerIdentity.did,slots).cells.find(c=>openCell(c,fronts[4].scope)!==null)!,{...fronts[4].scope,key:randomBytes(32)})===null,'foreign feed key cannot open the observed cell');
  const raw=feed.replay(current-1).pages[0],mutated=JSON.parse(raw);mutated.payload.slots=slots===2?4:2;assert.throws(()=>readPage(JSON.stringify(mutated),producerIdentity.did,slots));checks.push('altered public page signature/capacity is refused');
  assert.throws(()=>openEncryptedLocalState({path:join(directory,'missing-checkpoint'),key:checkpointKey,domain:'fixture:feed:receiver:v1',maxBytes:32768,mode:'open-existing',initial:checkpoint.read(),validate:(v:unknown):v is Checkpoint=>true}));checks.push('missing receiver recovery state is not silently created');
  const producerStats=feed.stats();counts.operatorJournalChecks=producerStats.sourceChecks;
  feed.close();feedClosed=true;const original=readFileSync(join(directory,'feed'));writeFileSync(join(directory,'feed'),'{}');assert.throws(()=>openFeed(join(directory,'feed'),producerKey,producerIdentity,slots,fronts,'open-existing'));checks.push('corrupted durable producer checkpoint fails closed');writeFileSync(join(directory,'feed'),original);
  const inventory=fronts.map(f=>f.credentials.inventory());
  check(inventory.reduce((n,r)=>n+r[0].reserved,0)===counts.ownerFreshPaidReads&&inventory.reduce((n,r)=>n+r[1].reserved,0)===counts.deposits+counts.senderFreshPaidAckReads,'actual independent configured-wallet reservations equal all service work');
  rows.push({slots,qualified:false,componentPassed:true,feedTransport:'in-process signed shared pages; no sockets or TLS measured',counts,inventory,admission:fronts.map(f=>f.credentials.stats()),sourceCheckpointRetainedPages:2,sourceWalkBoundPerFrontPerTick:128,emissionCapPerScope:16,feedKeyAuthorization:'NEW fixture-only signed permission plus charged initial read; not an existing subscription permission',originalPublicationSetup:'preinstalled signed index; setup admissions not exercised or priced here',sourceJournalContinuity:'owned noncompacted journals below auto-compaction threshold; original syncEvents exposes no retention/rotation attestation; production continuity not qualified',ownerInitialAllocation:40,phaseClock:'actual process monotonic milliseconds from start; includes local crypto/storage, fixture sleeps; not network E2E',phases:records.map((r,i)=>({offerOrdinal:i+1,frontOrdinal:r.front,scenario:r.label,offerMs:r.offerMs,relayCommitMs:r.relayCommitMs,batchMs:r.batchMs??null,fetchMs:r.fetchMs??null,ownerDurableMs:r.ownerDurableMs??null,relayAckMs:r.relayAckMs??null,senderDurableAckMs:r.senderDurableAckMs??null,e2eMs:r.senderDurableAckMs?Number((r.senderDurableAckMs-r.offerMs).toFixed(3)):null,outcome:r.ackBytes?'exact-acknowledged':'intentionally-incomplete'}))});
 }finally{if(feed&&!feedClosed)feed.close();checkpoint.close();owner.close();sender.close();for(const f of fronts)await f.credentials.close();rmSync(directory,{recursive:true,force:true});}
}
console.log(JSON.stringify({kind:'isolated-durable-shared-feed-recovery',qualified:false,productChanges:0,assertions:checks.length,checks,rows,privacyLimits:['Retained former key opens historical cells; current local delivery guard is not cryptographic revocation.','No claim current entitlement to membership after revocation, source/entry partition, cover traffic or public routing qualification.','Shared epochs contain fixed shuffled encrypted cells; private front/source cursors and keys never exported.'],scopeLimits:['One known publication; gap reconciles that publication at all five fronts, not a global resident scan.','Single-front accepted deposits; no five-replica deposit quorum or globally complete absence claim.','Actual original configured admission, mailbox, encrypted inbox/outbox and exact ACK; proposed feed authority and transport remain fixture-only.','ACK presence rechecks are white-box proof checks, not uncharged service reads.'],source:sourcePaths.map(path=>({path,sha256:hash(readFileSync(path))}))},null,2));

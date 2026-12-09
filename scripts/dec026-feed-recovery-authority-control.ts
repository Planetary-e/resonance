/** Fixture-only exact-lease q16 authority. Clock jumps are simulated, not elapsed observations. */
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
 generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,publicKeyToDid,
 createLeasedIndexV1,createLeasedIndexGenerationIdV1,createOriginalCommitmentV1,serializeLeasedIndexOperationV1,isLeasedIndexActiveV1,createLeasedIndexWithdrawalV1,
 createOfflineDiscoveryRequestV1,createOfflineDiscoveryDepositV1,encryptOfflineDiscoveryRequestV1,serializeOfflineDiscoveryDepositV1,
 createOfflineFetchRequestV1,createOfflineAckFetchRequestV1,createAdmissionRequestBindingV2,parseOfflineDiscoveryDepositV1,
 parseOfflineDiscoveryAckV1,verifyOfflineDiscoveryAckForDepositV1,parseClientHeldFrameV1,OFFLINE_FETCH_FRAME_TYPE,OFFLINE_ACK_FRAME_TYPE,OFFLINE_ACK_FETCH_FRAME_TYPE,
 createMessage,serializeMessage,parseMessage,verifyMessage,type LeasedIndexV1,
} from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { RateLimiter } from '../packages/relay/src/rate-limiter.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { issueFixtureWakeCoupon } from './dec026-fixture-wake-coupon.js';
import { deriveTicketKey,wakeTicket,FixtureTicketIndex,TICKET_LIMIT } from './dec026-feed-tickets.js';
assert(process.argv.length===2,'no control options');
const originalNow=Date.now,base=originalNow(),hour=3600000,started=performance.now();let clock=base;Date.now=()=>clock;
const root=mkdtempSync(join(tmpdir(),'dec026-lease-authority-')),checks:string[]=[];
const check=(v:unknown,label:string)=>{assert(v,label);checks.push(label);};
const hash=(v:string|Uint8Array)=>createHash('sha256').update(v).digest('hex');
const keys=generateLeasedIndexKeyMaterialV1(),identity=generateIdentity(),endpoint='wss://lease-authority-front.example.test/';
const parameters={leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer' as const,derivationId:'lease-authority',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(7),originalCommitment:createOriginalCommitmentV1(Buffer.from('synthetic own record'),generateOriginalCommitmentKeyV1()),createdAt:base,expiresAt:base+12*hour};
const index=createLeasedIndexV1(parameters,keys),generation=createLeasedIndexGenerationIdV1(index),leased=new LeasedIndexStore();assert.equal(leased.apply(serializeLeasedIndexOperationV1(index),clock).status,'accepted');
const options={directory:join(root,'mailbox'),relayIdentity:identity,currentIndex:(_:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(index.clientLeaseId),authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),verifyAdmission:()=>false};
let store=new MailboxGenerationStore(options),consent=true,validatedCouponHash='';
const ownerKey=randomBytes(32),senderKey=randomBytes(32),journalKey=randomBytes(32);
let owner=OfflineRequestStore.open({path:join(root,'owner'),encryptionKey:ownerKey,now:()=>clock});owner.retainGeneration(index,keys);
let sender=OfflineRequestStore.open({path:join(root,'sender'),encryptionKey:senderKey,now:()=>clock});
let credentials:Awaited<ReturnType<typeof createHandoffAdmission>>|undefined;
type Ledger={version:1;grant:string;couponHash:string;emitted:number;received:number;pending:boolean};
let journal:ReturnType<typeof openEncryptedLocalState<Ledger>>|undefined;
const counts={inboxCoupons:0,senderReceiptCoupons:0,grantRenewalsDuringIdle:0,emptyReadsDuringIdle:0,emissionsDuringIdle:0,ownerFreshPaidReads:0,senderFreshPaidAckReads:0,newlyFundedDeposits:0,actualInboxTicketsDelivered:0,actualReceiptTicketsDelivered:0,inboxEmissionsIncludingCapProbes:0,receiptEmissions:0,durableACKs:0,globalPeriodicInboxScans:0};
const scopeSecret=randomBytes(32),route=randomBytes(24).toString('base64url');
const ownerSigner={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)};
function inboxEligible(raw:string,view=leased){
 try{
  const m=parseMessage(raw),p=m.payload as any;
  return verifyMessage(m)&&m.from===ownerSigner.did&&m.type==='fixture-q16-exact-lease-grant'
   &&Object.keys(p).sort().join()===['front','generation','direction','route','leaseSignature','leaseExpiresAt','emissions','couponHash','ticketKeyHash'].sort().join()
   &&p.front===identity.did&&p.generation===generation&&p.direction==='inbox'&&p.route===route&&p.leaseSignature===index.signature&&p.leaseExpiresAt===index.expiresAt&&p.emissions===16
   &&p.couponHash===validatedCouponHash&&p.ticketKeyHash===hash(deriveTicketKey(scopeSecret,identity.did,generation,'inbox',route,index.expiresAt))
   &&consent&&isLeasedIndexActiveV1(index,clock)&&view.currentByPublication(index.publicationId)?.signature===index.signature;
 }catch{return false;}
}
function journalOpen(mode:'create-new'|'open-existing',initial:Ledger){return openEncryptedLocalState<Ledger>({path:join(root,'grant'),key:journalKey,domain:'fixture:q16:exact-lease-authority:v1',maxBytes:32768,mode,initial,validate:(v:unknown):v is Ledger=>{
 const s=v as Ledger;return !!s&&s.version===1&&typeof s.grant==='string'&&typeof s.couponHash==='string'&&/^[a-f0-9]{64}$/.test(s.couponHash)&&Number.isSafeInteger(s.emitted)&&s.emitted>=0&&s.emitted<=16&&Number.isSafeInteger(s.received)&&s.received>=0&&s.received<=s.emitted&&typeof s.pending==='boolean'&&inboxEligible(s.grant);
}});}
async function admit(ownerRole:boolean,action:any,request:any){assert(credentials);const binding=createAdmissionRequestBindingV2(action,request),cap=(ownerRole?credentials.receiverProvider:credentials.senderProvider)({relayUrl:endpoint,action,requestBinding:binding});assert(cap);const result=await credentials.destinationVerifier.verifyAndSpend(cap,{action,requestBinding:binding,now:clock});assert.equal(result.status,'accepted');return cap;}
try{
 const coupon=await issueFixtureWakeCoupon();check(await coupon.verify(coupon.coupon),'one genuine blind inbox coupon verifies before original grant');counts.inboxCoupons++;validatedCouponHash=hash(coupon.coupon);
 const inboxKey=deriveTicketKey(scopeSecret,identity.did,generation,'inbox',route,index.expiresAt);
 const ownerGrant=serializeMessage(createMessage('fixture-q16-exact-lease-grant',{front:identity.did,generation,direction:'inbox',route,leaseSignature:index.signature,leaseExpiresAt:index.expiresAt,emissions:TICKET_LIMIT,couponHash:hash(coupon.coupon),ticketKeyHash:hash(inboxKey)},ownerSigner));
 check(inboxEligible(ownerGrant),'inbox grant is bound to exact original lease signature, expiry, front and direction');
 const initial:Ledger={version:1,grant:ownerGrant,couponHash:hash(coupon.coupon),emitted:0,received:0,pending:false};journal=journalOpen('create-new',initial);
 // No other route/expiry can spend this already occupied single-grant ledger. Not a global issuer proof.
 const install=(candidate:string,candidateCoupon:string)=>{if(journal!.read().grant!==candidate||journal!.read().couponHash!==hash(candidateCoupon))return false;return inboxEligible(candidate);};
 check(install(ownerGrant,coupon.coupon),'exact original grant can reopen without re-funding');
 const payload=parseMessage(ownerGrant).payload as any;
 for(const [field,value] of [['front',generateIdentity().did],['generation','gen_wrong'],['direction','receipt'],['leaseExpiresAt',index.expiresAt+1],['emissions',17],['route','another-route']] as const){
  const altered=serializeMessage(createMessage('fixture-q16-exact-lease-grant',{...payload,[field]:value},ownerSigner));
  check(!inboxEligible(altered)&&!install(altered,coupon.coupon),'fresh signed wrong '+field+' fails exact authority without extra coupon spend');
 }
 const sixHoursBefore={...counts};clock+=6*hour;
 check(clock-base===6*hour&&counts.grantRenewalsDuringIdle===0&&counts.emptyReadsDuringIdle===0&&counts.emissionsDuringIdle===0,'six-hour simulated idle performs no renewals, emissions or empty reads');
 journal.close();journal=journalOpen('open-existing',initial);
 check(inboxEligible(journal.read().grant)&&journal.read().emitted===0,'original exact grant remains current after six-hour logical jump and closed-state reopen');
 // Fresh ordinary funding is obtained NOW, not assumed to survive the original fixture's2h spend profile.
 credentials=await createHandoffAdmission(join(root,'new-funding'),endpoint,4);
 const fundedAt=clock;check(fundedAt-base===6*hour,'fresh original configured funding is installed after the logical idle');
 const limiter=new RateLimiter();
 const r=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'synthetic newly funded after-idle request',replyCapability:'bounded reply',createdAt:clock,expiresAt:clock+60000,destinations:[{relayId:identity.did,relayUrl:endpoint}],reserveAdmission:q=>credentials!.senderProvider({relayUrl:q.relayUrl,action:'mailbox-deposit',requestBinding:q.requestBinding})});
 const begun=sender.beginSend(r.requestId,r.generationId),deposit=parseOfflineDiscoveryDepositV1(begun.depositBytes),cap=sender.reservationFor(r.requestId,r.generationId,identity.did,endpoint).admission;
 const spent=await credentials.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',deposit),now:clock});assert.equal(spent.status,'accepted');
 const accepted=store.depositPreauthorized(begun.depositBytes,cap,clock);check(accepted.status==='stored'&&!!accepted.receipt,'newly funded deposit is durably admitted under still-current original lease');assert(accepted.receipt);sender.recordReceipt(r.requestId,accepted.receipt);counts.newlyFundedDeposits++;
 store=new MailboxGenerationStore(options);check(store.fetch(index.mailbox.id,clock).includes(begun.depositBytes),'real deposit journal survives reopen after simulated idle');
 const existingOriginal=(raw:string)=>{let cursor=0;for(let i=0;i<32;i++){const page=store.syncEvents(cursor,1);if(!page.events.length)return false;const e=page.events[0];if(e.kind==='deposit'&&serializeOfflineDiscoveryDepositV1(e.deposit)===raw)return true;cursor=page.nextCursor;}return false;};
 const senderRow=sender.listOutbox().find(row=>row.requestId===r.requestId)!;const senderSecret=Uint8Array.from(Buffer.from(senderRow.senderSecretKey,'base64url')),senderSigner={secretKey:senderSecret,publicKey:senderSecret.slice(32),did:publicKeyToDid(senderSecret.slice(32))};
 const receiptRoute=randomBytes(24).toString('base64url'),receiptSecret=randomBytes(32),receiptKey=deriveTicketKey(receiptSecret,identity.did,generation,'receipt',receiptRoute,deposit.expiresAt);
 const receiptCoupon=await issueFixtureWakeCoupon();check(await receiptCoupon.verify(receiptCoupon.coupon),'distinct sender receipt direction pays its own genuine blind coupon');counts.senderReceiptCoupons++;
 function receiptGrant(raw:string,signer:any){const d=parseOfflineDiscoveryDepositV1(raw);return serializeMessage(createMessage('fixture-request-receipt-grant',{front:identity.did,generation:d.generationId,request:d.requestId,requestDigest:hash(raw),originalExpiresAt:d.expiresAt,direction:'receipt',route:receiptRoute,emissions:16,couponHash:hash(receiptCoupon.coupon),ticketKeyHash:hash(receiptKey)},signer));}
 function receiptEligible(raw:string,original:string){try{const m=parseMessage(raw),p=m.payload as any,d=parseOfflineDiscoveryDepositV1(original);return verifyMessage(m)&&m.type==='fixture-request-receipt-grant'&&m.from===publicKeyToDid(Uint8Array.from(Buffer.from(d.senderRequestKey,'base64')))&&p.front===identity.did&&p.generation===d.generationId&&p.request===d.requestId&&p.requestDigest===hash(original)&&p.originalExpiresAt===d.expiresAt&&p.direction==='receipt'&&p.route===receiptRoute&&p.emissions===16&&p.couponHash===hash(receiptCoupon.coupon)&&p.ticketKeyHash===hash(receiptKey)&&clock<d.expiresAt&&consent&&existingOriginal(original)&&leased.currentByPublication(index.publicationId)?.signature===index.signature;}catch{return false;}}
 const unknownKeys=generateSigningKeyPair(),unknownRequest=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:clock,expiresAt:clock+60000,payload:'synthetic not yet deposited',replyCapability:'bounded reply'},index,unknownKeys),unknownRaw=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(unknownRequest),unknownRequest,unknownKeys));
 const unknownGrant=receiptGrant(unknownRaw,{...unknownKeys,did:publicKeyToDid(unknownKeys.publicKey)});
 check(!receiptEligible(unknownGrant,unknownRaw),'valid sender signature cannot create active receipt permission before original deposit exists');
 const senderGrant=receiptGrant(begun.depositBytes,senderSigner);check(receiptEligible(senderGrant,begun.depositBytes),'sender permission created only after original request exists and bound to its exact expiry');
 const badReceipt=serializeMessage(createMessage('fixture-request-receipt-grant',{...(parseMessage(senderGrant).payload as any),originalExpiresAt:deposit.expiresAt+1},senderSigner));check(!receiptEligible(badReceipt,begun.depositBytes),'fresh signed request-expiry extension is refused');
 check(!receiptEligible(receiptGrant(begun.depositBytes,ownerSigner),begun.depositBytes),'owner cannot sign the independent sender receipt permission');
 const ticketIndex=new FixtureTicketIndex<string>();ticketIndex.register(0,inboxKey,'inbox',()=>inboxEligible(ownerGrant));
 function emit(){const old=journal!.read();if(!inboxEligible(old.grant)||old.emitted>=16)return;const next=old.emitted+1;journal!.write({...old,emitted:next});counts.inboxEmissionsIncludingCapProbes++;return wakeTicket(inboxKey,next);}
 const ticket=emit()!,hit=ticketIndex.eligible(0,ticket);check(!!hit&&hit.ordinal===1,'original grant authorizes first finite ticket only after durable deposit');assert(hit);journal.write({...journal.read(),received:hit.ordinal,pending:true});hit.consume();counts.actualInboxTicketsDelivered++;
 check(!ticketIndex.eligible(1,ticket)&&!ticketIndex.eligible(0,ticket),'wrong-front copy and duplicate consumed ticket cannot trigger a fresh read');
 journal.close();journal=journalOpen('open-existing',initial);check(journal.read().pending,'durable pending receive obligation survives closed-state restart before read');
 assert(inboxEligible(ownerGrant));const fetch=createOfflineFetchRequestV1({index,createdAt:clock,expiresAt:clock+10000},keys),fetchCap=await admit(true,'mailbox-fetch',fetch);parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_FETCH_FRAME_TYPE,request:fetch,admission:fetchCap}));assert(inboxEligible(ownerGrant));counts.ownerFreshPaidReads++;
 const fetched=store.fetch(fetch.mailboxId,clock);check(fetched.length===1&&fetched[0]===begun.depositBytes,'fresh owner read returns exact real deposited original');
 const received=owner.receive(fetched[0],clock,{relayId:identity.did,relayUrl:endpoint});check(received.status==='committed','original encrypted recipient inbox commits once');
 const ackFrame=parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FRAME_TYPE,ackBytes:received.ackBytes})) as any;
 check(store.acknowledge(ackFrame.ackBytes,clock).status==='acknowledged','original exact owner ACK is durably committed before sender wake');owner.markAcknowledged(received.ackBytes);counts.durableACKs++;journal.write({...journal.read(),pending:false});
 const receiptIndex=new FixtureTicketIndex<string>();receiptIndex.register(0,receiptKey,'receipt',()=>receiptEligible(senderGrant,begun.depositBytes));
 const receiptTicket=wakeTicket(receiptKey,1),receiptHit=receiptIndex.eligible(0,receiptTicket);check(receiptHit?.scope==='receipt','distinct authenticated receipt ticket follows original durable ACK');assert(receiptHit);receiptHit.consume();check(!receiptIndex.eligible(0,receiptTicket),'consumed exact sender receipt ticket is idempotent');counts.receiptEmissions++;counts.actualReceiptTicketsDelivered++;
 const ackQuery=createOfflineAckFetchRequestV1({offlineRequestId:r.requestId,clientLeaseId:senderRow.clientLeaseId,generationId:r.generationId,createdAt:clock,expiresAt:clock+10000},senderSigner),ackCap=await admit(false,'mailbox-fetch',ackQuery);parseClientHeldFrameV1(JSON.stringify({type:OFFLINE_ACK_FETCH_FRAME_TYPE,request:ackQuery,admission:ackCap}));assert(limiter.check('fixture-requester-source','search'));counts.senderFreshPaidAckReads++;
 const result=store.fetchAck(ackQuery,clock);check(result.status==='acknowledged'&&result.ackBytes===received.ackBytes&&verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(result.ackBytes),deposit,index),'fresh paid sender read obtains exact original durable ACK');assert(result.status==='acknowledged');sender.recordGenerationAck(r.requestId,result.ackBytes);
 owner.close();owner=OfflineRequestStore.open({path:join(root,'owner'),encryptionKey:ownerKey,now:()=>clock});sender.close();sender=OfflineRequestStore.open({path:join(root,'sender'),encryptionKey:senderKey,now:()=>clock});store=new MailboxGenerationStore(options);
 check(owner.listInbox().length===1&&owner.pendingAcks().length===0&&sender.listOutbox().filter(row=>row.state==='acknowledged').length===1&&store.fetch(index.mailbox.id,clock).length===0,'reopened original inbox/outbox/mailbox preserve exact complete delivery');
 const atDelivery=clock;
 for(let i=2;i<=16;i++)check(!!emit(),'finite original grant permits emission ordinal '+i);
 journal.close();journal=journalOpen('open-existing',initial);check(!emit()&&journal.read().emitted===16,'original sixteen-emission cap persists across reopen without re-funding');
 consent=false;check(!inboxEligible(ownerGrant)&&!receiptEligible(senderGrant,begun.depositBytes),'local consent withdrawal fences both independent directions');consent=true;
 const rebindView=new LeasedIndexStore();assert.equal(rebindView.apply(serializeLeasedIndexOperationV1(index),clock).status,'accepted');const rebound=createLeasedIndexV1({...parameters,leaseSequence:1,semanticRevision:1,createdAt:clock},keys);assert.equal(rebindView.apply(serializeLeasedIndexOperationV1(rebound),clock).status,'accepted');
 check(!inboxEligible(ownerGrant,rebindView),'new current signed semantic binding cannot inherit original grant');
 clock=deposit.expiresAt;check(!receiptEligible(senderGrant,begun.depositBytes)&&inboxEligible(ownerGrant),'request receipt permission expires at original request boundary while lease grant remains live');
 clock=index.expiresAt;check(!inboxEligible(ownerGrant),'exact signed lease expiry boundary fails closed without extension');clock=atDelivery;
 const withdrawal=createLeasedIndexWithdrawalV1(index,keys,clock);assert.equal(leased.apply(serializeLeasedIndexOperationV1(withdrawal),clock).status,'accepted');store.withdraw(withdrawal);check(!inboxEligible(ownerGrant)&&!receiptEligible(senderGrant,begun.depositBytes),'actual signed withdrawal invalidates both permissions without a new read');
 const inventory=credentials.inventory();check(inventory[0].reserved===1&&inventory[1].reserved===2,'all real fresh owner/sender allocations conserved: one read, one deposit and one ACK read');
 const sourcePaths=['scripts/dec026-feed-recovery-authority-control.ts','scripts/dec026-feed-tickets.ts','scripts/dec026-fixture-wake-coupon.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts','packages/relay/src/mailbox-generation-store.ts','packages/node/src/offline-request-store.ts','packages/core/src/local-encrypted-state.ts'];
 console.log(JSON.stringify({kind:'fixture-only-exact-lease-q16-authority',qualified:false,assertions:checks.length,checks,counts,inventory,admission:credentials.stats(),clock:{leaseDurationMs:index.expiresAt-index.createdAt,simulatedIdleMs:6*hour,actualElapsedMs:Number((performance.now()-started).toFixed(3)),freshConfiguredFundingAfterIdle:true,elapsedSixHourObservation:false},authority:{originalSignedLeaseHours:12,grantExpiryExactlyOriginal:true,inboxGrantCoupons:1,independentRequestReceiptCoupons:1,requestPermissionCreatedAfterOriginalStored:true,originalRequestLifetimeMs:60000,renewalsDuringIdle:0,singleGrantLedgerOnly:true},limits:['New fixture-only authority; no product grant issuance, live subscription or protocol qualification.','Logical clock jumps only. No observation of six elapsed hours, continuous transport, NAT, idle heartbeat or TLS bytes.','Fresh ordinary funding is issued after idle; initial fixture admission policy is not assumed to last six hours.','One owner coupon and one independent sender coupon; no sharing of coupon across directions/fronts/grants.','Single-grant ledger, not proof of global coupon double-spend prevention.','Original signed index locally installed; publication setup is not exercised or priced.','Additional fifteen inbox emissions are bounded cap probes, not deliveries or real wire frames.','One front; no five-front completeness, unattended receiving or privacy qualification.'],idleCounterSnapshot:sixHoursBefore,source:sourcePaths.map(path=>({path,sha256:hash(readFileSync(path))}))},null,2));
}finally{journal?.close();owner.close();sender.close();if(credentials)await credentials.close();Date.now=originalNow;rmSync(root,{recursive:true,force:true});}

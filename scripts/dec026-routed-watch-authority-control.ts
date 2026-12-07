/** Isolated source/restart diagnostic. Raw keys, coupons, routes and request data never enter the receipt. */
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  createAdmissionRequestBindingV2,createLeasedIndexV1,createLeasedIndexGenerationIdV1,createLeasedIndexWithdrawalV1,
  createOfflineAckFetchRequestV1,createOfflineFetchRequestV1,createOfflineDiscoveryDepositV1,createOfflineDiscoveryRequestV1,
  createOriginalCommitmentV1,createMessage,encryptOfflineDiscoveryRequestV1,generateIdentity,generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1,generateSigningKeyPair,OFFLINE_DEPOSIT_FRAME_TYPE,
  parseOfflineDiscoveryAckV1,parseOfflineDiscoveryDepositV1,publicKeyToDid,serializeLeasedIndexOperationV1,
  serializeMessage,serializeOfflineDiscoveryDepositV1,verifyOfflineDiscoveryAckForDepositV1,
  type AdmissionCapabilityV2,type OfflineDiscoveryDepositV1,type Identity,
} from '../packages/core/src/index.js';
import {OfflineRequestStore} from '../packages/node/src/offline-request-store.js';
import {createHandoffAdmission} from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import {LeasedIndexStore} from '../packages/relay/src/leased-index-store.js';
import {MailboxGenerationStore} from '../packages/relay/src/mailbox-generation-store.js';
import {issueFixtureWakeCoupon} from './dec026-fixture-wake-coupon.js';
import {packDepositWatch,watchHash} from './dec026-deposit-watch-format.js';
import {FixtureTicketIndex} from './dec026-feed-tickets.js';
import {createWatchAuthority,packStandaloneWatch,type WatchTransport} from './dec026-routed-watch-authority.js';
import {verifyWatchActivationReply} from './dec026-watch-activation-reply.js';

const endpoint='wss://funded-watch-fixture.invalid/';
type Common={directory:string;ledgerKey:Buffer;identity:Identity};
function mailbox(common:Common,leased:LeasedIndexStore) {
  return new MailboxGenerationStore({directory:join(common.directory,'mailbox'),relayIdentity:common.identity,
    currentIndex:(id,pub)=>pub?leased.currentByPublication(pub):leased.currentByLease(id),
    authorizedIndex:id=>leased.authorizedByLease(id),indexForGeneration:id=>leased.byGeneration(id),verifyAdmission:()=>false});
}
function isCurrent(leased:LeasedIndexStore,d:OfflineDiscoveryDepositV1) {
  const idx=leased.currentByPublication(d.publicationId);
  return !!idx && createLeasedIndexGenerationIdV1(idx)===d.generationId && Date.now()<idx.expiresAt;
}
type ChildInput=Common&{raw:Buffer;transport:WatchTransport};
type VerificationRequest={kind:'coupon';coupon:string}|{kind:'deposit';cap:AdmissionCapabilityV2;deposit:OfflineDiscoveryDepositV1;now:number};

async function crashChild() {
  process.send!({ready:true});
  const [m]=await once(process,'message') as [ChildInput];
  const leased=new LeasedIndexStore();leased.load(join(m.directory,'index'));
  async function ask(input:VerificationRequest) {
    const next=once(process,'message');process.send!(input);const [reply]=await next;return reply.result;
  }
  const action=createWatchAuthority({...m,endpoint,mode:'open-existing',openMailbox:()=>mailbox(m,leased),current:d=>isCurrent(leased,d),
    verifyCoupon:coupon=>ask({kind:'coupon',coupon}),verifyDeposit:(cap,deposit,now)=>ask({kind:'deposit',cap,deposit,now})});
  await action.handle(m.raw,m.transport,{afterStored:()=>process.kill(process.pid,'SIGKILL')});
  throw new Error('writer unexpectedly survived crash barrier');
}

async function control() {
  const directory=mkdtempSync(join(tmpdir(),'resonance-routed-watch-'));
  const common={directory,ledgerKey:randomBytes(32),identity:generateIdentity()},leased=new LeasedIndexStore();
  const checks:string[]=[];
  const check=(v:unknown,label:string)=>{assert(v,label);checks.push(label);};
  const source=['scripts/dec026-routed-watch-authority.ts','scripts/dec026-routed-watch-authority-control.ts',
    'scripts/dec026-watch-activation-reply.ts','scripts/dec026-deposit-watch-format.ts','scripts/dec026-fixture-wake-coupon.ts',
    'packages/relay/src/mailbox-generation-store.ts','packages/node/src/offline-request-store.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
  const keys=generateLeasedIndexKeyMaterialV1(),now=Date.now();
  const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'routed-watch-control',
    fingerprintEpoch:'pilot-static-v1',fingerprint:randomBytes(64),originalCommitment:createOriginalCommitmentV1(randomBytes(8),generateOriginalCommitmentKeyV1()),
    createdAt:now-1000,expiresAt:now+600000},keys);
  assert.equal(leased.apply(serializeLeasedIndexOperationV1(index),now).status,'accepted');leased.save(join(directory,'index'));
  const owner=OfflineRequestStore.open({path:join(directory,'owner-box'),encryptionKey:randomBytes(32),now:Date.now});owner.retainGeneration(index,keys);
  const funding=await createHandoffAdmission(join(directory,'funding'),endpoint,12);
  const coupons=await Promise.all([issueFixtureWakeCoupon(),issueFixtureWakeCoupon(),issueFixtureWakeCoupon()]);
  // The issuer shim provides three distinct genuine blind coupons to this one disposable origin.
  async function verifyCoupon(raw:string) {
    for(const issuer of coupons) if(await issuer.verify(raw)) return true;
    return false;
  }
  const verifyDeposit=async(cap:AdmissionCapabilityV2,d:OfflineDiscoveryDepositV1,at:number)=>(await funding.destinationVerifier.verifyAndSpend(cap,
    {action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',d),now:at})).status;
  const openAction=(mode:'create-new'|'open-existing')=>createWatchAuthority({...common,endpoint,mode,
    openMailbox:()=>mailbox(common,leased),current:d=>isCurrent(leased,d),verifyDeposit,verifyCoupon});
  let action=openAction('create-new');
  function make(coupon:string,label:string,start=Date.now()) {
    const sender=generateSigningKeyPair(),request=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:start,expiresAt:start+120000,payload:label,replyCapability:'bounded'},index,sender);
    const depositBytes=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(request),request,sender));
    const d=parseOfflineDiscoveryDepositV1(depositBytes),admission=funding.senderProvider({relayUrl:endpoint,action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',d)});assert(admission);
    const originalFrame=JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes,admission});
    const route=randomBytes(24).toString('base64url'),ticketKey=randomBytes(32);
    function carrier(value:string,paidFrame=originalFrame) {
      const grantBytes=serializeMessage(createMessage('fixture-request-receipt-grant',{front:common.identity.did,endpoint,generation:d.generationId,request:d.requestId,
        requestDigest:watchHash(depositBytes),originalFrameDigest:watchHash(paidFrame),originalExpiresAt:d.expiresAt,direction:'receipt',route,emissions:16,
        couponHash:watchHash(value),ticketKeyHash:watchHash(ticketKey)}, {...sender,did:publicKeyToDid(sender.publicKey)}));
      return {grantBytes,binding:watchHash(JSON.stringify([common.identity.did,endpoint,grantBytes])),raw:packDepositWatch(paidFrame,grantBytes,value,ticketKey)};
    }
    const grant=carrier(coupon);const transport:WatchTransport={privateRequestId:randomBytes(16).toString('base64url'),responseKey:randomBytes(32).toString('base64'),transportExpiresAt:start+10000,operationDeadline:start+10000};
    return {d,depositBytes,sender,originalFrame,transport,ticketKey,route,carrier,...grant};
  }
  type Made=ReturnType<typeof make>;
  function confirm(m:Made,reply:string) {
    const result=verifyWatchActivationReply(reply,{...m.transport,endpoint,relayId:common.identity.did,originalFrame:m.originalFrame,grantBytes:m.grantBytes,
      now:Date.now(),depositBytes:m.depositBytes,authorized:()=>isCurrent(leased,m.d)});
    return result.active && !result.deliveryAcknowledged;
  }
  async function receive(m:Made) {
    const at=Date.now(),q=createOfflineFetchRequestV1({index,createdAt:at,expiresAt:at+10000},keys);
    const bind=createAdmissionRequestBindingV2('mailbox-fetch',q),cap=funding.receiverProvider({relayUrl:endpoint,action:'mailbox-fetch',requestBinding:bind});assert(cap);
    assert.equal((await funding.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-fetch',requestBinding:bind,now:at})).status,'accepted');
    const store=mailbox(common,leased);assert(store.fetch(q.mailboxId,at).includes(m.depositBytes));
    const recv=owner.receive(m.depositBytes,at,{relayId:common.identity.did,relayUrl:endpoint});
    assert.equal(store.acknowledge(recv.ackBytes,Date.now()).status,'acknowledged');owner.markAcknowledged(recv.ackBytes);
    return recv.ackBytes;
  }
  async function proof(m:Made,expected:string) {
    const at=Date.now(),q=createOfflineAckFetchRequestV1({offlineRequestId:m.d.requestId,clientLeaseId:m.d.clientLeaseId,generationId:m.d.generationId,createdAt:at,expiresAt:at+10000},m.sender);
    const bind=createAdmissionRequestBindingV2('mailbox-fetch',q),cap=funding.senderProvider({relayUrl:endpoint,action:'mailbox-fetch',requestBinding:bind});assert(cap);
    assert.equal((await funding.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-fetch',requestBinding:bind,now:at})).status,'accepted');
    const result=mailbox(common,leased).fetchAck(q,Date.now());
    return result.status==='acknowledged'&&result.ackBytes===expected&&verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(result.ackBytes),m.d,index);
  }
  const matcher=new FixtureTicketIndex<string>();
  function match(m:Made,id:string) {
    const wake=action.pendingSignal(m.binding);assert(wake&&wake.route===m.route&&wake.ordinal===1);
    const match=matcher.eligible(0,wake.ticket);assert(match?.scope===id&&match.ordinal===1);match.consume();assert(!matcher.eligible(0,wake.ticket));
  }
  try {
    const a=make(coupons[0].coupon,'ack after installation'),b=make(coupons[1].coupon,'ack before installation');
    matcher.register(0,a.ticketKey,'A',()=>true);matcher.register(0,b.ticketKey,'B',()=>true);
    check(confirm(a,await action.handle(a.raw,a.transport)),'combined reply confirms exact grant only');
    check(!action.pendingSignal(a.binding),'installation does not invent a delivery ACK');
    const originalB=await action.handle(Buffer.from(b.originalFrame),b.transport);
    assert(originalB);const ab=await receive(b);check(!action.notifyCommittedAck(ab),'ACK before installation gives no premature signal');
    const alternateCap=funding.receiverProvider({relayUrl:endpoint,action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',b.d)});
    assert(alternateCap && alternateCap.token!==JSON.parse(b.originalFrame).admission.token);
    const alternateFrame=JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes:b.depositBytes,admission:alternateCap});
    const alternateGrant=b.carrier(coupons[1].coupon,alternateFrame);
    await assert.rejects(action.handle(alternateGrant.raw,b.transport),/original durable funded frame/);
    check(!action.ledgerState(alternateGrant.binding).couponHash,'duplicate using a different issued ordinary capability cannot reserve the real watch coupon');
    const lean=packStandaloneWatch(b.raw);check(lean.length<b.raw.length,'standalone installation transmits only a reference to the original deposit');
    const duplicateCoupon=b.carrier(coupons[0].coupon);
    await assert.rejects(action.handle(packStandaloneWatch(duplicateCoupon.raw),b.transport),/substitution/);checks.push('same spent coupon cannot install a distinct valid grant');
    check(confirm(b,await action.handle(lean,b.transport)),'late exact standalone grant activates for already committed ACK');
    match(b,'B');check(await proof(b,ab),'late watch causes selection and a funded original ACK proof');
    check(!action.pendingSignal(a.binding),'separate active grant has no false pending delivery');
    const aa=await receive(a);
    const first=action.notifyCommittedAck(aa);check(!!first,'ACK commit after install triggers the funded watch');
    check(!action.notifyCommittedAck(aa),'duplicate ACK notification does not issue another ticket');
    const firstCounts=action.stats();action.close();action=openAction('open-existing');
    match(a,'A');check(await proof(a,aa),'reopened exact watch matches the independently funded original ACK proof');
    check(action.pendingSignal(b.binding)?.route===b.route,'other watch survives same-origin reopen');
    check(confirm(a,await action.handle(a.raw,a.transport)),'exact ordinary replay after recipient ACK remains valid');
    const replayCounts=action.stats();check(replayCounts.couponReservations===0&&replayCounts.activations===0&&replayCounts.signalsQueued===0,'replay after reopen spends and emits no new watch unit');
    action.close();
    const child=fork(fileURLToPath(import.meta.url),['--crash-child'],{serialization:'advanced',execArgv:['--import','tsx'],stdio:['ignore','inherit','inherit','ipc']});
    const exit=once(child,'exit',{signal:AbortSignal.timeout(15000)});
    await once(child,'message',{signal:AbortSignal.timeout(10000)});
    const c=make(coupons[2].coupon,'crash after paid deposit',Date.now()-4000);
    matcher.register(0,c.ticketKey,'C',()=>true);
    child.on('message',async(value:VerificationRequest)=>{
      const result=value.kind==='coupon'?await verifyCoupon(value.coupon):await verifyDeposit(value.cap,value.deposit,value.now);
      child.send({result});
    });
    try { child.send({...common,raw:c.raw,transport:c.transport} satisfies ChildInput);const [code,signal]=await exit;check(code===null&&signal==='SIGKILL','destination process died after paid original commit and before watch activation'); }
    finally { if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL'); }
    action=openAction('open-existing');const interrupted=action.ledgerState(c.binding);
    check(!interrupted.active&&interrupted.couponHash===watchHash(coupons[2].coupon)&&!action.pendingSignal(c.binding),'crash retains charged reservation without positive activation');
    const ac=await receive(c);check(!action.notifyCommittedAck(ac),'inactive grant cannot signal an ACK even when original delivery is durable');
    await new Promise(resolve=>setTimeout(resolve,Math.max(1,c.d.createdAt+10001-Date.now())));
    await assert.rejects(action.handle(c.raw,{...c.transport,operationDeadline:Date.now()+10000,transportExpiresAt:Date.now()+10000}),/expired/);
    checks.push('fresh transport challenge cannot renew the original foreground deadline');
    const recovery=action.recoverReservedGrant(c.binding);
    check(recovery.recovered&&!recovery.originalSuccess,'explicit current funded background recovery restores committed deposit intent without original success');
    match(c,'C');check(await proof(c,ac),'recovered exact late grant can signal a genuine committed original ACK');
    const withdrawal=createLeasedIndexWithdrawalV1(index,keys,Date.now());
    assert.equal(leased.apply(serializeLeasedIndexOperationV1(withdrawal),Date.now()).status,'accepted');assert.equal(mailbox(common,leased).withdraw(withdrawal).status,'acknowledged');
    check(!action.pendingSignal(a.binding)&&!action.pendingSignal(b.binding)&&!action.pendingSignal(c.binding),'signed withdrawal fences every retained receipt watch');
    check(!action.recoverReservedGrant(c.binding).recovered,'withdrawal forbids positive background recovery');
    console.log(JSON.stringify({kind:'bounded-funded-receipt-watch-source',qualified:false,assertions:checks.length,checks,
      issuance:{genuineWatchCoupons:3,issuerKeys:3,issuerModel:'one fixture issuer per coupon accepted by the same destination'},
      funding:funding.stats(),walletInventory:funding.inventory(),firstCounts,replayCounts,backgroundCounts:action.stats(),
      originalForegroundSuccessAfterCrash:false,originalRecipientAcksIndependentlyFetched:3,sourceHashes:Object.fromEntries(source.map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')])),
      limits:['Real process death affects the destination action. The externally configured ordinary verifier/coupon issuers, original lease and keys remain available.',
        'Internal re-opened original journal reads and funded protected reads are in process. WSS routing is independently priced. Bounded one-host single-writer per-front registry, one event per request-specific sender watch; replicated/global multi-issuer spend authority and power loss are unqualified.',
        'Public match selects a scoped obligation. Only a separate funded sender read proved each original owner-signed ACK.']},null,2));
  } finally {action.close();owner.close();await funding.close();rmSync(directory,{recursive:true,force:true});}
}
if (process.argv[2]==='--crash-child') await crashChild();else await control();

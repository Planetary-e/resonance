/** Five real prepaid grants exercise the existing owner allocation over the source cohort's logical lifetime. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createAdmissionRequestBindingV2, createLeasedIndexV1, createLeasedIndexLookupRequestV1,
  createLeasedIndexWithdrawalV1, createOriginalCommitmentV1, createOfflineFetchRequestV1,
  createOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1, encryptOfflineDiscoveryRequestV1,
  generateIdentity, generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1, generateSigningKeyPair,
  parseOfflineDiscoveryDepositV1, parseOfflineDiscoveryAckV1, publicKeyToDid, serializeLeasedIndexOperationV1,
  serializeOfflineDiscoveryDepositV1, verifyOfflineDiscoveryAckForDepositV1,
} from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { makePublicationWatch, publicationWatchService, checkPublicationWatchReply } from './dec026-publication-watch.js';
import { issueFixtureWakeCoupon } from './dec026-fixture-wake-coupon.js';
import { wakeTicket } from './dec026-feed-tickets.js';
import { openFixtureWakeWire } from './dec026-wake-wire-fixture.js';

const root=mkdtempSync(join(tmpdir(),'lease-watch-'));
const allocation=[25,25,25,24,24], span=6300105, keys=generateLeasedIndexKeyMaterialV1();
const issuerOwner={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)};
const began=Date.now(); let now=began;
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',
  derivationId:'lease-watch-control',fingerprintEpoch:'test',fingerprint:randomBytes(64),
  originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),
  createdAt:began-1000,expiresAt:began-1000+7*86400000},keys);
const original=serializeLeasedIndexOperationV1(index);
const ownerOptions={path:join(root,'owner'),encryptionKey:randomBytes(32),now:()=>now};
let owner=OfflineRequestStore.open(ownerOptions);
owner.retainGeneration(index,keys);
const fees:Awaited<ReturnType<typeof createHandoffAdmission>>[]=[];
const wire=await openFixtureWakeWire();
async function prepare(front:number) {
  const identity=generateIdentity(), endpoint='wss://lease-front-'+front+'.example.test/';
  const fee=await createHandoffAdmission(join(root,'front-'+front,'fees'),endpoint,allocation[front]);
  fees.push(fee);
  // Start the injected clock after the last issuer configured its notBefore watermark.
  now=Math.max(now,Date.now());
  const leased=new LeasedIndexStore();
  const options={directory:join(root,'front-'+front,'mailbox'),relayIdentity:identity,
    currentIndex:(_:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(index.clientLeaseId),
    authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),
    verifyAdmission:()=>false};
  const store=new MailboxGenerationStore(options);
  async function pay(action:'search'|'publication-write'|'mailbox-fetch'|'mailbox-deposit',
                     request:Parameters<typeof createAdmissionRequestBindingV2>[1]) {
    const requestBinding=createAdmissionRequestBindingV2(action,request);
    const provider=action==='mailbox-deposit'?fee.senderProvider:fee.receiverProvider;
    const token=provider({relayUrl:endpoint,action,requestBinding});
    assert(token);
    const result=await fee.destinationVerifier.verifyAndSpend(token,{action,requestBinding,now});
    assert.equal(result.status,'accepted');
    return token;
  }
  for(const stage of ['absent','write','readback']) {
    if(stage==='write') {await pay('publication-write',index);assert.equal(leased.apply(original,now).status,'accepted');}
    else {
      const q=createLeasedIndexLookupRequestV1({publicationId:index.publicationId,createdAt:now,expiresAt:now+10000},generateSigningKeyPair());
      await pay('search',q);
      assert.equal(leased.getExactBytes(index.publicationId)??null,stage==='absent'?null:original);
    }
  }
  const coupon=await issueFixtureWakeCoupon(), scope={front:identity.did,endpoint,index};
  const w=makePublicationWatch(scope,issuerOwner,coupon.coupon);
  const config={path:join(root,'front-'+front,'watch','registry'),encryptionKey:randomBytes(32),
    endpoint,identity,now:()=>now,current:(publicationId:string)=>leased.currentByPublication(publicationId),verifyCoupon:coupon.verify};
  const service=publicationWatchService({...config,initialize:true});
  const challenge=randomBytes(16).toString('hex'),ctx={requestId:challenge,valid:()=>true};
  const receipt=await service.install(w.wire,ctx);
  checkPublicationWatchReply(receipt,scope,w.grant,challenge);
  assert.throws(()=>checkPublicationWatchReply(receipt,scope,w.grant,randomBytes(16).toString('hex')));
  const other=makePublicationWatch(scope,generateIdentity(),coupon.coupon);
  await assert.rejects(service.install(other.wire,ctx));
  const rebound=makePublicationWatch(scope,issuerOwner,coupon.coupon);
  await assert.rejects(service.install(rebound.wire,ctx),/one coupon/);
  assert.deepEqual(service.stats(coupon.coupon),{grants:1,emitted:0});
  return {front,scope,fee,store,options,leased,pay,config,w,coupon,firstInstalled:now};
}
try {
  const fronts=[];
  for(let front=0;front<5;front++) fronts.push(await prepare(front));
  const epoch=now;
  let deposits=0,reads=0,acks=0,eligibleAfter120s=0;
  let expected:string|undefined,originAck:string|undefined;
  const lastOrdinal=fronts.map(()=>0);
  for(const f of fronts) {
    await wire.bind(f.front,async(raw)=>{
      const received=Buffer.from(raw,'base64url'), ordinal=lastOrdinal[f.front]+1;
      assert(expected && received.equals(wakeTicket(Buffer.from(f.w.key,'base64url'),ordinal)));
      assert(f.leased.currentByPublication(index.publicationId)?.signature===index.signature && now<index.expiresAt);
      const q=createOfflineFetchRequestV1({index,createdAt:now,expiresAt:now+10000},keys);
      await f.pay('mailbox-fetch',q); reads++;
      const pending=f.store.fetch(index.mailbox.id,now);
      assert.deepEqual(pending,[expected]);
      const added=owner.receive(expected,now,{relayId:f.scope.front,relayUrl:f.scope.endpoint});
      originAck??=added.ackBytes;
      assert.equal(originAck,added.ackBytes);
      assert(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(added.ackBytes),parseOfflineDiscoveryDepositV1(expected),index));
      assert.equal(f.store.acknowledge(added.ackBytes,now).status,'acknowledged');
      owner.markAcknowledged(added.ackBytes);acks++;lastOrdinal[f.front]=ordinal;
      return true;
    });
  }
  for(let i=0;i<16;i++) {
    now=epoch+Math.floor(span*i/15);
    assert(now+60000<index.expiresAt);
    const sender=generateSigningKeyPair();
    const req=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:now,expiresAt:now+60000,
      payload:'same originally offered offline request',replyCapability:'bounded'},index,sender);
    expected=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(req),req,sender));
    originAck=undefined;
    for(const f of fronts) {
      const token=await f.pay('mailbox-deposit',parseOfflineDiscoveryDepositV1(expected));
      assert.equal(f.store.depositPreauthorized(expected,token,now).status,'stored');deposits++;
      const reopened=new MailboxGenerationStore(f.options);
      const service=publicationWatchService({...f.config,initialize:false});
      const read=()=>reopened.fetch(index.mailbox.id,now);
      assert.deepEqual(service.recoverReserved(f.coupon.coupon,f.w.grant,read),{complete:false,tickets:[]});
      const signal=service.signal(f.coupon.coupon,f.w.grant,expected,read);
      assert(signal && signal.ordinal===i+1);
      assert.equal(service.signal(f.coupon.coupon,f.w.grant,expected,read),undefined);
      if(now-f.firstInstalled>=120000)eligibleAfter120s++;
      const resumed=publicationWatchService({...f.config,initialize:false}).recoverReserved(f.coupon.coupon,f.w.grant,read);
      assert(resumed.complete && resumed.tickets.length===1 && resumed.tickets[0].token.equals(signal.token));
      assert(await wire.push(f.front,resumed.tickets[0].token.toString('base64url')));
      assert.equal(new MailboxGenerationStore(f.options).fetch(index.mailbox.id,now).length,0);
    }
  }
  const stats=fronts.map(f=>publicationWatchService({...f.config,initialize:false}).stats(f.coupon.coupon));
  assert(stats.every(s=>s.grants===1 && s.emitted===16));
  const reserved=fees.reduce((sum,f)=>sum+f.inventory()[0].reserved,0);
  assert(eligibleAfter120s>=75);assert.equal(reserved,95);assert.equal(acks,80);
  owner.close();owner=OfflineRequestStore.open(ownerOptions);
  assert.equal(owner.listInbox().length,16);assert.equal(owner.pendingAcks().length,0);
  const probeSigner=generateSigningKeyPair(),probe=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:now,
    expiresAt:now+60000,payload:'seventeenth',replyCapability:'probe'},index,probeSigner);
  const raw=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(probe),probe,probeSigner));
  const originalCap=fronts.map(f=>f.store.preflightDeposit(raw,now).status);
  assert(originalCap.every(status=>status==='request_limit'));
  // Distinguish the grant's own cap from any independent store refusal.
  for(const f of fronts) {
    const svc=publicationWatchService({...f.config,initialize:false});
    assert.throws(()=>svc.signal(f.coupon.coupon,f.w.grant,raw,()=>[raw]),/emission cap/);
    const ctx={requestId:'expiry-probe',valid:()=>true};
    now=index.expiresAt;
    await assert.rejects(svc.install(f.w.wire,ctx),/current active publication/);
    now=epoch+span;
    assert.equal(f.leased.apply(serializeLeasedIndexOperationV1(createLeasedIndexWithdrawalV1(index,keys,now)),now).status,'accepted');
    await assert.rejects(svc.install(f.w.wire,ctx),/current active publication/);
    assert.throws(()=>svc.signal(f.coupon.coupon,f.w.grant,raw,()=>[raw]),/current active publication/);
  }
  const result={qualified:false,signedLeaseMs:index.expiresAt-index.createdAt,issuerSetupMs:epoch-began,logicalArrivalSpanMs:span,elapsedWallMs:Date.now()-began,fronts:5,
    ownerAllocation:allocation.reduce((a,b)=>a+b,0)+5,genuineOrdinaryOwnerSpend:reserved,distinctWakeCoupons:5,
    ownerSpendIncludingCoupons:reserved+5,ownerRenewals:0,deposits,paidOwnerReads:reads,originalAcks:acks,
    receivedAfter120Seconds:eligibleAfter120s,exactTicketsReopenedBeforePush:acks,inboxAfterReopen:owner.listInbox().length,stats,originalSeventeenthPreflight:originalCap,
    emissionCapRejectedWithControlledPendingInput:true,expiryAndWithdrawalRejected:true,wire:wire.counts,
    assumptions:['One prepaid fixture coupon authorizes the bounded owner watch until the actual signed lease ends. Issuer pricing policy and deployment are unqualified.',
      'Ordinary owner setup and paid deposit/fetch/ACK service execute against configured local wallets and original stores in process. Wakes cross five real WSS links. Logical time advances; no six-hour uptime or deadline result.',
      'The short-lived signed deposits retain their own expiry. The last negative injects a pending record solely to isolate the watch cap from the original front quota. No seventeenth delivery is counted.']};
  console.log(JSON.stringify(result,null,2));
} finally { await wire.close();owner.close();for(const f of fees) await f.close();rmSync(root,{recursive:true,force:true});}

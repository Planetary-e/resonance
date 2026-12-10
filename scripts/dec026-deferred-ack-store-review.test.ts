/** Actual signed store/state tests. Fixed-test admission is a unit boundary, not a verifier/payment claim. */
import assert from 'node:assert/strict';
import { test } from './dec026-fixture-test.js';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLeasedIndexV1,createLeasedIndexWithdrawalV1,generateLeasedIndexKeyMaterialV1,createOriginalCommitmentV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,generateIdentity,createOfflineDiscoveryRequestV1,createOfflineDiscoveryAckV1,serializeOfflineDiscoveryAckV1,createOfflineAckFetchRequestV1,serializeLeasedIndexOperationV1,createOfflineDiscoveryDepositV1,encryptOfflineDiscoveryRequestV1,serializeOfflineDiscoveryDepositV1,createLeasedIndexGenerationIdV1,type AdmissionCapabilityV2 } from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { EvaluationDeferredAckController } from './dec026-deferred-ack.js';
import { installDeferredAckStoreNotifications } from './dec026-deferred-ack-notify.js';
const ADMISSION:AdmissionCapabilityV2={version:2,kind:'admission-capability',scheme:'fixed-test-v1',issuer:'community:test',token:'A'.repeat(43),requestProof:'B'.repeat(43)};
function fixture(){
 const directory=mkdtempSync(join(tmpdir(),'wait-store-review-')),now=Date.now(),keys=generateLeasedIndexKeyMaterialV1(),sender=generateSigningKeyPair(),identity=generateIdentity();
 const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'wait-review',fingerprintEpoch:'test',fingerprint:new Uint8Array(64).fill(1),originalCommitment:createOriginalCommitmentV1(new Uint8Array(8),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:now+60000},keys);
 const original=createOfflineDiscoveryRequestV1({requestNonce:new Uint8Array(16).fill(1),createdAt:now,expiresAt:now+30000,payload:'synthetic review',replyCapability:'bounded'},index,sender);
 const deposit=createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(original),original,sender),raw=serializeOfflineDiscoveryDepositV1(deposit),ack=createOfflineDiscoveryAckV1(original,index,keys,now+1),ackBytes=serializeOfflineDiscoveryAckV1(ack);
 const query=createOfflineAckFetchRequestV1({offlineRequestId:original.requestId,clientLeaseId:original.clientLeaseId,generationId:original.generationId,createdAt:now,expiresAt:now+1000},sender),leased=new LeasedIndexStore();assert.equal(leased.apply(serializeLeasedIndexOperationV1(index),now).status,'accepted');
 const options={directory,relayIdentity:identity,currentIndex:(id:string)=>leased.currentByLease(id),authorizedIndex:(id:string)=>leased.authorizedByLease(id),indexForGeneration:(id:string)=>leased.byGeneration(id),verifyAdmission:()=>true};
 const store=new MailboxGenerationStore(options),controller=new EvaluationDeferredAckController();
 const mayWait=()=>{const current=leased.currentByLease(index.clientLeaseId);return !!current&&createLeasedIndexGenerationIdV1(current)===query.generationId;};
 const context={front:identity.did,request:query,read:(time:number)=>store.fetchAck(query,time),alive:()=>true,mayWait,onClose:(_:()=>void)=>()=>{}};
 const withdraw=()=>{const w=createLeasedIndexWithdrawalV1(index,keys,now+2);assert.equal(leased.apply(serializeLeasedIndexOperationV1(w),now+2).status,'accepted');assert.equal(store.withdraw(w).status,'acknowledged');};
 return{directory,now,index,sender,original,deposit,raw,ack,ackBytes,query,leased,store,options,controller,context,front:identity.did,withdraw,close:()=>{controller.cancelAll();rmSync(directory,{recursive:true,force:true});}};
}
for(const mode of ['direct','replica'] as const)test('actual durable '+mode+' ACK releases exact wait and survives reopen',async()=>{
 const f=fixture(),restore=installDeferredAckStoreNotifications(f.controller);try{assert.equal(f.store.deposit(f.raw,ADMISSION,f.now).status,'stored');f.controller.register(f.front,f.query,f.query.expiresAt);const waiting=f.controller.await(f.context);
 const result=mode==='direct'?f.store.acknowledge(f.ackBytes,f.now+1):f.store.applySyncEvent({kind:'ack',ack:f.ack,deposit:f.deposit,admission:ADMISSION},f.now+1);assert.equal(result.status,'acknowledged');
 assert.equal(new MailboxGenerationStore(f.options).fetchAck(f.query,f.now+2).status,'acknowledged');
 assert.deepEqual(await waiting,{status:'acknowledged',ackBytes:f.ackBytes});assert.equal(f.controller.snapshot().pending,0);
 }finally{if(typeof restore!=='undefined')restore();f.close();}
});
test('pending signed withdrawal releases pending; a later retained-generation ACK is historical evidence',async()=>{
 const f=fixture(),restore=installDeferredAckStoreNotifications(f.controller);try{assert.equal(f.store.deposit(f.raw,ADMISSION,f.now).status,'stored');f.controller.register(f.front,f.query,f.query.expiresAt);const waiting=f.controller.await(f.context);f.withdraw();assert.deepEqual(await waiting,{status:'pending'});assert.equal(f.controller.snapshot().pending,0);
 assert.equal(f.store.acknowledge(f.ackBytes,f.now+3).status,'acknowledged');f.controller.notify(f.front,f.ackBytes);
 assert.deepEqual(f.store.fetchAck(f.query,f.now+4),{status:'acknowledged',ackBytes:f.ackBytes});
 }finally{if(typeof restore!=='undefined')restore();f.close();}
});
test('already durable exact proof remains readable after real signed withdrawal',async()=>{
 const f=fixture();try{assert.equal(f.store.deposit(f.raw,ADMISSION,f.now).status,'stored');assert.equal(f.store.acknowledge(f.ackBytes,f.now+1).status,'acknowledged');f.withdraw();f.controller.register(f.front,f.query,f.query.expiresAt);
 assert.deepEqual(await f.controller.await(f.context),{status:'acknowledged',ackBytes:f.ackBytes});assert.equal(f.controller.snapshot().peakPending,0);
 }finally{f.close();}
});
test('unknown-generation replica evidence after withdrawal does not become a receipt',()=>{
 const f=fixture();try{f.withdraw();assert.equal(f.store.applySyncEvent({kind:'ack',ack:f.ack,deposit:f.deposit,admission:ADMISSION},f.now+3).status,'withdrawn');assert.deepEqual(f.store.fetchAck(f.query,f.now+4),{status:'not_found'});}finally{f.close();}
});

test('validly signed wrong sender, request or generation queries remain stock not_found',async()=>{
 const f=fixture(),other=fixture();try{assert.equal(f.store.deposit(f.raw,ADMISSION,f.now).status,'stored');
 for(const [requestId,generationId,key] of [[f.original.requestId,f.original.generationId,generateSigningKeyPair()],[other.original.requestId,f.original.generationId,f.sender],[f.original.requestId,other.original.generationId,f.sender]] as const){
  const q=createOfflineAckFetchRequestV1({offlineRequestId:requestId,clientLeaseId:f.original.clientLeaseId,generationId,createdAt:f.now,expiresAt:f.query.expiresAt},key);
  f.controller.register(f.front,q,q.expiresAt);assert.deepEqual(await f.controller.await({...f.context,request:q,read:now=>f.store.fetchAck(q,now)}),{status:'not_found'});
 }assert.equal(f.controller.snapshot().peakPending,0);
 }finally{f.close();other.close();}
});
test('expired query cannot read even an existing durable exact proof',()=>{
 const f=fixture();try{assert.equal(f.store.deposit(f.raw,ADMISSION,f.now).status,'stored');assert.equal(f.store.acknowledge(f.ackBytes,f.now+1).status,'acknowledged');assert.deepEqual(f.store.fetchAck(f.query,f.query.expiresAt),{status:'not_found'});}finally{f.close();}
});

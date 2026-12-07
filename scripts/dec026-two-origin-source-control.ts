/** Two real funded singleton sources, independent page custody, and separated restart phases. */
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {
  createAdmissionRequestBindingV2,createLeasedIndexV1,createLeasedIndexGenerationIdV1,createLeasedIndexWithdrawalV1,
  createOfflineAckFetchRequestV1,createOfflineFetchRequestV1,createOriginalCommitmentV1,generateIdentity,generateLeasedIndexKeyMaterialV1,
  generateOriginalCommitmentKeyV1,parseOfflineDiscoveryDepositV1,parseOfflineDiscoveryAckV1,publicKeyToDid,serializeLeasedIndexOperationV1,
  verifyOfflineDiscoveryAckForDepositV1,verifyOfflineDiscoveryReceiptForDepositV1,verifyOfflineFetchRequestV1,
  type OfflineDiscoveryReplicaReceiptV1,
} from '../packages/core/src/index.js';
import {OfflineRequestStore} from '../packages/node/src/offline-request-store.js';
import {createHandoffAdmission} from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import {LeasedIndexStore} from '../packages/relay/src/leased-index-store.js';
import {openTwoOriginCache,verifyCacheReceipt,type CacheOriginPin} from './dec026-two-origin-cache.js';
import {openSource,sha,type SourceInput} from './dec026-two-origin-source-state.js';
import {publicationWatchService,makePublicationWatch,checkPublicationWatchReply} from './dec026-publication-watch.js';
import {issueFixtureWakeCoupon} from './dec026-fixture-wake-coupon.js';
import {decodeSummaryPage,recoveryTicket,SUMMARY_INTERVAL_MS,SUMMARY_FRESHNESS_GRACE_MS} from './dec026-recovery-summary.js';
import {twoOriginPopulation,type PublicOrigin} from './dec026-two-origin-source-population.js';
import {verifyCurrentSeam,type LiveEvidence} from './dec026-two-origin-source-bridge.js';
import {fileURLToPath} from 'node:url';

const root=mkdtempSync(join(tmpdir(),'two-origin-source-')),timings:Record<string,number>={},checks:string[]=[];
const check=(condition:unknown,label:string)=>{assert(condition,label);checks.push(label);};
const cacheIdentity=generateIdentity(),cacheKey=randomBytes(32);
const fronts=[3,4],identities=fronts.map(()=>generateIdentity());
const endpoint=(front:number)=>'wss://source-'+front+'.invalid/';
const funds=await Promise.all(fronts.map(front=>createHandoffAdmission(join(root,'fund'+front),endpoint(front),4)));
const coupons=await Promise.all(fronts.map(()=>issueFixtureWakeCoupon()));
const runBridge=process.argv.includes('--source-bridge');
const base=Date.now(),cutoff=base+(runBridge?2500:1),originMs=cutoff-SUMMARY_INTERVAL_MS;
let now=base;
const ownerOptions={path:join(root,'owner'),encryptionKey:randomBytes(32),now:()=>now},senderOptions={path:join(root,'sender'),encryptionKey:randomBytes(32),now:()=>now};
let owner=OfflineRequestStore.open(ownerOptions),sender=OfflineRequestStore.open(senderOptions);
const epochs=new Map<number,Buffer>(),pages=new Map<number,Buffer>(),originReceipts=new Map<number,OfflineDiscoveryReplicaReceiptV1>();
const sourceInputs:SourceInput[]=[],materials=fronts.map(()=>generateLeasedIndexKeyMaterialV1());
const cachePins=():CacheOriginPin[]=>fronts.map((front,i)=>({front,signer:identities[i].did,epoch:epochs.get(front)!,initialFrom:originMs}));
let cache:ReturnType<typeof openTwoOriginCache>|undefined;
const openCache=(mode:'create-new'|'open-existing')=>openTwoOriginCache({directory:join(root,'cache'),identity:cacheIdentity,storageKey:cacheKey,origins:cachePins(),mode});
let receipt:Buffer|undefined,bridge:LiveEvidence|undefined,liveVerdict:ReturnType<typeof verifyCurrentSeam>|undefined;
type Msg={kind:string;epoch?:string;depositReceipt?:OfflineDiscoveryReplicaReceiptV1;page?:string;bridge?:LiveEvidence};
const events:{front:number;kind:string}[]=[];
async function runChild(input:SourceInput,mode:string){
  const child=fork(fileURLToPath(new URL('./dec026-two-origin-source-child.ts',import.meta.url)),[join(input.directory,'private-input'),mode,String(now),runBridge?'bridge':'original'],{
    stdio:['ignore','ignore','pipe','ipc'],execArgv:['--import','tsx']});
  let error='';child.stderr?.on('data',d=>{error=(error+d).slice(-4096);});
  const started=performance.now();
  await new Promise<void>((done,fail)=>{
    const timer=setTimeout(()=>{child.kill('SIGKILL');fail(Error('child deadline: '+mode));},20000);
    child.once('error',e=>{clearTimeout(timer);fail(e);});
    child.on('message',(event:Msg)=>{try{
      events.push({front:input.front,kind:event.kind});
      if(event.kind==='committed'){
        const dep=parseOfflineDiscoveryDepositV1(input.deposit),r=event.depositReceipt!;
        assert(verifyOfflineDiscoveryReceiptForDepositV1(r,dep) && r.relayId===identities[input.front-3].did);
        sender.recordReceipt(dep.requestId,r);epochs.set(input.front,Buffer.from(event.epoch!,'hex'));originReceipts.set(input.front,r);
      }else if(event.kind==='copy-ready'){
        assert.equal(input.front,3);assert.equal(mode,'produce-covered');cache=openCache('create-new');
        const page=Buffer.from(event.page!,'base64');receipt=cache.put(input.front,page,cutoff);
        verifyCacheReceipt(receipt,cacheIdentity.did,input.front,page,identities[0].did);
        pages.set(input.front,page);child.send({receipt:receipt.toString('base64')});
      }else if(event.kind==='live-restored'){
        assert.equal(mode,'live-restart');bridge=event.bridge;assert(bridge);
      }else if(event.kind==='recovered-page'){
        assert.equal(mode,'recover');pages.set(input.front,Buffer.from(event.page!,'base64'));
      }else assert.equal(event.kind,'verified-cache-barrier');
    }catch(e){clearTimeout(timer);child.kill('SIGKILL');fail(e);}});
    child.once('exit',(code,signal)=>{clearTimeout(timer);try{
      if(mode==='recover'||mode==='live-restart')assert.equal(code,0,error);else assert.equal(signal,'SIGKILL',error);
      done();
    }catch(e){fail(e);}});
  });
  timings[mode+'Ms']=Number((performance.now()-started).toFixed(2));
}
function localToken(input:SourceInput){
  return recoveryTicket(Buffer.from(input.ticketKey,'base64url'),{front:identities[input.front-3].did,direction:'inbox',interval:1,ordinal:1});
}
function containsToken(input:SourceInput,bytes:Buffer){
  const p=decodeSummaryPage(bytes,identities[input.front-3].did);
  assert(p.complete&&p.sequence===1&&p.from===originMs&&p.to===cutoff&&p.epoch.equals(epochs.get(input.front)!)&&p.previousDigest.equals(Buffer.alloc(32)));
  for(let n=0;n<p.body.length;n+=32)if(p.body.subarray(n,n+32).equals(localToken(input)))return true;
  return false;
}
async function targeted(input:SourceInput,page:Buffer){
  const i=input.front-3,source=openSource(input,now),{index}=input;
  assert(containsToken(input,page)&&source.current(index.publicationId)?.signature===index.signature&&now<index.expiresAt);
  assert(source.confirmedGrant(),'exact still-authorized key and original pending event');
  const d=parseOfflineDiscoveryDepositV1(input.deposit),query=createOfflineFetchRequestV1({index,createdAt:now,expiresAt:now+10000},materials[i]);
  assert(verifyOfflineFetchRequestV1(query)&&query.mailboxId===index.mailbox.id);
  const paid=async(role:'owner'|'sender',request:typeof query|ReturnType<typeof createOfflineAckFetchRequestV1>)=>{
    const action='mailbox-fetch',requestBinding=createAdmissionRequestBindingV2(action,request);
    const provider=role==='owner'?funds[i].receiverProvider:funds[i].senderProvider;
    const cap=provider({action,requestBinding,relayUrl:input.endpoint});assert(cap);
    assert.equal((await funds[i].destinationVerifier.verifyAndSpend(cap,{action,requestBinding,now})).status,'accepted');
    assert(now<request.expiresAt&&source.current(index.publicationId)?.signature===index.signature);
  };
  await paid('owner',query);const raws=source.store.fetch(query.mailboxId,now);assert.deepEqual(raws,[input.deposit]);
  const received=owner.receive(raws[0],now,{relayId:source.identity.did,relayUrl:input.endpoint});
  assert(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(received.ackBytes),d,index));
  assert.equal(source.witness('open-existing').run('ack',received.ackBytes,()=>source.store.acknowledge(received.ackBytes,now)).status,'acknowledged');
  owner.markAcknowledged(received.ackBytes);
  const out=sender.listOutbox().find(row=>row.requestId===d.requestId)!;const secret=Buffer.from(out.senderSecretKey,'base64url');
  const q=createOfflineAckFetchRequestV1({offlineRequestId:d.requestId,clientLeaseId:d.clientLeaseId,generationId:d.generationId,createdAt:now,expiresAt:now+10000},{secretKey:secret,publicKey:secret.subarray(32)});
  await paid('sender',q);const fresh=openSource(input,now),got=fresh.store.fetchAck(q,now);
  assert(got.status==='acknowledged'&&got.ackBytes===received.ackBytes);
  sender.recordGenerationAck(d.requestId,got.ackBytes);
  return {front:input.front,requestDigest:sha(d.requestId),ackDigest:sha(received.ackBytes),depositBytes:Buffer.byteLength(input.deposit),ackBytes:Buffer.byteLength(received.ackBytes)};
}
try{
  for(const [i,front] of fronts.entries()){
    const directory=join(root,'origin'+front),identity=identities[i],keys=materials[i],ownerSigner={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)};
    const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'two-origin-'+front,fingerprintEpoch:'test',
      fingerprint:randomBytes(64),originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),createdAt:base-1000,expiresAt:base+3600000},keys);
    owner.retainGeneration(index,keys);
    const leased=new LeasedIndexStore();assert.equal(leased.apply(serializeLeasedIndexOperationV1(index),base).status,'accepted');leased.save(join(directory,'leased'));
    const ledgerKey=randomBytes(32),scope={index,front:identity.did,endpoint:endpoint(front)},w=makePublicationWatch(scope,ownerSigner,coupons[i].coupon);
    const service=publicationWatchService({path:join(directory,'grant'),encryptionKey:ledgerKey,identity,endpoint:scope.endpoint,initialize:true,now:()=>now,
      current:publication=>leased.currentByPublication(publication)??undefined,verifyCoupon:coupons[i].verify});
    const reply=await service.install(w.wire,{requestId:'setup-'+front,valid:()=>now<index.expiresAt});
    checkPublicationWatchReply(reply,scope,w.grant,'setup-'+front);
    const made=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'singleton '+front,replyCapability:'bounded fixture',createdAt:base,expiresAt:base+1800000,
      destinations:[{relayId:identity.did,relayUrl:scope.endpoint}],reserveAdmission:r=>funds[i].senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding})});
    const outgoing=sender.beginSend(made.requestId,made.generationId),admission=outgoing.reservations[0].admission,d=parseOfflineDiscoveryDepositV1(outgoing.depositBytes);
    assert.equal((await funds[i].destinationVerifier.verifyAndSpend(admission,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',d),now})).status,'accepted');
    const input:SourceInput={directory,front,endpoint:scope.endpoint,signerSecret:Buffer.from(identity.secretKey).toString('base64'),signerPublic:Buffer.from(identity.publicKey).toString('base64'),
      cacheDid:cacheIdentity.did,cutoff,originMs,index,grant:w.grant,coupon:w.coupon,ticketKey:w.key,ledgerKey:ledgerKey.toString('base64'),
      publisherKey:randomBytes(32).toString('base64'),deposit:outgoing.depositBytes,admission};
    writeFileSync(join(directory,'private-input'),JSON.stringify(input),{mode:0o600});sourceInputs.push(input);
  }
  await runChild(sourceInputs[1],'produce-gap');await runChild(sourceInputs[0],'produce-covered');
  check(originReceipts.size===2,'two original paid durable deposits, with different destination-signed receipts');
  check(!existsSync(join(sourceInputs[1].directory,'publisher','page-00000001.bin')),'gap origin died before signing any summary page');
  check(events.some(e=>e.front===3&&e.kind==='verified-cache-barrier')&&receipt?.length===112,'covered origin verified independent durable cache receipt before SIGKILL');
  cache!.close();cache=openCache('open-existing');now=base+10001;
  const [surviving]=cache.range(3,0,1,now);check(containsToken(sourceInputs[0],surviving),'exact prepaid scoped ticket survives both producer deaths and cache reopen');
  assert.throws(()=>cache!.range(4,0,1,now));assert.throws(()=>decodeSummaryPage(surviving,identities[1].did));
  check(!pages.has(4),'same cutoff at second origin remains unknown while both source producers are down');
  if(runBridge){
    await runChild(sourceInputs[0],'live-restart');assert(bridge);
    liveVerdict=verifyCurrentSeam(3,identities[0].did,surviving,bridge,Date.now());
    assert.throws(()=>verifyCurrentSeam(3,identities[0].did,surviving,{...bridge!,records:bridge!.records.slice(1)},Date.now()),/missing or extra/);
    assert.throws(()=>verifyCurrentSeam(3,identities[0].did,surviving,bridge!,liveVerdict!.headAt+2000),/stale or future/);
    assert.throws(()=>cache!.range(4,0,1,Date.now()),/gap/);
    check(true,'restarted covered signer reopened exact cut before first successor; two scheduled one-second records and buffered successor verify, while the other signer is down');
    check(true,'missing tick and stale head cannot establish a live frontier');
  }
  const ackProofs=[await targeted(sourceInputs[0],surviving)];
  check(ackProofs.length===1&&owner.listInbox().length===1,'first targeted paid recovery and original recipient ACK complete independently of second origin');
  const late=openSource(sourceInputs[1],cutoff+SUMMARY_FRESHNESS_GRACE_MS+1);
  assert.throws(()=>late.seal(),/just-closed/);check(!existsSync(join(sourceInputs[1].directory,'publisher','page-00000001.bin')),'beyond sealing grace cannot fabricate a missing past interval');
  const wrongKey={...sourceInputs[1],ticketKey:randomBytes(32).toString('base64url')};
  check(!openSource(wrongKey,now).confirmedGrant(),'a replacement recovery key cannot borrow the prepaid watch');
  const expiredGrant=openSource(sourceInputs[1],sourceInputs[1].index.expiresAt);
  assert.throws(()=>expiredGrant.assertCut(),/original watch must still authorize/);
  check(!expiredGrant.confirmedGrant(),'exact original lease expiry ends watch eligibility');
  await runChild(sourceInputs[1],'recover');const recovered=pages.get(4)!;
  check(containsToken(sourceInputs[1],recovered)&&decodeSummaryPage(recovered,identities[1].did).issuedAt===now,'short restart reconstructs fresh signed coverage from unchanged original cut while grace remains');
  const receipt4=cache.put(4,recovered,now);verifyCacheReceipt(receipt4,cacheIdentity.did,4,recovered,identities[1].did);
  cache.close();cache=openCache('open-existing');ackProofs.push(await targeted(sourceInputs[1],cache.range(4,0,1,now)[0]));
  const changed=openSource(sourceInputs[1],now);
  assert.throws(()=>changed.assertCut(),/original cutoff differs/);
  check(true,'post-cut witnessed ACK changes the journal and forbids retroactive rescan');
  for(const [i,input] of sourceInputs.entries()){
    const s=openSource(input,now),withdrawal=createLeasedIndexWithdrawalV1(input.index,materials[i],now);
    assert.equal(s.leased.apply(serializeLeasedIndexOperationV1(withdrawal),now).status,'accepted');s.leased.save(join(input.directory,'leased'));
    assert.equal(s.store.withdraw(withdrawal).status,'acknowledged');
    const reopened=openSource(input,now);assert.throws(()=>reopened.watch.recoverReserved(input.coupon,input.grant,reopened.pending));
    assert.deepEqual(reopened.pending(),[]);
    assert(containsToken(input,pages.get(input.front)!),'original signed page still verifies');
    const charges=funds[i].stats();await assert.rejects(targeted(input,pages.get(input.front)!));
    assert.deepEqual(funds[i].stats(),charges,'withdrawn replay must be refused before funding');
    assert.throws(()=>cache!.range(input.front,0,1,decodeSummaryPage(pages.get(input.front)!,identities[i].did).expiresAt));
  }
  check(true,'signed replay after original withdrawals and at exact page expiry cannot authorize reads');
  owner.close();sender.close();owner=OfflineRequestStore.open(ownerOptions);sender=OfflineRequestStore.open(senderOptions);
  check(owner.listInbox().length===2&&owner.pendingAcks().length===0&&sender.listOutbox().every(row=>row.state==='acknowledged'),
    'both original ACKs survive separate encrypted sender and receiver restarts');
  check(sourceInputs.every(x=>now>=parseOfflineDiscoveryDepositV1(x.deposit).createdAt+10000),'late targeted completions retain original foreground expiration');
  const publicReplay={version:1,cutoff,originMs,sequence:1,origins:sourceInputs.map((x,i)=>({front:x.front,signer:identities[i].did,epoch:epochs.get(x.front)!.toString('hex'),
    page:pages.get(x.front)!.toString('base64'),localExpectedToken:localToken(x).toString('hex'),survivedBeforeRestart:x.front===3}))};
  const scopeGeometry=(rows:typeof publicReplay.origins):PublicOrigin[]=>rows.map(r=>({front:r.front,signer:r.signer,epoch:r.epoch,page:Buffer.from(r.page,'base64')}));
  let populations:unknown;
  if(runBridge){
    const archived=JSON.parse(readFileSync('docs/handover/2026-12-07/dec026-two-origin/source-replay.json','utf8')) as typeof publicReplay;
    const archivedRows=scopeGeometry(archived.origins),freshRows=scopeGeometry(publicReplay.origins);
    assert.throws(()=>verifyCurrentSeam(4,identities[1].did,recovered,bridge!,Date.now()));
    populations={archived:twoOriginPopulation(archivedRows,archived.originMs,decodeSummaryPage(archivedRows[1].page,archivedRows[1].signer).issuedAt,{token:Buffer.from(archived.origins[0].localExpectedToken,'hex')}),
      fresh:twoOriginPopulation(freshRows,originMs,now,{key:Buffer.from(sourceInputs[0].ticketKey,'base64url'),token:localToken(sourceInputs[0])})};
  }
  const exportPath=process.argv.slice(2).find(a=>a!=='--source-bridge');if(exportPath)writeFileSync(exportPath,JSON.stringify(publicReplay),{mode:0o600,flag:'wx'});
  const sourcePaths=['scripts/dec026-two-origin-source-state.ts','scripts/dec026-two-origin-source-child.ts','scripts/dec026-two-origin-source-control.ts',
    'scripts/dec026-two-origin-cache.ts','scripts/dec026-recovery-summary.ts','scripts/dec026-recovery-witness.ts','scripts/dec026-publication-watch.ts',
    'packages/relay/src/mailbox-generation-store.ts','packages/node/src/offline-request-store.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
  if(runBridge)sourcePaths.push('scripts/dec026-two-origin-source-bridge.ts','scripts/dec026-source-bridge-header.ts','scripts/dec026-feed-origin-batch.ts','scripts/dec026-two-origin-source-population.ts');
  console.log(JSON.stringify({...(runBridge?{liveBridge:{verified:liveVerdict,sourceRestartAt:bridge!.reopenedAt,actualTickTimes:bridge!.wall,receiptPageDigest:sha(surviving),pinnedOriginalSigner:identities[0].did,
    cut:bridge!.cut,cursor:bridge!.cursor,head:bridge!.head,records:bridge!.records,next:bridge!.next,sourcePage:surviving.toString('base64'),
    freshScope:'through two elapsed 1 Hz successors only at origin 3 with a buffered successor and unmodified original source; origin 4 remains unknown; no current all-origin or long outage proof'},populations}:{}),kind:'two-origin-source-diagnostic',qualified:false,checks,events,timings,sequence:1,originMs,cutoff,restartAtMs:now,originalDeadlineMs:base+10000,
    originalForegroundSuccess:false,independentCacheReceiptBytes:[receipt!.length,receipt4.length],sourcePageBytes:[surviving.length,recovered.length],
    publicReplaySHA256:sha(JSON.stringify(publicReplay)),pageSHA256:[sha(surviving),sha(recovered)],
    beforeRestart:[{front:3,state:'covered',obligations:1},{front:4,state:'unknown',obligations:'all still-authorized scopes'}],
    afterRestart:[{front:3,state:'covered'},{front:4,state:'covered-from-own-source'}],ackProofs,admission:funds.map(f=>f.stats()),ordinaryFunding:funds.map(f=>f.inventory()),
    blindPublicationCoupons:2,cacheRegistryBytes:fronts.map(f=>statSync(join(root,'cache','origin-'+f,'pages')).size),
    source:sourcePaths.map(path=>({path,sha256:sha(readFileSync(resolve(path)))})),
    limits:['Two local issuer, store and signer fixtures; cache has independent identity and directory on the same host. Protected reads are in-process.',
      'Two original paid deposits, two owner-funded fetches, two original recipient-signed ACK commits under the stock service, two sender-funded proof reads. ACK commit itself has no extra admission token.',
      'Original signed leased indexes installed locally; two distinct prepaid signed watches; one pending event per origin. No cohort, physical transfer, elapsed six-hour interruption, live grant churn or adversarial signer claim.',
      'The client cutoff is one signed interval. A local signed source fence records exactly one quiescent original durable journal at that cutoff. Reconstruct only within existing seal grace and while this exact fence and grant survive.',
      'Missing origin stayed pending until a separate restart. Protected actions took place after the pinned original deadline on the fixture clock; no original success. The private sender receipt was not a public range response.',
      'The two source writer processes are actually killed; recovery service and the independent cache remain on local disk. Checkpoint equality is not defense against coordinated rollback of all private records.']},null,2));
}finally{cache?.close();owner.close();sender.close();for(const f of funds)await f.close();rmSync(root,{recursive:true,force:true});}

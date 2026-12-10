/** Frozen same-commit A/B. The original source child is terminated before the notification hook. */
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {cpSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  createAdmissionRequestBindingV2,createLeasedIndexV1,createLeasedIndexWithdrawalV1,createOfflineFetchRequestV1,createOfflineAckFetchRequestV1,
  createOriginalCommitmentV1,generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,publicKeyToDid,
  parseOfflineDiscoveryDepositV1,parseOfflineDiscoveryAckV1,serializeLeasedIndexOperationV1,verifyOfflineDiscoveryAckForDepositV1,
  verifyOfflineDiscoveryReceiptForDepositV1,verifyOfflineFetchRequestV1,
} from '../packages/core/src/index.js';
import {LeasedIndexStore} from '../packages/relay/src/leased-index-store.js';
import {OfflineRequestStore} from '../packages/node/src/offline-request-store.js';
import {createHandoffAdmission} from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import {issueFixtureWakeCoupon} from './dec026-fixture-wake-coupon.js';
import {makePublicationWatch,publicationWatchService,checkPublicationWatchReply} from './dec026-publication-watch.js';
import {openSource,sha,type SourceInput} from './dec026-two-origin-source-state.js';
import {journalPublisher,verifyArchive,verifyOwnedOccurrence,signedAlternative,BEFORE,WAKE,RANGE,type Pin} from './dec026-outage-source.js';
import {decodeSummaryPage,SUMMARY_INTERVAL_MS} from './dec026-recovery-summary.js';

const root=mkdtempSync(join(tmpdir(),'res-outage-source-')),directory=join(root,'origin'),endpoint='wss://outage-source.invalid/';
const funding=await createHandoffAdmission(join(root,'funding'),endpoint,4),coupon=await issueFixtureWakeCoupon();
const base=Date.now(),cutoff=base+1500,originMs=cutoff-SUMMARY_INTERVAL_MS;let now=base;
const identity=generateIdentity(),keys=generateLeasedIndexKeyMaterialV1(),ownerIdentity={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)};
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'outage-source',
  fingerprintEpoch:'fixture',fingerprint:randomBytes(64),originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),
  createdAt:base-1000,expiresAt:base+3600000},keys);
const ownerOptions={path:join(root,'receiver'),encryptionKey:randomBytes(32),now:()=>now},senderOptions={path:join(root,'sender'),encryptionKey:randomBytes(32),now:()=>now};
let owner=OfflineRequestStore.open(ownerOptions),sender=OfflineRequestStore.open(senderOptions);
const checks:string[]=[],ms:Record<string,number>={};
const check=(v:unknown,label:string)=>{assert(v,label);checks.push(label);};
const sources=['scripts/dec026-outage-source.ts','scripts/dec026-outage-source-control.ts','scripts/dec026-two-origin-source-state.ts','scripts/dec026-recovery-summary-crash-child.ts',
  'scripts/dec026-recovery-witness.ts','scripts/dec026-source-bridge-header.ts','scripts/dec026-feed-origin-batch.ts','scripts/dec026-recovery-summary.ts',
  'scripts/dec026-publication-watch.ts','packages/relay/src/mailbox-generation-store.ts','packages/relay/src/server.ts','scripts/dec026-routed-watch-modules.ts',
  'packages/node/src/offline-request-store.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
try{
  const signedLease=serializeLeasedIndexOperationV1(index),lease=new LeasedIndexStore();assert.equal(lease.apply(signedLease,now).status,'accepted');lease.save(join(directory,'leased'));
  owner.retainGeneration(index,keys);
  const scope={index,front:identity.did,endpoint},watch=makePublicationWatch(scope,ownerIdentity,coupon.coupon),ledgerKey=randomBytes(32);
  const service=publicationWatchService({path:join(directory,'grant'),encryptionKey:ledgerKey,identity,endpoint,initialize:true,now:()=>now,
    current:p=>lease.currentByPublication(p)??undefined,verifyCoupon:coupon.verify});
  const reply=await service.install(watch.wire,{requestId:'paid-lease-watch',valid:()=>now<index.expiresAt});
  checkPublicationWatchReply(reply,scope,watch.grant,'paid-lease-watch');
  const made=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'the committed singleton',replyCapability:'bounded',
    createdAt:base,expiresAt:base+1800000,destinations:[{relayId:identity.did,relayUrl:endpoint}],
    reserveAdmission:r=>funding.senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding})});
  const outgoing=sender.beginSend(made.requestId,made.generationId),admission=outgoing.reservations[0].admission,d=parseOfflineDiscoveryDepositV1(outgoing.depositBytes);
  const input:SourceInput={directory,front:3,endpoint,signerSecret:Buffer.from(identity.secretKey).toString('base64'),signerPublic:Buffer.from(identity.publicKey).toString('base64'),
    cacheDid:generateIdentity().did,cutoff,originMs,index,grant:watch.grant,coupon:watch.coupon,ticketKey:watch.key,ledgerKey:ledgerKey.toString('base64'),
    publisherKey:randomBytes(32).toString('base64'),deposit:outgoing.depositBytes,admission};
  let source=openSource(input,now);source.witness('create-new');
  const summary=source.publisher('create-new'),pin:Pin={front:input.front,signer:identity.did,from:originMs,liveEpoch:randomBytes(8),archiveEpoch:summary.epoch()};summary.close();
  const stateKey=randomBytes(32),publisher=journalPublisher(input,pin,stateKey);
  let t=performance.now();publisher.seed();ms.signedPrefixAndInitialCheckpoint=performance.now()-t;
  assert.equal((await funding.destinationVerifier.verifyAndSpend(admission,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',d),now})).status,'accepted');
  const journalPath=join(directory,'mailbox','generation-mailbox.ndjson');
  const childInput=join(root,'crash-input');writeFileSync(childInput,JSON.stringify({leasedDirectory:join(directory,'leased'),mailboxDirectory:join(directory,'mailbox'),
    identity:{did:identity.did,publicKey:input.signerPublic,secretKey:input.signerSecret},journalPath,witnessPath:join(directory,'witness'),depositBytes:input.deposit,admission,now}),{mode:0o600});
  t=performance.now();
  const child=fork(fileURLToPath(new URL('./dec026-recovery-summary-crash-child.ts',import.meta.url)),[childInput],{execArgv:['--import','tsx'],stdio:['ignore','ignore','inherit','ipc']});
  const ended=once(child,'exit'),[message]=await once(child,'message',{signal:AbortSignal.timeout(10000)}),[,signal]=await ended;
  ms.postCommitCrashChild=performance.now()-t;
  check(signal==='SIGKILL'&&message.status==='stored'&&verifyOfflineDiscoveryReceiptForDepositV1(message.receipt,d)&&message.receipt.relayId===identity.did,'original writer stopped after the durable admitted store and before notification scheduling');
  source=openSource(input,now);check(source.witness('open-existing').read().pending!==null&&publisher.snapshot().rows.length===BEFORE&&source.watch.stats(watch.coupon).emitted===0,
    'surviving original journal and unfinished witness, zero watch reservations and no new signed live record');
  const before=readFileSync(journalPath),inventory=JSON.stringify(funding.inventory()),decisions=JSON.stringify(funding.stats());
  const retry=source.store.preflightDeposit(input.deposit,now);assert(retry.status==='duplicate'&&retry.receipt&&verifyOfflineDiscoveryReceiptForDepositV1(retry.receipt,d));
  sender.recordReceipt(made.requestId,retry.receipt);
  let volatileNotifications=0;
  if((retry.status as string)==='stored')volatileNotifications++;
  check(volatileNotifications===0&&source.pending().length===1,'stored-only callback on the stock duplicate branch leaves the durably committed singleton undispatched');
  check(inventory===JSON.stringify(funding.inventory())&&decisions===JSON.stringify(funding.stats())&&before.equals(readFileSync(journalPath)),'exact ordinary retry neither spends admission again nor appends a duplicate');
  function branch(label:string){const dest=join(root,label);cpSync(directory,dest,{recursive:true});return {...input,directory:dest};}
  now=originMs+WAKE*1000;
  const lost=branch('missing-original');writeFileSync(join(lost.directory,'mailbox','generation-mailbox.ndjson'),'');
  assert.throws(()=>journalPublisher(lost,pin,stateKey).emit(WAKE,now),/committed original event unavailable/);
  check(true,'pending witness without the paid original cannot manufacture a notification or an empty slot');
  const withdrawn=branch('withdrawn'),withdrawal=createLeasedIndexWithdrawalV1(index,keys,now),ws=openSource(withdrawn,now);
  assert.equal(ws.leased.apply(serializeLeasedIndexOperationV1(withdrawal),now).status,'accepted');ws.leased.save(join(withdrawn.directory,'leased'));
  assert.equal(ws.store.withdraw(withdrawal).status,'acknowledged');assert.throws(()=>journalPublisher(withdrawn,pin,stateKey).emit(WAKE,now),/original current consent/);
  check(true,'signed withdrawal before recovered dispatch refuses the still-unread original');
  assert.throws(()=>journalPublisher(input,{...pin,liveEpoch:randomBytes(8)},stateKey).emit(WAKE,now));
  assert.throws(()=>publisher.emit(RANGE,cutoff),/cannot skip/);
  check(true,'old epoch cannot be reinterpreted and an unserved sequence cannot be skipped');
  t=performance.now();assert.throws(()=>publisher.emit(WAKE,now,'after-watch-reservation'),/interrupted after original watch reservation/);
  check(openSource(input,now).watch.stats(watch.coupon).emitted===1&&publisher.snapshot().rows.length===BEFORE,'second interruption reserves the earned ordinal but cannot advance the signed sequence');
  const restored=journalPublisher(input,pin,stateKey),live=restored.emit(WAKE,now);
  check(restored.emit(WAKE,now).equals(live)&&openSource(input,now).watch.stats(watch.coupon).emitted===1,'reopen and exact retry reproduce one signed row byte-for-byte without a second watch emission');
  ms.reconcileIncludingSecondFaultAndRetry=performance.now()-t;
  now=cutoff;restored.emit(RANGE,now);t=performance.now();const archive=restored.seal(now);ms.sealOriginalAndCommitActualRecords=performance.now()-t;
  const verified=verifyArchive(pin,archive,now),hit=verifyOwnedOccurrence(pin,archive,Buffer.from(watch.key,'base64url'),now);
  check(hit.length===1&&hit[0]===WAKE,'one actual original funded obligation appears once in 600 signed rows and once in the separate authorized archive ticket domain');
  const alternate=[...archive.records];alternate[WAKE-1]=signedAlternative(pin,input);
  check(decodeSummaryPage(archive.page,pin.signer).complete,'original DRS1 still independently verifies when shown alongside alternate live history');
  assert.throws(()=>verifyArchive(pin,{...archive,records:alternate},now),/actual exact signed live chain/);
  assert.throws(()=>verifyArchive(pin,{...archive,records:archive.records.filter((_,i)=>i!==WAKE-1)},now),/every covered slot/);
  assert.throws(()=>verifyArchive({...pin,liveEpoch:randomBytes(8)},archive,now));
  check(true,'compound archive detects a valid independently signed substitution, missing record and wrong epoch');
  assert.throws(()=>verifyOwnedOccurrence(pin,archive,randomBytes(32),now));
  const pending=restored.snapshot().slot;
  const actualPage=openSource(input,now).store.syncEvents(0,8);
  assert(actualPage.events.length===1 && actualPage.events[0].kind==='deposit');
  assert(pending?.depositHash===sha(input.deposit)&&pending.frameHash===sha(JSON.stringify([input.deposit,admission]))&&pending.sourceCursor===actualPage.nextCursor);
  // A later original protected reconciliation, deliberately one millisecond past its foreground deadline.
  now=base+10001;source=openSource(input,now);assert(source.confirmedGrant());
  const query=createOfflineFetchRequestV1({index,createdAt:now,expiresAt:now+10000},keys);assert(verifyOfflineFetchRequestV1(query)&&query.mailboxId===index.mailbox.id);
  async function spend(role:'owner'|'sender',request:typeof query|ReturnType<typeof createOfflineAckFetchRequestV1>){
    const action='mailbox-fetch',requestBinding=createAdmissionRequestBindingV2(action,request),provider=role==='owner'?funding.receiverProvider:funding.senderProvider;
    const cap=provider({action,requestBinding,relayUrl:endpoint});assert(cap);
    assert.equal((await funding.destinationVerifier.verifyAndSpend(cap,{action,requestBinding,now})).status,'accepted');
    assert(now<request.expiresAt&&source.current(index.publicationId)?.signature===index.signature);
  }
  await spend('owner',query);const raws=source.store.fetch(query.mailboxId,now);assert.deepEqual(raws,[input.deposit]);
  const ack=owner.receive(raws[0],now,{relayId:identity.did,relayUrl:endpoint});assert.equal(ack.status,'committed');
  const repeated=owner.receive(raws[0],now,{relayId:identity.did,relayUrl:endpoint});assert(repeated.status==='duplicate'&&repeated.ackBytes===ack.ackBytes&&owner.listInbox().length===1);
  assert(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(ack.ackBytes),d,index));
  assert.equal(source.witness('open-existing').run('ack',ack.ackBytes,()=>source.store.acknowledge(ack.ackBytes,now)).status,'acknowledged');
  owner.markAcknowledged(ack.ackBytes);
  const row=sender.listOutbox().find(r=>r.requestId===d.requestId)!;const secret=Buffer.from(row.senderSecretKey,'base64url');
  const sq=createOfflineAckFetchRequestV1({offlineRequestId:d.requestId,clientLeaseId:d.clientLeaseId,generationId:d.generationId,createdAt:now,expiresAt:now+10000},
    {secretKey:secret,publicKey:secret.subarray(32)});await spend('sender',sq);const fetched=openSource(input,now).store.fetchAck(sq,now);
  assert(fetched.status==='acknowledged'&&fetched.ackBytes===ack.ackBytes);sender.recordGenerationAck(d.requestId,fetched.ackBytes);
  owner.close();sender.close();owner=OfflineRequestStore.open(ownerOptions);sender=OfflineRequestStore.open(senderOptions);
  check(owner.listInbox().length===1&&owner.pendingAcks().length===0&&sender.listOutbox()[0].state==='acknowledged','one durable recipient inbox, one original ACK and one funded sender confirmation survive all reopenings');
  const publicBundle={version:1,pin:{front:pin.front,signer:pin.signer,from:pin.from,liveEpoch:pin.liveEpoch.toString('hex'),archiveEpoch:pin.archiveEpoch.toString('hex')},
    verifiedAt:cutoff,page:archive.page.toString('base64'),commitment:archive.commitment.toString('base64'),records:Buffer.concat(archive.records).toString('base64')};
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(publicBundle),{mode:0o600,flag:'wx'});
  console.log(JSON.stringify({kind:'paid-original-source-obligation',qualified:false,checks,milliseconds:ms,front:pin.front,sourceSigner:pin.signer,sourceBase:base,cutoff,
    originalDeadline:base+10000,reconciliationAt:now,originalForegroundSuccess:false,logicalCadenceMs:1000,elapsedTenMinutes:false,
    acceptedDeposits:1,baselineVolatileNotifications:volatileNotifications,durableEarnedEmissions:service.stats(watch.coupon).emitted,
    receiverInboxItems:owner.listInbox().length,senderAckSha256:sha(ack.ackBytes),sourceCursorAtEmission:pending.sourceCursor,liveMatchSequence:hit[0],
    initialRefusal:'First control asserted journal cursor 1 for the first application event. Stock admission is durable record 1 and the original deposit is durable record 2. Compared against the original store cursor and repeated this same frozen case.',
    sourceWitnessStats:source.witness('open-existing').stats(),admission:funding.stats(),wallets:funding.inventory(),independentPublicationWatchCoupons:1,
    size:{records:archive.records.length,recordBytes:archive.records[0].length,signedRecordBytes:Buffer.concat(archive.records).length,drs1Bytes:archive.page.length,
      signedRangeCommitmentBytes:archive.commitment.length,compoundArchiveBytes:archive.page.length+archive.commitment.length,
      originalMailboxJournalAfterACK:statSync(journalPath).size,encryptedSignedRecordCheckpointBytes:statSync(join(directory,'signed-live-obligations')).size},
    archiveSHA256:sha(archive.page),rangeCommitmentSHA256:sha(archive.commitment),actualSignedChainSHA256:verified.chain.toString('hex'),
    publicBundleSHA256:sha(JSON.stringify(publicBundle)),source:sources.map(path=>({path,sha256:sha(readFileSync(path))})),
    limits:['One single-writer, one exact grant, one event and one 600-slot interval. The 598 earlier signed cover records were generated in one batch at logical positions. No real ten-minute dwell, partial-origin WSS transport, independent cache, or packet-cost measurement.',
      'The original durable mailbox provides the event; an independently retained local write-ahead witness detects interruption and a missing original. Coordinated rollback/loss of both files is unknown.',
      'The frozen complete interval is certified only when all 600 actual signed records are present, the two distinct ticket domains agree on the exact paid original, and current signed consent remains active. A historical range cannot prove fresh availability.',
      'Three ordinary funded actions and one separately issued publication coupon. Original recipient ACK commit uses the stock signature. Exact mailbox retry takes the duplicate branch before admission. Eventual completion occurred after the unchanged 10-second foreground deadline.',
      'Encrypted fixture serializes all retained records into one bounded snapshot. No general multiwriter, compaction, global service throughput, production atomic turnover, or privacy/resource qualification is established.']},null,2));
}finally{owner.close();sender.close();await funding.close();rmSync(root,{recursive:true,force:true});}

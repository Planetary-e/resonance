/** Measure a complete fixture registry and traverse a real original journal with a paid tail receipt. */
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  createAdmissionRequestBindingV2,createLeasedIndexV1,createLeasedIndexWithdrawalV1,
  createOfflineDiscoveryDepositV1,createOfflineDiscoveryRequestV1,createOriginalCommitmentV1,encryptOfflineDiscoveryRequestV1,
  generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,OFFLINE_DEPOSIT_FRAME_TYPE,
  parseOfflineDiscoveryDepositV1,serializeOfflineDiscoveryDepositV1,createLeasedIndexGenerationIdV1,type LeasedIndexV1,
} from '../packages/core/src/index.js';
import {MailboxGenerationStore} from '../packages/relay/src/mailbox-generation-store.js';
import {OfflineRequestStore} from '../packages/node/src/offline-request-store.js';
import {createHandoffAdmission} from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import {MAX_LIVE,MAX_SPENT,openWatchRegistry,readWatchJournal,type Registry,type GrantState} from './dec026-routed-watch-authority.js';
import {watchHash} from './dec026-deposit-watch-format.js';

const root=mkdtempSync(join(tmpdir(),'resonance-routed-watch-capacity-')),endpoint='wss://capacity.invalid/';
const identity=generateIdentity(),o={directory:root,endpoint,identity,ledgerKey:randomBytes(32)},checks:string[]=[];
const check=(v:unknown,label:string)=>{assert(v,label);checks.push(label);};
const sizes:{live:number;spent:number;encryptedBytes:number;reopened:boolean}[]=[];
const historicallyWithdrawn=1017;
const now=Date.now(),expiry=now+7*24*3600000;
const key=generateLeasedIndexKeyMaterialV1();
function makeIndex(keys:typeof key,id:string) {return createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',
  derivationId:id,fingerprintEpoch:'pilot-static-v1',fingerprint:randomBytes(64),
  originalCommitment:createOriginalCommitmentV1(randomBytes(8),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:expiry-1000},keys);}
const target=makeIndex(key,'watch-journal-tail');
const funding=await createHandoffAdmission(join(root,'admission'),endpoint,1);
const owner=OfflineRequestStore.open({path:join(root,'owner'),encryptionKey:randomBytes(32),now:Date.now});owner.retainGeneration(target,key);
let registry=openWatchRegistry(o,'create-new');
try {
  const request=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:now,expiresAt:expiry-1000,payload:'journal tail',replyCapability:'bounded'},target,generateSigningKeyPair());
  // Match exact identifier lengths in the signed original format and retain a queued receipt for every synthetic live row.
  const realRequest=request.requestId,realGeneration=request.generationId;
  const rand=()=>randomBytes(32).toString('hex');
  function row():GrantState {return {version:1,active:true,binding:rand(),couponHash:rand(),frameHash:rand(),pendingAckHash:rand(),
    route:randomBytes(24).toString('base64url'),key:rand(),requestId:('oreq_'+rand()).slice(0,realRequest.length),
    generation:('gen_'+rand()).slice(0,realGeneration.length),expiresAt:expiry};}
  function add(s:Registry,g:GrantState):Registry {return {version:2,grants:{...s.grants,[g.binding]:g},spent:{...s.spent,[g.couponHash]:g.binding}};}
  let snapshot=registry.read();
  for(let n=1;n<=MAX_LIVE;n++){
    snapshot=add(snapshot,row());
    if(n===334||n===MAX_LIVE){
      registry.write(snapshot);registry.close();registry=openWatchRegistry(o,'open-existing');
      assert.deepEqual(registry.read(),snapshot);
      sizes.push({live:n,spent:n,encryptedBytes:statSync(join(root,'receipt-grant')).size,reopened:true});
    }
  }
  check(sizes.length===2 && sizes[0].live===334,'all 334 seeded live row shapes and key material re-open byte exactly');
  assert.throws(()=>registry.write(add(snapshot,row())),/bounded grant registry/);check(Object.keys(registry.read().grants).length===MAX_LIVE,'513th live row refused without modifying durable state');
  while(Object.keys(snapshot.spent).length<MAX_SPENT)snapshot.spent[rand()]=rand();
  registry.write(snapshot);registry.close();registry=openWatchRegistry(o,'open-existing');assert.deepEqual(registry.read(),snapshot);
  sizes.push({live:MAX_LIVE,spent:MAX_SPENT,encryptedBytes:statSync(join(root,'receipt-grant')).size,reopened:true});
  assert.throws(()=>registry.write({...snapshot,spent:{...snapshot.spent,[rand()]:rand()}}),/bounded grant registry/);
  registry.close();registry=openWatchRegistry(o,'open-existing');
  check(Object.keys(registry.read().spent).length===MAX_SPENT && sizes.every(x=>x.encryptedBytes<=1024*1024),'2049th paid binding refused; live and spent high-water persists below unchanged 1MiB file bound');

  let current:LeasedIndexV1=target;
  const openMailbox=()=>new MailboxGenerationStore({directory:join(root,'journal'),relayIdentity:identity,currentIndex:id=>id===current.clientLeaseId?current:undefined,
    indexForGeneration:id=>id===createLeasedIndexGenerationIdV1(current)?current:undefined,verifyAdmission:()=>false});
  let store=openMailbox();
  const began=performance.now();
  for(let i=0;i<historicallyWithdrawn;i++){
    const material=generateLeasedIndexKeyMaterialV1();current=makeIndex(material,'historical-watch-fixture');
    const withdrawal=createLeasedIndexWithdrawalV1(current,material,now);
    assert.equal(store.withdraw(withdrawal).status,'acknowledged');
  }
  const historySetupMs=performance.now()-began;
  current=target;const start=Date.now(),sender=generateSigningKeyPair(),req=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:start,expiresAt:start+120000,payload:'target after historical users',replyCapability:'bounded'},target,sender);
  const bytes=serializeOfflineDiscoveryDepositV1(createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(req),req,sender)),d=parseOfflineDiscoveryDepositV1(bytes);
  const binding=createAdmissionRequestBindingV2('mailbox-deposit',d),cap=funding.senderProvider({relayUrl:endpoint,action:'mailbox-deposit',requestBinding:binding});assert(cap);
  assert.equal((await funding.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',now:Date.now(),requestBinding:binding})).status,'accepted');
  assert.equal(store.depositPreauthorized(bytes,cap,Date.now()).status,'stored');
  const received=owner.receive(bytes,Date.now(),{relayId:identity.did,relayUrl:endpoint});
  assert.equal(store.acknowledge(received.ackBytes,Date.now()).status,'acknowledged');owner.markAcknowledged(received.ackBytes);
  store=openMailbox();const hash=watchHash(JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes:bytes,admission:cap}));
  let pages=0,logicalEvents=0;
  const observed={syncEvents(cursor:number,limit:number){const page=store.syncEvents(cursor,limit);pages++;logicalEvents+=page.events.length;return page;}};
  const scan=performance.now(),record=readWatchJournal(observed,new Set([hash]),start+10000).get(hash),scanMs=performance.now()-scan;
  check(logicalEvents===historicallyWithdrawn+2 && pages>128 && record?.depositBytes===bytes && record.ackBytes===received.ackBytes,
    'original journal continues past 128 pages and finds the exact funded tail deposit and signed recipient ACK');
  assert.throws(()=>readWatchJournal(store,new Set([hash]),Date.now()),/original deadline/);check(true,'expired cursor traversal refuses coverage');
  const source=['scripts/dec026-routed-watch-authority.ts','scripts/dec026-routed-watch-capacity-control.ts','packages/relay/src/mailbox-generation-store.ts',
    'packages/core/src/local-encrypted-state.ts','packages/node/src/offline-request-store.ts'];
  console.log(JSON.stringify({kind:'receipt-watch-registry-and-original-journal-capacity',qualified:false,assertions:checks.length,checks,sizes,
    maxLivePerFront:MAX_LIVE,maxSpentPerFrontEpoch:MAX_SPENT,forecastsMeaning:'Rows are structurally representative synthetic storage; these were not 334 or 512 paid admissions.',
    source:{historicallyWithdrawn,actualLogicalEvents:logicalEvents,readPagesIncludingTerminator:pages,sourceFileBytes:statSync(join(root,'journal/generation-mailbox.ndjson')).size,
      historySetupMs,reopenedScanMs:scanMs,originalDecisionLimitMs:10000,actualConfiguredFunding:funding.stats()},
    safety:'8 records per original cursor page; 8192 emitted history-event cap; fail closed on exhaustion or expired foreground deadline. Snapshot serialized footprint only; fsync write bandwidth, operating-system/process memory and distributed namespace remain separate.',
    hashes:Object.fromEntries(source.map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')]))},null,2));
} finally {registry.close();owner.close();await funding.close();rmSync(root,{recursive:true,force:true});}

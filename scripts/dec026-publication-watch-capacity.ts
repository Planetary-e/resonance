/** Bound retained publication watches for the exact offered population at one origin. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLeasedIndexV1,createOriginalCommitmentV1,generateOriginalCommitmentKeyV1,generateIdentity,
  generateLeasedIndexKeyMaterialV1,publicKeyToDid,serializeLeasedIndexOperationV1 } from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { openFixtureWakeIssuer } from './dec026-fixture-wake-coupon.js';
import { makePublicationWatch,publicationWatchService,checkPublicationWatchReply,PUBLICATION_RUN_CAPACITY } from './dec026-publication-watch.js';

const root=mkdtempSync(join(tmpdir(),'retained-publication-watches-')),path=join(root,'origin','registry');
const origin=generateIdentity(),endpoint='wss://retention.example.test/',leases=new LeasedIndexStore();
const epoch=Date.now(),life=7*86400000;
let now=epoch;
const issuer=await openFixtureWakeIssuer('fixture:one-origin:publication-watch'),key=randomBytes(32);
const config={path,encryptionKey:key,identity:origin,endpoint,current:(id:string)=>leases.currentByPublication(id),now:()=>now,verifyCoupon:issuer.verify};
const ctx={requestId:'local-install',valid:()=>true};
function make(coupon:string) {
  const keys=generateLeasedIndexKeyMaterialV1(),owner={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)};
  const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'retention',
    fingerprintEpoch:'sample',fingerprint:randomBytes(64),originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),
    createdAt:now,expiresAt:now+life},keys);
  assert.equal(leases.apply(serializeLeasedIndexOperationV1(index),now).status,'accepted');
  const scope={index,front:origin.did,endpoint};
  return {watch:makePublicationWatch(scope,owner,coupon),scope};
}
try {
  let service=publicationWatchService({...config,initialize:true});
  const issued=new Set<string>(),stages=[];
  for(const size of [144,144,94]) {
    for(let i=0;i<size;i++) {
      const coupon=await issuer.issue();assert(!issued.has(coupon));issued.add(coupon);
      const {watch,scope}=make(coupon),requestId=randomBytes(16).toString('hex');
      const signed=await service.install(watch.wire,{...ctx,requestId});
      checkPublicationWatchReply(signed,scope,watch.grant,requestId);
    }
    service=publicationWatchService({...config,initialize:false});
    const {grants}=service.stats(issued.values().next().value!);
    assert.equal(grants,issued.size);
    stages.push({overlappingGrants:grants,encryptedSnapshotBytes:statSync(path).size});
  }
  assert.equal(issued.size,PUBLICATION_RUN_CAPACITY);
  // Fill the registered grants' promised event slots in a separate encrypted copy.
  // Distinct structurally valid synthetic digests measure encoding, without claiming delivery.
  type Snapshot = {version:1;front:string;endpoint:string;grants:Record<string,{grant:string;key:string;emitted:string[]}>;retired?:Record<string,true>};
  const seedOptions={key,domain:'fixture:lease-watch:v1',maxBytes:1048576,
    initial:{version:1 as const,front:origin.did,endpoint,grants:{}},
    validate:(input:unknown):input is Snapshot=>!!input && typeof input==='object' && 'grants' in input};
  const source=openEncryptedLocalState<Snapshot>({...seedOptions,path,mode:'open-existing'});
  const full=structuredClone(source.read());
  source.close();
  const fullPath=join(root,'promises','registry');
  const promised=openEncryptedLocalState<Snapshot>({...seedOptions,path:fullPath,mode:'create-new'});
  for(const record of Object.values(full.grants)) {
    record.emitted=Array.from({length:16},()=>randomBytes(32).toString('base64url'));
  }
  full.retired={};
  while(Object.keys(full.retired).length<2048-issued.size) {
    const hash=randomBytes(32).toString('hex');
    if(!full.grants[hash]) full.retired[hash]=true;
  }
  promised.write(full);
  promised.close();
  const allTickets=publicationWatchService({...config,path:fullPath,initialize:false});
  assert.deepEqual(allTickets.stats(issued.values().next().value!),{grants:382,emitted:16});
  const allSlotsSnapshotBytes=statSync(fullPath).size;
  const extra=await issuer.issue(),refused=make(extra);
  await assert.rejects(service.install(refused.watch.wire,ctx),/bounded prepaid watches/);
  const old=issued.values().next().value!;
  assert.equal(service.stats(old).grants,PUBLICATION_RUN_CAPACITY);
  now=epoch+life;
  const fresh=make(extra);
  checkPublicationWatchReply(await service.install(fresh.watch.wire,ctx),fresh.scope,fresh.watch.grant,ctx.requestId);
  const bad=make(old);
  await assert.rejects(service.install(bad.watch.wire,ctx),/retired coupon/);
  const reopened=publicationWatchService({...config,initialize:false});
  assert.equal(reopened.stats(extra).grants,1);
  console.log(JSON.stringify({qualified:false,scope:'local one-origin registration storage only',actualIssuerKeys:1,
    distinctCouponsAtFullOccupancy:issued.size,structuralFullOccupancy:{live:382,retired:1666,emissionSlots:6112,allSlotsSnapshotBytes},stages,leaseMs:life,wallMs:Date.now()-epoch,
    actualExtraLiveGrantRefused:true,expiredGrantsReclaimed:true,retiredCouponRejected:true,encryptedFileAfterRetirement:statSync(path).size,
    limits:['The 382 incoming watches model independent publication scopes across the offered population. Their issuer and relay are local. This does not reassign any owner wallet allowance.',
      'Registration uses empty, genuinely funded grants. The separate maximum-occupancy copy seeds compact event digests and retired bindings solely to measure storage. The 16-emission and 100/128 owner test is separate. Snapshot size and CPU are not a full mixed-process resource bound.']},null,2));
} finally {rmSync(root,{recursive:true,force:true});}

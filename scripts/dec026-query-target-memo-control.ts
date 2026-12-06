/** Offline-only lookup equivalence and retained-input audit. No product cache or policy change. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync,readdirSync,statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
 createLeasedIndexV1,createLeasedIndexWithdrawalV1,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,createOriginalCommitmentV1,
 serializeLeasedIndexOperationV1,serializeLeasedIndexV1,verifyLeasedIndexV1,isLeasedIndexActiveV1,hammingSimilarity,decodeBase64,hashEmbedding,getSharedProjectionMatrix,rewriteForMatching,
 type LeasedIndexV1,
} from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
let assertions=0;const controls:string[]=[];
function check(x:unknown,label:string){assert.ok(x,label);assertions++;controls.push(label);}
const NOW=1800000000000;
type Query={fingerprint:string;itemType:'need'|'offer';publicationId:string};
function eligible(target:LeasedIndexV1|undefined,q:Query,now:number){return !!target&&target.fingerprint.value===q.fingerprint&&target.itemType===(q.itemType==='need'?'offer':'need')&&isLeasedIndexActiveV1(target,now);}
/** The actual old retained predicate; fresh() is called whenever that predicate fails. */
function oldLookup(retained:Map<string,LeasedIndexV1>,q:Query,now:number,fresh:()=>LeasedIndexV1|undefined){
 const prior=retained.get(q.publicationId);if(eligible(prior,q,now))return prior!;
 const target=fresh();if(!target||target.publicationId!==q.publicationId||!isLeasedIndexActiveV1(target,now))throw Error('unavailable');retained.set(target.publicationId,target);return target;
}
class ConservativeMemo{
 readonly capacity=10;private values=new Map<string,string>();
 private key(q:Query){return JSON.stringify([q.fingerprint,q.itemType,q.publicationId]);}
 get(q:Query,retained:Map<string,LeasedIndexV1>,now:number){
  const bytes=this.values.get(this.key(q)),current=retained.get(q.publicationId);
  if(!bytes||!eligible(current,q,now))return;
  if(serializeLeasedIndexV1(current!)!==bytes)return;
  return current;
 }
 lookup(retained:Map<string,LeasedIndexV1>,q:Query,now:number,fresh:()=>LeasedIndexV1|undefined){
  const cached=this.get(q,retained,now);if(cached)return cached;
  const target=oldLookup(retained,q,now,fresh);
  // Deliberately refuse broader reuse: a query match is not the old equality predicate.
  if(eligible(target,q,now)){this.values.set(this.key(q),serializeLeasedIndexV1(target));while(this.values.size>this.capacity)this.values.delete(this.values.keys().next().value!);}
  return target;
 }
 clear(){this.values.clear();}size(){return this.values.size;}
 poison(q:Query,bytes:string){this.values.set(this.key(q),bytes);}
}
function fixedEmbedding(text:string){const value=new Float32Array(768);let offset=0;
 for(let block=0;block<24;block++){const d=createHash('sha256').update(`DEC-025-fixed-embedding-v1\0${text}\0${block}`).digest();for(let i=0;i<d.length;i+=4)value[offset++]=d.readInt32LE(i)/2147483648;}
 const norm=Math.sqrt(value.reduce((s,n)=>s+n*n,0));for(let i=0;i<value.length;i++)value[i]/=norm;return value;
}
function fixtureIndex(keys=generateLeasedIndexKeyMaterialV1(),fingerprint:Uint8Array=new Uint8Array(64),sequence=0,now=NOW,originalCommitment?:string){
 return{keys,index:createLeasedIndexV1({leaseSequence:sequence,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'memo-control',fingerprintEpoch:'pilot-static-v1',fingerprint,originalCommitment:originalCommitment??createOriginalCommitmentV1(Buffer.from('synthetic original'),generateOriginalCommitmentKeyV1()),createdAt:now,expiresAt:now+60000},keys)};
}
const text='DEC-025 live nominal run 1 pair 0';
const sourceHash=hashEmbedding(fixedEmbedding(text),getSharedProjectionMatrix()),targetHash=hashEmbedding(fixedEmbedding(text),getSharedProjectionMatrix());
check(Buffer.from(sourceHash).equals(Buffer.from(targetHash)),'resource fixture ignores item role and prefix, same-text warmups have exact equal LSH');
check(rewriteForMatching(text,'need')===rewriteForMatching(text,'offer'),'even ordinary role rewriting leaves this synthetic warmup text unchanged');
const exact=fixtureIndex(undefined,sourceHash),q:Query={fingerprint:exact.index.fingerprint.value,itemType:'need',publicationId:exact.index.publicationId};
let oldCalls=0,memoCalls=0;
const oldRetained=new Map<string,LeasedIndexV1>(),memoRetained=new Map<string,LeasedIndexV1>(),memo=new ConservativeMemo();
const same=(a:LeasedIndexV1,b:LeasedIndexV1)=>serializeLeasedIndexV1(a)===serializeLeasedIndexV1(b);
for(let i=0;i<8;i++)check(same(oldLookup(oldRetained,q,NOW+1,()=>{oldCalls++;return exact.index;}),memo.lookup(memoRetained,q,NOW+1,()=>{memoCalls++;return exact.index;})),'identical signed returns for repeated exact warmup target');
check(oldCalls===1&&memoCalls===1,'existing exact cache already eliminates seven repeated fresh target searches');
const nearHash=Uint8Array.from(sourceHash);nearHash[0]^=255;
const near=fixtureIndex(undefined,nearHash),nearQuery={...q,publicationId:near.index.publicationId};
check(hammingSimilarity(sourceHash,nearHash)>=.65&&!Buffer.from(sourceHash).equals(Buffer.from(nearHash)),'legal nonidentical threshold match');
let oldNearCalls=0,memoNearCalls=0;const oldNear=new Map<string,LeasedIndexV1>(),memoNear=new Map<string,LeasedIndexV1>(),safeNear=new ConservativeMemo();
for(let i=0;i<3;i++)check(same(oldLookup(oldNear,nearQuery,NOW+1,()=>{oldNearCalls++;return near.index;}),safeNear.lookup(memoNear,nearQuery,NOW+1,()=>{memoNearCalls++;return near.index;})),'safe memo preserves fresh search for nonidentical threshold match');
check(oldNearCalls===3&&memoNearCalls===3&&safeNear.size()===0,'no unsupported search elimination on threshold-only matches');
const store=new LeasedIndexStore();check(store.apply(serializeLeasedIndexOperationV1(near.index),NOW).status==='accepted','real signed target admitted to original index store');
const staleMemo=near.index;
const withdrawal=createLeasedIndexWithdrawalV1(near.index,near.keys,NOW+10);
check(store.apply(serializeLeasedIndexOperationV1(withdrawal),NOW+10).status==='accepted','real signed withdrawal applied');
check(isLeasedIndexActiveV1(staleMemo,NOW+11)&&store.currentByPublication(near.index.publicationId)===undefined,'time-valid signed candidate is not a fresh local eligibility fact');
assert.throws(()=>oldLookup(oldNear,nearQuery,NOW+11,()=>store.currentByPublication(near.index.publicationId)));assertions++;controls.push('old threshold-only lookup notices withdrawal via fresh search');
assert.throws(()=>safeNear.lookup(memoNear,nearQuery,NOW+11,()=>store.currentByPublication(near.index.publicationId)));assertions++;controls.push('conservative query memo retains withdrawal refusal');
check(staleMemo===near.index,'naive query-keyed reuse would return withdrawn signed candidate; broader design rejected');
// Existing equality cache itself is candidate reuse: downstream fresh authorization must remain independent.
const exactStore=new LeasedIndexStore();exactStore.apply(serializeLeasedIndexOperationV1(exact.index),NOW);
exactStore.apply(serializeLeasedIndexOperationV1(createLeasedIndexWithdrawalV1(exact.index,exact.keys,NOW+10)),NOW+10);
check(same(oldLookup(oldRetained,q,NOW+11,()=>undefined),memo.lookup(memoRetained,q,NOW+11,()=>undefined)),'safe memo preserves existing equality-candidate result after unseen remote withdrawal');
check(exactStore.currentByPublication(exact.index.publicationId)===undefined,'neither identical candidate return authorizes a withdrawn protected operation');
// Poisoning must never supply a different result or relax the current old predicate.
memo.poison(q,JSON.stringify({...exact.index,signature:'invalid'}));
check(same(memo.lookup(memoRetained,q,NOW+12,()=>undefined),exact.index),'poisoned memo bytes cannot override canonical retained signed target');
const other=fixtureIndex();memo.poison(q,serializeLeasedIndexV1(other.index));
check(same(memo.lookup(memoRetained,q,NOW+12,()=>undefined),exact.index),'cross-target signed cache poisoning is refused');
for(const changed of [{...q,itemType:'offer' as const},{...q,fingerprint:Buffer.from(nearHash).toString('base64')},{...q,publicationId:other.index.publicationId}]){
 check(memo.get(changed,memoRetained,NOW+12)===undefined,'exact query namespace prevents type/source/target cross-key hits');
}
assert.throws(()=>oldLookup(oldRetained,q,exact.index.expiresAt,()=>undefined));assertions++;controls.push('old expiry equality refuses');
assert.throws(()=>memo.lookup(memoRetained,q,exact.index.expiresAt,()=>undefined));assertions++;controls.push('memo expiry equality refuses');
const changedTarget=fixtureIndex(exact.keys,sourceHash,1,NOW+1000,exact.index.original.commitment).index;
memoRetained.set(q.publicationId,changedTarget);oldRetained.set(q.publicationId,changedTarget);
check(same(oldLookup(oldRetained,q,NOW+1001,()=>undefined),memo.lookup(memoRetained,q,NOW+1001,()=>undefined)),'changed canonical target invalidates memo bytes and preserves exact new target');
memo.clear();memoRetained.clear();oldRetained.clear();
check(memo.size()===0,'lock/new-session epoch drops memo alongside old retained map');
check(same(oldLookup(oldRetained,q,NOW+1,()=>exact.index),memo.lookup(memoRetained,q,NOW+1,()=>exact.index)),'session restart requires original fresh path, same signed result');
for(let i=0;i<16;i++){const f=fixtureIndex(),query={...q,publicationId:f.index.publicationId,fingerprint:f.index.fingerprint.value};memo.lookup(memoRetained,query,NOW+1,()=>f.index);}
check(memo.size()===10&&memo.get(q,memoRetained,NOW+1)===undefined,'query memo evicts bounded FIFO without changing canonical target map');
check(same(oldLookup(oldRetained,q,NOW+1,()=>undefined),memo.lookup(memoRetained,q,NOW+1,()=>undefined)),'evicted memo preserves old equality hit without paid fresh search');
function privateJson(raw:string){try{return JSON.parse(raw);}catch{throw Error('Private input JSON precondition failed');}}
function capture(directory:string,ordinal:number){
 const files=readdirSync(join(directory,'artifacts')).filter(n=>n.endsWith('.json'));
 assert(files.length<=8,'bounded private artifact count');
 const candidates=files.map(n=>join(directory,'artifacts',n)).filter(p=>{assert(statSync(p).size<=128*1024*1024);return true;}).map(p=>privateJson(readFileSync(p,'utf8'))).filter(x=>Array.isArray(x.operationRecords));
 assert(candidates.length===1,'one frozen application artifact');const app=candidates[0],head=app.candidate.head;assert(/^[a-f0-9]{40}$/.test(head));
 const fixture=execFileSync('git',['show',`${head}:packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process.ts`],{maxBuffer:4*1024*1024}).toString();
 const evaluator=execFileSync('git',['show',`${head}:packages/eval/src/client-held-integrated-resources.ts`],{maxBuffer:4*1024*1024}).toString();
 assert(fixture.includes('async function (text, _itemType, _prefix, options)')&&fixture.includes('return fixedEmbedding(text)'));
 assert(evaluator.includes("warmupPublication(requester, 'need', text")&&evaluator.includes("warmupPublication(owner, 'offer', text"));
 const pairs=new Map<string,{same:boolean;complementary:boolean;scope:boolean}>();let snapshots=0,missing=0,verified=0;
 for(const a of app.content.attempts){
  const requesters=a.requester?.channels??[],owners=a.owner?.channels??[];
  if(!requesters.length||!owners.length){missing++;continue;}
  for(const r of requesters){const matches=owners.filter((o:any)=>o.channelId===r.channelId);assert(matches.length<=1);if(matches.length!==1){missing++;continue;}
   const o=matches[0],target=r.partnerIndex,source=o.partnerIndex;assert(verifyLeasedIndexV1(target)&&verifyLeasedIndexV1(source),'actual retained original index signatures');verified+=2;
   assert(r.localPublicationId===source.publicationId&&r.partnerPublicationId===target.publicationId&&o.localPublicationId===target.publicationId&&o.partnerPublicationId===source.publicationId,'reciprocal publication binding');
   snapshots++;pairs.set(JSON.stringify([source.publicationId,target.publicationId]),{same:source.fingerprint.value===target.fingerprint.value,complementary:source.itemType==='need'&&target.itemType==='offer',scope:source.groupId===target.groupId&&source.fingerprint.epoch===target.fingerprint.epoch});
  }
 }
 const mailbox=app.operationRecords.filter((o:any)=>o.kind==='mailbox'),byPair=new Set(mailbox.map((o:any)=>o.pair));
 return{captureOrdinal:ordinal,warmupCount:app.processTree.warmups.length,readyWarmupCount:app.processTree.warmups.filter((r:any)=>r.ready).length,
  mailboxOperations:mailbox.length,distinctMailboxPairs:byPair.size,repeatedMailboxOperationsInSamePair:mailbox.length-byPair.size,
  reciprocalSignedSnapshotComparisons:snapshots,signatureValidatedIndexes:verified,missingSnapshotAttempts:missing,
  uniqueObservedPairs:pairs.size,equalFingerprintPairs:[...pairs.values()].filter(p=>p.same).length,complementaryRolePairs:[...pairs.values()].filter(p=>p.complementary).length,equalScopePairs:[...pairs.values()].filter(p=>p.scope).length,
  frozenFixtureRoleIgnored:1,ordinaryLookupCacheHitCount:null};
}
const captures=process.argv.slice(2).map(capture);
const sourcePaths=['scripts/dec026-query-target-memo-control.ts','packages/app/src/server/session.ts','packages/app/src/server/__tests__/fixtures/client-held-resource-desktop-process.ts','packages/eval/src/client-held-integrated-resources.ts','packages/core/src/embedding.ts','packages/core/src/lsh.ts','packages/core/src/leased-index-v1.ts','packages/relay/src/leased-index-store.ts'];
console.log(JSON.stringify({kind:'offline-query-target-memo-equivalence',qualified:false,productChanges:0,assertions,controls,
 actualFingerprintOrPublicationIdentifiersExported:0,managedAdmissionsOrReadsPerformed:0,
 repeatedExactQueries:8,oldFreshSearches:oldCalls,conservativeMemoFreshSearches:memoCalls,paidSearchesEliminatedBeyondOld:0,
 thresholdOnlyQueries:3,oldThresholdFreshSearches:oldNearCalls,conservativeThresholdFreshSearches:memoNearCalls,
 boundedMemoCapacity:10,broaderThresholdMemoRejected:true,signedCandidateIsFreshPolicyEvidence:false,captures,
 source:sourcePaths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))},null,2));

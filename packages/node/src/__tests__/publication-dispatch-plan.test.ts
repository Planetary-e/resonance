import { afterEach, expect, it, vi } from 'vitest';
import { createLeasedIndexV1, generateLeasedIndexKeyMaterialV1, createOriginalCommitmentV1, generateOriginalCommitmentKeyV1, serializeLeasedIndexOperationV1, LEASED_INDEX_LOOKUP_FRAME_TYPE, LEASED_INDEX_OPERATION_FRAME_TYPE } from '@resonance/core';
import { ExperimentalPublicationDispatchPlan } from '../experimental-publication-dispatch-plan.js';
import { FixedWindowOfferScheduler } from '../../../eval/src/client-held-retry-capacity.js';
const entries=['wss://entry-a/','wss://entry-b/'], destinations=Array.from({length:5},(_,i)=>`wss://destination-${i}/`);
const plans:ExperimentalPublicationDispatchPlan[]=[];
afterEach(()=>{plans.splice(0).forEach(p=>p.close());vi.restoreAllMocks();});
function fixture(guard=()=>{}) {
 const plan=new ExperimentalPublicationDispatchPlan(entries,destinations,guard);plans.push(plan);
 const now=Date.now();const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'need',derivationId:'vector-test',fingerprintEpoch:'epoch',fingerprint:new Uint8Array(64),originalCommitment:createOriginalCommitmentV1(new Uint8Array(8),generateOriginalCommitmentKeyV1()),createdAt:now,expiresAt:now+86400000},generateLeasedIndexKeyMaterialV1());
 const bytes=serializeLeasedIndexOperationV1(index);return {plan,index,bytes,bind(){plan.arm();plan.claim();plan.bind(index.publicationId,bytes,destinations);}};
}
function dispatch(f:ReturnType<typeof fixture>,phase:number,destination:string,value:unknown){
 const step=f.plan.begin(phase===1?'submit':'lookup',destination,entries,f.index.publicationId);
 step.contact('entry',step.entry,destination);step.contact('indirect',step.entry,destination);
 step.data(JSON.stringify(phase===1?{type:LEASED_INDEX_OPERATION_FRAME_TYPE,operationBytes:f.bytes}:{type:LEASED_INDEX_LOOKUP_FRAME_TYPE,request:{publicationId:f.index.publicationId}}),step.entry,destination);step.submitted();step.complete(value);return step;
}
it('freezes fifteen IID draws across waits; exact aggregate reservation is45E+30D',()=>{
 const f=fixture(), vector=f.plan.vector();expect(vector.filter(r=>entries.includes(r.endpoint)).reduce((n,r)=>n+r.units,0)).toBe(45);
 expect(vector.filter(r=>destinations.includes(r.endpoint)).map(r=>r.units)).toEqual([6,6,6,6,6]);
 expect(f.plan.vector()).toEqual(vector);f.bind();for(let phase=0;phase<3;phase++)for(const d of destinations)dispatch(f,phase,d,phase===0?null:phase===1?{status:'ok',ref:f.index.publicationId}:f.bytes);
 expect(f.plan.snapshot()).toMatchObject({begun:15,completed:15,complete:true});expect(()=>f.plan.begin('lookup',destinations[0],entries,f.index.publicationId)).toThrow('extra dispatch');
});
it('refuses nonabsence before any write, even if four healthy lookups completed',()=>{
 const f=fixture();f.bind();for(const d of destinations.slice(0,4))dispatch(f,0,d,null);
 expect(()=>dispatch(f,0,destinations[4],f.bytes)).toThrow('not absent');expect(()=>f.plan.begin('submit',destinations[0],entries,f.index.publicationId)).toThrow('phase');
});
it('denies foreign subjects, changed rosters, extra policy DATA and fallback contacts',()=>{
 const f=fixture();f.bind();expect(()=>f.plan.begin('lookup',destinations[0],entries,'foreign')).toThrow('subject');
 expect(()=>f.plan.begin('lookup',destinations[0],[...entries].reverse(),f.index.publicationId)).toThrow('route');
 const step=f.plan.begin('lookup',destinations[0],entries,f.index.publicationId);expect(()=>step.data(JSON.stringify({type:'policy-query'}),step.entry,destinations[0])).toThrow('subject');step.fail();
 const next=f.plan.begin('lookup',destinations[1],entries,f.index.publicationId);next.contact('entry',next.entry,destinations[1]);expect(()=>next.contact('entry',next.entry,destinations[1])).toThrow('fallback');next.fail();expect(f.plan.snapshot().unknown).toBe(2);
});
it('keeps missing dispatch unknown and rejects late completion, late send and changed owner',()=>{
 let active=true;const f=fixture(()=>{if(!active)throw Error('locked');});f.bind();const step=f.plan.begin('lookup',destinations[0],entries,f.index.publicationId);
 expect(()=>step.complete(null)).toThrow('actual dispatch');active=false;expect(()=>step.contact('entry',step.entry,destinations[0])).toThrow('locked');active=true;
 vi.spyOn(performance,'now').mockReturnValue(performance.now()+10001);expect(()=>step.submitted()).toThrow('ended');expect(()=>step.complete(null)).toThrow('ended');expect(f.plan.snapshot().unknown).toBe(1);
});
it('atomic heterogeneous reservation debits exact vector and cannot grant beyond any source',async()=>{
 const scheduler=new FixedWindowOfferScheduler({limit:60});const first=await scheduler.scheduleVector([{bucket:'E',weight:45},{bucket:'D',weight:6}]);
 expect(scheduler.snapshot().filter(r=>r.bucket==='E')).toHaveLength(45);expect(scheduler.snapshot().filter(r=>r.bucket==='D')).toHaveLength(6);first.complete();
 await expect(scheduler.scheduleVector([{bucket:'E',weight:61}])).rejects.toThrow('capacity');
 await expect(scheduler.scheduleVector([{bucket:'E',weight:1},{bucket:'E',weight:1}])).rejects.toThrow('capacity');
});

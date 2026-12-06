import { expect, it } from 'vitest';
import { FixedWindowOfferScheduler } from '../client-held-retry-capacity.js';
it('atomic heterogeneous reservation debits exact vector and cannot grant beyond any source',async()=>{
 const scheduler=new FixedWindowOfferScheduler({limit:60});const first=await scheduler.scheduleVector([{bucket:'E',weight:45},{bucket:'D',weight:6}]);
 expect(scheduler.snapshot().filter(r=>r.bucket==='E')).toHaveLength(45);expect(scheduler.snapshot().filter(r=>r.bucket==='D')).toHaveLength(6);first.complete();
 await expect(scheduler.scheduleVector([{bucket:'E',weight:61}])).rejects.toThrow('capacity');
 await expect(scheduler.scheduleVector([{bucket:'E',weight:1},{bucket:'E',weight:1}])).rejects.toThrow('capacity');
});

import { IntegratedDiscoveryScheduler } from '../client-held-integrated-scheduler.js';
import { publicationVectorBuckets, publicationVectorComplete, requirePublicationVectorSix } from '../client-held-publication-vector-control.js';
const endpoints=Array.from({length:8},(_,i)=>'wss://source-'+i+'/');
const vector=[...endpoints.slice(0,5).map(endpoint=>({endpoint,units:6})),{endpoint:endpoints[5],units:9},{endpoint:endpoints[6],units:15},{endpoint:endpoints[7],units:21}];
it('maps every frozen source to the existing authoritative bucket while the original six stays45 everywhere',async()=>{
 const original=new IntegratedDiscoveryScheduler(3,8,()=>[],undefined,true,true);
 const old=await original.schedule('publish');for(let i=0;i<8;i++)expect(original.snapshot().filter(row=>row.bucket==='integrated-relay-'+i)).toHaveLength(45);old.complete();
 const changed=new IntegratedDiscoveryScheduler(3,8,()=>[],undefined,true,true);
 const permit=await changed.schedulePublicationVector(vector,endpoints);
 for(const row of publicationVectorBuckets(vector,endpoints,3))expect(changed.snapshot().filter(value=>value.bucket===row.bucket)).toHaveLength(row.weight);
 permit.complete();
});
it('rejects unknown, missing, duplicate and underspecified vectors with no fallback reservation',async()=>{
 const scheduler=new IntegratedDiscoveryScheduler(3,8,()=>[],undefined,true,true);
 for(const invalid of [vector.slice(1),[...vector,vector[0]],vector.map((row,i)=>i===0?{...row,units:5}:row),vector.map((row,i)=>i===7?{...row,endpoint:'wss://unknown/'}:row),vector.map((row,i)=>i===7?{...row,units:18}:row)])expect(()=>scheduler.schedulePublicationVector(invalid,endpoints)).toThrow();
 expect(scheduler.snapshot()).toEqual([]);
 const ordinary=new IntegratedDiscoveryScheduler(3,8,()=>[]);expect(()=>ordinary.schedulePublicationVector(vector,endpoints)).toThrow('bounded six');
});
it('keeps already chosen weights through an offered wait and cancels without a grant',async()=>{
 const controller=new AbortController();let queried!:()=>void;const observed=new Promise<void>(resolve=>{queried=resolve;});
 const scheduler=new IntegratedDiscoveryScheduler(3,8,()=>{queried();return Array.from({length:60},()=>({bucket:'integrated-relay-7',timestamp:Date.now()}));},controller.signal,true,true);
 const pending=scheduler.schedulePublicationVector(vector,endpoints);await observed;controller.abort(Error('cancelled frozen offer'));
 await expect(pending).rejects.toThrow('cancelled');expect(scheduler.snapshot().filter(row=>row.bucket!=='integrated-relay-7')).toEqual([]);
});
it('permits only the separately named fixed bundled nominal six with both original private flags',()=>{
 const config={sessionPreflight:true,bundledNative:true,pairStartupOnly:false,mode:'smoke',profile:'nominal',publications:12,operations:6,publicationContacts:true,contentHandoff:true};
 expect(()=>requirePublicationVectorSix(true,config)).not.toThrow();
 for(const bad of [{bundledNative:false},{sessionPreflight:false},{pairStartupOnly:true},{mode:'load'},{profile:'burst8'},{publications:10000},{operations:7},{publicationContacts:false},{contentHandoff:false}])expect(()=>requirePublicationVectorSix(true,{...config,...bad})).toThrow('fixed bundled');
 expect(()=>requirePublicationVectorSix(false,{...config,bundledNative:false})).not.toThrow();
 const complete={requested:15,completed:15,unknown:0,unused:0,complete:true,closed:true};expect(publicationVectorComplete(complete)).toBe(true);
 for(const bad of [{completed:14},{unknown:1},{unused:1},{closed:false},{complete:false}])expect(publicationVectorComplete({...complete,...bad})).toBe(false);
});


it('requires both primary publication identities and both fresh warmup roles per pair, not six duplicate successful plans',async()=>{
 const {sixPublicationVectorsComplete}=await import('../client-held-publication-vector-control.js');
 const status={requested:15,completed:15,unknown:0,unused:0,complete:true,closed:true};
 const attempts=[0,1].flatMap(worker=>[{stage:'operation',pair:1-worker,worker,role:'need',sequence:worker*3,phase:'responded',status},...['need','offer'].map(role=>({stage:'warmup',pair:1-worker,worker,role,phase:'responded',status}))]);
 expect(sixPublicationVectorsComplete(attempts)).toBe(true);
 expect(sixPublicationVectorsComplete([...attempts.slice(1),attempts[1]])).toBe(false);
 expect(sixPublicationVectorsComplete(attempts.map((row,i)=>i===0?{...row,sequence:3}:row))).toBe(false);
 expect(sixPublicationVectorsComplete(attempts.map((row,i)=>i===2?{...row,role:'need'}:row))).toBe(false);
 expect(sixPublicationVectorsComplete(attempts.map((row,i)=>i===2?{...row,status:{...status,unknown:1}}:row))).toBe(false);
});

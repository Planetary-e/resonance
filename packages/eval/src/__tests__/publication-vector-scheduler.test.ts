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

import { vi } from 'vitest';
import { publicationVectorAdmission } from '../client-held-publication-vector-control.js';

it('prices one concurrent normal five-front scan at every possible entry, including unused foreground entries', () => {
 const concentrated=[...vector.slice(0,5),{endpoint:endpoints[5],units:45}];
 const admission=publicationVectorAdmission(concentrated,endpoints,3,true);
 expect(admission.foreground.map(row=>row.weight)).toEqual([6,6,6,6,6,45]);
 expect(admission.allowance.map(row=>row.weight)).toEqual([2,2,2,2,2,15,15,15]);
 expect(admission.total.map(row=>row.weight)).toEqual([8,8,8,8,8,60,15,15]);
 expect(admission.supportedConcurrentMaintenanceRounds).toBe(1);
 expect(admission.hardBackgroundBound).toBe(false);
 expect(publicationVectorAdmission(vector,endpoints,3).allowance).toEqual([]);
});

it('withholds the foreground-only grant in the measured overlap shape and rechecks real background after each expiry', async () => {
 vi.useFakeTimers();vi.setSystemTime(0);
 try {
  let snapshots=0;
  const known=()=>{snapshots++;const now=Date.now();return Array.from({length:now<60_000?45:now<120_000?40:0},()=>({
   bucket:'integrated-relay-5',timestamp:now<60_000?0:60_000,windowExpiresAt:now<60_000?60_000:120_000,
  }));};
  // Existing vector alone fits:45 observed+9 foreground <=60. A possible normal
  // scan adds15, exceeding60. This test never changes the relay's actual gate.
  const original=new IntegratedDiscoveryScheduler(3,8,known,undefined,true,true);
  const old=await original.schedulePublicationVector(vector,endpoints);old.complete();
  const changed=new IntegratedDiscoveryScheduler(3,8,known,undefined,true,true);
  let granted=false;
  const pending=changed.schedulePublicationVector(vector,endpoints,{concurrentMaintenanceScan:true}).then(value=>{granted=true;return value;});
  await vi.advanceTimersByTimeAsync(59_999);expect(granted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);expect(granted).toBe(false); // fresh40+24 still over60
  await vi.advanceTimersByTimeAsync(60_000);const permit=await pending;
  expect(granted).toBe(true);expect(snapshots).toBeGreaterThanOrEqual(4);
  expect(permit.admission.total.find(row=>row.source===5)?.weight).toBe(24);
  expect(changed.snapshot().filter(row=>row.bucket==='integrated-relay-5')).toHaveLength(24);
  permit.complete();
 } finally {vi.useRealTimers();}
});

it('holds the whole allowance across a window reset until the owning foreground operation completes', async () => {
 vi.useFakeTimers();vi.setSystemTime(0);
 try {
  const scheduler=new IntegratedDiscoveryScheduler(3,8,()=>[],undefined,true,true);
  const concentrated=[...vector.slice(0,5),{endpoint:endpoints[5],units:45}];
  const first=await scheduler.schedulePublicationVector(concentrated,endpoints,{concurrentMaintenanceScan:true});
  let granted=false;
  const pending=scheduler.schedulePublicationVector(vector,endpoints,{concurrentMaintenanceScan:true}).then(value=>{granted=true;return value;});
  await vi.advanceTimersByTimeAsync(120_000);expect(granted).toBe(false);
  first.complete();const second=await pending;expect(granted).toBe(true);
  expect(second.admission.supportedConcurrentMaintenanceRounds).toBe(1);
  first.complete();second.complete();expect(scheduler.snapshot()).toEqual([]);
 } finally {vi.useRealTimers();}
});

it('cancels the extra allowance wait without granting or reserving any prospective background units', async () => {
 vi.useFakeTimers();vi.setSystemTime(0);
 try {
  const controller=new AbortController();
  const scheduler=new IntegratedDiscoveryScheduler(3,8,()=>Array.from({length:45},()=>({bucket:'integrated-relay-5',timestamp:0,windowExpiresAt:60_000})),controller.signal,true,true);
  const pending=scheduler.schedulePublicationVector(vector,endpoints,{concurrentMaintenanceScan:true});
  const rejected=expect(pending).rejects.toThrow('cancel overlap');
  await vi.advanceTimersByTimeAsync(1);controller.abort(Error('cancel overlap'));await rejected;
  expect(scheduler.diagnosticSnapshot().reservationUnits).toBe(0);
  expect(scheduler.diagnosticSnapshot().grantedPendingOperations).toBe(0);
 } finally {vi.useRealTimers();}
});

import { UnschedulablePublicationOfferError, type SupportedConcurrentMaintenanceRounds } from '../client-held-publication-vector-control.js';
it('accepts only explicit zero, one or two rounds and preserves the previous one-round API', async () => {
 for (const rounds of [0,1,2] as const) {
  const scheduler=new IntegratedDiscoveryScheduler(3,8,()=>[],undefined,true,true);
  const permit=await scheduler.schedulePublicationVector(vector,endpoints,{supportedConcurrentMaintenanceRounds:rounds});
  expect(permit.admission.supportedConcurrentMaintenanceRounds).toBe(rounds);
  expect(permit.admission.total.find(row=>row.source===7)?.weight).toBe(21+15*rounds);
  permit.complete();
 }
 for (const invalid of [-1,0.5,3,Infinity,NaN]) expect(()=>publicationVectorAdmission(vector,endpoints,3,invalid as SupportedConcurrentMaintenanceRounds)).toThrow('Unsupported');
 expect(publicationVectorAdmission(vector,endpoints,3,true)).toEqual(publicationVectorAdmission(vector,endpoints,3,1));
 const scheduler=new IntegratedDiscoveryScheduler(3,8,()=>[],undefined,true,true);
 expect(()=>scheduler.schedulePublicationVector(vector,endpoints,{concurrentMaintenanceScan:true,supportedConcurrentMaintenanceRounds:2})).toThrow('Conflicting');
});

it('admits exact60 with two rounds but rejects a frozen over60 draw with typed numeric evidence and no reservation or reroll', async () => {
 const exact=[...vector.slice(0,5),{endpoint:endpoints[5],units:30},{endpoint:endpoints[6],units:15}];
 const scheduler=new IntegratedDiscoveryScheduler(3,8,()=>[],undefined,true,true);
 const permit=await scheduler.schedulePublicationVector(exact,endpoints,{supportedConcurrentMaintenanceRounds:2});
 expect(permit.admission.total.map(row=>row.weight)).toEqual([10,10,10,10,10,60,45,30]);permit.complete();
 const over=[...vector.slice(0,5),{endpoint:endpoints[5],units:33},{endpoint:endpoints[6],units:12}];
 const frozen=JSON.stringify(over);
 try {scheduler.schedulePublicationVector(over,endpoints,{supportedConcurrentMaintenanceRounds:2});throw new Error('Expected unschedulable');}
 catch(error) {
  expect(error).toBeInstanceOf(UnschedulablePublicationOfferError);
  const refusal=error as UnschedulablePublicationOfferError;
  expect(refusal.code).toBe('publication_background_capacity_exceeded');
  expect(refusal.sources).toEqual([{source:5,requiredUnits:63,limit:60}]);
  expect(refusal.supportedConcurrentMaintenanceRounds).toBe(2);
 }
 expect(JSON.stringify(over)).toBe(frozen);expect(scheduler.snapshot()).toEqual([]);
});

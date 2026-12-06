/** Queue occupancy controls only: no network or new protected authorization. */
import assert from 'node:assert/strict';
import { test } from './dec026-fixture-test.js';
import { createPrivateEntryMix } from '../packages/relay/src/private-entry-mix.js';
async function saturate(count:number){
 const mix=createPrivateEntryMix(),abort=new AbortController();let started=0,ready!:()=>void;const allStarted=new Promise<void>(r=>{ready=r;});
 const jobs=Array.from({length:count},()=>{const p=mix.schedule({bytes:8192,expiresAt:Date.now()+10000,signal:abort.signal},signal=>new Promise<void>((_,reject)=>{started++;if(started===count)ready();signal.addEventListener('abort',()=>reject(new Error('held cancelled')),{once:true});}));void p.catch(()=>{});return p;});
 await allStarted;return{mix,abort,jobs,close:async()=>{abort.abort();mix.cancelAll();await Promise.allSettled(jobs);}};
}
test('eight early holds plus eight other live forwards can exhaust the stock sixteen slots',async()=>{
 const f=await saturate(16);let ran=false;try{
 await assert.rejects(f.mix.schedule({bytes:8192,expiresAt:Date.now()+10000,signal:new AbortController().signal},async()=>{ran=true;}),/queue wait expired/);assert(!ran);
 }finally{await f.close();}
});
test('eight early holds alone leave stock capacity for a releasing ACK operation',async()=>{
 const f=await saturate(8);let ran=false;try{await f.mix.schedule({bytes:8192,expiresAt:Date.now()+10000,signal:new AbortController().signal},async()=>{ran=true;});assert(ran);}finally{await f.close();}
});

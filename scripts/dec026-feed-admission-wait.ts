/** Wait for actual capacity change; never pass infinity to Node's timer API. */
import assert from 'node:assert/strict';
export async function waitForFeedCapacity(active:Iterable<Promise<void>>,waitMs:number):Promise<void>{
 const jobs=[...active];
 if(!Number.isFinite(waitMs)){
  assert(jobs.length>0,'no finite source expiry and no active reservation to release');
  await Promise.race(jobs);return;
 }
 assert(waitMs>=0);
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{await Promise.race([...jobs,new Promise<void>(resolve=>{timer=setTimeout(resolve,waitMs);})]);}
 finally{if(timer)clearTimeout(timer);}
}

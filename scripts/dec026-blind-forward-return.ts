/** Isolated transport-state model. No application type/identity, socket or product hook. */
import { createPrivateEntryMix } from '../packages/relay/src/private-entry-mix.js';
export const MiB=1024*1024;
export type Response = {bytes:number};
export type Transport = {sent:Promise<void>;response:Promise<Response>};
export function createBlindForwardReturn(options:{replyClassBytes?:number;maxLive?:number;capacity?:number;maxBytes?:number;now?:()=>number}={}) {
 const now=options.now??Date.now;
 const replyClassBytes=options.replyClassBytes??128*1024,maxLive=options.maxLive??48,capacity=options.capacity??64,maxBytes=options.maxBytes??8*MiB;
 for(const [v,max] of [[replyClassBytes,MiB],[maxLive,64],[capacity,64],[maxBytes,8*MiB]])if(!Number.isSafeInteger(v)||v<1||v>max)throw new Error('Invalid bounded fixture cap');
 const forward=createPrivateEntryMix(),returns=createPrivateEntryMix(),all=new Set<AbortController>();
 let reserved=0,live=0,parked=0,dispatching=0,returning=0;
 const peaks={total:0,reservedBytes:0,live:0,parked:0,dispatching:0,returning:0};
 function observe(){peaks.total=Math.max(peaks.total,all.size);peaks.reservedBytes=Math.max(peaks.reservedBytes,reserved);peaks.live=Math.max(peaks.live,live);peaks.parked=Math.max(peaks.parked,parked);peaks.dispatching=Math.max(peaks.dispatching,dispatching);peaks.returning=Math.max(peaks.returning,returning);}
 function interrupted<T>(p:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{const abort=()=>{signal.removeEventListener('abort',abort);reject(new Error('Transport cancelled or expired'));};if(signal.aborted){reject(new Error('Transport cancelled'));return;}signal.addEventListener('abort',abort,{once:true});p.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));});
 }
 return {
  snapshot:()=>({total:all.size,reservedBytes:reserved,live,parked,dispatching,returning,peaks:{...peaks},caps:{capacity,maxBytes,maxLive,replyClassBytes}}),
  cancelAll(){for(const c of all)c.abort();forward.cancelAll();returns.cancelAll();},
  async schedule(input:{bytes:number;expiresAt:number;signal:AbortSignal},start:(signal:AbortSignal)=>Transport,release:(response:Response,signal:AbortSignal)=>Promise<void>):Promise<void>{
   if(input.signal.aborted)throw new Error('Already cancelled');
   if(!Number.isSafeInteger(input.bytes)||input.bytes<1||input.bytes>MiB||!Number.isSafeInteger(input.expiresAt)||input.expiresAt>now()+10000)throw new Error('Invalid original bounds');
   const charge=input.bytes+replyClassBytes;
   if(all.size>=capacity||charge>maxBytes-reserved)throw new Error('Pre-dispatch reservation capacity exhausted');
   const c=new AbortController(),cancel=()=>c.abort();all.add(c);reserved+=charge;observe();input.signal.addEventListener('abort',cancel,{once:true});
   const timer=setTimeout(()=>c.abort(),Math.max(0,input.expiresAt-now()));let ownsLive=false,isParked=false;
   try {
    let response:Promise<Response>|undefined;
    await forward.schedule({...input,signal:c.signal},async signal=>{
     if(live>=maxLive)throw new Error('Live transport capacity exhausted');
     live++;ownsLive=true;dispatching++;observe();
     try {const transport=start(c.signal);response=transport.response;void response.catch(()=>{});await interrupted(transport.sent,signal);if(c.signal.aborted||now()>=input.expiresAt)throw new Error('Original deadline expired after forward write');parked++;isParked=true;observe();}
     finally{dispatching--;}
    });
    const received=await interrupted(response!,c.signal);if(isParked){parked--;isParked=false;}
    if(!Number.isSafeInteger(received.bytes)||received.bytes<1||received.bytes>replyClassBytes)throw new Error('Response exceeds reserved uniform class');
    await returns.schedule({bytes:received.bytes,expiresAt:input.expiresAt,signal:c.signal},async signal=>{returning++;observe();try{await interrupted(release(received,signal),signal);if(c.signal.aborted||now()>=input.expiresAt)throw new Error('Original deadline expired after return write');}finally{returning--;}});
   } finally {clearTimeout(timer);input.signal.removeEventListener('abort',cancel);c.abort();if(isParked)parked--;if(ownsLive)live--;reserved-=charge;all.delete(c);observe();}
  },
 };
}

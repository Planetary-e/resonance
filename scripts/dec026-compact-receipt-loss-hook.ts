/** Explicit diagnostic only. Same alternate-only hook and selector as da70943; never a product fallback. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export const ROOT_FALLBACK_SHA256='02a8d90c805b572b39f6311318a60cd001068afb241177d3d45fa04246875dff';
export async function installCompactReceiptLossHook(path:string){
 const digest=()=>createHash('sha256').update(readFileSync(path)).digest('hex');
 assert.equal(digest(),ROOT_FALLBACK_SHA256,'use exact da70943 authenticated alternate selector');
 const module=await import(pathToFileURL(path).href) as {FixtureReceiptFallback:new()=>{noteVerifiedWake(front:number):void;takeAfterLoss(front:number,deadline:number,signal:AbortSignal):Promise<number>}};
 const hints=new module.FixtureReceiptFallback(),senderWakes=new Set<number>();
 let interruptedFront:number|undefined,selectedFront:number|undefined,fallbackRequests=0;
 const key=Symbol.for('resonance.dec026.early-ack-evaluation');assert(!Reflect.has(globalThis,key));
 // The three callbacks below retain da70943's alternate path verbatim in behavior.
 const hook={
  async installed(event:{pair:number;front:number;closeConnection():void;closeFront():Promise<void>}){
   assert.equal(event.pair,0);if(interruptedFront===undefined){interruptedFront=event.front;event.closeConnection();}
  },
  onVerifiedSenderWake(event:{pair:number;front:number}){assert.equal(event.pair,0);senderWakes.add(event.front);hints.noteVerifiedWake(event.front);},
  async afterPrimaryReadFailure(event:{pair:number;front:number;originalMonotonicDeadlineMs:number}){
   assert.equal(event.pair,0);assert.equal(event.front,interruptedFront,'only deliberately interrupted read may fail over');assert.equal(++fallbackRequests,1);
   selectedFront=await hints.takeAfterLoss(event.front,event.originalMonotonicDeadlineMs,new AbortController().signal);
   assert(senderWakes.has(selectedFront)&&selectedFront!==interruptedFront);return selectedFront;
  },
 };
 Reflect.set(globalThis,key,hook);
 return{
  snapshot(driver:any){
   assert.equal(digest(),ROOT_FALLBACK_SHA256,'selector changed during diagnostic');
   const calls=(driver?.rpcRows??[]).filter((r:any)=>r.method.startsWith('sender-ack-fetch'));
   const accepted=(action:string)=>(driver?.admissions??[]).reduce((n:number,r:any)=>n+(r[action+':accepted']??0),0);
   const offer=driver?.offers?.[0],resources=driver?.earlyAck?.resources;
   const checks={firstPendingReadInterrupted:Number.isInteger(interruptedFront),recoveryRequestedOnce:fallbackRequests===1,
    originalPaidDeposits:accepted('mailbox-deposit')===5,allFiveOriginalACKs:driver?.postCommitCounts?.[0]?.relayAcks===5,
    firstPaidReadFailed:calls.length===2&&!calls[0].ok,
    exactAuthenticatedDifferentAlternate:selectedFront!==undefined&&senderWakes.has(selectedFront)&&selectedFront!==interruptedFront&&calls.length===2&&calls[1].front===selectedFront&&calls[1].ok&&calls[1].status==='acknowledged',
    bothFreshPaidReadsCharged:accepted('mailbox-fetch')===7,
    originalAdmissionDeadline:!!offer&&calls.every((r:any)=>r.startedMs>=offer.admittedMs&&r.startedMs-offer.admittedMs<10000&&(!r.ok||r.finishedMs-offer.admittedMs<10000)),
    completed:driver?.failure===null&&offer?.ok===true&&driver?.postCommitCounts?.[0]?.activeMs<10000,
    exactSenderProofReopened:driver?.reopened?.length===1&&driver.reopened[0].exactSenderAck&&driver.reopened[0].inboxRows===1&&driver.reopened[0].pendingAcks===0,
    releasedWaitResources:resources?.pending===0&&resources?.permits===0&&resources?.observerErrors===0};
   return{mode:'alternate',rootIntegrationCommit:'da70943',fallbackSourceSha256:ROOT_FALLBACK_SHA256,interruptedFront:interruptedFront??null,selectedFront:selectedFront??null,verifiedWakeFronts:[...senderWakes],fallbackRequests,checks};
  },
  restore(){assert.equal(Reflect.get(globalThis,key),hook);Reflect.deleteProperty(globalThis,key);},
 };
}

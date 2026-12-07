/** Same-signer DGB1 cut, actual 1 Hz records and receiver-only verification. */
import assert from 'node:assert/strict';
import {createPrivateKey,createPublicKey,randomBytes} from 'node:crypto';
import {closeSync,fsyncSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {didToPublicKey} from '../packages/core/src/index.js';
import {fixtureOriginBatches} from './dec026-feed-origin-batch.js';
import {encodeBridge,openBridge} from './dec026-source-bridge-header.js';
import {decodeSummaryPage,summaryDigest as hash} from './dec026-recovery-summary.js';
import {openSource,type SourceInput} from './dec026-two-origin-source-state.js';
const bytes=(s:string)=>Buffer.from(s,'base64');
const fold=(a:Buffer,b:Buffer)=>hash(Buffer.concat([a,hash(b)]));
function codec(front:number,signer:string,epoch:Buffer,secret?:string){
  const pk=Buffer.from(didToPublicKey(signer));
  const publicKey=createPublicKey({type:'spki',format:'der',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),pk])});
  const privateKey=secret?createPrivateKey({type:'pkcs8',format:'der',key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),bytes(secret).subarray(0,32)])}):undefined;
  const keys=Array.from({length:5},(_,i)=>i===front?{publicKey,privateKey}:undefined);
  return fixtureOriginBatches(2,{epoch,keys});
}
type Cut={cut:string;cursor:string};
export type LiveEvidence=Cut&{records:string[];head:string;next:string;wall:number[];reopenedAt:number};
const pathOf=(input:SourceInput)=>join(input.directory,'private-live-cut');
export async function awaitSlot(time:number){
  const remaining=time-Date.now();if(remaining>0)await delay(remaining);
  const actual=Date.now();assert(actual>=time&&actual-time<250,'missed scheduled source slot; never backfill');return actual;
}
export function persistOriginalCut(input:SourceInput,page:Buffer){
  const now=Date.now();assert(now>=input.cutoff&&now-input.cutoff<250,'original cut collected while current');
  const source=openSource(input,now);source.assertCut();
  const p=decodeSummaryPage(page,source.identity.did);assert(p.complete&&p.to===input.cutoff);
  const liveEpoch=randomBytes(8),writer=codec(input.front,source.identity.did,liveEpoch,input.signerSecret);
  const cursor=writer.encode(input.front,1,randomBytes(128)),d=hash(cursor);
  const cut=encodeBridge({kind:'cut',front:input.front,ready:true,at:p.to,tick:1,coarseSequence:p.sequence,liveEpoch,coarseDigest:hash(page),reference:d,chain:d},source.identity,p.epoch);
  const raw={cut:cut.toString('base64'),cursor:cursor.toString('base64')};
  const fd=openSync(pathOf(input),'wx',0o600);try{writeFileSync(fd,JSON.stringify(raw));fsyncSync(fd);}finally{closeSync(fd);}
  const dir=openSync(input.directory,'r');try{fsyncSync(dir);}finally{closeSync(dir);}
}
export async function resumedLive(input:SourceInput):Promise<LiveEvidence>{
  const reopenedAt=Date.now();assert(reopenedAt<input.cutoff+1000,'original source did not return before the first successor');
  const original=JSON.parse(readFileSync(pathOf(input),'utf8')) as Cut;
  const page=readFileSync(join(input.directory,'publisher','page-00000001.bin'));
  const source=openSource(input,reopenedAt);source.assertCut();
  const p=decodeSummaryPage(page,source.identity.did),cut=openBridge(bytes(original.cut),input.front,'cut',1,p.epoch,source.identity);
  const cursor=bytes(original.cursor),writer=codec(input.front,source.identity.did,cut.liveEpoch,input.signerSecret);
  writer.decode(input.front,1,cursor);assert(cut.reference.equals(hash(cursor))&&cut.coarseDigest.equals(hash(page))&&cut.at===p.to);
  let chain=cut.chain;const records:string[]=[],wall:number[]=[];
  async function next(sequence:number){
    const t=await awaitSlot(p.to+(sequence-1)*1000);
    // Single writer quiescence. Any post-cut durable mutation needs a proper event join; fail this arm if it occurs.
    openSource(input,t).assertCut();wall.push(t);
    return writer.encode(input.front,sequence,randomBytes(128));
  }
  for(const sequence of [2,3]){const r=await next(sequence);records.push(r.toString('base64'));chain=fold(chain,r);}
  const head=encodeBridge({kind:'head',front:input.front,ready:true,at:p.to+2000,tick:3,coarseSequence:1,liveEpoch:cut.liveEpoch,coarseDigest:hash(page),
    reference:hash(bytes(original.cut)),chain},source.identity,p.epoch);
  const suffix=await next(4);
  return {...original,records,head:head.toString('base64'),next:suffix.toString('base64'),wall,reopenedAt};
}
export function verifyCurrentSeam(front:number,signer:string,page:Buffer,e:LiveEvidence,now:number){
  const p=decodeSummaryPage(page,signer),authority={publicKey:didToPublicKey(signer)};
  const cut=openBridge(bytes(e.cut),front,'cut',p.sequence,p.epoch,authority),head=openBridge(bytes(e.head),front,'head',p.sequence,p.epoch,authority);
  assert(p.complete&&p.issuedAt<=now&&now<p.expiresAt&&cut.at===p.to&&cut.ready&&head.ready);
  assert(cut.coarseDigest.equals(hash(page))&&head.coarseDigest.equals(cut.coarseDigest)&&head.reference.equals(hash(bytes(e.cut))));
  const c=codec(front,signer,cut.liveEpoch);c.decode(front,cut.tick,bytes(e.cursor));assert(cut.liveEpoch.equals(head.liveEpoch)&&cut.reference.equals(hash(bytes(e.cursor)))&&cut.chain.equals(cut.reference));
  assert(head.tick-cut.tick===e.records.length&&e.records.length<=720,'missing or extra signed tick');
  assert(head.at===p.to+e.records.length*1000&&now>=head.at+1000&&now<head.at+2000,'stale or future head');
  let chain=cut.chain;for(const [i,s] of e.records.entries()){const row=bytes(s);c.decode(front,cut.tick+i+1,row);chain=fold(chain,row);}
  assert(chain.equals(head.chain));c.decode(front,head.tick+1,bytes(e.next));
  return {headTick:head.tick,headAt:head.at,bufferedSuccessor:head.tick+1,checkedAt:now};
}

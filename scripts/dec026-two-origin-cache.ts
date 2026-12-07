/** Durable custody of a pinned source's public DRS1 pages. A receipt proves custody of bytes only. */
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {didToPublicKey,sign,verify,type Identity} from '../packages/core/src/index.js';
import {openEncryptedLocalState} from '../packages/core/src/local-encrypted-state.js';
import {decodeSummaryPage,summaryDigest,SUMMARY_PAGE_BYTES,SUMMARY_RETAINED_PAGES} from './dec026-recovery-summary.js';

export type CacheOriginPin={front:number;signer:string;epoch:Buffer;initialFrom?:number};
type Options={directory:string;identity:Identity;storageKey:Buffer;origins:CacheOriginPin[];mode:'create-new'|'open-existing'};
type State={cache:string;signer:string;epoch:string;base:number;baseDigest:string;baseTo:number|null;pages:string[]};
export const CACHE_RECEIPT_BYTES=112;
function receiptBody(front:number,sequence:number,page:Buffer){
  assert(Number.isSafeInteger(front)&&front>=0&&front<5&&Number.isSafeInteger(sequence)&&sequence>0);
  const bytes=Buffer.alloc(48);bytes.write('DCR1');bytes[4]=1;bytes[5]=front;bytes.writeBigUInt64BE(BigInt(sequence),8);summaryDigest(page).copy(bytes,16);return bytes;
}
export function verifyCacheReceipt(receipt:Buffer,pinnedCacheDid:string,front:number,page:Buffer,pinnedOriginDid:string){
  assert.notEqual(pinnedCacheDid,pinnedOriginDid,'independent cache signer');
  const source=decodeSummaryPage(page,pinnedOriginDid),body=receiptBody(front,source.sequence,page);
  assert(receipt.length===CACHE_RECEIPT_BYTES&&receipt.subarray(0,48).equals(body)&&verify(body,receipt.subarray(48),didToPublicKey(pinnedCacheDid)),'receipt for exact source, ordinal and authenticated bytes');
}
export function openTwoOriginCache(o:Options){
  assert(o.origins.length>0&&o.origins.length<=5);
  assert(new Set(o.origins.map(p=>p.front)).size===o.origins.length&&new Set(o.origins.map(p=>p.signer)).size===o.origins.length);
  const pins=new Map(o.origins.map(p=>{
    assert(Number.isInteger(p.front)&&p.front>=0&&p.front<5&&p.signer!==o.identity.did&&p.epoch.length===16);
    return [p.front,{...p,epoch:Buffer.from(p.epoch)}] as const;
  }));
  let closed=false;
  function open(front:number,mode:'create-new'|'open-existing'){
    assert(!closed);const pin=pins.get(front);assert(pin,'unknown source');
    const initial:State={cache:o.identity.did,signer:pin.signer,epoch:pin.epoch.toString('hex'),base:0,baseDigest:Buffer.alloc(32).toString('hex'),baseTo:pin.initialFrom??null,pages:[]};
    return openEncryptedLocalState<State>({path:join(o.directory,'origin-'+front,'pages'),key:o.storageKey,domain:'fixture:drs1-cache:'+front,maxBytes:131072,mode,initial,
      validate:(v:unknown):v is State=>{const s=v as State;return !!s&&s.cache===initial.cache&&s.signer===initial.signer&&s.epoch===initial.epoch&&Number.isSafeInteger(s.base)&&s.base>=0
        &&/^[0-9a-f]{64}$/.test(s.baseDigest)&&(s.baseTo===null||Number.isSafeInteger(s.baseTo))&&Array.isArray(s.pages)&&s.pages.length<=SUMMARY_RETAINED_PAGES
        &&s.pages.every(p=>typeof p==='string'&&p.length===Math.ceil(SUMMARY_PAGE_BYTES/3)*4);}});
  }
  for(const pin of pins.values())open(pin.front,o.mode).close();
  function range(front:number,after:number,through:number,now:number){
    const snapshot=open(front,'open-existing');try{
      const s=snapshot.read();assert(Number.isSafeInteger(now)&&Number.isSafeInteger(after)&&Number.isSafeInteger(through)&&after>=s.base&&through>after&&through<=s.base+s.pages.length,'gap in pinned source history');
      let digest=Buffer.from(s.baseDigest,'hex'),to=s.baseTo;const result:Buffer[]=[];
      for(let seq=s.base+1;seq<=through;seq++){
        const raw=Buffer.from(s.pages[seq-s.base-1],'base64'),p=decodeSummaryPage(raw,s.signer);
        assert.equal(p.sequence,seq);assert(p.epoch.toString('hex')===s.epoch&&p.previousDigest.equals(digest)&&(to===null||p.from===to),'invalid continuous source range');
        if(seq>after){assert(p.issuedAt<=now&&now<p.expiresAt,'record outside retention');result.push(raw);}
        digest=summaryDigest(raw);to=p.to;
      }
      return result;
    }finally{snapshot.close();}
  }
  return {range,close(){closed=true;},put(front:number,raw:Buffer,now:number,fault?:'before-durable'|'after-durable'){
    const pin=pins.get(front);assert(pin);const page=decodeSummaryPage(raw,pin.signer);
    assert(Number.isSafeInteger(now)&&page.epoch.equals(pin.epoch)&&page.issuedAt<=now&&now<page.expiresAt,'unacceptable pinned epoch or validity');
    const snapshot=open(front,'open-existing');try{
      const s=snapshot.read(),head=s.base+s.pages.length,bytes=raw.toString('base64');
      assert(page.sequence>s.base&&page.sequence<=head+1,'unavailable or skipped source prefix');
      if(page.sequence<=head)assert.equal(s.pages[page.sequence-s.base-1],bytes,'source fork at retained ordinal');
      else{
        const last=s.pages.at(-1),prior=last?decodeSummaryPage(Buffer.from(last,'base64'),pin.signer):undefined;
        const previous=prior?summaryDigest(prior.bytes):Buffer.from(s.baseDigest,'hex'),from=prior?.to??s.baseTo;
        assert(page.previousDigest.equals(previous)&&(from===null||page.from===from),'noncontiguous source page');
        if(fault==='before-durable')throw Error('fault before durable cache write');
        const next={...s,pages:[...s.pages,bytes]};
        if(next.pages.length>SUMMARY_RETAINED_PAGES){
          const evicted=decodeSummaryPage(Buffer.from(next.pages.shift()!,'base64'),pin.signer);
          next.base=evicted.sequence;next.baseDigest=summaryDigest(evicted.bytes).toString('hex');next.baseTo=evicted.to;
        }
        snapshot.write(next);
      }
    }finally{snapshot.close();}
    if(fault==='after-durable')throw Error('fault after durable cache write before receipt');
    assert(range(front,page.sequence-1,page.sequence,now)[0].equals(raw),'exact record after durable reopen');
    const body=receiptBody(front,page.sequence,raw);return Buffer.concat([body,Buffer.from(sign(body,o.identity.secretKey))]);
  }};
}

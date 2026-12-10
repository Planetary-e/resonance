/** Evaluation-only signed 4-slot origin format and local paid-reconciliation hints. */
import assert from 'node:assert/strict';
import {createPrivateKey,createPublicKey,sign,verify,type KeyObject} from 'node:crypto';
import type {Identity} from '../packages/core/src/index.js';
import {fixtureOriginBatches} from './dec026-feed-origin-batch.js';
export type SelectorBytes=20|32;
export const SLOTS=4;
export function selectorCodec(bytes:SelectorBytes,identities:Identity[],epoch:Buffer){
  assert(identities.length===5&&epoch.length===8);
  const keys=identities.map(identity=>{
    const privateKey=createPrivateKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',
      d:Buffer.from(identity.secretKey).subarray(0,32).toString('base64url'),x:Buffer.from(identity.publicKey).toString('base64url')}});
    return {privateKey,publicKey:createPublicKey(privateKey)};
  });
  const bodyBytes=SLOTS*bytes;
  function header(front:number,tick:number){
    assert(Number.isInteger(front)&&front>=0&&front<5&&Number.isInteger(tick)&&tick>0&&tick<=0xffffffff);
    const h=Buffer.alloc(16);epoch.copy(h);h.writeUInt32BE(tick,8);h[12]=front;h[13]=4;h[14]=2;h[15]=20;return h;
  }
  function signed(body:Buffer,key:KeyObject){return Buffer.concat([body,sign(null,body,key)]);}
  const codec=bytes===32?fixtureOriginBatches(2,{keys,epoch}):{
    recordSize:16+bodyBytes+64,
    encode(front:number,tick:number,payload:Buffer){
      assert.equal(payload.length,bodyBytes);return signed(Buffer.concat([header(front,tick),payload]),keys[front].privateKey);
    },
    decode(front:number,tick:number,raw:Buffer){
      assert.equal(raw.length,16+bodyBytes+64);assert(raw.subarray(0,16).equals(header(front,tick)),'wrong original origin/epoch/sequence/format');
      assert(verify(null,raw.subarray(0,-64),keys[front].publicKey,raw.subarray(-64)),'invalid original Ed25519 signature');
      return raw.subarray(16,-64);
    },
  };
  return {codec,signForNegative:(front:number,body:Buffer)=>signed(body,keys[front].privateKey)};
}

type Candidate={scope:string;ordinal:number;current:()=>boolean};
export class LocalSelectorIndex {
  private entries=new Map<string,Candidate[]>();
  private pending=new Set<string>();
  constructor(readonly bytes:SelectorBytes){}
  register(front:number,full:Buffer,scope:string,ordinal:number,current:()=>boolean){
    assert(full.length===32&&Number.isSafeInteger(ordinal)&&ordinal>0);
    const prefix=full.subarray(0,this.bytes);
    if(prefix.every(b=>b===0))return 'needs-paid-reconciliation';
    const id=front+'/'+prefix.toString('hex'),existing=this.entries.get(id)??[];
    assert(!existing.some(c=>c.scope===scope&&c.ordinal===ordinal));
    this.entries.set(id,[...existing,{scope,ordinal,current}]);
    return 'registered';
  }
  inspect(front:number,selector:Buffer,present:boolean){
    assert.equal(selector.length,this.bytes);
    if(!present)return {kind:'unknown-origin',work:[] as string[]};
    if(selector.every(b=>b===0))return {kind:'no-hint',work:[] as string[]};
    const candidates=(this.entries.get(front+'/'+selector.toString('hex'))??[]).filter(s=>s.current());
    if(!candidates.length)return {kind:'no-hint',work:[] as string[]};
    if(candidates.length>1)return {kind:'ambiguous-needs-reconciliation',work:candidates.map(c=>c.scope)};
    const target=candidates[0],key=front+'/'+target.scope+'/'+target.ordinal;
    if(this.pending.has(key))return {kind:'already-pending',work:[target.scope]};
    this.pending.add(key);return {kind:'needs-paid-reconciliation',work:[target.scope]};
  }
}

/** Fixed-cadence cache custody on one existing feed edge per origin. Diagnostic only. */
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, fstatSync, mkdirSync, openSync, readSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { Identity } from '../packages/core/src/index.js';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';

const MAX_TICKS = 24576;
const digest = (raw:Buffer) => createHash('sha256').update(raw).digest();
type SignedCodec=ReturnType<typeof fixtureOriginBatches>;
export function openLiveCustody(directory:string, identities:Identity[], signedCodec?:SignedCodec) {
  assert.equal(identities.length,5);
  function defaultCodec(){
    const keys=identities.map(id=>{
      const privateKey=createPrivateKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',
        d:Buffer.from(id.secretKey).subarray(0,32).toString('base64url'),x:Buffer.from(id.publicKey).toString('base64url')}});
      return {privateKey,publicKey:createPublicKey(privateKey)};
    });
    return fixtureOriginBatches(2,{keys,epoch:randomBytes(8)});
  }
  const codec=signedCodec??defaultCodec();
  const replicas=Array.from({length:3},()=>generateKeyPairSync('ed25519'));
  const verified=Array<number>(5).fill(0);
  const lastSigned=Array.from({length:5},()=>Buffer.alloc(0) as Buffer);
  const flushMs:number[]=[];
  const bindings=new Map<string,{front:number;token:Buffer;ready:()=>void;since:number}>();
  const waits:number[]=[];
  let signatures=0,duplicateProofs=0;
  mkdirSync(directory,{recursive:true});
  const path=(front:number)=>join(directory,'origin-'+front+'.feed');
  for(let front=0;front<5;front++) {
    assert(!existsSync(path(front)));
    closeSync(openSync(path(front),'wx',0o600));
  }
  const dir=openSync(directory,'r');try{fsyncSync(dir);}finally{closeSync(dir);}
  function read(front:number,tick:number) {
    assert(Number.isInteger(tick) && tick>0 && tick<=MAX_TICKS);
    const file=openSync(path(front),'r'),record=Buffer.alloc(codec.recordSize);
    try {
      assert.equal(readSync(file,record,0,record.length,(tick-1)*record.length),record.length,'missing signed cache record');
    } finally {closeSync(file);}
    codec.decode(front,tick,record);
    return record;
  }
  function message(front:number,record:Buffer) {
    return Buffer.concat([Buffer.from('fixture:durably-cached-live-tick:v1\0'),Buffer.from(identities[front].publicKey),digest(record)]);
  }
  function check(front:number,record:Buffer,signature:Buffer) {
    return signature.length===64 && verify(null,message(front,record),replicas[front%3].publicKey,signature);
  }
  function persist(front:number,tick:number,record:Buffer,allowGaps=false) {
    const start=performance.now();
    codec.decode(front,tick,record);
    assert(tick>0 && tick<=MAX_TICKS);
    const file=openSync(path(front),'r+');
    try {
      const length=fstatSync(file).size;
      assert(length%record.length===0,'partial cached record');
      const offset=(tick-1)*record.length;
      const prior=Buffer.alloc(record.length);
      const empty=allowGaps && (offset>=length || (readSync(file,prior,0,prior.length,offset)===prior.length && prior.every(b=>b===0)));
      if(length===offset || empty){
        assert.equal(writeSync(file,record,0,record.length,offset),record.length);fsyncSync(file);
      }else assert(length>=tick*record.length,'noncontiguous cache record');
    } finally {closeSync(file);}
    assert(read(front,tick).equals(record),'cache must reopen exact record');
    flushMs.push(performance.now()-start);
    return sign(null,message(front,record),replicas[front%3].privateKey);
  }
  function acknowledged(front:number,tick:number,record:Buffer,signature:Buffer,allowGaps=false) {
    assert(check(front,record,signature),'wrong custody receipt');
    if(tick===verified[front]) {assert(lastSigned[front].equals(signature));duplicateProofs++;return;}
    assert(allowGaps ? tick>verified[front] : tick===verified[front]+1,'missing custody receipt');
    const slots=codec.decode(front,tick,record);
    verified[front]=tick;lastSigned[front]=Buffer.from(signature);signatures++;
    for(const [id,b] of bindings) {
      if(b.front!==front)continue;
      for(let pos=0;pos<slots.length;pos+=32)if(slots.subarray(pos,pos+32).equals(b.token)) {
        bindings.delete(id);waits.push(performance.now()-b.since);b.ready();break;
      }
    }
  }
  return {codec,persist,acknowledged,read,check,
    waitFor(front:number,token:Buffer,signal:AbortSignal) {
      assert(!signedCodec,'injected encoding requires its own exact private binding');
      const id=front+'/'+token.toString('hex');
      assert(!bindings.has(id) && token.length===32);
      return new Promise<void>((resolve,reject)=>{
        const abort=()=>{bindings.delete(id);reject(Error('custody incomplete at original deadline'));};
        if(signal.aborted){abort();return;}
        signal.addEventListener('abort',abort,{once:true});
        bindings.set(id,{front,token:Buffer.from(token),since:performance.now(),
          ready:()=>{signal.removeEventListener('abort',abort);resolve();}});
      });
    },
    controls() {
      const tick=verified[0], row=read(0,tick), prior=lastSigned[0];
      assert(check(0,row,prior) && !check(1,row,prior));
      const wrong=Buffer.from(row);wrong[20]^=1;assert(!check(0,wrong,prior));
      assert(!check(0,read(0,tick-1),prior));
      const conflictingPayload=randomBytes(codec.recordSize-16-64);
      assert.throws(()=>persist(0,tick,codec.encode(0,tick,conflictingPayload)),/exact record/);
      assert(persist(0,tick,row).equals(prior));acknowledged(0,tick,row,prior);
      assert.throws(()=>read(1,verified[1]+1),/missing signed cache record/);
      return {exactReplayIdempotent:true,otherOriginRejected:true,previousTickRejected:true,
        changedRecordRejected:true,unobservedNextTickUnknown:true};
    },
    stats:()=>({verified,signatures,duplicateProofs,unconfirmed:bindings.size,
      depositCommitToCustodyMs:waits,fsyncAndReopenMs:flushMs,retentionTicks:MAX_TICKS,
      recordBytes:codec.recordSize,receiptBytes:64,selectedCustodians:[0,1,2,0,1]})};
}
export type LiveCustody = ReturnType<typeof openLiveCustody>;

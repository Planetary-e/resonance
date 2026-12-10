/** Standalone five-origin experiment. Source bindings are private; only signed rows and receipts cross WSS. */
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, existsSync, fsyncSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket, { WebSocketServer } from 'ws';
import { assertClosedStream, closedStreamProxy } from './dec026-closed-stream-proxy.js';

const dir = mkdtempSync(join(tmpdir(), 'selector-custody-'));
const tls = 'packages/relay/src/__tests__/fixtures/tls/';
const zero = Buffer.alloc(32);
const hash = (v: Buffer | string) => createHash('sha256').update(v).digest();
const keys = () => generateKeyPairSync('ed25519');
const sources = Array.from({length:5}, keys);
const caches = Array.from({length:3}, keys);
const epoch = randomBytes(8);
const id = (k: ReturnType<typeof keys>) => hash(k.publicKey.export({format:'der', type:'spki'}));
const be = (n: number) => {const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const stem = (role: string, f: number, seq: number) => join(dir,role+'-'+f,String(seq));
const read = (path: string) => existsSync(path) ? readFileSync(path) : undefined;
for(const role of ['cache','pairs','origin','private'])for(let f=0;f<5;f++)mkdirSync(dirname(stem(role,f,1)));

function retain(path: string, value: Buffer) {
  const prior=read(path);
  if(prior) {assert(prior.equals(value),'immutable record conflict');return;}
  const fd=openSync(path,'wx',0o600);
  try{writeFileSync(fd,value);fsyncSync(fd);}finally{closeSync(fd);}
  const parent=openSync(dirname(path),'r');
  try{fsyncSync(parent);}finally{closeSync(parent);}
  assert(readFileSync(path).equals(value));
}
function makeRow(f:number,n:number,hints:Buffer) {
  assert.equal(hints.length,80);
  const body=Buffer.concat([epoch,be(n),Buffer.from([f,4,20,1]),hints]);
  return Buffer.concat([body,sign(null,body,sources[f].privateKey)]);
}
function inspect(f:number,n:number,raw:Buffer) {
  assert(raw.length===160 && raw.subarray(0,8).equals(epoch) && raw.readUInt32BE(8)===n);
  assert(raw.subarray(12,16).equals(Buffer.from([f,4,20,1])));
  assert(verify(null,raw.subarray(0,-64),sources[f].publicKey,raw.subarray(-64)));
}
function cacheReceive(f:number,raw:Buffer) {
  const n=raw.readUInt32BE(8);inspect(f,n,raw);
  const path=stem('cache',f,n);
  if(read(stem('pairs',f,n%2?n:n-1)))assert(read(path)?.equals(raw),'late row at sealed pair');
  retain(path,raw);
}
function statement(f:number,first:number,mask:number,digests:Buffer[],paired:boolean) {
  assert(mask>=0 && mask<=(paired?3:1) && digests.length===(paired?2:1));
  assert(digests.every(h=>h.length===32));
  return Buffer.concat([Buffer.from(paired?'DCR-pair-1':'DCR-single-1'),id(sources[f]),id(caches[f%3]),epoch,
    Buffer.from([f,mask]),be(first),...(paired?[be(first+1)]:[]),...digests]);
}
function custody(f:number,first:number,paired:boolean) {
  if(paired)assert(first%2===1);
  const count=paired?2:1;
  let mask=0;
  const digests=Array.from({length:count},(_,i)=>{
    const data=read(stem('cache',f,first+i));
    if(!data)return zero;
    inspect(f,first+i,data);mask|=1<<i;return hash(data);
  });
  assert(paired || mask===1);
  const signature=sign(null,statement(f,first,mask,digests,paired),caches[f%3].privateKey);
  const result=paired?Buffer.concat([Buffer.from([mask]),signature]):signature;
  if(paired)retain(stem('pairs',f,first),result);
  return result;
}
function verifyReceipt(f:number,first:number,wire:Buffer,paired:boolean) {
  assert.equal(wire.length,paired?65:64);
  const mask=paired?wire[0]:1;
  if(paired)assert(first%2===1 && mask<=3);
  const digests=Array.from({length:paired?2:1},(_,i)=>{
    if(!(mask & (1<<i)))return zero;
    const raw=readFileSync(stem('origin',f,first+i));inspect(f,first+i,raw);return hash(raw);
  });
  assert(verify(null,statement(f,first,mask,digests,paired),caches[f%3].publicKey,wire.subarray(paired?1:0)),'wrong signed custody statement');
  return mask;
}
type Binding={f:number; seq:number; slot:number; scope:string; ordinal:number; full:string; row:string};
function bind(f:number,n:number,slot:number,scope:string,ordinal:number,full:Buffer,raw:Buffer) {
  inspect(f,n,raw);assert(slot>=0 && slot<4 && full.length===32);
  assert(raw.subarray(16+20*slot,36+20*slot).equals(full.subarray(0,20)));
  const binding:Binding={f,seq:n,slot,scope,ordinal,full:full.toString('hex'),row:hash(raw).toString('hex')};
  retain(stem('private',f,4*n+slot),Buffer.from(JSON.stringify(binding)));
  return binding;
}
function proves(b:Binding,first:number,wire:Buffer,now:number,deadline:number) {
  const mask=verifyReceipt(b.f,first,wire,true);
  const pos=b.seq-first;
  assert(now<deadline && (pos===0 || pos===1) && (mask&(1<<pos)),'missing or expired obligation');
  assert.deepEqual(JSON.parse(readFileSync(stem('private',b.f,4*b.seq+b.slot),'utf8')),b,'full source binding required');
  assert.equal(hash(readFileSync(stem('origin',b.f,b.seq))).toString('hex'),b.row);
  return true;
}

const https=createServer({key:readFileSync(tls+'localhost.key'),cert:readFileSync(tls+'localhost.crt')});
const wss=new WebSocketServer({server:https,perMessageDeflate:false});
type Link={front:number;cache:WebSocket;origin:WebSocket;proxy:Awaited<ReturnType<typeof closedStreamProxy>>};
const links:Link[]=[];
const checks:string[]=[];
const reports:Record<string,unknown>[]=[];
let receipt:Buffer|undefined, earned:Binding|undefined;
const originals=new Map<number,Buffer>();
let originalOffered=0;
const signedHints=Array.from({length:5},()=>randomBytes(32));
const fullHint=createHmac('sha256',signedHints[0]).update('prepaid-test-scope:ordinal-1').digest();
let phase='setup',error:string|null=null;
const result:Record<string,unknown>={qualified:false};
const counter=()=>links.reduce((a,l)=>({reverse:a.reverse+l.proxy.clientToServerBytes(),total:a.total+l.proxy.transferred()}),{reverse:0,total:0});
function check(name:string,value:boolean) {assert(value,name);checks.push(name);}
async function transferTick(n:number,paired:boolean,faults=false) {
  await Promise.all(links.map(async l=>{
    const f=l.front;
    const hints=randomBytes(80);
    if(f===0 && (n===9 || n===11))fullHint.copy(hints,0,0,20);
    const raw=makeRow(f,n,hints);
    retain(stem('origin',f,n),raw);
    if(f===0 && n===9){originalOffered=performance.now();earned=bind(f,n,0,'prepaid-test-scope',1,fullHint,raw);}
    if(f===0)originals.set(n,raw);
    const missing=faults && ((f===1 && n%2===1)||(f===2 && n%2===0)||f===3);
    if(!missing) {
      const incoming=once(l.cache,'message',{signal:AbortSignal.timeout(2000)});
      l.origin.send(raw);
      const [fromOrigin]=await incoming;cacheReceive(f,Buffer.from(fromOrigin));
    }
    if(!paired || n%2===0) {
      const first=paired?n-1:n;
      const back=custody(f,first,paired);
      const incoming=once(l.origin,'message',{signal:AbortSignal.timeout(2000)});
      l.cache.send(back);
      const [fromCache]=await incoming;
      const wire=Buffer.from(fromCache);const bits=verifyReceipt(f,first,wire,paired);
      if(faults)assert.equal(bits,[3,2,1,0,3][f]);
      if(f===0 && first===9)receipt=wire;
    }
  }));
}
async function sequence(label:string,first:number,count:number,paired:boolean,faults=false) {
  phase=label;
  const start=performance.now(), before=counter(),rows=[];
  for(let i=0;i<count;i++) {
    await delay(Math.max(0,start+i*1000-performance.now()));
    const b=counter();await transferTick(first+i,paired,faults);const a=counter();
    rows.push({tick:first+i,reverseBytes:a.reverse-b.reverse,forwardBytes:a.total-b.total-a.reverse+b.reverse});
  }
  const after=counter();
  reports.push({label,rows,elapsedMs:performance.now()-start,reverseBytes:after.reverse-before.reverse,
    forwardBytes:after.total-before.total-after.reverse+before.reverse});
}
try {
  const start=once(https,'listening');https.listen(0,'127.0.0.1');await start;
  for(let f=0;f<5;f++) {
    const proxy=await closedStreamProxy((https.address() as AddressInfo).port);
    const accepted=once(wss,'connection',{signal:AbortSignal.timeout(3000)});
    const cache=new WebSocket('wss://127.0.0.1:'+proxy.port,{ca:readFileSync(tls+'test-ca.crt'),agent:false,perMessageDeflate:false});
    const [[origin]]=await Promise.all([accepted,once(cache,'open',{signal:AbortSignal.timeout(3000)})]);
    links.push({front:f,cache,origin,proxy});
  }
  result.setup=counter();
  await sequence('single-reference',1,8,false);
  await sequence('paired-healthy',9,8,true);
  await sequence('paired-controlled-gaps',17,2,true,true);
  phase='controls';
  const b=earned!,r=receipt!;
  check('exact durable signed row, full source obligation and assigned slot confirmed',proves(b,9,r,100,101));
  assert(custody(0,9,true).equals(r));cacheReceive(0,originals.get(9)!);
  check('duplicate original row and signed receipt reproduce identical bytes',true);
  const shadow={...b,full:b.full.slice(0,40)+(b.full.slice(40)==='0'.repeat(24)?'1':'0').repeat(24)};
  for(const other of [shadow,{...b,scope:'wrong'}, {...b,ordinal:2}, {...b,slot:1}, {...b,row:hash(originals.get(11)!).toString('hex')}]) {
    assert.throws(()=>proves(other,9,r,100,101));
  }
  check('same 20-byte prefix with different full obligation cannot inherit custody',true);
  check('wrong scope, ordinal, slot and signed row refused',true);
  assert.throws(()=>proves({...b,seq:11},11,custody(0,11,true),100,101));
  check('later public cover containing same prefix gives no private obligation',true);
  assert.throws(()=>bind(0,9,0,'conflict',1,Buffer.from(shadow.full,'hex'),originals.get(9)!));
  check('second source obligation cannot replace recorded emission slot',true);
  assert.throws(()=>proves(b,9,r,101,101));
  const originalDeadline=originalOffered+10000;
  await delay(Math.max(0,originalDeadline-performance.now()+20));
  const lateBefore=counter(),lateIncoming=once(links[0].origin,'message',{signal:AbortSignal.timeout(2000)});
  links[0].cache.send(r);const [lateWire]=await lateIncoming;const lateAt=performance.now();
  verifyReceipt(0,9,Buffer.from(lateWire),true);assert.throws(()=>proves(b,9,Buffer.from(lateWire),lateAt,originalDeadline));
  result.lateReceipt={originalWindowMs:10000,arrivedAtMs:lateAt-originalOffered,extraReverseBytes:counter().reverse-lateBefore.reverse,originalSuccess:false};
  check('delayed authentic duplicate across real WSS rejected after original ten-second cutoff',true);
  for(const bad of [Buffer.concat([Buffer.from([1]),r.subarray(1)]),Buffer.concat([Buffer.from([7]),r.subarray(1)])])assert.throws(()=>verifyReceipt(0,9,bad,true));
  assert.throws(()=>verifyReceipt(1,9,r,true));assert.throws(()=>verifyReceipt(0,11,r,true));
  const digests=[hash(originals.get(9)!),hash(originals.get(10)!)];
  const body=statement(0,9,3,digests,true);assert(!verify(null,body,caches[1].publicKey,r.subarray(1)));
  const changed=Buffer.from(body);changed[Buffer.byteLength('DCR-pair-1')+64]^=1;assert(!verify(null,changed,caches[0].publicKey,r.subarray(1)));
  check('wrong source, pinned cache, epoch, sequence and receipt mask rejected',true);
  const absent=readFileSync(stem('origin',1,17));
  assert.throws(()=>cacheReceive(1,absent));assert.throws(()=>proves({...b,f:1,seq:17},17,custody(1,17,true),100,101));
  check('late row cannot rewrite the pair mask or confirm a missing slot',true);
  assert.throws(()=>cacheReceive(0,makeRow(0,9,randomBytes(80))));
  check('validly signed conflicting duplicate row rejected',true);
  check('source reopen uses durable binding',proves({...b},9,r,100,101));
  const privatePath=stem('private',0,36);rmSync(privatePath);
  assert.throws(()=>proves(b,9,r,100,101));
  check('restart without original private binding remains unknown despite valid cache signature',true);
  const before=counter();const closed=Promise.all(links.map(l=>Promise.all([once(l.origin,'close'),once(l.cache,'close')])));
  links.forEach(l=>l.cache.close(1000));assert((await closed).every(ends=>ends.every(([code])=>code===1000)));
  const streams=await Promise.all(links.map(l=>l.proxy.finished()));streams.forEach(assertClosedStream);
  result.beforeClose=before;result.streams=streams;result.complete=true;
} catch(e) {error=e instanceof Error?e.message:String(e);result.complete=false;process.exitCode=1;}
finally {
  for(const l of links){l.cache.terminate();l.origin.terminate();await l.proxy.close();}
  await new Promise<void>(resolve=>wss.close(()=>resolve()));await new Promise<void>(resolve=>https.close(()=>resolve()));
  Object.assign(result,{error,lastPhase:phase,reports,checks,sourceSha256:hash(readFileSync('scripts/selector-custody-pair.ts')).toString('hex'),
    limits:['Five designated established WSS edges, one 20-byte-hint signed row per active source per tick. Other feed and client edges excluded.','Temporary disk, same host, pinned live in-memory signing keys. No process-kill, system crash, distributed issuer or competing writer control.','The issuer retains full source bindings. The cache attests row bytes and mask only. One extra tick can delay a first-position confirmation. No joined mailbox timing or retries.']});
  console.log(JSON.stringify(result,null,2));rmSync(dir,{recursive:true,force:true});
}

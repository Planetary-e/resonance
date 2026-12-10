/** Diagnostic two-slot custody. Only the authenticated source scheduler assigns obligations. */
import assert from 'node:assert/strict';
import {createHash,createPublicKey,generateKeyPairSync,sign,verify} from 'node:crypto';
import {closeSync,existsSync,fsyncSync,mkdirSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import type {Identity} from '../packages/core/src/index.js';

const hash=(raw:Buffer|string)=>createHash('sha256').update(raw).digest();
const zero=Buffer.alloc(32);
const seqBytes=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
type Codec={recordSize:number;decode:(front:number,tick:number,raw:Buffer)=>Buffer};
type Assignment={scope:string;ordinal:number;slot:number;full:string};
type Waiting={finish:(error?:Error)=>void;eligible:()=>boolean;deadline:number};
const keyOf=(front:number,a:Pick<Assignment,'scope'|'ordinal'|'full'>)=>JSON.stringify([front,a.scope,a.ordinal,a.full]);
const read=(path:string)=>existsSync(path)?readFileSync(path):undefined;
function retain(path:string,data:Buffer){
  const before=read(path);
  if(before){assert(before.equals(data),'durable record conflict');return;}
  const fd=openSync(path,'wx',0o600);
  try{writeFileSync(fd,data);fsyncSync(fd);}finally{closeSync(fd);}
  const dir=openSync(dirname(path),'r');
  try{fsyncSync(dir);}finally{closeSync(dir);}
  assert(readFileSync(path).equals(data));
}

export function openPairedFeedCustody(directory:string,identities:Identity[],codec:Codec,epoch:Buffer){
  assert(identities.length===5 && epoch.length===8 && codec.recordSize===160);
  const replicas=Array.from({length:3},()=>generateKeyPairSync('ed25519'));
  const sourceIds=identities.map(id=>hash(createPublicKey({format:'jwk',key:{kty:'OKP',crv:'Ed25519',
    x:Buffer.from(id.publicKey).toString('base64url')}}).export({format:'der',type:'spki'})));
  const cacheIds=replicas.map(k=>hash(k.publicKey.export({format:'der',type:'spki'})));
  mkdirSync(directory,{recursive:true});
  // A new receiver generation has no authority for a previous cache key or epoch.
  const path=(role:string,f:number,n:number)=>join(directory,role+'-'+f,String(n));
  for(const role of ['origin','binding','cache','seal','confirmed'])for(let f=0;f<5;f++)
    mkdirSync(dirname(path(role,f,1)),{mode:0o700});
  const waiting=new Map<string,Waiting>();
  const stages=new Map<number,Map<number,Assignment>>();
  const masks:{front:number;first:number;mask:number}[]=[];
  const credited:{front:number;round:number;slot:number;ordinal:number;scopeHash:string}[]=[];
  let tick=0,acceptedRows=0,expired=0,rejected=0,duplicates=0,closed=false;
  function verifyRow(f:number,n:number,row:Buffer){
    assert(row.length===160 && row.subarray(0,8).equals(epoch));
    const payload=codec.decode(f,n,row);
    assert.equal(payload.length,80);
    return payload;
  }
  function statement(f:number,first:number,mask:number,digests:Buffer[]){
    return Buffer.concat([Buffer.from('DCR-pair-1'),sourceIds[f],cacheIds[f%3],epoch,Buffer.from([f,mask]),
      seqBytes(first),seqBytes(first+1),...digests]);
  }
  function hashes(role:string,f:number,first:number,mask:number){
    const digests:Buffer[]=[];
    for(let i=0;i<2;i++){
      if(!(mask & (1<<i))){digests.push(zero);continue;}
      const row=read(path(role,f,first+i));
      if(!row)return;
      verifyRow(f,first+i,row);
      digests.push(hash(row));
    }
    return digests;
  }
  function assign(f:number,n:number,slot:number,scope:string,ordinal:number,full32:Buffer){
    assert(!closed && Number.isInteger(f) && f>=0 && f<5 && n===tick+1 && n<=24576);
    assert(Number.isInteger(slot) && slot>=0 && slot<4 && full32.length===32 && scope.length && Number.isSafeInteger(ordinal) && ordinal>0);
    const claims=stages.get(f)??new Map<number,Assignment>();
    const assignment={slot,scope,ordinal,full:full32.toString('hex')};
    if(claims.has(slot))assert.deepEqual(claims.get(slot),assignment,'conflicting private slot assignments');
    else claims.set(slot,assignment);
    stages.set(f,claims);
  }
  function publish(n:number,rows:(Buffer|undefined)[]){
    assert(!closed && n===tick+1 && n<=24576 && rows.length===5);
    rows.forEach((row,f)=>{
      if(!row)return;
      const payload=verifyRow(f,n,row);
      const claims=Array.from(stages.get(f)?.values()??[]);
      for(const a of claims)assert(payload.subarray(20*a.slot,20*(a.slot+1)).equals(Buffer.from(a.full,'hex').subarray(0,20)));
      retain(path('origin',f,n),row);
      if(claims.length)retain(path('binding',f,n),Buffer.from(JSON.stringify({digest:hash(row).toString('hex'),claims})));
    });
    stages.clear();tick=n;
  }
  function persist(f:number,n:number,row:Buffer){
    assert(n===tick);verifyRow(f,n,row);
    if(read(path('seal',f,n%2?n:n-1)))return;
    retain(path('cache',f,n),row);
  }
  function seal(f:number,even:number){
    assert(even===tick && even>0 && even%2===0);
    const first=even-1;
    const mask=(existsSync(path('cache',f,first))?1:0)+(existsSync(path('cache',f,even))?2:0);
    const digests=hashes('cache',f,first,mask)!;
    const wire=Buffer.concat([Buffer.from([mask]),sign(null,statement(f,first,mask,digests),replicas[f%3].privateKey)]);
    retain(path('seal',f,first),wire);
    return wire;
  }
  function accept(f:number,wire:Buffer){
    if(wire.length!==65 || wire[0]>3){rejected++;return;}
    const mask=wire[0];
    const latestEven=tick-(tick%2);
    // The pair number is implicit on its fixed stream. Retain four prior pairs for delayed receipts.
    for(let even=latestEven;even>=Math.max(2,latestEven-8);even-=2){
      const first=even-1;
      const digests=hashes('origin',f,first,mask);
      if(!digests || !verify(null,statement(f,first,mask,digests),replicas[f%3].publicKey,wire.subarray(1)))continue;
      if(existsSync(path('confirmed',f,first))){duplicates++;return;}
      retain(path('confirmed',f,first),wire);
      masks.push({front:f,first,mask});
      for(let i=0;i<2;i++){
        if(!(mask & (1<<i)))continue;
        acceptedRows++;
        const n=first+i,raw=read(path('binding',f,n));
        if(!raw)continue;
        const {digest,claims}=JSON.parse(raw.toString()) as {digest:string;claims:Assignment[]};
        assert.equal(digest,digests[i].toString('hex'));
        for(const a of claims){
          const wait=waiting.get(keyOf(f,a));
          if(!wait)continue;
          if(Date.now()>=wait.deadline || !wait.eligible()){wait.finish(new Error('expired or inactive original custody obligation'));continue;}
          credited.push({front:f,round:n,slot:a.slot,ordinal:a.ordinal,scopeHash:hash(a.scope).toString('hex')});
          wait.finish();
        }
      }
      return;
    }
    rejected++;
  }
  function waitFor(f:number,scope:string,ordinal:number,full32:Buffer,signal:AbortSignal,deadline:number,current:()=>boolean){
    assert(full32.length===32 && Number.isFinite(deadline));
    const key=keyOf(f,{scope,ordinal,full:full32.toString('hex')});
    assert(!waiting.has(key),'duplicate current wait');
    return new Promise<void>((resolve,reject)=>{
      if(closed || signal.aborted || Date.now()>=deadline || !current()){reject(new Error('inactive original custody request'));return;}
      const timer=setTimeout(()=>finish(new Error('original custody deadline')),deadline-Date.now());
      const abort=()=>finish(new Error('original custody request aborted'));
      function finish(error?:Error){
        clearTimeout(timer);signal.removeEventListener('abort',abort);waiting.delete(key);
        if(error){expired++;reject(error);}else resolve();
      }
      waiting.set(key,{finish,deadline,eligible:current});signal.addEventListener('abort',abort,{once:true});
    });
  }
  return {assign,publish,persist,seal,accept,waitFor,
    stats:()=>({receipts:masks.length,receiptBytes:65,acceptedRows,masks:[...masks],credited:[...credited],
      unconfirmed:waiting.size,expired,rejected,duplicates,oddRemainder:tick%2}),
    close(){closed=true;for(const w of waiting.values())w.finish(new Error('paired feed closed before confirmation'));}
  };
}
export type PairedFeedCustody=ReturnType<typeof openPairedFeedCustody>;

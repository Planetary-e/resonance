/** Fixture-only atomic prefix checkpoint + exact pending ordinary-live bytes. Never a new live frontier. */
import assert from 'node:assert/strict';
import { closeSync,fsyncSync,openSync,constants,fstatSync,readSync,renameSync,unlinkSync,writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
export type ScopeObligation={reference:string;last:number;pending:boolean};
export type HandoffState={version:1;replayThrough:number;cursor:number;headIssuedAtMs:number;headProof:Buffer;challenge:Buffer;authorityContext:Buffer;pendingLive:Buffer[];scopedObligations:ScopeObligation[]};
type Verify={authorityContext:Buffer;scopeReferences:readonly string[];head:(bytes:Buffer,challenge:Buffer,issuedAt:number)=>{sequence:number;issuedAt:number};record:(bytes:Buffer,sequence:number)=>void};
type Limits={originalDeadlineMs:number;headFreshnessMs:number;clock:()=>{mono:number;wall:number}};
export type HandoffHooks={fault?:(stage:'before-write'|'after-file-sync'|'before-rename'|'after-rename'|'after-directory-sync')=>void};
const MAX=24576,CAP=8,RECORD=1040;
function keys(v:object,want:string[]){assert.deepEqual(Object.keys(v).sort(),want.sort());}
function validate(state:HandoffState,verify:Verify){
 assert(state.version===1&&Number.isSafeInteger(state.replayThrough)&&state.replayThrough>=0&&Number.isSafeInteger(state.cursor)&&state.cursor>=state.replayThrough&&state.cursor-state.replayThrough<=CAP);
 assert(Number.isSafeInteger(state.headIssuedAtMs)&&state.headProof.length===RECORD&&state.challenge.length===32);
 assert(state.pendingLive.length<=CAP-(state.cursor-state.replayThrough));
 const head=verify.head(state.headProof,state.challenge,state.headIssuedAtMs);assert.equal(head.sequence,state.cursor);assert.equal(head.issuedAt,state.headIssuedAtMs);
 state.pendingLive.forEach((row,i)=>{assert.equal(row.length,RECORD);verify.record(row,state.cursor+i+1);});
 assert(state.authorityContext.length===32&&state.authorityContext.equals(verify.authorityContext),'same pinned publisher/feed/grant authority context');
 assert.deepEqual(state.scopedObligations.map(s=>s.reference),[...verify.scopeReferences],'immutable scoped inventory references');
 assert(new Set(verify.scopeReferences).size===verify.scopeReferences.length);assert(state.scopedObligations.length<=16);for(const row of state.scopedObligations){keys(row,['reference','last','pending']);assert(typeof row.reference==='string'&&/^[a-z0-9:-]{1,64}$/.test(row.reference));assert(Number.isSafeInteger(row.last)&&row.last>=0&&row.last<=16&&typeof row.pending==='boolean');}
}
function encode(state:HandoffState){return Buffer.from(JSON.stringify({...state,headProof:state.headProof.toString('base64'),challenge:state.challenge.toString('base64'),authorityContext:state.authorityContext.toString('base64'),pendingLive:state.pendingLive.map(b=>b.toString('base64'))}));}
function canonical(s:unknown,length?:number){assert(typeof s==='string');const b=Buffer.from(s,'base64');assert.equal(b.toString('base64'),s);if(length!==undefined)assert.equal(b.length,length);return b;}
export function reopenPrefixHandoff(path:string,verify:Verify):HandoffState{
 // Single writer/private directory; descriptor and allocation remain bounded even if the path is replaced.
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes:Buffer;
 try{const before=fstatSync(fd);assert(before.isFile()&&before.size>0&&before.size<=MAX,'bounded private handoff before allocation');bytes=Buffer.alloc(before.size);let used=0;
  while(used<bytes.length){const n=readSync(fd,bytes,used,bytes.length-used,null);assert(n>0,'truncated checkpoint');used+=n;}
  assert.equal(readSync(fd,Buffer.alloc(1),0,1,null),0,'growing checkpoint');const after=fstatSync(fd);assert(after.size===before.size&&after.mtimeMs===before.mtimeMs,'checkpoint changed during read');
 }finally{closeSync(fd);}const value=JSON.parse(bytes.toString('utf8'));
 keys(value,['version','replayThrough','cursor','headIssuedAtMs','headProof','challenge','authorityContext','pendingLive','scopedObligations']);assert(Array.isArray(value.pendingLive)&&value.pendingLive.length<=CAP&&Array.isArray(value.scopedObligations));
 const state={...value,headProof:canonical(value.headProof,RECORD),challenge:canonical(value.challenge,32),authorityContext:canonical(value.authorityContext,32),pendingLive:value.pendingLive.map((s:unknown)=>canonical(s,RECORD))} as HandoffState;
 validate(state,verify);return state;
}
export function preparePrefixHandoff(input:{replayThrough:number;headSequence:number;headIssuedAtMs:number;headProof:Buffer;challenge:Buffer;stoppedRows:readonly Buffer[];scopedObligations:readonly ScopeObligation[]},verify:Verify):HandoffState{
 assert(input.stoppedRows.length<=CAP&&input.stoppedRows.length>=input.headSequence-input.replayThrough);
 input.stoppedRows.forEach((row,i)=>{assert.equal(row.length,RECORD);verify.record(row,input.replayThrough+i+1);});
 const state:HandoffState={version:1,replayThrough:input.replayThrough,cursor:input.headSequence,headIssuedAtMs:input.headIssuedAtMs,headProof:Buffer.from(input.headProof),challenge:Buffer.from(input.challenge),authorityContext:Buffer.from(verify.authorityContext),
  pendingLive:input.stoppedRows.slice(input.headSequence-input.replayThrough).map(b=>Buffer.from(b)),scopedObligations:input.scopedObligations.map(s=>({...s}))};
 validate(state,verify);return state;
}
function clockCheck(state:HandoffState,limits:Limits){const now=limits.clock();assert(now.mono<limits.originalDeadlineMs,'original deadline, no reset');assert(state.headIssuedAtMs<=now.wall&&now.wall-state.headIssuedAtMs<=limits.headFreshnessMs,'head freshness at durable commit');}
export function persistPrefixHandoff(path:string,state:HandoffState,verify:Verify,limits:Limits,hooks:HandoffHooks={}){
 validate(state,verify);const bytes=encode(state);assert(bytes.length<=MAX);let renamed=false,directorySynced=false,fd:number|undefined;
 try{
  clockCheck(state,limits);hooks.fault?.('before-write');fd=openSync(path+'.next','wx',0o600);writeFileSync(fd,bytes);fsyncSync(fd);closeSync(fd);fd=undefined;hooks.fault?.('after-file-sync');
  clockCheck(state,limits);hooks.fault?.('before-rename');clockCheck(state,limits);renameSync(path+'.next',path);renamed=true;hooks.fault?.('after-rename');
  const dir=openSync(dirname(path),'r');try{fsyncSync(dir);}finally{closeSync(dir);}directorySynced=true;hooks.fault?.('after-directory-sync');
  const reopened=reopenPrefixHandoff(path,verify);clockCheck(reopened,limits);
  return{kind:'committed' as const,committed:true,durable:true,checkpointBytes:bytes.length,state:reopened};
 }catch{
  return{kind:'incomplete' as const,committed:renamed,durable:directorySynced,checkpointBytes:bytes.length,state:null};
 }finally{if(fd!==undefined)closeSync(fd);if(!renamed)try{unlinkSync(path+'.next');}catch{}}
}
/** Caller retains the bytes until ordinary-live work is durably retired elsewhere. This never changes the signed-head cursor. */
export function resumePendingLive(state:HandoffState,verify:Verify,deliver:(row:Buffer,sequence:number)=>void){
 validate(state,verify);const cursor=state.cursor;for(let i=0;i<state.pendingLive.length;i++)deliver(Buffer.from(state.pendingLive[i]),cursor+i+1);
 assert.equal(state.cursor,cursor);return{deliveredRecords:state.pendingLive.length,cursor,retainedPendingRecords:state.pendingLive.length};
}

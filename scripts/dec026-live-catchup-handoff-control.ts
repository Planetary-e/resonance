/** Deterministic real signed records/files/ordinary ticket matcher; no WSS or time sweep. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';
import { FixtureTicketIndex,FixtureTicketJournal,wakeTicket } from './dec026-feed-tickets.js';
import { preparePrefixHandoff,persistPrefixHandoff,reopenPrefixHandoff,resumePendingLive } from './dec026-live-catchup-handoff.js';
const root=mkdtempSync(join(tmpdir(),'dec026-prefix-handoff-')),codec=fixtureOriginBatches(2),key=randomBytes(32),nonce=randomBytes(32),checks:string[]=[];
const record=(seq:number,ticket=false)=>Buffer.concat(Array.from({length:5},(_,f)=>{const p=randomBytes(128);if(ticket&&f===0)wakeTicket(key,2).copy(p);return codec.encode(f,seq,p);}));
const rows=[record(101),record(102),record(103),record(104,true)],headProof=record(103),oldProof=record(100);
const verify={authorityContext:randomBytes(32),scopeReferences:['scope'],head:(b:Buffer,n:Buffer,t:number)=>{assert((b.equals(headProof)||b.equals(oldProof))&&n.equals(nonce)&&t===20000);return{sequence:b.equals(oldProof)?100:103,issuedAt:20000};},record:(b:Buffer,seq:number)=>{assert.equal(b.length,1040);for(let f=0;f<5;f++)codec.decode(f,seq,b.subarray(f*208,(f+1)*208));}};
const limits={originalDeadlineMs:10000,headFreshnessMs:2000,clock:()=>({mono:4000,wall:20040})};
const prepare=(stoppedRows=rows)=>preparePrefixHandoff({replayThrough:100,headSequence:103,headIssuedAtMs:20000,headProof,challenge:nonce,stoppedRows,scopedObligations:[{reference:'scope',last:1,pending:true}]},verify);
try{
 const state=prepare(),path=join(root,'positive.json'),result=persistPrefixHandoff(path,state,verify,limits);assert.equal(result.kind,'committed');assert(result.durable);
 const reopened=reopenPrefixHandoff(path,verify);assert.equal(reopened.cursor,103);assert.equal(reopened.pendingLive.length,1);assert(reopened.pendingLive[0].equals(rows[3]));assert.deepEqual(reopened.scopedObligations,[{reference:'scope',last:1,pending:true}]);checks.push('exact late signed bytes and existing obligation reopen atomically with head-only cursor');
 const index=new FixtureTicketIndex<string>(),journal=new FixtureTicketJournal(join(root,'journal.json'));let active=true,consumed=0;index.register(0,key,'scope',()=>active,1);
 const deliver=(row:Buffer,seq:number)=>{assert.equal(seq,104);for(let f=0;f<5;f++){const p=codec.decode(f,seq,row.subarray(f*208,(f+1)*208));for(let o=0;o<128;o+=32){const hit=index.eligible(f,p.subarray(o,o+32));if(hit&&journal.claim('scope',hit.ordinal)){hit.consume();consumed++;}}}};
 const resume=resumePendingLive(reopened,verify,deliver);assert.equal(consumed,1);assert.deepEqual(journal.state('scope'),{last:2,pending:true});assert.equal(resume.cursor,103);assert.equal(resume.retainedPendingRecords,1);checks.push('ordinary matcher resumes real ordinal2 once while suffix remains pending and cursor stays at signed head');
 resumePendingLive(reopened,verify,deliver);assert.equal(consumed,1);checks.push('duplicate resume creates no second ticket obligation');
 active=false;const denied=new FixtureTicketIndex<string>();denied.register(0,key,'scope',()=>active,1);assert(!denied.eligible(0,wakeTicket(key,2)));checks.push('withdrawn scope cannot redeem retained live ticket');
 for(const [label,bad] of [
  ['missing boundary',rows.slice(1)],['gap in late suffix',[...rows.slice(0,3),record(105)]],
  ['conflicting signed duplicate',[...rows,record(104)]],['over-cap',Array.from({length:9},(_,i)=>record(101+i))],
 ] as const){assert.throws(()=>prepare([...bad]));checks.push(label+' rejects before checkpoint');}
 const corrupt=rows.map(b=>Buffer.from(b));corrupt[3][150]^=1;assert.throws(()=>prepare(corrupt));checks.push('unauthenticated late record rejects');
 const validFork=record(104);assert(!validFork.equals(rows[3]));assert.throws(()=>prepare([...rows,validFork]));checks.push('two differently signed same-sequence observations reject as fork/duplicate');
 const corruptPath=join(root,'corrupt.json');writeFileSync(corruptPath,readFileSync(path));const v=JSON.parse(readFileSync(corruptPath,'utf8'));const b=Buffer.from(v.pendingLive[0],'base64');b[200]^=1;v.pendingLive[0]=b.toString('base64');writeFileSync(corruptPath,JSON.stringify(v));assert.throws(()=>reopenPrefixHandoff(corruptPath,verify));checks.push('corrupt persisted suffix fails original signature on reopen');
 for(const stage of ['before-write','after-file-sync','before-rename','after-rename','after-directory-sync'] as const){
  const p=join(root,stage+'.json');const prior=preparePrefixHandoff({replayThrough:100,headSequence:100,headIssuedAtMs:20000,headProof:oldProof,challenge:nonce,stoppedRows:[],scopedObligations:[{reference:'scope',last:1,pending:true}]},verify);assert.equal(persistPrefixHandoff(p,prior,verify,limits).kind,'committed');
  const r=persistPrefixHandoff(p,prepare(),verify,limits,{fault(s){if(s===stage)throw Error('simulated crash');}});assert.equal(r.kind,'incomplete');if(stage==='after-rename')assert(!r.durable);
  const opened=reopenPrefixHandoff(p,verify);assert.equal(opened.cursor,r.committed?103:100);if(r.committed)assert(opened.pendingLive[0].equals(rows[3]));else assert.equal(opened.pendingLive.length,0);assert(opened.scopedObligations[0].pending);
  checks.push('crash '+stage+' retains prior cursor or exposes complete new cursor+exact pending bytes+obligation');
 }
 for(const [label,clock] of [['expired deadline',()=>({mono:10000,wall:20040})],['aged head',()=>({mono:4000,wall:22001})]] as const){const p=join(root,label+'.json');const r=persistPrefixHandoff(p,prepare(),verify,{...limits,clock});assert.equal(r.kind,'incomplete');assert(!r.committed&&!existsSync(p));checks.push(label+' before commit prevents cursor persistence');}
 let beforeLate=false;const beforeLatePath=join(root,'late-before-rename.json'),beforeLateResult=persistPrefixHandoff(beforeLatePath,prepare(),verify,{...limits,clock:()=>({mono:beforeLate?10000:4000,wall:20040})},{fault(s){if(s==='before-rename')beforeLate=true;}});
 assert.equal(beforeLateResult.kind,'incomplete');assert(!beforeLateResult.committed&&!existsSync(beforeLatePath));checks.push('deadline crossed before atomic rename preserves prior cursor');
 let late=false;const latePath=join(root,'late.json'),lateResult=persistPrefixHandoff(latePath,prepare(),verify,{...limits,clock:()=>({mono:late?10000:4000,wall:20040})},{fault(s){if(s==='after-rename')late=true;}});
 assert.equal(lateResult.kind,'incomplete');assert(lateResult.committed);assert.equal(reopenPrefixHandoff(latePath,verify).pendingLive.length,1);checks.push('deadline crossed during fsync reports incomplete while preserving whole recoverable state');
 assert.throws(()=>reopenPrefixHandoff(path,{...verify,scopeReferences:['remapped']}));checks.push('remapped scoped inventory fails closed on reopen');
 assert.throws(()=>reopenPrefixHandoff(path,{...verify,authorityContext:randomBytes(32)}));checks.push('different or unavailable publisher/feed/grant context cannot resume');
 const oversized=join(root,'oversized.json');writeFileSync(oversized,Buffer.alloc(24577));assert.throws(()=>reopenPrefixHandoff(oversized,verify));checks.push('oversize file rejects before payload allocation');
 const empty=prepare(rows.slice(0,3));assert.equal(empty.pendingLive.length,0);checks.push('exact head with no extra suffix remains valid');
 console.log(JSON.stringify({kind:'fixture-durable-prefix-pending-live-controls',complete:true,assertions:checks.length,checks,networkExecuted:false,
  limits:['Real file fsync/atomic rename/reopen and deterministic fault hooks, not machine power-loss testing.','One alternatively signed same-sequence record without a conflicting reference cannot prove Byzantine equivocation; original codec has no hash chain.','No protected fetch or ACK executed; resumed scope remains pending and original head cursor does not advance through late suffix.']},null,2));
}finally{key.fill(0);rmSync(root,{recursive:true,force:true});}

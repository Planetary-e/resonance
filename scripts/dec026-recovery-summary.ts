/** Evaluation-only signed common recovery summaries. No remote read/grant authority. */
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, openSync, fsyncSync, closeSync, renameSync, rmSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sign, verify, didToPublicKey, type Identity } from '../packages/core/src/index.js';
import { readRecoveryBounded, readRecoveryWitness, RECOVERY_MAX_JOURNAL_BYTES } from './dec026-recovery-witness.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import type { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';

export const SUMMARY_PAGE_BYTES = 1024;
export const SUMMARY_HEADER_BYTES = 128;
export const SUMMARY_BODY_BYTES = 832;
export const SUMMARY_TICKET_SLOTS = 26;
export const SUMMARY_INTERVAL_MS = 600000;
export const SUMMARY_RETAINED_PAGES = 36;
export const SUMMARY_RETENTION_MS = SUMMARY_INTERVAL_MS * SUMMARY_RETAINED_PAGES;
export const SUMMARY_FRESHNESS_GRACE_MS = 120000;
export const SUMMARY_ORDINAL_LIMIT = 16;
export const SUMMARY_MAX_GRANTS_PER_FRONT = 272;
const MAX_EVENTS_PER_SEAL = 1024;
const zero = () => Buffer.alloc(32);
export const summaryDigest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();
const natural = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
function uint64(bytes: Buffer, offset: number) { const n = Number(bytes.readBigUInt64BE(offset)); assert(natural(n)); return n; }
export type SummaryMeta = { epoch: Buffer; sequence: number; from: number; to: number; issuedAt: number;
  expiresAt: number; previousDigest: Buffer; complete: boolean };
export type SummaryPage = SummaryMeta & { version: 1 | 2; signer: string; body: Buffer; bytes: Buffer };
function validateMeta(meta: SummaryMeta) {
  assert(meta.epoch.length === 16 && meta.previousDigest.length === 32);
  assert(natural(meta.sequence) && meta.sequence > 0 && natural(meta.from) && natural(meta.to) && meta.to-meta.from===SUMMARY_INTERVAL_MS);
  assert(natural(meta.issuedAt) && meta.issuedAt>=meta.to && meta.issuedAt<=meta.to+SUMMARY_FRESHNESS_GRACE_MS);
  assert(meta.expiresAt===meta.to+SUMMARY_RETENTION_MS+SUMMARY_FRESHNESS_GRACE_MS);
}
/** v2 is reserved for a separately reviewed opaque-body representation; list matching never accepts it. */
export function signSummaryBody(meta: SummaryMeta, body: Buffer, identity: Identity, version: 1 | 2 = 1): Buffer {
  validateMeta(meta); assert(body.length===SUMMARY_BODY_BYTES && (version===1 || version===2));
  const header=Buffer.alloc(SUMMARY_HEADER_BYTES); header.write(version===1?'DRS1':'DRS2');header[4]=version;header[5]=meta.complete?0:1;
  for(const [offset,value] of [[8,meta.sequence],[16,meta.from],[24,meta.to],[32,meta.issuedAt],[40,meta.expiresAt]])header.writeBigUInt64BE(BigInt(value),offset);
  Buffer.from(didToPublicKey(identity.did)).copy(header,48);meta.previousDigest.copy(header,80);meta.epoch.copy(header,112);
  const unsigned=Buffer.concat([header,body]);return Buffer.concat([unsigned,Buffer.from(sign(unsigned,identity.secretKey))]);
}
export function encodeSummaryPage(input: SummaryMeta & { identity: Identity; tickets: readonly Buffer[] }): Buffer {
  assert(input.tickets.length<=SUMMARY_TICKET_SLOTS && input.tickets.every(token=>token.length===32));
  assert(input.complete || input.tickets.length===0,'unusable list pages reveal no partial membership');
  const tokens=[...input.tickets.map(token=>Buffer.from(token))];while(tokens.length<SUMMARY_TICKET_SLOTS)tokens.push(randomBytes(32));
  for(let i=tokens.length-1;i>0;i--){const at=randomBytes(4).readUInt32BE()%(i+1);[tokens[i],tokens[at]]=[tokens[at],tokens[i]];}
  return signSummaryBody(input,Buffer.concat(tokens),input.identity,1);
}
export function openSignedSummaryBody(bytes: Buffer, expectedSigner: string, version: 1 | 2 = 1): SummaryPage {
  assert(bytes.length===SUMMARY_PAGE_BYTES && bytes.subarray(0,4).toString()===(version===1?'DRS1':'DRS2'));
  assert(bytes[4]===version && (bytes[5]===0 || bytes[5]===1) && bytes[6]===0 && bytes[7]===0);
  const key=Buffer.from(didToPublicKey(expectedSigner));assert(key.equals(bytes.subarray(48,80)));
  assert(verify(bytes.subarray(0,-64),bytes.subarray(-64),key),'origin signature');
  const meta:SummaryMeta={epoch:Buffer.from(bytes.subarray(112,128)),sequence:uint64(bytes,8),from:uint64(bytes,16),to:uint64(bytes,24),
    issuedAt:uint64(bytes,32),expiresAt:uint64(bytes,40),previousDigest:Buffer.from(bytes.subarray(80,112)),complete:bytes[5]===0};
  validateMeta(meta);return{...meta,version,signer:expectedSigner,body:Buffer.from(bytes.subarray(128,-64)),bytes:Buffer.from(bytes)};
}
export const decodeSummaryPage=(bytes:Buffer,signer:string)=>openSignedSummaryBody(bytes,signer,1);
export function recoveryTicket(key: Buffer, context:{front:string;direction:'inbox'|'sender-ack';interval:number;ordinal:number}):Buffer {
  assert(key.length===32 && natural(context.interval) && context.interval>0 && natural(context.ordinal) && context.ordinal>0 && context.ordinal<=SUMMARY_ORDINAL_LIMIT);
  return createHmac('sha256',key).update('resonance:evaluation:recovery-summary-ticket:v1\0').update(JSON.stringify([context.front,context.direction,context.interval,context.ordinal])).digest();
}
export type SummaryScope<T>={id:string;scope:T;front:number;frontSigner:string;key:Buffer;direction:'inbox'|'sender-ack';active:()=>boolean};
export type SummaryHit<T>={id:string;scope:T;direction:'inbox'|'sender-ack';ordinal:number;eligible?:boolean;current?:()=>boolean};
/** Interval-specific local table. No network, live-tag comparisons or mailbox reads. */
export function buildSummaryLookup<T>(scopes:readonly SummaryScope<T>[]) {
  assert(scopes.length<=5*SUMMARY_MAX_GRANTS_PER_FRONT&&new Set(scopes.map(scope=>scope.front+'/'+scope.id)).size===scopes.length);
  const tables=new Map<number,{interval:number;table:Map<string,SummaryHit<T>>}>();let derivations=0,peakEntries=0;
  const lookup=(front:number,token:Buffer,interval:number):SummaryHit<T>|undefined=>{
    let cached=tables.get(front);
    if(!cached||cached.interval!==interval){const table=new Map<string,SummaryHit<T>>();
      for(const scope of scopes)if(scope.front===front)for(let ordinal=1;ordinal<=SUMMARY_ORDINAL_LIMIT;ordinal++){
        const ticket=recoveryTicket(scope.key,{front:scope.frontSigner,direction:scope.direction,interval,ordinal});derivations++;
        const key=ticket.toString('hex');assert(!table.has(key),'ambiguous local grant ticket');table.set(key,{id:scope.id,scope:scope.scope,direction:scope.direction,ordinal,current:scope.active});
      }
      cached={interval,table};tables.set(front,cached);peakEntries=Math.max(peakEntries,[...tables.values()].reduce((n,row)=>n+row.table.size,0));
    }
    const hit=cached.table.get(token.toString('hex'));return hit?{...hit,eligible:hit.current?.()===true}:undefined;
  };
  return Object.assign(lookup,{stats:()=>({derivations,peakEntries,cachedFronts:tables.size,intervalTablesPerFront:1})});
}

export type SummaryCheckpoint={sequence:number;digest:Buffer;epoch:Buffer};
export type SummaryNeed<T>={id:string;scope:T;direction:'inbox'|'sender-ack';eligible?:boolean;current?:()=>boolean};
export type SummaryOriginPlan<T>={front:number;cutoffMs:number;kind:'summary'|'scoped-recovery';reason?:string;required:SummaryNeed<T>[];next:SummaryCheckpoint;previous:SummaryCheckpoint};
export function matchSummaryRange<T>(input:{pages:readonly (readonly Buffer[]|null)[];expected:{signers:readonly string[];checkpoints:readonly SummaryCheckpoint[];
  afterSequence:number;throughSequence:number;originMs:number;nowMs:number};lookup:(front:number,token:Buffer,interval:number)=>SummaryHit<T>|undefined;
  fallbackScopes:readonly (readonly SummaryNeed<T>[])[]}) {
  const {expected}=input;assert(input.pages.length===5&&expected.signers.length===5&&new Set(expected.signers).size===5&&expected.checkpoints.length===5&&input.fallbackScopes.length===5);
  assert(natural(expected.afterSequence)&&natural(expected.throughSequence)&&expected.throughSequence>expected.afterSequence&&expected.throughSequence-expected.afterSequence<=SUMMARY_RETAINED_PAGES);
  const requestedEnd=expected.originMs+expected.throughSequence*SUMMARY_INTERVAL_MS;
  const freshAnchor=expected.nowMs>=requestedEnd&&expected.nowMs-requestedEnd<=SUMMARY_FRESHNESS_GRACE_MS;
  const origins:SummaryOriginPlan<T>[]=[];
  for(let front=0;front<5;front++){
    const previous=expected.checkpoints[front];let next=previous;const needed=new Map<string,SummaryNeed<T>>();let reason:string|undefined;
    try{
      assert(freshAnchor,'stale range anchor');const raws=input.pages[front];assert(raws&&raws.length===expected.throughSequence-expected.afterSequence,'missing interval');
      assert(previous.sequence>=expected.afterSequence&&previous.sequence<=expected.throughSequence,'checkpoint gap');
      const pages=raws.map(raw=>decodeSummaryPage(raw,expected.signers[front]));
      for(let i=0;i<pages.length;i++){
        const page=pages[i],sequence=expected.afterSequence+i+1;
        assert(page.sequence===sequence&&page.from===expected.originMs+(sequence-1)*SUMMARY_INTERVAL_MS&&page.to===expected.originMs+sequence*SUMMARY_INTERVAL_MS,'incomplete interval');
        assert(page.issuedAt<=expected.nowMs&&expected.nowMs<page.expiresAt,'future or expired interval');
        assert(page.epoch.equals(previous.epoch),'epoch changed');
        if(i)assert(page.previousDigest.equals(summaryDigest(pages[i-1].bytes)),'broken chain');
        if(sequence===previous.sequence+1)assert(page.previousDigest.equals(previous.digest),'checkpoint link');
        if(sequence===previous.sequence)assert(summaryDigest(page.bytes).equals(previous.digest),'checkpoint rollback');
        if(sequence>previous.sequence)assert(page.complete,'incomplete origin');
      }
      for(const page of pages)if(page.sequence>previous.sequence)for(let offset=0;offset<page.body.length;offset+=32){
        const hit=input.lookup(front,page.body.subarray(offset,offset+32),page.sequence);if(hit)needed.set(hit.id,{id:hit.id,scope:hit.scope,direction:hit.direction,eligible:hit.eligible,current:hit.current});
      }
      const last=pages.at(-1)!;next={sequence:last.sequence,digest:summaryDigest(last.bytes),epoch:last.epoch};
    }catch(error){reason=error instanceof Error?error.message:'invalid origin';for(const scope of input.fallbackScopes[front])needed.set(scope.id,scope);
      // A valid but unusable page may anchor a successful paid scoped baseline. Bad/missing bytes cannot.
      try{const last=input.pages[front]?.at(-1);if(last){const page=decodeSummaryPage(last,expected.signers[front]);
        if(freshAnchor&&page.sequence===expected.throughSequence&&page.to===requestedEnd&&page.issuedAt<=expected.nowMs&&expected.nowMs<page.expiresAt)
          next={sequence:page.sequence,digest:summaryDigest(page.bytes),epoch:page.epoch};}}
      catch{/* Keep previous checkpoint until a fresh valid anchor is obtained. */}
    }
    origins.push({front,cutoffMs:requestedEnd,kind:reason?'scoped-recovery':'summary',...(reason?{reason}:{}),required:[...needed.values()],next,previous});
  }
  return{origins,allSummariesComplete:origins.every(origin=>origin.kind==='summary')};
}
/** Local consumption gate: a full stock64 page is never accepted as exhaustive by itself. */
export class SummaryRecoveryProgress<T>{
  private done=new Set<string>();
  constructor(readonly origins:readonly SummaryOriginPlan<T>[]){ }
  record(front:number,id:string,proof:{authenticated:boolean;current:boolean;complete:boolean;lastPageCount:number;queryCreatedAt:number;queryExpiresAt:number;completedAt:number;operationDeadline:number}){
    const origin=this.origins[front];assert(origin&&origin.required.some(scope=>scope.id===id));
    const required=origin.required.find(scope=>scope.id===id);if(required?.eligible===false||required?.current?.()===false)return false;
    if(![proof.queryCreatedAt,proof.queryExpiresAt,proof.completedAt,proof.operationDeadline].every(natural)||proof.queryCreatedAt<origin.cutoffMs||proof.completedAt<proof.queryCreatedAt||proof.completedAt>=Math.min(proof.queryExpiresAt,proof.operationDeadline)||proof.operationDeadline>proof.queryCreatedAt+10000)return false;
    if(!proof.authenticated||!proof.current||!proof.complete||!natural(proof.lastPageCount)||proof.lastPageCount>=64)return false;
    this.done.add(front+'/'+id);return true;
  }
  covered(front:number){const origin=this.origins[front];return (origin.kind==='summary'?origin.next.sequence>=origin.previous.sequence:origin.next.sequence>origin.previous.sequence)&&origin.required.every(scope=>this.done.has(front+'/'+scope.id));}
  checkpoint(front:number){return this.covered(front)?this.origins[front].next:this.origins[front].previous;}
  frontierComplete(){return this.origins.every((_,front)=>this.covered(front));}
}
export type ProducerGrant={id:string;key:Buffer;direction:'inbox'|'sender-ack';clientLeaseId:string;generationId:string;requestId?:string;active:()=>boolean};
type Pending={raw:string;cursor:number;counters:Record<string,number>;sourceBytes:number;sourceHash:string;broken:boolean;reason:string};
type ProducerState={version:1;grantRegistry:unknown[];configurationDigest:string;epoch:string;head:number;digest:string;cursor:number;counters:Record<string,number>;sourceBytes:number;sourceHash:string;broken:boolean;pending:Pending|null};
/** One writer. Immutable pages are durable before the private cursor/head advances; pending bytes recover exactly. */
export function openSummaryPublisher(options:{directory:string;key:Buffer;identity:Identity;store:MailboxGenerationStore;journalPath:string;grants:readonly ProducerGrant[];
  originMs:number;witnessPath:string;mode:'create-new'|'open-existing';fault?:'after-pending'|'after-page'}){
  assert(options.grants.length<=SUMMARY_MAX_GRANTS_PER_FRONT&&new Set(options.grants.map(g=>g.id)).size===options.grants.length);
  assert(options.grants.every(g=>g.key.length===32&&g.id.length<=96&&g.clientLeaseId.length<=128&&g.generationId.length<=128&&(!g.requestId||g.requestId.length<=128)));
  const grantRegistry=options.grants.map(g=>({id:g.id,key:g.key.toString('base64'),direction:g.direction,clientLeaseId:g.clientLeaseId,generationId:g.generationId,...(g.requestId?{requestId:g.requestId}:{})}));
  mkdirSync(options.directory,{recursive:true});const epoch=randomBytes(16).toString('hex');
  const configurationDigest=summaryDigest(Buffer.from(JSON.stringify({origin:options.originMs,signer:options.identity.did,grants:options.grants.map(g=>({id:g.id,key:summaryDigest(g.key).toString('hex'),direction:g.direction,lease:g.clientLeaseId,generation:g.generationId,request:g.requestId}))}))).toString('hex');
  const initial:ProducerState={version:1,grantRegistry,configurationDigest,epoch,head:0,digest:zero().toString('hex'),cursor:0,counters:{},sourceBytes:0,sourceHash:summaryDigest(Buffer.alloc(0)).toString('hex'),broken:false,pending:null};
  const snapshot=openEncryptedLocalState<ProducerState>({path:join(options.directory,'checkpoint'),key:options.key,domain:'fixture:recovery-summary-producer:v1',maxBytes:262144,mode:options.mode,initial,
    validate:(value:unknown):value is ProducerState=>{const s=value as ProducerState;return!!s&&s.version===1&&s.configurationDigest===configurationDigest&&JSON.stringify(s.grantRegistry)===JSON.stringify(grantRegistry)&&typeof s.epoch==='string'&&s.epoch.length===32&&natural(s.head)&&natural(s.cursor)&&natural(s.sourceBytes)&&typeof s.sourceHash==='string'&&typeof s.digest==='string'&&!!s.counters&&typeof s.broken==='boolean';}});
  const pagePath=(sequence:number)=>join(options.directory,'page-'+String(sequence).padStart(8,'0')+'.bin');
  function prune(){let changed=false;for(const name of readdirSync(options.directory)){const match=/^page-([0-9]+)\.bin$/.exec(name);if(match&&Number(match[1])<=snapshot.read().head-SUMMARY_RETAINED_PAGES){rmSync(join(options.directory,name),{force:true});changed=true;}}if(changed){const fd=openSync(options.directory,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}}
  function flush(raw:Buffer,path:string){const fd=openSync(path+'.tmp','w',0o600);try{writeFileSync(fd,raw);fsyncSync(fd);}finally{closeSync(fd);}renameSync(path+'.tmp',path);const directoryFd=openSync(options.directory,'r');try{fsyncSync(directoryFd);}finally{closeSync(directoryFd);}}
  function finalize(){const state=snapshot.read();if(!state.pending)return;const pending=state.pending,raw=Buffer.from(pending.raw,'base64');
    const page=decodeSummaryPage(raw,options.identity.did);assert(page.sequence===state.head+1&&page.previousDigest.toString('hex')===state.digest);
    const path=pagePath(page.sequence);if(existsSync(path))assert(readRecoveryBounded(path,SUMMARY_PAGE_BYTES).equals(raw),'immutable page differs');else flush(raw,path);
    if(options.fault==='after-page')throw new Error('injected crash after durable page');
    snapshot.write({...state,head:page.sequence,digest:summaryDigest(raw).toString('hex'),cursor:pending.cursor,counters:pending.counters,
      sourceBytes:pending.sourceBytes,sourceHash:pending.sourceHash,broken:pending.broken,pending:null});
    prune();
  }
  if(snapshot.read().pending)finalize();prune();
  return{
    epoch:()=>Buffer.from(snapshot.read().epoch,'hex'),head:()=>snapshot.read().head,
    seal(nowMs:number){const old=snapshot.read();assert(!old.pending);const sequence=old.head+1,from=options.originMs+(sequence-1)*SUMMARY_INTERVAL_MS,to=from+SUMMARY_INTERVAL_MS;
      assert(nowMs>=to&&nowMs<=to+SUMMARY_FRESHNESS_GRACE_MS,'seal only a just-closed fixed interval');
      const source=readRecoveryBounded(options.journalPath,RECOVERY_MAX_JOURNAL_BYTES,true);
      let broken=old.broken,reason='complete',cursor=old.cursor;const counters={...old.counters},tickets:Buffer[]=[];
      if(source.length<old.sourceBytes||summaryDigest(source.subarray(0,old.sourceBytes)).toString('hex')!==old.sourceHash){broken=true;reason='source-prefix-changed';}
      try{const witness=readRecoveryWitness(options.witnessPath);if(witness.pending||witness.poisoned||witness.journalBytes!==source.length||witness.journalHash!==summaryDigest(source).toString('hex')){broken=true;reason='commit-witness-mismatch';}}catch{broken=true;reason='commit-witness-unavailable';}
      if(!broken){let walked=0;
        while(walked++<MAX_EVENTS_PER_SEAL){const next=options.store.syncEvents(cursor,1);if(!next.events.length)break;assert(next.events.length===1&&next.nextCursor>cursor);cursor=next.nextCursor;
          const event=next.events[0];if(event.kind==='withdrawal')continue;
          const direction=event.kind==='deposit'?'inbox':'sender-ack';
          for(const grant of options.grants)if(grant.direction===direction&&grant.clientLeaseId===event.deposit.clientLeaseId&&grant.generationId===event.deposit.generationId&&(!grant.requestId||grant.requestId===event.deposit.requestId)){
            if(!grant.active()){reason='inactive-grant';continue;}
            const ordinal=(counters[grant.id]??0)+1;counters[grant.id]=ordinal;
            if(ordinal>SUMMARY_ORDINAL_LIMIT){reason='grant-exhausted';continue;}
            tickets.push(recoveryTicket(grant.key,{front:options.identity.did,direction,interval:sequence,ordinal}));
          }
        }
        if(walked>MAX_EVENTS_PER_SEAL)reason='scan-capacity';
      }else if(reason==='complete')reason='source-prefix-changed';
      const after=readRecoveryBounded(options.journalPath,RECOVERY_MAX_JOURNAL_BYTES,true);
      if(!after.equals(source)){broken=true;reason='source-changed-during-seal';}
      if(tickets.length>SUMMARY_TICKET_SLOTS)reason='overflow';
      const complete=reason==='complete'&&!broken;
      const raw=encodeSummaryPage({identity:options.identity,epoch:Buffer.from(old.epoch,'hex'),sequence,from,to,issuedAt:nowMs,
        expiresAt:to+SUMMARY_RETENTION_MS+SUMMARY_FRESHNESS_GRACE_MS,previousDigest:Buffer.from(old.digest,'hex'),complete,tickets:complete?tickets:[]});
      snapshot.write({...old,pending:{raw:raw.toString('base64'),cursor,counters,sourceBytes:source.length,sourceHash:summaryDigest(source).toString('hex'),broken,reason}});
      if(options.fault==='after-pending')throw new Error('injected crash after durable pending checkpoint');
      finalize();return{bytes:raw,reason,realTickets:tickets.length,sequence};
    },
    range(after:number,through:number){const state=snapshot.read();if(!natural(after)||!natural(through)||through>state.head||through<after||after<state.head-SUMMARY_RETAINED_PAGES)return{gap:true,pages:[] as Buffer[]};
      const pages:Buffer[]=[];for(let sequence=after+1;sequence<=through;sequence++){const path=pagePath(sequence);if(!existsSync(path))return{gap:true,pages:[] as Buffer[]};const raw=readRecoveryBounded(path,SUMMARY_PAGE_BYTES);decodeSummaryPage(raw,options.identity.did);pages.push(raw);}return{gap:false,pages};},
    close:()=>snapshot.close(),
  };
}

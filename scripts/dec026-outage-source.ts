/** Evaluation-only one-origin, one-lease publisher. The paid mailbox journal is its work queue. */
import assert from 'node:assert/strict';
import {createPrivateKey,createPublicKey,randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {didToPublicKey,serializeOfflineDiscoveryDepositV1,verifyOfflineDiscoveryDepositV1,createLeasedIndexGenerationIdV1} from '../packages/core/src/index.js';
import {openEncryptedLocalState} from '../packages/core/src/local-encrypted-state.js';
import {fixtureOriginBatches} from './dec026-feed-origin-batch.js';
import {readRecoveryBounded,RECOVERY_MAX_JOURNAL_BYTES} from './dec026-recovery-witness.js';
import {decodeSummaryPage,recoveryTicket,summaryDigest as hash,SUMMARY_INTERVAL_MS} from './dec026-recovery-summary.js';
import {encodeBridge,openBridge} from './dec026-source-bridge-header.js';
import {openSource,sha,type SourceInput} from './dec026-two-origin-source-state.js';
import {wakeTicket} from './dec026-feed-tickets.js';
export const RANGE=600, BEFORE=598, WAKE=599;
const ZERO=Buffer.alloc(32);
export type Pin={front:number; signer:string; from:number; liveEpoch:Buffer; archiveEpoch:Buffer};
export type Archive={page:Buffer; commitment:Buffer; records:Buffer[]};
type Slot={sequence:number; sourceCursor:number; ordinal:number; depositHash:string; frameHash:string};
type State={context:string; rows:string[]; cursor:number; journalBytes:number; journalHash:string; slot:Slot|null};
function codec(pin:Pin,secret?:string){
  const pk=Buffer.from(didToPublicKey(pin.signer));
  const publicKey=createPublicKey({type:'spki',format:'der',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),pk])});
  const privateKey=secret?createPrivateKey({type:'pkcs8',format:'der',key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.from(secret,'base64').subarray(0,32)])}):undefined;
  const keys=Array.from({length:5},(_,i)=>i===pin.front?{publicKey,privateKey}:undefined);
  return fixtureOriginBatches(2,{epoch:pin.liveEpoch,keys});
}
function fold(chain:Buffer,record:Buffer){return hash(Buffer.concat([chain,hash(record)]));}
function contains(body:Buffer,ticket:Buffer){
  let count=0;for(let n=0;n<body.length;n+=32)if(body.subarray(n,n+32).equals(ticket))count++;
  return count;
}
export function verifyArchive(pin:Pin,a:Archive,now:number){
  const page=decodeSummaryPage(a.page,pin.signer);
  assert(page.complete&&page.sequence===1&&page.epoch.equals(pin.archiveEpoch)&&page.previousDigest.equals(ZERO));
  assert(page.from===pin.from&&page.to===pin.from+SUMMARY_INTERVAL_MS&&page.issuedAt<=now&&now<page.expiresAt);
  const c=openBridge(a.commitment,pin.front,'head',page.sequence,pin.archiveEpoch,{publicKey:didToPublicKey(pin.signer)});
  assert(c.ready&&c.at===page.to&&c.tick===RANGE&&c.liveEpoch.equals(pin.liveEpoch)&&c.coarseDigest.equals(hash(a.page)));
  assert(a.records.length===RANGE,'one actual record for every covered slot');assert(c.reference.equals(hash(a.records[0])));
  let chain=ZERO;const receiver=codec(pin);
  for(const [i,row] of a.records.entries()){receiver.decode(pin.front,i+1,row);chain=fold(chain,row);}
  assert(c.chain.equals(chain),'archive commits to the actual exact signed live chain');return {page,chain};
}
export function verifyOwnedOccurrence(pin:Pin,a:Archive,key:Buffer,now:number){
  const {page}=verifyArchive(pin,a,now),live=wakeTicket(key,1),recovery=recoveryTicket(key,{front:pin.signer,direction:'inbox',interval:1,ordinal:1});
  assert(!live.equals(recovery));const c=codec(pin);
  const hits=a.records.flatMap((row,i)=>Array.from({length:contains(c.decode(pin.front,i+1,row),live)},()=>i+1));
  assert.deepEqual(hits,[WAKE]);assert.equal(contains(page.body,recovery),1);return hits;
}
export function signedAlternative(pin:Pin,input:SourceInput){return codec(pin,input.signerSecret).encode(pin.front,WAKE,randomBytes(128));}
function signerContext(input:SourceInput,pin:Pin){
  return sha(JSON.stringify([pin.front,pin.signer,input.endpoint,pin.from,pin.liveEpoch.toString('hex'),pin.archiveEpoch.toString('hex'),
    input.index.publicationId,createLeasedIndexGenerationIdV1(input.index),input.index.signature,sha(input.grant),sha(input.coupon),sha(input.ticketKey)]));
}
export function journalPublisher(input:SourceInput,pin:Pin,key:Buffer){
  const ctx=signerContext(input,pin),writer=codec(pin,input.signerSecret);
  const path=join(input.directory,'signed-live-obligations'),journalPath=join(input.directory,'mailbox','generation-mailbox.ndjson');
  const readJournal=()=>readRecoveryBounded(journalPath,RECOVERY_MAX_JOURNAL_BYTES,true);
  function open(mode:'create-new'|'open-existing',initialRows:string[]=[]){
    return openEncryptedLocalState<State>({path,key,domain:'fixture:one-origin-signed-obligations',mode,maxBytes:262144,
      initial:{context:ctx,rows:initialRows,cursor:0,journalBytes:0,journalHash:sha(Buffer.alloc(0)),slot:null},
      validate:(v:unknown):v is State=>{const s=v as State;return s?.context===ctx&&Array.isArray(s.rows)&&s.rows.length>=BEFORE&&s.rows.length<=RANGE
        &&s.rows.every(raw=>typeof raw==='string'&&raw.length===280)&&Number.isSafeInteger(s.cursor)&&Number.isSafeInteger(s.journalBytes);}});
  }
  function seed(){
    assert(!readJournal().length,'initial known empty journal');
    const rows=Array.from({length:BEFORE},(_,i)=>writer.encode(pin.front,i+1,randomBytes(128)).toString('base64'));
    open('create-new',rows).close();
  }
  function snapshot(){const l=open('open-existing');try{return l.read();}finally{l.close();}}
  function contiguousSource(now:number,old:State){
    const src=openSource(input,now);assert.equal(src.identity.did,pin.signer);
    assert(src.current(input.index.publicationId)?.signature===input.index.signature&&now<input.index.expiresAt,'original current consent and exact lease generation');
    const witness=src.witness('open-existing');assert(witness.recoverPending(),'committed original event unavailable');
    const w=witness.read(),journal=readJournal();
    assert(!w.pending&&!w.poisoned&&w.journalHash===sha(journal)&&w.journalBytes===journal.length,'witness and original journal must agree');
    assert(journal.length>=old.journalBytes&&sha(journal.subarray(0,old.journalBytes))===old.journalHash,'committed original source prefix changed');
    assert(old.cursor<=w.cursor);return {src,journal,w};
  }
  function emit(seq:number,now:number,fault?:'after-watch-reservation'){
    assert(seq===WAKE||seq===RANGE);assert(now>=pin.from+seq*1000&&now<pin.from+(seq+1)*1000,'original tick window only');
    const ledger=open('open-existing');
    try{
      const s=ledger.read();assert(seq<=s.rows.length+1,'cannot skip a slot');
      const {src,journal,w}=contiguousSource(now,s);
      if(seq<=s.rows.length){
        assert(src.confirmedGrant()&&s.slot&&w.cursor===s.cursor,'retry requires original earned grant and unchanged source');
        return Buffer.from(s.rows[seq-1],'base64');
      }
      const page=src.store.syncEvents(s.cursor,8);
      assert(page.nextCursor===w.cursor,'full bounded unprocessed journal suffix required');
      const payload=randomBytes(128);let slot=s.slot;
      if(seq===WAKE){
        assert(page.events.length===1&&page.events[0].kind==='deposit'&&page.nextCursor>s.cursor,'one authoritative pending original required');
        const {deposit,admission}=page.events[0],raw=serializeOfflineDiscoveryDepositV1(deposit);
        assert(verifyOfflineDiscoveryDepositV1(deposit)&&deposit.clientLeaseId===input.index.clientLeaseId&&deposit.generationId===createLeasedIndexGenerationIdV1(input.index));
        assert.deepEqual(src.pending(),[raw]);assert(now<deposit.expiresAt);
        const first=src.watch.signal(input.coupon,input.grant,raw,src.pending);
        if(fault==='after-watch-reservation')throw Error('interrupted after original watch reservation');
        const pending=src.watch.recoverReserved(input.coupon,input.grant,src.pending);
        assert(pending.complete&&pending.tickets.length===1&&src.confirmedGrant());
        const ticket=pending.tickets[0];
        assert(ticket.ordinal===1&&(!first||first.ordinal===ticket.ordinal&&first.token.equals(ticket.token)));
        ticket.token.copy(payload,0);slot={sequence:seq,sourceCursor:page.nextCursor,ordinal:ticket.ordinal,depositHash:sha(raw),frameHash:sha(JSON.stringify([raw,admission]))};
      }else assert(s.slot?.sequence===WAKE&&page.events.length===0&&src.confirmedGrant(),'no unaccounted source mutation before close');
      const row=writer.encode(pin.front,seq,payload);
      assert(readJournal().equals(journal),'original source changed before signed checkpoint');
      ledger.write({...s,rows:[...s.rows,row.toString('base64')],slot,cursor:page.nextCursor,journalHash:sha(journal),journalBytes:journal.length});
      return row;
    }finally{ledger.close();}
  }
  function seal(now:number){
    const s=snapshot(),{src,w}=contiguousSource(now,s);
    assert(s.rows.length===RANGE&&s.slot?.sequence===WAKE&&w.cursor===s.cursor&&src.confirmedGrant());
    src.saveCut();const page=src.seal(),records=s.rows.map(b=>Buffer.from(b,'base64')),chain=records.reduce(fold,ZERO);
    const commitment=encodeBridge({kind:'head',front:pin.front,ready:true,at:pin.from+SUMMARY_INTERVAL_MS,tick:RANGE,coarseSequence:1,
      liveEpoch:pin.liveEpoch,coarseDigest:hash(page),reference:hash(records[0]),chain},src.identity,pin.archiveEpoch);
    const archive={page,commitment,records};verifyOwnedOccurrence(pin,archive,Buffer.from(input.ticketKey,'base64url'),now);
    assert(readJournal().length===s.journalBytes&&sha(readJournal())===s.journalHash);
    return archive;
  }
  return {seed,snapshot,emit,seal};
}

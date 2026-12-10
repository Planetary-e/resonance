/** Private temporary source material for the bounded two-origin recovery control. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  createLeasedIndexGenerationIdV1, createMessage, parseMessage, publicKeyToDid, serializeMessage, verifyMessage,
  type AdmissionCapabilityV2, type LeasedIndexV1,
} from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { openRecoveryWitness } from './dec026-recovery-witness.js';
import { openSummaryPublisher, SUMMARY_INTERVAL_MS } from './dec026-recovery-summary.js';
import { wakeTicket } from './dec026-feed-tickets.js';
import { publicationWatchService } from './dec026-publication-watch.js';

export const sha = (v:string|Buffer) => createHash('sha256').update(v).digest('hex');
export type SourceInput = {
  directory:string; front:number; endpoint:string; signerSecret:string; signerPublic:string; cacheDid:string; cutoff:number; originMs:number;
  index:LeasedIndexV1; grant:string; coupon:string; ticketKey:string; ledgerKey:string; publisherKey:string;
  deposit:string; admission:AdmissionCapabilityV2;
};
export function openSource(input:SourceInput, now:number) {
  const {directory,index} = input;
  const publicKey=Buffer.from(input.signerPublic,'base64');
  const identity={did:publicKeyToDid(publicKey),publicKey,secretKey:Buffer.from(input.signerSecret,'base64')};
  const leased=new LeasedIndexStore();
  leased.load(join(directory,'leased'));
  const current=(publication:string)=>leased.currentByPublication(publication)??undefined;
  const store=new MailboxGenerationStore({directory:join(directory,'mailbox'),relayIdentity:identity,currentIndex:(lease,pub)=>pub?current(pub):leased.currentByLease(lease),
    authorizedIndex:lease=>leased.authorizedByLease(lease),indexForGeneration:g=>leased.byGeneration(g),verifyAdmission:()=>false});
  const journalPath=join(directory,'mailbox','generation-mailbox.ndjson'), witnessPath=join(directory,'witness');
  const watch=publicationWatchService({path:join(directory,'grant'),encryptionKey:Buffer.from(input.ledgerKey,'base64'),identity,endpoint:input.endpoint,
    current,now:()=>now,verifyCoupon:async()=>false,initialize:false});
  const pending=()=>store.fetch(index.mailbox.id,now);
  const witness=(mode:'create-new'|'open-existing')=>openRecoveryWitness({path:witnessPath,journalPath,store,mode});
  function confirmedGrant(){
    if(current(index.publicationId)?.signature!==index.signature || now>=index.expiresAt)return false;
    const recovery=watch.recoverReserved(input.coupon,input.grant,pending);
    return recovery.complete && recovery.tickets.length===1 && recovery.tickets[0].ordinal===1
      && Buffer.from(recovery.tickets[0].token).equals(wakeTicket(Buffer.from(input.ticketKey,'base64url'),1));
  }
  const publisher=(mode:'create-new'|'open-existing')=>openSummaryPublisher({
    directory:join(directory,'publisher'),key:Buffer.from(input.publisherKey,'base64'),identity,store,journalPath,witnessPath,originMs:input.originMs,mode,
    grants:[{id:'one-prepaid-inbox',key:Buffer.from(input.ticketKey,'base64url'),direction:'inbox',clientLeaseId:index.clientLeaseId,
      generationId:createLeasedIndexGenerationIdV1(index),active:confirmedGrant}],
  });
  const fencePath=join(directory,'cut-fence');
  function fenceFields(){
    const w=witness('open-existing').read(),journal=readFileSync(journalPath);
    assert(!w.pending&&!w.poisoned && w.journalBytes===journal.length && w.journalHash===sha(journal),'witness and original journal must agree');
    return {front:input.front,origin:identity.did,cutoff:input.cutoff,originMs:input.originMs,cursor:w.cursor,bytes:journal.length,journalHash:w.journalHash,
      grantHash:sha(input.grant),ticketKeyHash:sha(input.ticketKey)};
  }
  function saveCut(){
    assert.equal(now,input.cutoff);assert.equal(input.cutoff-input.originMs,SUMMARY_INTERVAL_MS);assert(confirmedGrant());
    const raw=serializeMessage(createMessage('fixture-two-origin-private-cut',fenceFields(),identity));
    const fd=openSync(fencePath,'wx',0o600);try{writeFileSync(fd,raw);fsyncSync(fd);}finally{closeSync(fd);}
    const dir=openSync(dirname(fencePath),'r');try{fsyncSync(dir);}finally{closeSync(dir);}
  }
  function assertCut(){
    const fence=parseMessage(readFileSync(fencePath,'utf8'));
    assert(verifyMessage(fence)&&fence.from===identity.did&&fence.type==='fixture-two-origin-private-cut');
    assert.deepEqual(fence.payload,fenceFields(),'original cutoff differs from current witnessed source');assert(confirmedGrant(),'original watch must still authorize this exact pending item');
  }
  function seal(){
    assertCut();const p=publisher('open-existing');
    try{const row=p.seal(now);assert.equal(row.reason,'complete');assert.equal(row.realTickets,1);assertCut();return row.bytes;}finally{p.close();}
  }
  return {identity,store,leased,watch,pending,witness,publisher,confirmedGrant,saveCut,assertCut,seal,current};
}

/** Validate the local source checkpoint before replaying a reused mailbox sequence. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createAdmissionRequestBindingV2, createLeasedIndexV1, createOfflineAckFetchRequestV1, createOfflineFetchRequestV1,
  createOriginalCommitmentV1,generateIdentity,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,
  parseOfflineDiscoveryDepositV1,serializeLeasedIndexOperationV1,
} from '../packages/core/src/index.js';
import { openEncryptedLocalState } from '../packages/core/src/local-encrypted-state.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { FixtureTicketIndex,wakeTicket } from './dec026-feed-tickets.js';
const directory=mkdtempSync(join(tmpdir(),'resonance-source-cursor-'));
const endpoint='wss://source-cursor.example.test/',id=generateIdentity(),keys=generateLeasedIndexKeyMaterialV1();
const funds=await createHandoffAdmission(join(directory,'fund'),endpoint,5);
let now=Date.now();
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',
  derivationId:'feed-cursor',fingerprintEpoch:'pilot-static-v1',fingerprint:randomBytes(64),
  originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:now+600000},keys);
const leased=new LeasedIndexStore();
assert.equal(leased.apply(serializeLeasedIndexOperationV1(index),now).status,'accepted');
const opts={directory:join(directory,'mail'),relayIdentity:id,currentIndex:()=>leased.currentByLease(index.clientLeaseId),
  authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),
  verifyAdmission:()=>false};
let store=new MailboxGenerationStore(opts);
const senderOpts={path:join(directory,'sender'),encryptionKey:randomBytes(32),now:()=>now};
const ownerOpts={path:join(directory,'owner'),encryptionKey:randomBytes(32),now:()=>now};
const sender=OfflineRequestStore.open(senderOpts),owner=OfflineRequestStore.open(ownerOpts);
owner.retainGeneration(index,keys);
const producerKey=randomBytes(32),grantKey=randomBytes(32);
type State={cursor:number;anchor:string;emissions:number;last:string};
function valid(value:unknown):value is State {
  const s=value as State;
  return !!s && Number.isSafeInteger(s.cursor) && s.cursor>=0 && typeof s.anchor==='string'
    && Number.isSafeInteger(s.emissions) && s.emissions>=0 && s.emissions<=16 && typeof s.last==='string';
}
function open(mode:'create-new'|'open-existing') {
  return openEncryptedLocalState<State>({path:join(directory,'checkpoint'),key:producerKey,domain:'fixture-feed-source-anchor',
    initial:{cursor:0,anchor:'',emissions:0,last:''},maxBytes:4096,mode,validate:valid});
}
let journal=open('create-new');
let invalidAnchors=0,localSourceReads=0;
const fingerprint=(raw:unknown)=>createHash('sha256').update(JSON.stringify(raw)).digest('hex');
function step():Buffer|undefined {
  const old=journal.read();
  let cursor=old.cursor,anchor=old.anchor;
  if(cursor) {
    const probe=store.syncEvents(cursor-1,1); localSourceReads++;
    if(probe.nextCursor!==cursor || probe.events.length!==1 || fingerprint(probe.events[0])!==anchor) {
      cursor=0; anchor=''; invalidAnchors++;
    }
  }
  for(let n=0;n<128;n++) {
    const page=store.syncEvents(cursor,1); localSourceReads++;
    if(!page.events.length) break;
    const event=page.events[0]; assert(page.nextCursor>cursor);
    cursor=page.nextCursor;anchor=fingerprint(event);
    if(event.kind!=='deposit' || !store.fetch(index.mailbox.id,now).some(raw=>parseOfflineDiscoveryDepositV1(raw).requestId===event.deposit.requestId)) continue;
    assert(leased.currentByLease(index.clientLeaseId)?.signature===index.signature && now<index.expiresAt);
    const ordinal=old.emissions+1, ticket=wakeTicket(grantKey,ordinal);
    journal.write({cursor,anchor,emissions:ordinal,last:ticket.toString('hex')});
    return ticket;
  }
  journal.write({...old,cursor,anchor});
}
async function offer(life:number) {
  const made=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'synthetic cursor control',replyCapability:'bounded',
    createdAt:now,expiresAt:now+life,destinations:[{relayId:id.did,relayUrl:endpoint}],
    reserveAdmission:r=>funds.senderProvider({relayUrl:endpoint,action:'mailbox-deposit',requestBinding:r.requestBinding})});
  const send=sender.beginSend(made.requestId,made.generationId),deposit=parseOfflineDiscoveryDepositV1(send.depositBytes);
  const cap=sender.reservationFor(made.requestId,made.generationId,id.did,endpoint).admission;
  assert.equal((await funds.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',deposit),now})).status,'accepted');
  const stored=store.depositPreauthorized(send.depositBytes,cap,now);assert(stored.status==='stored' && stored.receipt);
  sender.recordReceipt(made.requestId,stored.receipt);
  return made;
}
const holder=new FixtureTicketIndex<number>();holder.register(4,grantKey,4,()=>now<index.expiresAt);
async function deliver(made:Awaited<ReturnType<typeof offer>>, ticket:Buffer) {
  const hit=holder.eligible(4,ticket);assert(hit);hit.consume();
  const q=createOfflineFetchRequestV1({index,createdAt:now,expiresAt:now+9000},keys);
  const binding=createAdmissionRequestBindingV2('mailbox-fetch',q);
  const cap=funds.receiverProvider({relayUrl:endpoint,action:'mailbox-fetch',requestBinding:binding});assert(cap);
  assert.equal((await funds.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-fetch',requestBinding:binding,now})).status,'accepted');
  const records=store.fetch(q.mailboxId,now);assert.equal(records.length,1);
  const received=owner.receive(records[0],now,{relayId:id.did,relayUrl:endpoint});
  assert.equal(store.acknowledge(received.ackBytes,now).status,'acknowledged');owner.markAcknowledged(received.ackBytes);
  const row=sender.listOutbox().find(r=>r.requestId===made.requestId);assert(row);
  const secretKey=Buffer.from(row.senderSecretKey,'base64url');
  const sq=createOfflineAckFetchRequestV1({offlineRequestId:made.requestId,clientLeaseId:row.clientLeaseId,generationId:made.generationId,
    createdAt:now,expiresAt:now+9000},{secretKey,publicKey:secretKey.subarray(32)});
  const sb=createAdmissionRequestBindingV2('mailbox-fetch',sq),sc=funds.senderProvider({relayUrl:endpoint,action:'mailbox-fetch',requestBinding:sb});assert(sc);
  assert.equal((await funds.destinationVerifier.verifyAndSpend(sc,{action:'mailbox-fetch',requestBinding:sb,now})).status,'accepted');
  const ack=store.fetchAck(sq,now);assert(ack.status==='acknowledged' && ack.ackBytes===received.ackBytes);
  sender.recordGenerationAck(made.requestId,ack.ackBytes);
}
try {
  const first=await offer(1000), firstTicket=step();assert(firstTicket);
  const firstDepositCheckpoint=journal.read();
  await deliver(first,firstTicket);assert.equal(step(),undefined);
  const checkpointBeforeCompaction=journal.read().cursor;
  now+=2000;store.compact(now);store=new MailboxGenerationStore(opts);
  journal.close();journal=open('open-existing');
  const next=await offer(60000);
  const stale=store.syncEvents(checkpointBeforeCompaction,1);
  const afterCompactSequence=store.syncEvents(0,1).nextCursor;
  const atReusedSequence=store.syncEvents(firstDepositCheckpoint.cursor-1,1);
  assert(atReusedSequence.events.length===1 && atReusedSequence.nextCursor===firstDepositCheckpoint.cursor &&
    fingerprint(atReusedSequence.events[0])!==firstDepositCheckpoint.anchor,'same sequence now refers to a different committed deposit');
  assert(stale.events.length===0 && afterCompactSequence<=checkpointBeforeCompaction && store.fetch(index.mailbox.id,now).length===1,
    'numeric cursor hides independently committed live deposit after source compaction');
  const second=step();assert(second && invalidAnchors===1 && !firstTicket.equals(second));
  // Restart after the producer atomically persists the new cursor and ticket, before signaling.
  journal.close();journal=open('open-existing');
  const replay=Buffer.from(journal.read().last,'hex');assert(replay.equals(second));
  await deliver(next,replay);assert(!holder.eligible(4,replay));
  assert(owner.listInbox().length===2 && owner.pendingAcks().length===0 && sender.listOutbox().every(r=>r.state==='acknowledged'));
  console.log(JSON.stringify({kind:'existing-source-compaction-counterexample',qualified:false,checkpointBeforeCompaction,afterCompactSequence,
    sameSequenceDifferentEvent:true,bareCursorEvents:stale.events.length,liveDepositsDuringFalseEmpty:1,invalidAnchors,localSourceReads,
    grantEmissions:journal.read().emissions,confirmedOriginalRequests:2,ordinaryAdmissions:funds.stats(),
    boundary:'Single original local journal, trusted local encrypted saved event digest. A missing/replaced anchor triggers bounded replay from zero; grant ordinals are independent of mailbox sequence. This detects this compaction case, not Byzantine rollback/replica fork or complete recovery of pruned history.'},null,2));
} finally {journal.close();sender.close();owner.close();await funds.close();rmSync(directory,{recursive:true,force:true});}

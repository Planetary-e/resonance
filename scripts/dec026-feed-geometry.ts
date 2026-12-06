/** Full feed socket geometry and two causal wake queues. Data operations use the original stores via local calls. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createAdmissionRequestBindingV2, createLeasedIndexV1, createOfflineAckFetchRequestV1, createOfflineFetchRequestV1,
  createOriginalCommitmentV1, generateIdentity, generateLeasedIndexKeyMaterialV1, generateOriginalCommitmentKeyV1,
  parseOfflineDiscoveryDepositV1, secretboxDecrypt, secretboxEncrypt, serializeLeasedIndexOperationV1,
  verifyOfflineAckFetchRequestV1, verifyOfflineFetchRequestV1,
} from '../packages/core/src/index.js';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { MailboxGenerationStore } from '../packages/relay/src/mailbox-generation-store.js';
import { deriveTicketKey, FixtureTicketIndex, FixtureTicketJournal, wakeTicket } from './dec026-feed-tickets.js';
import { openGeometryFeed } from './dec026-feed-geometry-wire.js';

const width = Number(process.argv[2]);
const args=process.argv.slice(3);
const ticketMode=args.includes('--tickets'), preserveOrigin=args.includes('--signed');
assert([2,4].includes(width) && (!ticketMode || width===2) && args.every(x=>['--tickets','--signed'].includes(x))
  && args.length===new Set(args).size,'pass 2 or 4, optionally --signed, optionally --tickets for width 2');
const root = mkdtempSync(join(tmpdir(),'resonance-common-wave-'));
const frontCount=5, pairCount=8, totalTicks=12;
const rssBefore=process.memoryUsage.rss();
const now=()=>Date.now();
function makePair(id:number) {
  const keys=generateLeasedIndexKeyMaterialV1();
  const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',
    derivationId:'feed-geometry',fingerprintEpoch:'pilot-static-v1',fingerprint:randomBytes(64),
    originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),createdAt:now()-1000,expiresAt:now()+600_000},keys);
  const ownerOpts={path:join(root,'owner-'+id),encryptionKey:randomBytes(32),now};
  const senderOpts={path:join(root,'sender-'+id),encryptionKey:randomBytes(32),now};
  const owner=OfflineRequestStore.open(ownerOpts),sender=OfflineRequestStore.open(senderOpts);
  owner.retainGeneration(index,keys);
  return {index,keys,owner,sender,ownerOpts,senderOpts,requestId:'',ack:'',settling:undefined as Promise<void>|undefined,
    deposits:[] as number[],ownerCommits:[] as number[],relayAcks:[] as number[],senderAck:0};
}
async function makeFront(id:number) {
  const identity=generateIdentity(), endpoint='wss://geometry-'+id+'.example.test/', leased=new LeasedIndexStore();
  const credentials=await createHandoffAdmission(join(root,'funding-'+id),endpoint,16);
  const options={directory:join(root,'mail-'+id),relayIdentity:identity,
    currentIndex:(lease:string,pub?:string)=>pub?leased.currentByPublication(pub):leased.currentByLease(lease),
    authorizedIndex:(lease:string)=>leased.authorizedByLease(lease),indexForGeneration:(gen:string)=>leased.byGeneration(gen),
    verifyAdmission:()=>false};
  return {identity,endpoint,leased,credentials,options,store:new MailboxGenerationStore(options),queue:[] as Buffer[]};
}
type Watch={localId:string; key:Buffer; pair:number; front:number; sender:boolean; seen:boolean};
const pairs=Array.from({length:pairCount},(_,i)=>makePair(i));
const fronts:Awaited<ReturnType<typeof makeFront>>[]=[];
const watches=Array.from({length:pairCount*2},(_,id)=>Array.from({length:165},(_,f):Watch=>
  ({localId:String(f),key:randomBytes(32),pair:id%pairCount,front:f<frontCount?f:-1,sender:id>=pairCount,seen:false})));
const caches:FixtureTicketIndex<Watch>[]=[];
const journals:FixtureTicketJournal[]=[];
let initializedTickets=0, lookups=0;
function installTickets() {
  for(const [id,entries] of watches.entries()) {
    const cache=new FixtureTicketIndex<Watch>(), journal=new FixtureTicketJournal(join(root,'ticket-'+id));
    const pair=pairs[id%pairCount];
    for(const [offset,w] of entries.entries()) {
      const front=offset%frontCount;
      w.key=deriveTicketKey(w.key,fronts[front].identity.did,pair.index.signature,w.sender?'sender-ack':'inbox',
        randomBytes(24).toString('hex'),pair.index.expiresAt);
      cache.register(front,w.key,w,()=>now()<pair.index.expiresAt &&
        fronts[front].leased.currentByPublication(pair.index.publicationId)?.signature===pair.index.signature,
        journal.state(String(offset)).last);
      initializedTickets+=16;
    }
    caches.push(cache); journals.push(journal);
  }
}
let origin=0,opens=0,matched=0,issuedSenderReads=0;
const elapsed=()=>Math.round(performance.now()-origin);
function enqueue(id:number,front:number) {
  if(ticketMode) {
    // One healthy event per distinct grant in this wave. Retry ordinals are exercised separately.
    fronts[front].queue.push(wakeTicket(watches[id][front].key,1)); return;
  }
  const clear=randomBytes(24); clear.writeUInt32BE(1);
  const sealed=secretboxEncrypt(clear,watches[id][front].key);
  fronts[front].queue.push(Buffer.concat([sealed.nonce,sealed.ciphertext]));
}
async function spendRead(front:typeof fronts[number],sender:boolean,q:unknown) {
  const binding=createAdmissionRequestBindingV2('mailbox-fetch',q);
  const source=sender?front.credentials.senderProvider:front.credentials.receiverProvider;
  const cap=source({relayUrl:front.endpoint,action:'mailbox-fetch',requestBinding:binding});
  assert(cap,'funded scoped read');
  const result=await front.credentials.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-fetch',requestBinding:binding,now:now()});
  assert.equal(result.status,'accepted');
}
function ackQuery(pair:typeof pairs[number]) {
  const row=pair.sender.listOutbox().find(r=>r.requestId===pair.requestId);
  assert(row);
  const secretKey=Buffer.from(row.senderSecretKey,'base64url');
  return createOfflineAckFetchRequestV1({offlineRequestId:row.requestId,clientLeaseId:row.clientLeaseId,
    generationId:row.generations[0].generationId,createdAt:now(),expiresAt:now()+9000},{secretKey,publicKey:secretKey.subarray(32)});
}
async function react(w:Watch) {
  const pair=pairs[w.pair],front=fronts[w.front];
  assert(front.leased.currentByPublication(pair.index.publicationId)?.signature===pair.index.signature && now()<pair.index.expiresAt);
  if(w.sender) {
    // All five notifications occupy public slots. The first matching front
    // provides the exact ACK; settled receipts do not authorize further reads.
    if(pair.senderAck) return;
    if(pair.settling) return pair.settling;
    pair.settling=(async()=>{
      const q=ackQuery(pair); assert(verifyOfflineAckFetchRequestV1(q));
      await spendRead(front,true,q); issuedSenderReads++;
      const ack=front.store.fetchAck(q,now());
      assert(ack.status==='acknowledged' && ack.ackBytes===pair.ack);
      pair.sender.recordGenerationAck(pair.requestId,ack.ackBytes);
      pair.senderAck=elapsed();
    })();
    try { await pair.settling; } finally { pair.settling=undefined; }
    return;
  }
  const q=createOfflineFetchRequestV1({index:pair.index,createdAt:now(),expiresAt:now()+9000},pair.keys);
  assert(verifyOfflineFetchRequestV1(q));
  await spendRead(front,false,q);
  assert(now()<q.expiresAt);
  const bytes=front.store.fetch(q.mailboxId,now());
  assert.equal(bytes.length,1);
  const delivery=pair.owner.receive(bytes[0],now(),{relayId:front.identity.did,relayUrl:front.endpoint});
  pair.ownerCommits.push(elapsed());
  if(pair.ack) assert.equal(delivery.ackBytes,pair.ack);
  pair.ack=delivery.ackBytes;
  assert.equal(front.store.acknowledge(delivery.ackBytes,now()).status,'acknowledged');
  pair.relayAcks.push(elapsed());
  enqueue(w.pair+pairCount,w.front);
  pair.owner.markAcknowledged(delivery.ackBytes);
}
const jobs:Promise<void>[]=[];
let error:unknown;
function submit(job:Promise<void>) {jobs.push(job.catch(failure=>{error??=failure;}));}
function receive(id:number,frame:Buffer) {
  if(ticketMode) {
    for(let offset=0;offset<frame.length;offset+=32) {
      lookups++;
      const front=Math.floor(offset/(64*width));
      const hit=caches[id].eligible(front,frame.subarray(offset,offset+32));
      if(!hit) continue;
      assert(hit.scope.front===front);
      const scope=hit.scope.localId;
      if(!journals[id].claim(scope,hit.ordinal)) continue;
      hit.consume(); matched++;
      submit(react(hit.scope).then(()=>journals[id].completed(scope,hit.ordinal)));
    }
    return;
  }
  for(let offset=0;offset<frame.length;offset+=64) {
    const cell=frame.subarray(offset,offset+64);
    for(const w of watches[id]) {
      opens++;
      const plain=secretboxDecrypt(cell.subarray(24),cell.subarray(0,24),w.key);
      if(!plain) continue;
      assert(w.front>=0 && Buffer.from(plain).readUInt32BE()===1 && !w.seen);
      w.seen=true; matched++; submit(react(w));
    }
  }
}
async function offer(id:number) {
  const pair=pairs[id];
  const made=pair.sender.createDeposit({index:pair.index,requestNonce:randomBytes(16),payload:'synthetic simultaneous request',
    replyCapability:'bounded reply',createdAt:now(),expiresAt:now()+60000,
    destinations:fronts.map(f=>({relayId:f.identity.did,relayUrl:f.endpoint})),
    reserveAdmission:r=>{
      const f=fronts.find(f=>f.endpoint===r.relayUrl); assert(f);
      return f.credentials.senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding});
    }});
  pair.requestId=made.requestId;
  const send=pair.sender.beginSend(made.requestId,made.generationId),deposit=parseOfflineDiscoveryDepositV1(send.depositBytes);
  await Promise.all(fronts.map(async(front,i)=>{
    const cap=pair.sender.reservationFor(made.requestId,made.generationId,front.identity.did,front.endpoint).admission;
    const verified=await front.credentials.destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',
      requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',deposit),now:now()});
    assert.equal(verified.status,'accepted');
    const result=front.store.depositPreauthorized(send.depositBytes,cap,now());
    assert(result.status==='stored' && result.receipt);
    pair.deposits.push(elapsed()); enqueue(id,i);
    pair.sender.recordReceipt(made.requestId,result.receipt);
  }));
}
let wire:Awaited<ReturnType<typeof openGeometryFeed>>|undefined;
try {
  for(let f=0;f<frontCount;f++) {
    const front=await makeFront(f); fronts.push(front);
    for(const p of pairs) assert.equal(front.leased.apply(serializeLeasedIndexOperationV1(p.index),now()).status,'accepted');
  }
  const rssFunded=process.memoryUsage.rss(), indexStarted=performance.now();
  if(ticketMode) installTickets();
  const ticketSetupMs=ticketMode?Math.round(performance.now()-indexStarted):0, rssAfterIndex=process.memoryUsage.rss();
  wire=await openGeometryFeed(width,receive,preserveOrigin);
  const rssAfterConnect=process.memoryUsage.rss();
  // Flush TLS tickets with a positive dummy batch before measuring the steady stream.
  const pad=()=>randomBytes(width*64);
  wire.publish(fronts.map(pad));
  await delay(500);
  wire.verify(1);
  const before=wire.bytes();
  const rows=[]; let rssPeak=rssAfterConnect;
  const cpu=process.cpuUsage();
  origin=performance.now();
  for(let i=0;i<pairCount;i++) submit(offer(i));
  for(let tick=1;tick<=totalTicks;tick++) {
    await delay(Math.max(0,origin+tick*1000-performance.now()));
    const queued=fronts.map(f=>f.queue.length);
    const itemBytes=ticketMode?32:64;
    const frames=fronts.map(f=>Buffer.concat(Array.from({length:width*64/itemBytes},()=>f.queue.shift()??randomBytes(itemBytes))));
    wire.publish(frames);
    rows.push({tick,publishedMs:elapsed(),queuedBefore:queued});
    rssPeak=Math.max(rssPeak,process.memoryUsage.rss());
  }
  // Count every outstanding asynchronous reaction before closing the original stores.
  const expectedCells=16*(totalTicks+1)*5*width;
  for(let i=0;i<100 && (ticketMode?lookups<2*expectedCells:opens<165*expectedCells);i++) await delay(25);
  await Promise.all(jobs);
  if(error) throw error;
  wire.verify(totalTicks+1);
  assert(fronts.every(f=>!f.queue.length) && matched===80 && issuedSenderReads===8);
  assert.equal(opens,ticketMode?0:expectedCells*165);
  assert.equal(lookups,ticketMode?2*expectedCells:0);
  if(ticketMode) for(let id=0;id<16;id++) {
    const ledger=new FixtureTicketJournal(join(root,'ticket-'+id));
    for(let front=0;front<5;front++) assert.deepEqual(ledger.state(String(front)),{last:1,pending:false});
  }
  const windowBytes=wire.bytes()-before, used=process.cpuUsage(cpu);
  const finishedWire=wire; wire=undefined;
  const closed=await finishedWire.closed();
  for(const front of fronts) {
    const reopened=new MailboxGenerationStore(front.options);
    for(const pair of pairs) {
      assert.equal(reopened.fetch(pair.index.mailbox.id,now()).length,0);
      const ack=reopened.fetchAck(ackQuery(pair),now());
      assert(ack.status==='acknowledged' && ack.ackBytes===pair.ack);
    }
  }
  const admissions=fronts.map(f=>f.credentials.stats());
  assert.equal(admissions.reduce((n,a)=>n+(a['mailbox-fetch:accepted']??0),0),48);
  assert.equal(admissions.reduce((n,a)=>n+(a['mailbox-deposit:accepted']??0),0),40);
  const byPair=pairs.map(p=>{
    assert(p.deposits.length===5 && p.relayAcks.length===5 && p.ownerCommits.length===5 && p.senderAck);
    // Reopen independent encrypted snapshots, checking bytes and local deduplication.
    p.owner.close(); p.sender.close();
    const owner=OfflineRequestStore.open(p.ownerOpts),sender=OfflineRequestStore.open(p.senderOpts);
    try {
      assert.equal(owner.listInbox().length,1); assert.equal(owner.pendingAcks().length,0);
      assert(sender.listOutbox().some(r=>r.requestId===p.requestId && r.state==='acknowledged' && r.generations[0].ackBytes===p.ack));
    } finally {owner.close();sender.close();}
    return {firstDepositMs:Math.min(...p.deposits),allDepositsMs:Math.max(...p.deposits),firstInboxMs:Math.min(...p.ownerCommits),
      firstRelayAckMs:Math.min(...p.relayAcks),allFiveRelayAcksMs:Math.max(...p.relayAcks),senderConfirmedMs:p.senderAck,
      completeMs:Math.max(p.senderAck,...p.relayAcks)};
  });
  const healthy=byPair.map(p=>p.completeMs);
  console.log(JSON.stringify({kind:'common-feed-full-geometry-local-data-wave',qualified:false,width,fronts:5,entries:3,clients:16,
    cadenceMs:1000,ticks:totalTicks,rows,byPair,within10Seconds:healthy.filter(t=>t<=10000).length,
    within6Seconds:healthy.filter(t=>t<=6000).length,candidate:ticketMode?'two-32-byte-tickets-per-cell':'one-64-byte-sealed-wake-per-cell',secretboxOpenAttempts:opens,matchedSignals:matched,ticketLookups:lookups,initializedTickets,ticketSetupMs,
    chargedOwnerFetches:40,chargedSenderAckFetches:issuedSenderReads,chargedDeposits:40,localInboxRows:8,originalReplicaAcks:40,exactRelayAcksAfterReopen:40,admissions,
    feedOnly:{endToEndSignedOrigins:preserveOrigin,publicHeaderAndSignatureBytesPerFront:preserveOrigin?80:0,warmIntervalBytes:windowBytes,observedBytesPerTick:windowBytes/totalTicks,...closed},
    rssBytes:{beforeFunding:rssBefore,afterFunding:rssFunded,afterTicketIndex:rssAfterIndex,afterConnect:rssAfterConnect,observedPeakOverTicks:rssPeak},
    waveCpuUs:used,clock:'All eight offers share an origin one full tick before the first scheduled wave batch; a prior padding batch calibrated the wire. Queueing, blind spend, both causal wake queues and original ACK persistence included.',
    boundary:'31 verified WSS connections and independent TCP proxies carry all feed cells. Deposit, targeted fetch, recipient ACK and sender ACK fetch use real stores and configured admission in-process. Each front has two shared fixture wallets; wake grants and setup preinstalled. Healthy eight-pair burst only; no deployed RTT, native packet or full memory qualification.'},null,2));
} finally {
  if(wire) await wire.closed();
  for(const p of pairs) {p.owner.close();p.sender.close();}
  for(const f of fronts) await f.credentials.close();
  rmSync(root,{recursive:true,force:true});
}

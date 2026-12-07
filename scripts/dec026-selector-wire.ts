/** Frozen 31-link comparison. Only public WSS feed records vary in size. */
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {generateIdentity} from '../packages/core/src/index.js';
import {deriveTicketKey,wakeTicket} from './dec026-feed-tickets.js';
import {compactFeedReader} from './dec026-two-origin-compact-feed.js';
import {openGeometryFeed} from './dec026-feed-geometry-wire.js';
import {selectorCodec,LocalSelectorIndex,type SelectorBytes} from './dec026-selector-format.js';
import {selectorCustody} from './dec026-selector-custody.js';

const identities=Array.from({length:5},()=>generateIdentity()),epoch=randomBytes(8),secrets=[randomBytes(32),randomBytes(32)];
const tokens=secrets.map((s,i)=>wakeTicket(deriveTicketKey(s,identities[i].did,'active-generation-'+i,i?'receipt':'inbox','fixture-route-'+i,Date.now()+600000),1));
const rounds:Buffer[][][]=Array.from({length:12},()=>Array.from({length:5},()=>Array.from({length:4},()=>randomBytes(32))));
rounds[2][0][2]=tokens[0];rounds[3][1][3]=tokens[1];rounds[5][0][2]=tokens[0];
function localControls(bytes:SelectorBytes){
  const index=new LocalSelectorIndex(bytes),key=randomBytes(32);let current=true;
  const full=Buffer.from(key),other=Buffer.from(key);other[31]^=1;
  assert.equal(index.register(0,full,'first',1,()=>current),'registered');
  assert.equal(index.register(0,other,'second',1,()=>current),'registered');
  const prefix=full.subarray(0,bytes);
  const two=index.inspect(0,prefix,true);
  assert.deepEqual(two,bytes===20?{kind:'ambiguous-needs-reconciliation',work:['first','second']}:{kind:'needs-paid-reconciliation',work:['first']});
  assert.equal(index.inspect(1,prefix,true).kind,'no-hint');
  current=false;assert.equal(index.inspect(0,prefix,true).kind,'no-hint');
  const zeros=Buffer.alloc(32);zeros[31]=bytes===20?1:0;
  assert.equal(index.register(0,zeros,'zero',1,()=>true),'needs-paid-reconciliation');
  assert.equal(index.inspect(0,Buffer.alloc(bytes),false).kind,'unknown-origin');
  assert.equal(index.inspect(0,Buffer.alloc(bytes),true).kind,'no-hint');
  assert.equal(index.inspect(0,Buffer.from(prefix),false).kind,'unknown-origin');
  return {distinctFullValues:!full.equals(other),forcedCommon20BytePrefix:full.subarray(0,20).equals(other.subarray(0,20)),resolution:two.kind,
    affectedEligibleScopeCount:two.work.length,reservedZeroPrefixPending:true,missingZeroSlotsProduceNoHints:true,withdrawnAndWrongOriginNoHint:true};
}
function codecControls(bytes:SelectorBytes){
  const {codec,signForNegative}=selectorCodec(bytes,identities,epoch),payload=randomBytes(4*bytes),record=codec.encode(0,1,payload);
  const altered=Buffer.from(record);altered[30]^=1;assert.throws(()=>codec.decode(0,1,altered));
  assert.throws(()=>codec.decode(1,1,record));
  const other=selectorCodec(bytes===20?32:20,identities,epoch).codec;assert.throws(()=>other.decode(0,1,record));
  const wrongHeader=Buffer.from(record.subarray(0,-64));wrongHeader[14]=bytes===20?1:2;
  const wrongFormat=signForNegative(0,wrongHeader);assert.throws(()=>codec.decode(0,1,wrongFormat));
  assert.throws(()=>selectorCodec(bytes,identities,randomBytes(8)).codec.decode(0,1,record));
  const read=compactFeedReader(0,0,codec.recordSize,codec.decode);assert.throws(()=>read(record.subarray(16)));assert(read(record).equals(record));
  const next=codec.encode(0,2,payload),later=codec.encode(0,3,payload);
  assert.throws(()=>read(record.subarray(16)));assert.throws(()=>read(later.subarray(16)));assert(read(next.subarray(16)).equals(next));
  const resume=compactFeedReader(0,2,codec.recordSize,codec.decode);assert.throws(()=>resume(later.subarray(16)));assert(resume(later).equals(later));
  return {originalFullEd25519SignatureBytes:record.length-16-payload.length,versionSigned:true,wrongFormatEvenWithAuthenticSignatureRefused:true,
    wrongOriginAndEpochRefused:true,alteredPayloadRefused:true,streamGapReplayAndUnanchoredResumeRefused:true};
}
async function run(bytes:SelectorBytes){
  const directory=mkdtempSync(join(tmpdir(),'res-selector-feed-')),original=selectorCodec(bytes,identities,epoch),codec=original.codec;
  const custody=selectorCustody(directory,identities,codec,bytes);
  const colliding=Buffer.from(tokens[0]);colliding[31]^=1;
  custody.track('original-owner',0,tokens[0],()=>true);custody.track('original-sender',1,tokens[1],()=>true);
  custody.track('different-full-value',0,colliding,()=>true);
  assert.throws(()=>custody.stage(0,3,rounds[2][0],[{id:'different-full-value',slot:2}]),/exact privately scheduled obligation/);
  const marks=Array.from({length:16},()=>[] as boolean[][]),indexes=Array.from({length:16},()=>new LocalSelectorIndex(bytes));
  for(let i=0;i<2;i++)indexes[i].register(i,tokens[i],i?'sender':'owner',1,()=>true);
  const hits:{desktop:number;front:number;tick:number;kind:string}[]=[],unknown:number[]=Array(16).fill(0);
  let tick=0;
  const feed=await openGeometryFeed(2,(id,payload)=>{
    const history=marks[id],round=history.length,present=history[round-1];assert.equal(payload.length,5*4*bytes);
    for(let front=0;front<5;front++){
      const body=payload.subarray(front*4*bytes,(front+1)*4*bytes);if(!present[front]){assert(body.every(b=>b===0));unknown[id]++;}
      for(let pos=0;pos<4;pos++){
        const match=indexes[id].inspect(front,body.subarray(pos*bytes,(pos+1)*bytes),present[front]);
        if(match.work.length)hits.push({desktop:id,front,tick:round,kind:match.kind});
      }
    }
  },true,custody,false,{publicReanchor:true,available:front=>front!==2||tick!==10&&tick!==11,mark:(id,t,p)=>{assert.equal(marks[id].length,t-1);marks[id].push([...p]);}});
  let closed=false;
  try{
    const start=performance.now(),times=[];
    for(tick=1;tick<=12;tick++){
      await delay(Math.max(0,start+(tick-1)*1000-performance.now()));
      times.push(Number((performance.now()-start).toFixed(2)));
      const frames=rounds[tick-1].map((cells,front)=>{
        if(front===2&&(tick===10||tick===11))return Buffer.alloc(4*bytes);
        const due=front===0&&(tick===3||tick===6)?[{id:'original-owner',slot:2}]:front===1&&tick===4?[{id:'original-sender',slot:3}]:[];
        return custody.stage(front,tick,cells,due);
      });
      feed.publish(frames);await delay(400);feed.verify(tick);
    }
    const tickBytes=feed.tickBytes(),reverseBytes=feed.receiptStreamBytes(),losses=feed.custodyLosses();
    for(const seen of marks)seen.forEach((v,i)=>assert.deepEqual(v,[true,true,i!==9&&i!==10,true,true]));
    assert.deepEqual(unknown,Array(16).fill(2));
    assert.deepEqual(hits.map(h=>[h.desktop,h.front,h.tick,h.kind]),[[0,0,3,'needs-paid-reconciliation'],[1,1,4,'needs-paid-reconciliation'],[0,0,6,'already-pending']]);
    assert.deepEqual(custody.stats().verified,Array(5).fill(12));assert.equal(custody.stats().signatures,58);
    for(const absent of [10,11])assert.throws(()=>custody.read(2,absent));const resumed=custody.read(2,12);assert.equal(codec.decode(2,12,resumed).length,4*bytes);
    const signature=custody.persist(2,12,resumed,true);assert(custody.check(2,resumed,signature));
    assert(!custody.check(1,resumed,signature));assert.throws(()=>custody.persist(2,12,codec.encode(2,12,randomBytes(4*bytes)),true));
    assert.throws(()=>custody.waitFor(0,tokens[0],new AbortController().signal),/exact private binding/);
    assert(custody.confirmed('original-owner')&&custody.confirmed('original-sender')&&!custody.confirmed('different-full-value'));
    const healthyShort=[2,3,4,6,7,8].map(t=>tickBytes[t-1]),sourceReanchor=[5,9].map(t=>tickBytes[t-1]);
    assert(new Set(healthyShort).size===1&&new Set(sourceReanchor).size===1,'unexpected healthy byte dispersion');
    closed=true;const throughClose=await feed.closed();assert.equal(throughClose.connections,31);
    return {selectorBytes:bytes,version:bytes===32?1:2,slots:4,bodyBytes:4*bytes,fullRecordBytes:codec.recordSize,compactRecordBytes:codec.recordSize-16,
      cadenceMs:1000,observedTickStartsMs:times,tickBytes,initialAnchorTickBytes:tickBytes[0],healthyShortTickBytes:healthyShort[0],periodicSourceAnchorTickBytes:sourceReanchor[0],
      receivedCustodySignatures:custody.stats().signatures,receiptReturnEncryptedTcpBytes:reverseBytes,strictNaturalClosure:throughClose,
      verifiedOriginalSignaturesAtReceiver:true,cacheBytesPerRecord:resumed.length,designatedCacheIsExact:true,
      unknownOriginRoundsPerDesktop:unknown,gapRounds:[10,11],resumedOriginRound:12,custodyLosses:losses,localReconciliationHints:hits,authorizedOrPaidCallsFromHints:0,
      exactPrivateBinding:{confirmedOriginalOperations:2,differentFullValueWithSame20BPrefixConfirmed:false,bindingSurvivesProcessRestart:false},localControls:localControls(bytes),formatControls:codecControls(bytes)};
  }finally{if(!closed)await feed.closed();rmSync(directory,{recursive:true,force:true});}
}
const arms=[];for(const width of [32,20] as const)arms.push(await run(width));
const [a,b]=arms;
const measured={initialAnchor:a.initialAnchorTickBytes-b.initialAnchorTickBytes,healthyShort:a.healthyShortTickBytes-b.healthyShortTickBytes,
  periodicSourceReanchor:a.periodicSourceAnchorTickBytes-b.periodicSourceAnchorTickBytes};
const relevant=['scripts/dec026-selector-format.ts','scripts/dec026-selector-custody.ts','scripts/dec026-selector-wire.ts','scripts/dec026-feed-geometry-wire.ts',
  'scripts/dec026-two-origin-live-custody.ts','scripts/dec026-two-origin-compact-feed.ts','scripts/dec026-feed-origin-batch.ts','scripts/dec026-feed-tickets.ts','scripts/dec026-closed-stream-proxy.ts'];
console.log(JSON.stringify({kind:'matched-signed-public-selector-width',qualified:false,arms,measuredSavingsEncryptedTcpBytesPerTick:measured,
  measuredShortAndPeriodicMixtureBytesPerSecond:(3*b.healthyShortTickBytes+b.periodicSourceAnchorTickBytes)/4,
  originalShortAndPeriodicMixtureBytesPerSecond:(3*a.healthyShortTickBytes+a.periodicSourceAnchorTickBytes)/4,
  source:relevant.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')})),
  limits:['Actual localhost verified TLS/WS, 31 counted transparent streams per arm through natural close. Counts encrypted TCP stream bytes, excluding IP/TCP headers, retransmissions and deployed networks.',
    'Each short selector is a paid-reconciliation hint only. Eight offered paid-path tests or new funded grant installation were not rerun. The source-side full-token/operation-to-signed-row mapping was exercised with two fixture obligations; a common public prefix could not release the wrong full-token wait. The mapping is in-memory; unresolved work still requires the original durable source after process loss.',
    'Missing source and synthetic reserved-zero/matching-prefix controls retain pending work. The forced collision uses two distinct artificial 32-byte values, not a purported natural HMAC collision. Future sizing must account for authentic and adversarial false positives and additional paid work.',
    'Only wake hints were shortened. Original 32-byte secret keys, 64-byte Ed25519 signatures, separate archive domains and original mailbox/ACK validations remain separate. Matching the same full values across both experimental formats reveals a prefix relationship if co-published. No K6 or crypto-equivalence claim.',
    'Reanchoring a current missing source after ticks 10–11 does not certify its missing history. No six-hour elapsed behavior, native resource bound, full forecast or GO is proven.']},null,2));

/** Finite candidate for binding a sealed summary to the still-open live interval. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { generateIdentity, sign, verify, type Identity } from '../packages/core/src/index.js';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';
import { wakeTicket } from './dec026-feed-tickets.js';
import { encodeSummaryPage, openSignedSummaryBody, SUMMARY_INTERVAL_MS,
  SUMMARY_RETENTION_MS, SUMMARY_FRESHNESS_GRACE_MS } from './dec026-recovery-summary.js';
import { publishOnce } from './dec026-gap-periodic-wire.js';
import { measureBridgeTransfer } from './dec026-gap-bridge-wire.js';
import { FixturePublicReplayLog } from './dec026-public-replay-log.js';

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest();
const fold = (prior: Buffer, record: Buffer) => sha(Buffer.concat([prior, sha(record)]));
const MAX_TAIL = (SUMMARY_INTERVAL_MS + SUMMARY_FRESHNESS_GRACE_MS) / 1000;
const CUTOFF_TICK = 21600;
const TAIL = MAX_TAIL - 1;
const headMs = Math.floor(Date.now() / 1000) * 1000;
const cutoffMs = headMs - TAIL * 1000;
const epoch = randomBytes(16), empty = Buffer.alloc(32);
const signers = Array.from({length: 5}, () => generateIdentity());
const codec = fixtureOriginBatches(2);
const archive = new FixturePublicReplayLog(codec, MAX_TAIL);
const incomingKey = randomBytes(32);
const wanted = wakeTicket(incomingKey, 1);
const coarseStart = cutoffMs - 36 * SUMMARY_INTERVAL_MS;
const coarseHistory = signers.map(identity => {
  const pages: Buffer[] = [];
  let previousDigest: Buffer = empty;
  for (let sequence = 1; sequence <= 36; sequence++) {
    const to = coarseStart + sequence * SUMMARY_INTERVAL_MS;
    const raw = encodeSummaryPage({identity, epoch, sequence, from: to - SUMMARY_INTERVAL_MS, to, issuedAt: to,
      expiresAt: to + SUMMARY_RETENTION_MS + SUMMARY_FRESHNESS_GRACE_MS, previousDigest, complete: true, tickets: []});
    pages.push(raw);
    previousDigest = sha(raw);
  }
  return pages;
});
const coarsePages = coarseHistory.map(rows => rows[35]);
const saved = coarseHistory.map(rows => sha(rows[0])); // trusted before disconnect
function coarseRange(front: number, rows: Buffer[], after: number, prior: Buffer, now: number) {
  assert(rows.length === 36-after && rows.length > 0);
  let link: Buffer = prior;
  for (const [i,row] of rows.entries()) {
    const signed = openSignedSummaryBody(row, signers[front].did,1);
    const sequence = after+i+1;
    assert(signed.sequence === sequence && signed.epoch.equals(epoch) && signed.previousDigest.equals(link));
    assert(signed.from === coarseStart+(sequence-1)*SUMMARY_INTERVAL_MS && signed.to === coarseStart+sequence*SUMMARY_INTERVAL_MS);
    assert(signed.complete && signed.issuedAt <= now && now < signed.expiresAt, 'valid required coarse prefix at consumption time');
    link = sha(row);
  }
  return link;
}
const cursorRecords: Buffer[] = [];
const chains: Buffer[] = [];
let lastRows: Buffer[] = [];
for (let offset = 0; offset <= TAIL; offset++) {
  const sequence = CUTOFF_TICK + offset;
  lastRows = signers.map((_, f) => {
    const payload = randomBytes(128);
    if (f === 4 && offset === TAIL - 1) wanted.copy(payload, 64);
    const record = codec.encode(f, sequence, payload);
    if (!offset) {
      cursorRecords[f] = record;
      chains[f] = sha(record);
    } else chains[f] = fold(chains[f], record);
    return record;
  });
  archive.append(sequence, Buffer.concat(lastRows));
}
const retained = archive.read(CUTOFF_TICK, CUTOFF_TICK + TAIL);
type Header = {coarseSequence?: number; kind: 'cut' | 'head'; front: number; ready: boolean; at: number; tick: number;
  liveEpoch: Buffer; coarseDigest: Buffer; reference: Buffer; chain: Buffer};
function encode(h: Header, identity: Identity) {
  const raw = Buffer.alloc(192);
  raw.write('DGB1'); raw[4] = h.kind === 'cut' ? 1 : 2; raw[5] = h.front; raw[6] = Number(h.ready); raw[7] = 2;
  raw.writeBigUInt64BE(BigInt(h.at), 8); raw.writeUInt32BE(h.tick,16); raw.writeUInt32BE(h.coarseSequence ?? 36,20);
  epoch.copy(raw,24); h.liveEpoch.copy(raw,40); h.coarseDigest.copy(raw,48); h.reference.copy(raw,80);
  h.chain.copy(raw,112); Buffer.from(identity.publicKey).copy(raw,144);
  return Buffer.concat([raw,Buffer.from(sign(raw, identity.secretKey))]);
}
function open(raw: Buffer, front: number, kind: 'cut' | 'head', coarseSequence = 36): Header {
  assert(raw.length === 256 && raw.toString('utf8',0,4) === 'DGB1');
  assert(raw[4] === (kind === 'cut' ? 1 : 2) && raw[5] === front && raw[6] <= 1 && raw[7] === 2);
  assert(raw.readUInt32BE(20) === coarseSequence && raw.subarray(24,40).equals(epoch) && raw.subarray(176,192).equals(Buffer.alloc(16)));
  const signer = signers[front];
  assert(raw.subarray(144,176).equals(Buffer.from(signer.publicKey)) && verify(raw.subarray(0,192),raw.subarray(192),signer.publicKey));
  const at = Number(raw.readBigUInt64BE(8)); assert(Number.isSafeInteger(at));
  return {kind,front,ready:raw[6] === 1,at,tick:raw.readUInt32BE(16),
    liveEpoch:raw.subarray(40,48),coarseDigest:raw.subarray(48,80),reference:raw.subarray(80,112),chain:raw.subarray(112,144)};
}
const cuts = signers.map((signer,f) => encode({kind:'cut',front:f,ready:true,at:cutoffMs,tick:CUTOFF_TICK,
  liveEpoch:cursorRecords[f].subarray(0,8),coarseDigest:sha(coarsePages[f]),
  reference:sha(cursorRecords[f]),chain:sha(cursorRecords[f])},signer));
const headHeader = (f: number, pendingEligible: number): Header => ({
  kind:'head',front:f,ready:pendingEligible === 0,at:headMs,tick:CUTOFF_TICK + TAIL,
  liveEpoch:lastRows[f].subarray(0,8),coarseDigest:sha(coarsePages[f]),reference:sha(cuts[f]),chain:chains[f],
});
const heads = signers.map((signer,f) => encode(headHeader(f,0),signer));
const currentHead = CUTOFF_TICK + TAIL;
const nextTicks = signers.map((_, f) => codec.encode(f,currentHead+1,randomBytes(128)));
const nowAfterJoin = headMs + 1000;
const disconnectedAt = nowAfterJoin - 6 * 3600000;
assert(disconnectedAt >= coarseStart+SUMMARY_INTERVAL_MS && disconnectedAt < coarseStart+2*SUMMARY_INTERVAL_MS);
const validatedCoarse = coarseHistory.map((rows, f) => coarseRange(f,rows.slice(1),1,saved[f],nowAfterJoin));
function validate(front: number, headBytes: Buffer, rows: Buffer[], firstLiveRecord: Buffer, now: number,
                  cutBytes = cuts[front], summaryBytes = coarsePages[front]) {
  const summary = openSignedSummaryBody(summaryBytes,signers[front].did,1);
  const cut = open(cutBytes,front,'cut'), head = open(headBytes,front,'head');
  assert(validatedCoarse[front].equals(sha(summaryBytes)));
  assert(summary.complete && summary.epoch.equals(epoch) && summary.sequence === 36 && summary.to === cut.at);
  assert(summary.issuedAt <= now && now < summary.expiresAt && sha(summary.bytes).equals(cut.coarseDigest));
  assert(cut.ready && head.ready && head.reference.equals(sha(cutBytes)) && head.coarseDigest.equals(cut.coarseDigest));
  assert(head.liveEpoch.equals(cut.liveEpoch) && cut.liveEpoch.equals(cursorRecords[front].subarray(0,8)));
  codec.decode(front,cut.tick,cursorRecords[front]);
  assert(cut.reference.equals(sha(cursorRecords[front])) && cut.chain.equals(cut.reference));
  assert(head.tick >= cut.tick && head.tick-cut.tick <= MAX_TAIL && head.tick-cut.tick === rows.length);
  assert(head.at === cut.at + rows.length * 1000 && now >= head.at && now-head.at < 2000, 'fresh live head');
  assert(now >= head.at + 1000, 'next live tick must already have been buffered');
  codec.decode(front,head.tick+1,firstLiveRecord);
  assert(firstLiveRecord.subarray(0,8).equals(head.liveEpoch), 'live subscription epoch');
  let chain = cut.chain, hits = 0;
  for (const [i,row] of rows.entries()) {
    assert.equal(row.length,5*codec.recordSize);
    const record = row.subarray(front*codec.recordSize,(front+1)*codec.recordSize);
    const body = codec.decode(front,cut.tick+i+1,record);
    chain = fold(chain,record);
    for(let n=0;n<4;n++) if(body.subarray(n*32,(n+1)*32).equals(wanted)) hits++;
  }
  assert(chain.equals(head.chain),'suffix differs from signed origin chain');
  return hits;
}
const hits = heads.map((head,f) => validate(f,head,retained,nextTicks[f],nowAfterJoin));
assert.deepEqual(hits,[0,0,0,0,1]);
const negatives: string[] = [];
function reject(label: string, fn: () => void) { assert.throws(fn); negatives.push(label); }
reject('earlier checkpoint requires an already-expired coarse page',()=>coarseRange(4,coarseHistory[4],0,empty,nowAfterJoin));
reject('missing required prefix page',()=>coarseRange(4,coarseHistory[4].slice(2),1,saved[4],nowAfterJoin));
reject('saved prefix digest mismatch',()=>coarseRange(4,coarseHistory[4].slice(1),1,randomBytes(32),nowAfterJoin));
reject('missing tail tick',()=>validate(4,heads[4],retained.slice(1),nextTicks[4],nowAfterJoin));
reject('stale head',()=>validate(4,heads[4],retained,nextTicks[4],headMs+2000));
reject('subscription starts after a gap',()=>validate(4,heads[4],retained,codec.encode(4,currentHead+2,randomBytes(128)),nowAfterJoin));
reject('wrong origin',()=>validate(4,heads[3],retained,nextTicks[4],nowAfterJoin));
reject('wrong summary',()=>validate(4,heads[4],retained,nextTicks[4],nowAfterJoin,cuts[4],coarsePages[2]));
const changed = Buffer.from(heads[4]); changed[80] ^= 1;
reject('tampered cut reference',()=>validate(4,changed,retained,nextTicks[4],nowAfterJoin));
const fork = retained.map(row=>Buffer.from(row));
codec.encode(4,currentHead-1,randomBytes(128)).copy(fork[fork.length-2],4*codec.recordSize);
reject('validly signed alternative live suffix',()=>validate(4,heads[4],fork,nextTicks[4],nowAfterJoin));
const queued = Array.from({length:5},()=>randomBytes(32)); queued.splice(0,4);
const backlogged = encode(headHeader(4,queued.length),signers[4]);
reject('complete ticks with one eligible ticket still queued',()=>validate(4,backlogged,retained,nextTicks[4],nowAfterJoin));
// Exercise the certificate path independently of the archive and signed-tail transfers.
// On both hops, charge all 36 cuts as well as a fresh head for the synchronized cohort.
const bundles = signers.map((identity, front) => {
  const historical = coarseHistory[front].map((page, i) => {
    const sequence = i + 1, tick = sequence * 600;
    if (sequence === 36) return Buffer.concat([cuts[front],cursorRecords[front]]);
    const record = codec.encode(front,tick,randomBytes(128));
    const digest = sha(record);
    const cert = encode({kind:'cut',front,ready:true,at:coarseStart+sequence*SUMMARY_INTERVAL_MS,tick,
      coarseSequence:sequence,liveEpoch:record.subarray(0,8),coarseDigest:sha(page),reference:digest,chain:digest},identity);
    return Buffer.concat([cert,record]);
  });
  return [...historical, heads[front]];
});
function verifyBundle(bytes: Buffer, front: number, sequence: number) {
  if(sequence === 37) {
    const tip = open(bytes,front,'head');
    assert(tip.ready && tip.at === headMs && tip.reference.equals(sha(cuts[front])) && tip.chain.equals(chains[front]));
    return;
  }
  assert.equal(bytes.length,256+codec.recordSize);
  const marker = open(bytes.subarray(0,256),front,'cut',sequence);
  const record = bytes.subarray(256);
  codec.decode(front,sequence*600,record);
  assert(marker.ready && marker.tick === sequence*600 && marker.at === coarseStart+sequence*SUMMARY_INTERVAL_MS);
  assert(marker.reference.equals(sha(record)) && marker.chain.equals(marker.reference));
  assert(marker.coarseDigest.equals(sha(coarseHistory[front][sequence-1])) && marker.liveEpoch.equals(record.subarray(0,8)));
}
if (process.argv.includes('--periodic-publication')) {
  const bundlesAtCut = coarsePages.map((page,f)=>Buffer.concat([page,bundles[f][35]]));
  const interval = await publishOnce(bundlesAtCut,(bytes,f)=>{
    const page = openSignedSummaryBody(bytes.subarray(0,1024),signers[f].did,1);
    assert(page.sequence === 36 && page.to === cutoffMs && page.complete && page.epoch.equals(epoch));
    verifyBundle(bytes.subarray(1024),f,36);
  });
  const head = await publishOnce(heads,(bytes,f)=>verifyBundle(bytes,f,37));
  console.log(JSON.stringify({qualified:false,interval,head,modeledIntervals:36,
    acceptedBodyPerInterval:15*(1024+256+208),acceptedBodyPerHead:15*256,
    limits:'One actual fresh setup round per arm; repeating the interval observation 36 times is a projection. Remote RTT, outages, CPU/idle costs and staggered head requests remain open.'},null,2));
} else {
const wire = await measureBridgeTransfer(bundles,verifyBundle);
console.log(JSON.stringify({qualified:false,wire,logicalTailTicks:TAIL,retentionTicks:MAX_TAIL,coarseOnlyFresh:false,
  logicalOfflineMs:nowAfterJoin-disconnectedAt,priorSavedSummarySequence:1,coarsePagesVerifiedPerFront:35,
  signedCutBytesPerOrigin:cuts[0].length,signedFreshHeadBytesPerOrigin:heads[0].length,
  liveCursorRecordBytesPerOrigin:codec.recordSize,tailBodyBytesPerClient:retained.reduce((n,x)=>n+x.length,0),
  localHitsByFront:hits,negativeControls:negatives,sourceCompleteness:'fixture oracle for witnessed commits and pending eligible emissions',
  limits:['The consumer validates all 35 required signed coarse pages from its pre-disconnect checkpoint and then the signed live suffix. Coarse bodies contain padding in this synthetic phase control.',
    'Real origin signing-key delegation, durable bridge publication, a trustworthy current head, crash-safe local join and original paid reactions are not established by this component.',
    'Rolling public hashes, originated cutoff certificates, readiness flags, fresh head issuance and their CPU are additional. Wire charges one fresh tip for the synchronized cohort. Staggered clients could require additional tips.',
    'The sample places the last legitimate ticket close to reconnect. No expired operation receives a fresh deadline. A matched ticket alone is not delivery proof.',
    'Live key continuity is preinstalled; a malicious origin that lies about an omitted committed event remains outside the proof.']
},null,2));
}

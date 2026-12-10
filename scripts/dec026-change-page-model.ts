// Offline design control only: no wire handler, runtime integration, socket or K6 approval.
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { generateIdentity } from '../packages/core/src/crypto.js';
import { createRelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { createRelayPrivateForwardV1, serializeRelayPrivateForwardV1 } from '../packages/core/src/private-forward.js';
import { generateRelayTransportKeyV1, createPrivateRequestV1, createPrivateResponseV1,
  openPrivateEntryRequestV1, openPrivateDestinationRequestV1, PrivateRequestReplayCacheV1,
  serializePrivateRequestLayerV1, serializePrivateResponseV1 } from '../packages/core/src/private-envelope.js';

const now = 1_800_000_000_000;
const residents = Array.from({ length: 5 }, () => nacl.box.keyPair());
const relays = Array.from({ length: 5 }, () => nacl.sign.keyPair());
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const decode = (value: string) => new Uint8Array(Buffer.from(value, 'base64'));
const tests: string[] = [];
interface Page {
  version: number; epoch: number; asOf: number; expiresAt: number; coverageFrom: number; nonce: string;
  capacity: number; overflow: boolean; slots: string[];
}
interface SignedPage { page: Page; signature: string }
function slot(recipient: Uint8Array, epoch: number, expiresAt = now + 10000): string {
  // Representative primitive only. Key privacy/cover indistinguishability are
  // design assumptions needing cryptographic review, not conclusions of this test.
  const ephemeral = nacl.box.keyPair(), nonce = nacl.randomBytes(24);
  const plain = new Uint8Array(56); plain.set(recipient);
  new DataView(plain.buffer).setFloat64(32, epoch); new DataView(plain.buffer).setFloat64(40, expiresAt);
  plain.set(nacl.randomBytes(8),48);
  return encode(Buffer.concat([ephemeral.publicKey, nonce, nacl.box(plain,nonce,recipient,ephemeral.secretKey)]));
}
function sign(page: Page, relay: number): SignedPage {
  return { page, signature: encode(nacl.sign.detached(Buffer.from(JSON.stringify(page)),relays[relay].secretKey)) };
}
function snapshot(relay: number, hits: number[], capacity = 4, overrides: Partial<Page> = {}): SignedPage {
  const slots = Array.from({ length: capacity }, (_, i) => slot(i < hits.length ? residents[hits[i]].publicKey : nacl.box.keyPair().publicKey, 10));
  return sign({ version: 1, epoch: 10, asOf: now, expiresAt: now + 1000, coverageFrom: 9, nonce: 'fresh-request-nonce',
    capacity, overflow: hits.length > capacity, slots, ...overrides },relay);
}
function read(page: SignedPage, relay: number, opts: { cold?: boolean; outstanding?: boolean; watermark?: number; started?: number; expectedCapacity?: number } = {}) {
  const value = page.page;
  const signatureValid = nacl.sign.detached.verify(Buffer.from(JSON.stringify(value)),decode(page.signature),relays[relay].publicKey);
  const watermark = opts.watermark ?? 9;
  const fallback = value.version !== 1 || opts.cold || opts.outstanding || !signatureValid || value.nonce !== 'fresh-request-nonce'
    || value.expiresAt <= now || value.asOf < (opts.started ?? now) || value.asOf > now
    || value.epoch < watermark || value.coverageFrom > watermark || value.overflow
    || value.capacity !== (opts.expectedCapacity ?? 4) || value.slots.length !== value.capacity;
  if (fallback) return { fullFallback: true, candidates: [] as number[], trialDecryptions: 0 };
  const candidates = new Set<number>(); let trialDecryptions = 0;
  for (const [index, recipient] of residents.entries()) for (const raw of value.slots) {
    trialDecryptions++;
    const bytes = decode(raw);
    if (bytes.length !== 128) return { fullFallback: true, candidates: [] as number[], trialDecryptions };
    const plaintext = nacl.box.open(bytes.subarray(56),bytes.subarray(32,56),bytes.subarray(0,32),recipient.secretKey);
    if (plaintext) {
      const fields = new DataView(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
      if (plaintext.length !== 56 || !Buffer.from(plaintext.subarray(0,32)).equals(Buffer.from(recipient.publicKey))
        || !Number.isSafeInteger(fields.getFloat64(32)) || fields.getFloat64(32) < value.coverageFrom || fields.getFloat64(32) > value.epoch
        || !Number.isSafeInteger(fields.getFloat64(40)) || fields.getFloat64(40) <= now) {
        return { fullFallback: true, candidates: [] as number[], trialDecryptions };
      }
      candidates.add(index);
    }
  }
  return { fullFallback: false, candidates: [...candidates], trialDecryptions };
}
function plan(pages: Array<SignedPage | undefined>, opts: Parameters<typeof read>[2] = {}) {
  const responses = Array.from({length:5},(_,relay) => pages[relay] ? read(pages[relay]!,relay,opts)
    : {fullFallback:true,candidates:[] as number[],trialDecryptions:0});
  const fullFallback = pages.length !== 5 || responses.some(response => response.fullFallback);
  const candidates = fullFallback ? residents.map((_,i)=>i) : [...new Set(responses.flatMap(response => response.candidates))].sort();
  // A positive hint leads to the ordinary independent per-publication fetch at all replicas.
  return { fullFallback, candidates, pageReads: 5, independentFetches: candidates.length * 5,
    trialDecryptions: responses.reduce((sum,row)=>sum+row.trialDecryptions,0) };
}
const pages = [snapshot(0,[1]),snapshot(1,[3]),snapshot(2,[]),snapshot(3,[]),snapshot(4,[])];
assert.deepEqual(plan(pages).candidates,[1,3]); assert.equal(plan(pages).independentFetches,10); tests.push('independent replica states produce candidate union without reader publication IDs');
assert.equal(plan(pages).trialDecryptions,100); tests.push('actual representative trial opening visits every resident key and fixed slot');
for (const mode of ['cold','outstanding','lag','expired','invalid','wrong-nonce','overflow','rollback','stale','capacity','version'] as const) {
  const changed=pages.map(value=>structuredClone(value));
  let opts: Parameters<typeof read>[2]={};
  if(mode==='cold')opts={cold:true};
  else if(mode==='outstanding')opts={outstanding:true};
  else if(mode==='invalid')changed[2].signature=encode(new Uint8Array(64));
  else changed[2]=snapshot(2,[],4, mode==='lag'?{coverageFrom:10}:mode==='expired'?{expiresAt:now}:
    mode==='wrong-nonce'?{nonce:'old'}:mode==='overflow'?{overflow:true}:mode==='rollback'?{epoch:8}:mode==='capacity'?{capacity:5}:mode==='version'?{version:0}:{asOf:now-1});
  assert.equal(plan(changed,opts).independentFetches,25); assert.equal(plan(changed,opts).fullFallback,true); tests.push(mode+' forces full independent fallback');
}
assert.equal(plan([]).fullFallback,true); assert.equal(plan([...pages,pages[0]]).fullFallback,true); assert.equal(plan(pages.slice(0,4)).independentFetches,25); tests.push('missing expected replica cannot certify an empty candidate union');
for (const fault of ['epoch','expiry'] as const) {
  const stale = snapshot(0,[]);
  stale.page.slots[0] = slot(residents[1].publicKey, fault === 'epoch' ? 8 : 10, fault === 'expiry' ? now : now+10000);
  const repaired = [sign(stale.page,0),...pages.slice(1)];
  assert.equal(plan(repaired).independentFetches,25); tests.push('fresh signed page with stale owned slot '+fault+' forces fallback');
}
const real=snapshot(0,[1]), cover=snapshot(0,[]);
assert.equal(JSON.stringify(real).length,JSON.stringify(cover).length);
assert.notDeepEqual(real.page.slots,snapshot(0,[1]).page.slots); tests.push('fixed visible size and fresh randomized ciphertext; not a key-privacy proof');
const malicious=Array.from({length:5},(_,relay)=>snapshot(relay,[]));
assert.deepEqual(plan(malicious).candidates,[]); tests.push('valid fresh signatures cannot detect a signer omitting a real mutation');
malicious[3]=snapshot(3,[1]); assert.deepEqual(plan(malicious).candidates,[1]); tests.push('one honest complete replica exposes a replicated candidate; no guarantee if all holding replicas omit');
const falsePositives=[snapshot(0,[0,1,2,3]),snapshot(1,[4]),snapshot(2,[]),snapshot(3,[]),snapshot(4,[])];
assert.equal(plan(falsePositives).independentFetches,25); tests.push('false positive encrypted hints can induce baseline-size independent reads but no data acceptance');

const entryIdentity=generateIdentity(),destinationIdentity=generateIdentity();
const entry=await generateRelayTransportKeyV1(entryIdentity,now),destination=await generateRelayTransportKeyV1(destinationIdentity,now);
const descriptor=createRelayDescriptorV1({sequence:1,endpoints:['wss://127.0.0.1:443/'],reachability:'direct',
  capabilities:{storesPublications:true,storesMailboxes:true,answersQueries:true,forwardsQueries:false,replicaExchange:false},
  supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000},issuedAt:now,expiresAt:now+30000},entryIdentity);
const exchange=await createPrivateRequestV1(new Uint8Array(1024),entry.attestation,destination.attestation,now+1);
const inner=await openPrivateEntryRequestV1(exchange.request,entry,new PrivateRequestReplayCacheV1(),now+2);
const opened=await openPrivateDestinationRequestV1(inner,destination,new PrivateRequestReplayCacheV1(),now+2);
const entryRequest=Buffer.byteLength(serializePrivateRequestLayerV1(exchange.request));
const destinationRequest=Buffer.byteLength(serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner,descriptor,entryIdentity,now+2)));
const setup=JSON.parse(readFileSync('docs/evals/dec026-wss-setup-control-2026-12-05.json','utf8'));
const measuredFreshSmall=setup.hops.reduce((sum:number,row:any)=>sum+row.finalEncryptedStreamBytes,0);
const measuredSmallData=setup.hops.reduce((sum:number,row:any)=>sum+row.matchedDataPayloadBytes,0);
const freshNonApplicationScenario=measuredFreshSmall-50026; // includes discovery DATA, setup and residual from separate empty-search control.
const costs=[];
for(const capacity of [16,64,256]) {
  const page=snapshot(0,[],capacity);
  const plaintext=Buffer.from(JSON.stringify(page));
  const response=await createPrivateResponseV1(plaintext,opened.responseKey,exchange.request.requestId,destination.attestation.relayId);
  const responseEachHop=Buffer.byteLength(serializePrivateResponseV1(response));
  const onePageData=entryRequest+destinationRequest+2*responseEachHop;
  costs.push({capacity,rawSlotBytes:128,base64SlotBytes:172,pagePlaintextBytes:plaintext.length,
    currentFormatOnePage:{entryRequest,destinationRequest,responseEachHop,bothHopDataBytes:onePageData},
    fiveRelayPageDataBytes:5*onePageData,
    defaultTopology:{entries:3,destinations:5,sourceIpBucketsShared:true,
      hintReadDiscoveryCharges:{entryAggregate:15,destinationAggregate:10},
      fallbackAt17IncludingHintReads:{privateRpcDemand:90,entryAggregate:270,minimumBusiestEntry:90,destinationEach:36},
      emptyEntryWindowAggregateCapacity:180,
      qualification:'Demand cannot fit one empty unchanged window atN17 under full fallback; reset boundary and other work are not modeled.'},
    onDemandGenerationScenario:{slotEncryptionsPerGlobalStatus:5*capacity,
      slotEncryptionsFor334RequesterStatuses:334*5*capacity,
      idlePeriodicSlotEncryptions:0,
      condition:'A common unfiltered logical snapshot made at/after request start, with fresh randomized slots and signed nonce binding; no personalized publication list. No periodic push or witness assumed.'},
    fiveFreshPagesEncryptedStreamScenario:5*(onePageData+freshNonApplicationScenario),
    requesters:[1,5,17].map(n=>({residentPublications:n,trialDecryptionsPerStatus:5*n*capacity,
      baselineEmptyScanDataScenario:5*n*50026,noCandidatesDataScenario:5*onePageData,
      oneCandidateDataScenario:5*onePageData+5*50026,
      fullFallbackDataScenario:5*onePageData+5*n*50026})),
    globalRefreshScenario:[0.1,1,10].map(cadenceSeconds=>({cadenceSeconds,relays:5,seconds:1800,
      randomizedSlotEncryptions:5*capacity*1800/cadenceSeconds,
      rawPageMaterialBytes:5*128*capacity*1800/cadenceSeconds,
      signedJsonPageMaterialBytes:5*plaintext.length*1800/cadenceSeconds,
      meaning:'If every fixed epoch rematerializes/re-randomizes every real+cover slot; disk/network cost only if pages are persisted/published. Not measured RSS, latency or I/O.'})),
    retentionCondition:'Capacity must cover all global mailbox mutation hints within the reader coverage interval; otherwise full fallback. No global mutation bound established.'});
}
const source=['scripts/dec026-change-page-model.ts','packages/core/src/private-envelope.ts','packages/core/src/private-forward.ts','package-lock.json'].map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
console.log(JSON.stringify({kind:'offline-design-control-not-protocol',networkConnections:0,testsPassed:tests.length,tests,
  assumptions:['Representative NaCl box layout tests randomized authenticated trial-open behavior only. Key privacy and real/cover indistinguishability are NOT established.',
    'Snapshots require asOf at/after the read begins. On-demand unfiltered snapshot generation can meet that condition; common fixed-cadence pages must wait for the next epoch within the original deadline or fall back.',
    'Missing/mixed peers need ordinary fallback or explicit unsupported detection. Fallback demand is not a promise of finishing within the original deadline; no fresh budget or successful empty result is allowed on uncertainty.',
    'New page-read request, admission, signing, completeness and rollback contracts are undefined; 1024B request and actual mock signed-page response are only envelope-size inputs.',
    'Fresh-connection estimates splice separate measured empty-search setup/discovery/residual onto modeled page DATA; larger TLS/WS residual growth is unknown.',
    'Known-outstanding inbound work conservatively forces full fallback; sender ACK fetching remains independent and is not removed.'],
  privacyAndTrust:['Fixed capacity plus fresh cover hides exact count only under unproved key-privacy/cover assumptions; public overflow/coverage gaps still reveal coarse global churn.',
    'Selective subsequent real fetches expose a timing correlation with page reads and arrivals; independent publication requests alone do not prove K6.',
    'Fresh nonce/signature binds the response but proves neither completeness nor absence. Baseline authenticated per-mailbox fetch has the same malicious-omission availability limit. No cryptographic storage-honesty proof is added as a gate.',
    'Monotonic local watermark detects simple rollback. Cold/restart clients can use ordinary full fallback without witnesses; witnesses would be a separate stronger design. Honest snapshot coverage and mutation journal atomicity are new correctness obligations.',
    'Periodic-page cadence and padding must cover idle periods and global writes. On-demand pages avoid periodic idle refresh but pay per-reader encryption; mutation journal/cursor persistence I/O and global load are unmeasured.'],
  separateControlMeasured:{freshSmallEncryptedStreamBytes:measuredFreshSmall,matchedAllDataBytes:measuredSmallData,freshNonApplicationScenario},
  costs,source,qualified:false,k6Approved:false,implementationProposed:false},null,2));

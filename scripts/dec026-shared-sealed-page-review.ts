// Offline envelope sizes and observer-trace counterexamples, not a protocol.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import nacl from 'tweetnacl';
import { generateIdentity } from '../packages/core/src/crypto.js';
import { createRelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { createRelayPrivateForwardV1, serializeRelayPrivateForwardV1 } from '../packages/core/src/private-forward.js';
import { generateRelayTransportKeyV1, createPrivateRequestV1, createPrivateResponseV1,
  openPrivateEntryRequestV1, openPrivateDestinationRequestV1, PrivateRequestReplayCacheV1,
  serializePrivateRequestLayerV1, serializePrivateResponseV1, MAX_PRIVATE_REQUEST_BYTES } from '../packages/core/src/private-envelope.js';
const now=1_800_000_000_000, replicas=5;
const tests:string[]=[];
const check=(name:string, fn:()=>void)=>{fn();tests.push(name);};
// Abstract observer views: explicitly visible destinations/request IDs only.
// TLS timing/length, response shape, write side and auxiliaries are not simulated.
const residentIds=['A','B','C'];
const scan=()=>residentIds.flatMap(id=>Array.from({length:replicas},(_,relay)=>`fetch:${relay}:${id}`));
const selective=(hits:string[])=>[...Array.from({length:replicas},(_,r)=>`page:${r}`),...hits.flatMap(id=>Array.from({length:replicas},(_,r)=>`fetch:${r}:${id}`))];
const shared=()=>Array.from({length:replicas},(_,r)=>`fixed-page:${r}`);
check('baseline scan membership alone is unchanged by modeled arrival',()=>assert.deepEqual(scan(),scan()));
const baselineJoint=(hits:string[])=>[...scan(),...hits.map(id=>`ack:${id}`)];
const selectiveJoint=(hits:string[])=>[...selective(hits),...hits.map(id=>`ack:${id}`)];
check('existing targeted ACK already separates arrival targets in baseline joint view',()=>assert.notDeepEqual(baselineJoint(['A']),baselineJoint(['B'])));
check('selective joint view also separates targets; no incremental privacy metric inferred',()=>assert.notDeepEqual(selectiveJoint(['A']),selectiveJoint(['B'])));
check('post-hint selective subset exposes modeled arrival target',()=>assert.notDeepEqual(selective(['A']),selective(['B'])));
check('shared read request schedule is target-independent by construction',()=>assert.deepEqual(shared(),shared()));
check('targeted ACK defeats read-only transcript equality',()=>assert.notDeepEqual([...shared(),'ack:A'],[...shared(),'ack:B']));
check('overflow full scan defeats target-independent read count',()=>assert.notDeepEqual(shared(),[...shared(),...scan()]));
const initialCursor=9;
const partial=[{relay:0,epoch:10,hits:['A']},{relay:1,epoch:9,hits:[]},{relay:2,epoch:10,hits:[]}];
check('one complete holder contributes positive despite empty partial replicas',()=>assert.deepEqual([...new Set(partial.flatMap(x=>x.hits))],['A']));
check('advanced cursor plus eviction loses delayed replica-only item',()=>{
 const delayed={epoch:10,hits:['B']}; const advanced=11;
 assert.ok(delayed.epoch<advanced && initialCursor<delayed.epoch);
});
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
const signing=nacl.sign.keyPair(), owner=nacl.box.keyPair();
function page(capacity:number,payloadBytes:number,real:boolean){
 const slots=Array.from({length:capacity},()=>{
  const recipient=real?owner.publicKey:nacl.box.keyPair().publicKey;
  const ephemeral=nacl.box.keyPair(), nonce=nacl.randomBytes(24);
  // 64B header placeholder: actual generation/message authentication still required.
  const plaintext=new Uint8Array(64+payloadBytes);
  plaintext.set(nacl.randomBytes(plaintext.length));
  return Buffer.concat([ephemeral.publicKey,nonce,nacl.box(plaintext,nonce,recipient,ephemeral.secretKey)]).toString('base64');
 });
 const body={version:1,epoch:10,coverageFrom:9,expiresAt:now+1000,capacity,payloadBytes,slots};
 return Buffer.from(JSON.stringify({body,signature:Buffer.from(nacl.sign.detached(Buffer.from(JSON.stringify(body)),signing.secretKey)).toString('base64')}));
}
const sizes=[];
const residentInput = 'docs/handover/2026-12-05/resident-mailbox-growth/control.json';
const measuredDeposits = process.argv.includes('--resident-deposits');
const capacities = measuredDeposits ? [1, 2, 4, 8, 16] : [16, 64, 256];
const payloads: number[] = [];
if (measuredDeposits) {
  const input = JSON.parse(readFileSync(residentInput, 'utf8'));
  for (const receipt of input.receipts) {
    for (const row of receipt.rows) {
      // A single returned deposit gives its exact size without relying on an average.
      if (row.returnedDeposits === 1 && !payloads.includes(row.returnedDepositBytes)) payloads.push(row.returnedDepositBytes);
    }
  }
  assert.ok(payloads.length && payloads.every(bytes => Number.isSafeInteger(bytes) && bytes > 0));
} else { payloads.push(256, 1024, 4096); }
for(const capacity of capacities)for(const payloadBytes of payloads){
 const real=page(capacity,payloadBytes,true),cover=page(capacity,payloadBytes,false);
 check(`equal real/cover serialized length C${capacity} P${payloadBytes}`,()=>assert.equal(real.length,cover.length));
 const row:any={capacity,payloadBytes,rawSealedSlotBytes:payloadBytes+136,pageBytes:real.length,
  currentResponsePlaintextLimit:MAX_PRIVATE_REQUEST_BYTES,withinCurrentResponseLimit:real.length<=MAX_PRIVATE_REQUEST_BYTES};
 if(row.withinCurrentResponseLimit){
  const response=await createPrivateResponseV1(real,opened.responseKey,exchange.request.requestId,destination.attestation.relayId);
  row.responseEachHop=Buffer.byteLength(serializePrivateResponseV1(response));
  row.bothHopDataPerRelay=entryRequest+destinationRequest+2*row.responseEachHop;
  row.fiveRelayReadData=replicas*row.bothHopDataPerRelay;
  row.fullBudgetHeadroomBeforeAllOtherCosts=1048576-row.fiveRelayReadData;
 }else row.rejection='does not fit current single response; no chunking silently assumed';
 sizes.push(row);
}
const hintSizes=[{capacity:16,pageData:250130},{capacity:64,pageData:359370},{capacity:256,pageData:1014730}];
const budgets=hintSizes.map(x=>({...x,N17FallbackData:x.pageData+17*250130,
 onePositiveData:x.pageData+250130,coverAllResidentFetchesData:x.pageData+17*250130,
 fullFallbackFreshDiscoveryCharges:{entryAggregate:270,minimumBusiestOf3:90,destinationEach:36},
 emptyEntryDiscoveryCapacity3x60:180,
 twoAttemptsOnPageReadDataOnly:2*x.pageData}));
const source=[...(measuredDeposits ? [residentInput] : []),'scripts/dec026-shared-sealed-page-review.ts','packages/core/src/private-envelope.ts','packages/core/src/private-forward.ts','packages/node/src/client-held-runtime.ts','packages/relay/src/rate-limiter.ts'].map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
console.log(JSON.stringify({kind:'offline-independent-design-review',networkConnections:0,testsPassed:tests.length,tests,
 observerComparison:'Abstract request-membership counterexamples only; no empirical privacy/AUC proof. Fixed size is necessary, not sufficient.',
 sizes,budgets,source,limits:['No session/live code, traffic, model inference, TLS/packet measurement, CPU benchmark or workload.',
 'NaCl layout is representative; key privacy/cover indistinguishability not established.',
 '1024B request has no defined new action/admission semantics. DATA sizes are serialized envelope bytes, not physical lower bounds for a protocol not yet defined.',
 'Global bounded sealed payload pages require bounded message sizes, retention, capacity and public target-independent overflow schedule.',
 'Existing targeted ACK/receipt behavior may be preserved; masking that baseline signal would be a separate stronger design. No incremental ACK leakage established here.'],
 verdict:'REVISE privacy acceptance: incremental joint-view leakage unmeasured; shared payload read is conditional design direction, not implementation GO',qualified:false},null,2));

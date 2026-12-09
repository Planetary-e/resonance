// Offline existing-format control; no connection, session or runtime prototype.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { generateIdentity } from '../packages/core/src/crypto.js';
import { createRelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { createRelayPrivateForwardV1, serializeRelayPrivateForwardV1 } from '../packages/core/src/private-forward.js';
import {
  generateRelayTransportKeyV1, createPrivateRequestV1, createPrivateResponseV1,
  openPrivateEntryRequestV1, openPrivateDestinationRequestV1, openPrivateResponseV1,
  PrivateRequestReplayCacheV1, serializePrivateRequestLayerV1, serializePrivateResponseV1,
} from '../packages/core/src/private-envelope.js';
const now = 1_800_000_000_000;
const entryIdentity = generateIdentity(), destinationIdentity = generateIdentity();
const entry = await generateRelayTransportKeyV1(entryIdentity, now);
const destination = await generateRelayTransportKeyV1(destinationIdentity, now);
const descriptor = createRelayDescriptorV1({ sequence: 1, endpoints: ['wss://127.0.0.1:443/'], reachability: 'direct',
  capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: false, replicaExchange: false },
  supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: now, expiresAt: now + 30_000,
}, entryIdentity);
const entryReplay = new PrivateRequestReplayCacheV1(), destinationReplay = new PrivateRequestReplayCacheV1();
const inputPath='docs/handover/2026-12-05/publication-readback-model/v8-publication-sizes.json';
const observed=JSON.parse(readFileSync(inputPath,'utf8'));
const histogram=observed.histograms;
const max=(kind:string,direction:string)=>Math.max(...Object.keys(histogram[kind][direction]).map(Number));
const min=(kind:string,direction:string)=>Math.min(...Object.keys(histogram[kind][direction]).map(Number));
async function measure(request:Uint8Array,responseData:Uint8Array) {
  const exchange=await createPrivateRequestV1(request,entry.attestation,destination.attestation,now+1);
  const inner=await openPrivateEntryRequestV1(exchange.request,entry,new PrivateRequestReplayCacheV1(),now+2);
  const opened=await openPrivateDestinationRequestV1(inner,destination,new PrivateRequestReplayCacheV1(),now+2);
  assert.deepEqual(Buffer.from(opened.data),Buffer.from(request));
  const response=await createPrivateResponseV1(responseData,opened.responseKey,exchange.request.requestId,destination.attestation.relayId);
  assert.deepEqual(Buffer.from(await openPrivateResponseV1(response,exchange.responsePrivateKey,exchange.request.requestId,destination.attestation.relayId)),Buffer.from(responseData));
  const entryBytes=Buffer.byteLength(serializePrivateRequestLayerV1(exchange.request));
  const destinationBytes=Buffer.byteLength(serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner,descriptor,entryIdentity,now+2)));
  const responseEachHop=Buffer.byteLength(serializePrivateResponseV1(response));
  return {requestPlaintextBytes:request.length,responsePlaintextBytes:responseData.length,entryBytes,destinationBytes,responseEachHop,
    bothHopDataBytes:entryBytes+destinationBytes+2*responseEachHop};
}
const rows=[];
for(const bound of ['minimum','maximum'] as const) {
  const pick=bound==='minimum'?min:max;
  const write=Buffer.alloc(pick('publication-submit','signedRequest'),17),lookup=Buffer.alloc(pick('publication-lookup','signedRequest'),18);
  const writeReply=Buffer.alloc(pick('publication-submit','signedResponse'),19),lookupReply=Buffer.alloc(pick('publication-lookup','signedResponse'),20);
  const packed=Buffer.from(JSON.stringify({type:'offline-write-readback-model',version:1,write:write.toString('base64'),lookup:lookup.toString('base64')}));
  const packedReply=Buffer.from(JSON.stringify({type:'offline-write-readback-result',version:1,write:writeReply.toString('base64'),lookup:lookupReply.toString('base64')}));
  assert.deepEqual(Buffer.from(JSON.parse(packed.toString()).write,'base64'),write);
  assert.deepEqual(Buffer.from(JSON.parse(packed.toString()).lookup,'base64'),lookup);
  const w=await measure(write,writeReply),q=await measure(lookup,lookupReply),batch=await measure(packed,packedReply);
  assert.ok(packed.length<=4096);assert.ok(packedReply.length<=4096);
  assert.equal(batch.bothHopDataBytes,q.bothHopDataBytes);
  rows.push({bound,observedLengthEnvelope:true,syntheticOpaqueBytesNotSignedSampleBodies:true,
    write:w,lookup:q,packed:batch,requestBytesUntil4096:4096-packed.length,
    fiveReplicaInitialLookupPlusWritePlusFinalLookupData:5*(q.bothHopDataBytes+w.bothHopDataBytes+q.bothHopDataBytes),
    counterfactualInitialLookupPlusInlineBatchData:5*(q.bothHopDataBytes+batch.bothHopDataBytes),
    mandatoryPostBarrierReadRestoredData:5*(q.bothHopDataBytes+batch.bothHopDataBytes+q.bothHopDataBytes)});
}
const source=[inputPath,'scripts/dec026-publication-readback-size-model.ts','packages/core/src/private-envelope.ts','packages/core/src/private-forward.ts','packages/relay/src/server.ts','packages/node/src/client-held-runtime.ts']
 .map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
console.log(JSON.stringify({kind:'offline-size-scenario-not-a-new-wire-format',source,networkConnections:0,rows,
  authorization:{baselineFreshActions:{search:10,publicationWrite:5},inlineRequiredFreshActions:{search:10,publicationWrite:5},
    inlinePlusRequiredPostBarrierReads:{search:15,publicationWrite:5},walletOrIssuerSemanticsTested:false},
  counters:{baseline:{privateExchanges:15,freshDiscoveryEntryUnits:45,freshDiscoveryDestinationUnits:30},
    eagerInlineUnapprovedPerFrameCounterfactual:{privateExchanges:10,entryUnits:30,destinationUnits:20},
    eagerInlineConservativeTwoInnerWorkCharges:{privateExchanges:10,entryUnits:35,destinationUnits:25},
    existingPublicationContactReuseBaseline:{privateExchanges:15,entryUnits:25,destinationUnits:20},
    inlineWithContactReuseAndTwoInnerWorkCharges:{privateExchanges:10,entryUnits:25,destinationUnits:20},
    scope:'Single-entry five-replica scenario. A compound handler does not exist: reduced outer-frame charges are not approved gate behavior.'},
  independentEntryEligibility:{binding:'Keep an independent entry draw for each logical RPC; a compound same-entry carrier is eligible only when the write and read draws match.',
    oneEntry:{eligibleDestinationPairs:5,counterfactualSavedDataBytes:250130},
    threeUniformIndependentEntries:{expectedEligibleDestinationPairs:5/3,expectedCounterfactualSavedDataBytes:250130/3,expectedPrivateExchanges:15-5/3},
    limits:'Expectations, not measured route draws. Packing all five pairs with3entries would silently change this selection contract.'},
  alternatives:[
    {name:'eager inline write plus exact readback',contract:'rejected as equivalent: read precedes all-submission barrier',structuralSavingsOnly:true},
    {name:'retain five ordinary post-barrier reads after inline batch',contract:'preserves tested observation timing but restores15 exchanges and adds5 read admission actions'},
    {name:'skip post-barrier read at replicas initially exact or immediately acknowledged',contract:'same stale-evidence counterexample; not equivalent'},
    {name:'post-barrier fresh signed queries over held per-destination write connections',contract:'keeps15 semantic requests and both admissions; new transport lifetime needed because existing relay closes after one reply',
     independentEntryDraw:'Must draw anew perRPC; only matching entry/destination can reuse. One-entry best saves5 connection setups; with3 uniform entries expected5/3 eligible connections, not an observed saving.',
     deadline:'Original call deadline and per-destination cancellation must bound holding/fallback; no extension.',proposalApproved:false}],
  limits:['The baseline guarantees query starts after all submissions, not an atomic global snapshot or immunity to later mutation.',
    'Preserving exact signed baseline lookup bytes issued after the barrier requires a later client message; eager execution cannot predict that fresh signed query.',
    'Both per-action admissions remain necessary. Partial action refusal or ambiguous response needs post-barrier read recovery; never automatic write replay.',
    'Packing tests use only retained V8 length bounds and opaque synthetic bytes; real batch schema, metadata, wallet proofs and future size growth are unimplemented.',
    'No TLS/socket/packet, memory, or latency qualification. No production/evaluator change.'],qualified:false,inlineEquivalent:false},null,2));

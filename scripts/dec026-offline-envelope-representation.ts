// Offline, reversible representation control. Never imported by product code.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { pack, unpack, checks, destinationBucketMap, packCompactForward, unpackCompactForward, padDestination, unpadDestination } from './dec026-offline-envelope-codec.js';
import * as original from '../packages/core/src/private-envelope.js';
import { generateIdentity, sign, encodeBase64 } from '../packages/core/src/crypto.js';
import { createRelayDescriptorV1 } from '../packages/core/src/relay-discovery.js';
import { createRelayPrivateForwardV1, serializeRelayPrivateForwardV1, parseRelayPrivateForwardV1 } from '../packages/core/src/private-forward.js';
import { createContentPollRequestV1, generateRelationshipKeyMaterial } from '../packages/core/src/index.js';
import { parseClientHeldFrameV1, CONTENT_POLL_FRAME_TYPE } from '../packages/core/src/client-held-rpc-v1.js';
import { createAdmissionRequestBindingV2 } from '../packages/core/src/admission-v2.js';
import { createMessage, serializeMessage, parseMessage, verifyMessage } from '../packages/core/src/protocol.js';
const sha = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');
const require = createRequire(import.meta.url), url = (p: string) => pathToFileURL(resolve(p)).href;
const now = 1_800_000_000_000, entryIdentity = generateIdentity(), destinationIdentity = generateIdentity();
const entry = await original.generateRelayTransportKeyV1(entryIdentity, now), destination = await original.generateRelayTransportKeyV1(destinationIdentity, now);
const descriptorInput = { sequence: 1, endpoints: ['wss://127.0.0.1:443/'], reachability: 'direct' as const,
  capabilities: { storesPublications: true, storesMailboxes: true, answersQueries: true, forwardsQueries: false, replicaExchange: false },
  supportedGroups: ['public'], storage: { capacityBytes: 1_000_000, availableBytes: 900_000 }, issuedAt: now, expiresAt: now + 30_000 };
const descriptor = createRelayDescriptorV1(descriptorInput, entryIdentity);
// Only the reversible AEAD plaintext adapter changes. Exported parser bodies and
// all destination/response crypto remain original. Generated module is deleted.
const source = readFileSync('packages/core/src/private-envelope.ts', 'utf8');
let instrumented = source;
const replacements = [
  ["from '@hpke/core'", `from '${pathToFileURL(require.resolve('@hpke/core')).href}'`],
  ["from './crypto.js'", `from '${url('packages/core/src/crypto.ts')}'`],
  ["const ENTRY_INFO = decodeUTF8('resonance:private-transport:v1:entry');", "const ENTRY_INFO = decodeUTF8('resonance:private-transport:v1:entry:offline-packed-v2');"],
  ["const padded = stage === 'destination' ? padPlaintext(plaintext) : plaintext;", "const padded = stage === 'destination' ? padPlaintext(plaintext) : packEntry(plaintext);"],
  ["return stage === 'destination' ? unpadPlaintext(bytes, MAX_PRIVATE_FRAME_BYTES) : bytes;", "return stage === 'destination' ? unpadPlaintext(bytes, MAX_PRIVATE_FRAME_BYTES) : unpack(bytes);"],
];
for (const [before, after] of replacements) { assert.equal(instrumented.split(before).length, 2); instrumented = instrumented.replace(before, after); }
instrumented = `import { packEntry, unpack, padDestination, unpadDestination } from '${url('scripts/dec026-offline-envelope-codec.ts')}';\n` + instrumented;
const temp = mkdtempSync(join(tmpdir(), 'dec026-offline-envelope-'));
let packedModule: typeof original, compactModule: typeof original;
const compactSource = instrumented
  .replace("resonance:private-transport:v1:destination'", "resonance:private-transport:v1:destination:offline-packed-v2'")
  .replace("padPlaintext(plaintext) : packEntry(plaintext)", "padDestination(plaintext) : packEntry(plaintext)")
  .replace("unpadPlaintext(bytes, MAX_PRIVATE_FRAME_BYTES) : unpack(bytes)", "unpadDestination(bytes) : unpack(bytes)");
try { const file = join(temp, 'envelope.ts'); writeFileSync(file, instrumented); packedModule = await import(pathToFileURL(file).href);
  const compactFile = join(temp, 'compact.ts'); writeFileSync(compactFile, compactSource); compactModule = await import(pathToFileURL(compactFile).href); }
finally { rmSync(temp, { recursive: true, force: true }); }
const body = (s: string, name: string, next: string) => s.slice(s.indexOf(`export async function ${name}`), s.indexOf(`export ${next}`, s.indexOf(`export async function ${name}`) + 1));
assert.equal(body(source, 'openPrivateEntryRequestV1', 'async function openPrivateDestinationRequestV1'), body(instrumented, 'openPrivateEntryRequestV1', 'async function openPrivateDestinationRequestV1'));
assert.equal(body(source, 'openPrivateDestinationRequestV1', 'async function createPrivateResponseV1'), body(instrumented, 'openPrivateDestinationRequestV1', 'async function createPrivateResponseV1'));
for (const [name,next] of [['openPrivateEntryRequestV1','async function openPrivateDestinationRequestV1'],['openPrivateDestinationRequestV1','async function createPrivateResponseV1']]) assert.equal(body(source,name,next),body(compactSource,name,next));
const compactSamples = new Map<number, original.PrivateRequestLayerV1>();
const mailboxInputPath = 'docs/handover/2026-12-05/dec026-offline-envelope-representation/frozen-mailbox-inputs.json';
const mailboxInputs = JSON.parse(readFileSync(mailboxInputPath,'utf8'));
const measureWire = process.argv.includes('--measure-wire');
const transmit = measureWire ? (await import('./dec026-nested-wire.js')).transmitEnvelope : undefined;
const wireRows = [];
const probes = [64,4096,5900,5940,5978,5979,5980,7000,8192,9000,12000,12123,12124,24411,24412,48987,48988,50000,98139,98140,original.MAX_PRIVATE_REQUEST_BYTES].map(request=>({request,response:request}));
for (const row of mailboxInputs.methods) if (!probes.some(x=>x.request===row.request&&x.response===row.response)) probes.push({request:row.request,response:row.response});
const rows: any[] = [], samples = new Map<number, { inner: original.PrivateRequestLayerV1; forward: string }>();
for (const probe of probes) {
  const size = probe.request, responseSize = probe.response;
  const data = randomBytes(size), responseData = randomBytes(responseSize);
  const variants: any = {};
  for (const [name, module] of [['original', original], ['nested', packedModule!], ['compact', compactModule!]] as const) {
    const measures: any[] = [];
    const exchange = await module.createPrivateRequestV1(data, entry.attestation, destination.attestation, now + 1, v => measures.push(v));
    const entryLegacy = original.serializePrivateRequestLayerV1(exchange.request);
    const entryWire = name === 'original' ? Buffer.from(entryLegacy) : pack(entryLegacy, exchange.request.ciphertext);
    const reconstructed = name === 'original' ? entryLegacy : unpack(entryWire).toString();
    assert.equal(reconstructed, entryLegacy);
    const inner = await module.openPrivateEntryRequestV1(original.parsePrivateRequestLayerV1(reconstructed), entry, new module.PrivateRequestReplayCacheV1(), now + 2);
    const forward = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner, descriptor, entryIdentity, now + 2));
    const forwardWire = name === 'original' ? Buffer.from(forward) : name === 'compact' ? packCompactForward(forward, inner.ciphertext) : pack(forward, inner.ciphertext, true);
    const receivedForward = parseRelayPrivateForwardV1(name === 'original' ? forward : (name === 'compact' ? unpackCompactForward(forwardWire) : unpack(forwardWire)).toString());
    assert.equal(JSON.stringify(receivedForward), forward);
    const opened = await (name === 'compact' ? compactModule! : original).openPrivateDestinationRequestV1(receivedForward.destination, destination, new original.PrivateRequestReplayCacheV1(), now + 2);
    assert.deepEqual(Buffer.from(opened.data), data);
    const response = await original.createPrivateResponseV1(responseData, opened.responseKey, exchange.request.requestId, destination.attestation.relayId);
    const responseLegacy = original.serializePrivateResponseV1(response);
    const responseWire = name === 'original' ? Buffer.from(responseLegacy) : pack(responseLegacy, response.ciphertext);
    const receivedResponse = original.parsePrivateResponseV1(name === 'original' ? responseLegacy : unpack(responseWire).toString());
    assert.equal(JSON.stringify(receivedResponse), responseLegacy);
    assert.deepEqual(Buffer.from(await original.openPrivateResponseV1(receivedResponse, exchange.responsePrivateKey, exchange.request.requestId, destination.attestation.relayId)), responseData);
    if (transmit && name !== 'nested' && mailboxInputs.methods.some((m: {request: number; response: number}) =>
      m.request === size && m.response === responseSize)) {
      wireRows.push({ format: name, request: size, response: responseSize,
        ...await transmit(entryWire, forwardWire, responseWire, name === 'compact') });
    }
    const reqCipher = Buffer.from(inner.ciphertext, 'base64').length, responseCipher = Buffer.from(response.ciphertext, 'base64').length;
    variants[name] = { entryRequest: entryWire.length, destinationRequest: forwardWire.length, destinationResponse: responseWire.length, entryResponse: responseWire.length,
      bothHopDataBytes: entryWire.length + forwardWire.length + 2 * responseWire.length,
      partition: { applicationRequestBytes: size, applicationResponseBytes: responseSize, destinationJsonPlaintext: measures[0].plaintextBytes,
        destinationPaddedPlaintext: measures[0].paddedPlaintextBytes, destinationEncodedPlaintext: name === 'compact' ? size + 228 : measures[0].plaintextBytes,
        destinationPaddingAndLength: measures[0].paddedPlaintextBytes - (name === 'compact' ? size + 228 : measures[0].plaintextBytes),
        destinationLengthPrefix: 4, destinationRandomPadding: measures[0].paddedPlaintextBytes - (name === 'compact' ? size + 228 : measures[0].plaintextBytes) - 4,
        destinationPayloadJsonMetadata: measures[0].plaintextBytes - 4 * Math.ceil(size / 3), originalDataBase64Bytes: 4 * Math.ceil(size / 3),
        forwardCarrierHeader: name === 'original' ? 0 : name === 'compact' ? 12 : 8,
        compactForwardClassPadding: name === 'compact' ? forwardWire.length - Buffer.byteLength(forward) + 2063 : 0,
        innerCiphertextBytes: reqCipher, innerCiphertextBase64Bytes: inner.ciphertext.length, innerBase64Expansion: inner.ciphertext.length - reqCipher,
        entryPlaintext: measures[1].plaintextBytes, entryEncodedPlaintext: measures[1].paddedPlaintextBytes,
        entryCiphertext: measures[1].ciphertextBytes, entryCiphertextBase64: exchange.request.ciphertext.length,
        responsePaddedPlaintext: responseCipher - 16, responsePaddingAndLength: responseCipher - 16 - responseSize,
        responseCiphertext: responseCipher, responseCiphertextBase64: response.ciphertext.length,
        entryLegacyMetadata: Buffer.byteLength(entryLegacy) - exchange.request.ciphertext.length,
        forwardLegacyMetadata: Buffer.byteLength(forward) - inner.ciphertext.length,
        responseLegacyMetadata: Buffer.byteLength(responseLegacy) - response.ciphertext.length } };
    if (name === 'compact') compactSamples.set(size, inner);
    if (name === 'original') samples.set(size, { inner, forward });
    // Wrong codec domain fails authentication; there is no conditional retry.
    if (name !== 'original') await assert.rejects(() => original.openPrivateEntryRequestV1(exchange.request, entry, new original.PrivateRequestReplayCacheV1(), now + 2));
  }
  rows.push({ plaintextEachDirection: size === responseSize ? size : null, plaintextRequestBytes: size, plaintextResponseBytes: responseSize, ...variants, nestedSavedBytes: variants.original.bothHopDataBytes - variants.nested.bothHopDataBytes, compactSavedBytes: variants.original.bothHopDataBytes - variants.compact.bothHopDataBytes });
}
// Signed, valid descriptor metadata can make two old forward lengths equal
// although ciphertext buckets differ. Full variable packing would split them.
const small = samples.get(64)!, large = samples.get(7000)!;
const endpoints = Array.from({ length: 8 }, (_, i) => `wss://127.0.0.1:443/${i}/`);
let ambiguous = '';
for (let i = 0; i < endpoints.length; i++) {
  const d = createRelayDescriptorV1({ ...descriptorInput, endpoints }, entryIdentity);
  ambiguous = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(small.inner, d, entryIdentity, now + 2));
  const missing = Buffer.byteLength(large.forward) - Buffer.byteLength(ambiguous);
  if (!missing) break;
  assert.ok(missing > 0);
  endpoints[i] += 'x'.repeat(Math.min(missing, 2048 - endpoints[i].length));
}
ambiguous = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(small.inner, createRelayDescriptorV1({ ...descriptorInput, endpoints }, entryIdentity), entryIdentity, now + 2));
assert.equal(Buffer.byteLength(ambiguous), Buffer.byteLength(large.forward));
const ambiguousFull = [pack(ambiguous, small.inner.ciphertext).length, pack(large.forward, large.inner.ciphertext).length];
assert.notEqual(ambiguousFull[0], ambiguousFull[1]);
assert.equal(pack(ambiguous, small.inner.ciphertext, true).length, pack(large.forward, large.inner.ciphertext, true).length);
const whitespaceForward=small.forward.slice(0,-1)+' '.repeat(Buffer.byteLength(large.forward)-Buffer.byteLength(small.forward))+'}';
assert.equal(Buffer.byteLength(whitespaceForward),Buffer.byteLength(large.forward));parseRelayPrivateForwardV1(whitespaceForward);
assert.notEqual(pack(whitespaceForward,small.inner.ciphertext).length,pack(large.forward,large.inner.ciphertext).length);
const alternateWire=small.forward.replace('\"ciphertext\":\"','\"ciphertext\": \"');
parseRelayPrivateForwardV1(alternateWire);assert.throws(()=>pack(alternateWire,small.inner.ciphertext));
const compactAmbiguous = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(compactSamples.get(64)!, createRelayDescriptorV1({ ...descriptorInput, endpoints }, entryIdentity), entryIdentity, now + 2));
const compactLarge = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(compactSamples.get(7000)!, descriptor, entryIdentity, now + 2));
assert.notEqual(Buffer.byteLength(compactAmbiguous), Buffer.byteLength(compactLarge));
assert.equal(packCompactForward(compactAmbiguous, compactSamples.get(64)!.ciphertext).length, packCompactForward(compactLarge, compactSamples.get(7000)!.ciphertext).length);

// A real signed request and exact opaque admission presentation go through the
// unmodified recipient parser. This does not claim cryptographic redemption.
const relationship = generateRelationshipKeyMaterial();
const poll = createContentPollRequestV1({ channelId: `chn_${'P'.repeat(43)}`, createdAt: now, expiresAt: now + 1000 }, relationship);
const admission = { version: 2, kind: 'admission-capability', scheme: 'fixed-test-v1', issuer: 'community:test', token: 'A'.repeat(43), requestProof: 'B'.repeat(43) };
const application = JSON.stringify({ type: CONTENT_POLL_FRAME_TYPE, request: poll, admission });
parseClientHeldFrameV1(application);
const appExchange = await compactModule!.createPrivateRequestV1(Buffer.from(application), entry.attestation, destination.attestation, now + 1);
const appEntry = original.parsePrivateRequestLayerV1(unpack(pack(original.serializePrivateRequestLayerV1(appExchange.request), appExchange.request.ciphertext)).toString());
const appInner = await compactModule!.openPrivateEntryRequestV1(appEntry, entry, new compactModule!.PrivateRequestReplayCacheV1(), now + 2);
const appForwardRaw = serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(appInner, descriptor, entryIdentity, now + 2));
const appForward = parseRelayPrivateForwardV1(unpackCompactForward(packCompactForward(appForwardRaw, appInner.ciphertext)).toString());
const appOpened = await compactModule!.openPrivateDestinationRequestV1(appForward.destination, destination, new original.PrivateRequestReplayCacheV1(), now + 2);
assert.equal(Buffer.from(appOpened.data).toString(), application);
assert.deepEqual(parseClientHeldFrameV1(application), parseClientHeldFrameV1(Buffer.from(appOpened.data).toString()));
assert.equal(createAdmissionRequestBindingV2('mailbox-fetch', poll), createAdmissionRequestBindingV2('mailbox-fetch', (parseClientHeldFrameV1(Buffer.from(appOpened.data).toString()) as any).request));
const signedReply = serializeMessage(createMessage('ack', { ref: poll.pollId, status: 'ok' }, destinationIdentity));
const appResponse = await original.createPrivateResponseV1(Buffer.from(signedReply), appOpened.responseKey, appExchange.request.requestId, destination.attestation.relayId);
const receivedReply = await original.openPrivateResponseV1(original.parsePrivateResponseV1(unpack(pack(original.serializePrivateResponseV1(appResponse), appResponse.ciphertext)).toString()), appExchange.responsePrivateKey, appExchange.request.requestId, destination.attestation.relayId);
assert.equal(Buffer.from(receivedReply).toString(), signedReply); assert.ok(verifyMessage(parseMessage(Buffer.from(receivedReply).toString())));
if (transmit) {
  wireRows.push({ format: 'compact', signedApplication: true, request: Buffer.byteLength(application), response: Buffer.byteLength(signedReply),
    ...await transmit(pack(original.serializePrivateRequestLayerV1(appExchange.request), appExchange.request.ciphertext),
      packCompactForward(appForwardRaw, appInner.ciphertext), pack(original.serializePrivateResponseV1(appResponse), appResponse.ciphertext), true) });
}
// Equivalence checks compare whole observed length vectors, not body samples.
for (const a of rows) for (const b of rows) for (const direction of ['entryRequest', 'destinationRequest', 'destinationResponse', 'entryResponse']) {
  if (a.original[direction] === b.original[direction]) { assert.equal(a.nested[direction], b.nested[direction]); assert.equal(a.compact[direction], b.compact[direction]); }
}
const timestampControls:any[]=[];
for (const time of [0,9999,999999999,999999999999,999999999999999,Number.MAX_SAFE_INTEGER-900001]) {
  const e=await original.generateRelayTransportKeyV1(entryIdentity,time),d=await original.generateRelayTransportKeyV1(destinationIdentity,time);
  if(time===0){
    for(const[key,id]of [[e,entryIdentity],[d,destinationIdentity]] as const){
      const a={...key.attestation,expiresAt:9};const {signature,...body}=a;
      const keys=['expiresAt','issuedAt','keyId','kind','publicKey','relayId','version'];
      a.signature=encodeBase64(sign(Buffer.from('resonance:private-transport:v1:key\n'+JSON.stringify(Object.fromEntries(keys.map(k=>[k,(body as any)[k]])))),id.secretKey));key.attestation=a;
    }
  }
  const desc=createRelayDescriptorV1({...descriptorInput,issuedAt:time,expiresAt:time+30000},entryIdentity);
  for(const size of [64,5979,5980]){
    const comparison:any={time,requestBytes:size};
    for(const[name,module]of [['original',original],['compact',compactModule!]] as const){
      const x=await module.createPrivateRequestV1(new Uint8Array(size),e.attestation,d.attestation,time);
      const raw=original.serializePrivateRequestLayerV1(x.request);
      const inner=await module.openPrivateEntryRequestV1(original.parsePrivateRequestLayerV1(name==='compact'?unpack(pack(raw,x.request.ciphertext)).toString():raw),e,new module.PrivateRequestReplayCacheV1(),time+1);
      assert.deepEqual(await module.openPrivateDestinationRequestV1(inner,d,new module.PrivateRequestReplayCacheV1(),time+1).then(x=>x.data),new Uint8Array(size));
      const f=serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner,desc,entryIdentity,time));
      comparison[name]={entryBytes:name==='compact'?pack(raw,x.request.ciphertext).length:Buffer.byteLength(raw),forwardBytes:name==='compact'?packCompactForward(f,inner.ciphertext).length:Buffer.byteLength(f),expiryDigits:String(x.request.expiresAt).length};
    }
    timestampControls.push(comparison);
  }
}
for(let digits=1;digits<=16;digits++){
  const expiry=10**(digits-1), issued=Math.max(0,expiry-900000), time=expiry-1;
  const e=await original.generateRelayTransportKeyV1(entryIdentity,issued),d=await original.generateRelayTransportKeyV1(destinationIdentity,issued);
  if(issued===0)for(const[key,id]of [[e,entryIdentity],[d,destinationIdentity]] as const){
    const a={...key.attestation,expiresAt:expiry};const {signature,...b}=a;
    const keys=['expiresAt','issuedAt','keyId','kind','publicKey','relayId','version'];
    a.signature=encodeBase64(sign(Buffer.from('resonance:private-transport:v1:key\n'+JSON.stringify(Object.fromEntries(keys.map(k=>[k,(b as any)[k]])))),id.secretKey));key.attestation=a;
  }
  const maxRaw=3*Math.floor((8192-4-(203+digits))/4);
  for(const size of [maxRaw,maxRaw+1]){
    const x=await compactModule!.createPrivateRequestV1(new Uint8Array(size),e.attestation,d.attestation,time);
    assert.equal(String(x.request.expiresAt).length,digits);
    const inner=await compactModule!.openPrivateEntryRequestV1(x.request,e,new compactModule!.PrivateRequestReplayCacheV1(),time);
    const opened=await compactModule!.openPrivateDestinationRequestV1(inner,d,new compactModule!.PrivateRequestReplayCacheV1(),time);
    assert.equal(opened.data.length,size);
  }
}
let descriptorClassChecks=0;
const maxEndpoints=Array.from({length:8},(_,i)=>{const head=`wss://127.0.0.1:443/${i}/`;return head+'x'.repeat(2048-head.length);});
const descriptorInputs=[{...descriptorInput,endpoints:[],reachability:'outbound-only' as const},descriptorInput,
  {...descriptorInput,endpoints:maxEndpoints,supportedGroups:Array.from({length:64},(_,i)=>i.toString(2).padStart(6,'0').replaceAll('0','\"').replaceAll('1','\\')+'\"'.repeat(122))}];
for(const bucket of destinationBucketMap){
  const row=rows.find(x=>x.original.partition.destinationPaddedPlaintext===bucket.old);assert.ok(row);
  const legacyInner=samples.get(row.plaintextRequestBytes)!.inner,compactInner=compactSamples.get(row.plaintextRequestBytes)!;
  for(const input of descriptorInputs){
    const desc=createRelayDescriptorV1(input,entryIdentity);
    const old=serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(legacyInner,desc,entryIdentity,now+2));
    const compact=serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(compactInner,desc,entryIdentity,now+2));
    const wire=packCompactForward(compact,compactInner.ciphertext);
    assert.equal(wire.length,Buffer.byteLength(old)-4703);
    assert.equal(unpackCompactForward(wire).toString(),compact);
    parseRelayPrivateForwardV1(unpackCompactForward(wire).toString());
    assert.throws(()=>unpackCompactForward(wire.subarray(0,wire.length-1)));
    const bad=Buffer.from(wire);bad.writeUInt32BE(bad.length);assert.throws(()=>unpackCompactForward(bad));
    descriptorClassChecks++;
  }
}
const symbolicClasses:any[]=[];
for(const bucket of destinationBucketMap)for(let digits=1;digits<=16;digits++){
  const delta=digits-13,b64=(n:number)=>4*Math.ceil(n/3);
  const old=307+delta+b64(b64(bucket.old+16)+445+2*delta);
  const compact=bucket.compact+792+3*delta;
  symbolicClasses.push({old,compact,bucket:bucket.old,digits});
}
for(const a of symbolicClasses)for(const b of symbolicClasses)if(a.old===b.old)assert.equal(a.compact,b.compact);
const reverseExchange=await original.createPrivateRequestV1(Buffer.from(application),entry.attestation,destination.attestation,now+1);
await assert.rejects(()=>compactModule!.openPrivateEntryRequestV1(reverseExchange.request,entry,new compactModule!.PrivateRequestReplayCacheV1(),now+2));
const reverseInner=await original.openPrivateEntryRequestV1(reverseExchange.request,entry,new original.PrivateRequestReplayCacheV1(),now+2);
await assert.rejects(()=>compactModule!.openPrivateDestinationRequestV1(reverseInner,destination,new compactModule!.PrivateRequestReplayCacheV1(),now+2));
await assert.rejects(()=>original.openPrivateDestinationRequestV1(appInner,destination,new original.PrivateRequestReplayCacheV1(),now+2));
await assert.rejects(()=>compactModule!.openPrivateEntryRequestV1(appExchange.request,destination,new compactModule!.PrivateRequestReplayCacheV1(),now+2));
assert.throws(()=>original.parsePrivateRequestLayerV1(pack(original.serializePrivateRequestLayerV1(appExchange.request),appExchange.request.ciphertext).toString()));
const payload=Buffer.from(JSON.stringify({version:1,kind:'private-payload',requestId:'A'.repeat(22),expiresAt:now,data:Buffer.alloc(64).toString('base64'),responseKey:Buffer.alloc(65).toString('base64')}));
const compactPad=padDestination(payload);assert.deepEqual(Buffer.from(unpadDestination(compactPad)),payload);
const badLength=Buffer.from(compactPad);badLength.writeUInt32BE(badLength.length);assert.throws(()=>unpadDestination(badLength));
assert.throws(()=>unpadDestination(compactPad.subarray(1)));
assert.throws(()=>padDestination(Buffer.from(payload.toString().replace('private-payload','other-payload'))));
assert.throws(()=>padDestination(Buffer.from(payload.toString().replace('\"version\":1','\"version\":2'))));
for(const a of timestampControls)for(const b of timestampControls)if(a.original.entryBytes===b.original.entryBytes)assert.equal(a.compact.entryBytes,b.compact.entryBytes);
const minimumGood = Math.ceil(1002 * .995), mib = 1024 ** 2;
const forecasts = [];
for (const representation of ['nested','compact']) for (const sizeScenario of [64,7000]) for (const mailbox of [25, 30, 35]) for (const extra of [0, 1500]) {
  const routes = 334 * (15 + 5 + mailbox) + 30 * 22 + extra, reserve = extra ? 100 * mib : 0;
  const perRoute = rows.find(row => row.plaintextEachDirection === sizeScenario)[representation].bothHopDataBytes;
  const bytes = routes * perRoute + reserve;
  forecasts.push({ representation, plaintextSizeScenario: sizeScenario, mailboxRoutesScenario: mailbox, privateRoutes: routes, extraFailureBackgroundRoutes: extra, reserveBytes: reserve,
    privateDataPerRouteScenario: perRoute, totalScenarioBytes: bytes, MiBPerMinimumGood: bytes / minimumGood / mib,
    arithmeticFits: bytes <= minimumGood * mib, qualificationPass: false });
}
const frozenLedger = JSON.parse(readFileSync('docs/handover/2026-12-05/dec026-content-handoff-desktop/followup-observation.json','utf8'));
const phaseSavings = { 'private-entry-request': 8492, 'destination-forward': 4703, 'application-response': 2724 };
const frozenRows = frozenLedger.messageAggregates.filter((x: any) => x.frameKind === 'raw' && x.observerRole === 'relay-inbound' && x.phase in phaseSavings)
  .map((x: any) => ({ role:x.role,phase:x.phase,direction:x.direction,events:x.events,oldDataBytes:x.messageBytes,
    eligibleProfileAssumed:x.messageBytes >= x.events * (x.phase === 'private-entry-request' ? 15495 : x.phase === 'destination-forward' ? 12105 : 11213),
    conditionalMinimumSavedBytes:x.messageBytes >= x.events * (x.phase === 'private-entry-request' ? 15495 : x.phase === 'destination-forward' ? 12105 : 11213) ? x.events * phaseSavings[x.phase as keyof typeof phaseSavings] : 0 }));
const methodCosts = new Map<string,any>();
for (const method of mailboxInputs.methods) {
  const row=rows.find(x=>x.plaintextRequestBytes===method.request&&x.plaintextResponseBytes===method.response);
  assert.equal(row.original.entryRequest,method.observedEntryRequest);
  assert.equal(row.original.entryResponse,method.observedEntryResponse);
  const costs=Object.fromEntries(['original','nested','compact'].map(k=>[k,row[k].bothHopDataBytes]));
  if(methodCosts.has(method.label))assert.deepEqual(methodCosts.get(method.label),costs);
  else methodCosts.set(method.label,costs);
}
const mailboxMix = mailboxInputs.profiles.map((profile:any)=>{
  const publications=334+2*profile.pairs;
  const counts:any={'publication-lookup':10*publications,'publication-submit':5*publications,search:5*334,
    'offline-deposit':5*334,'nonempty-fetch':5*334,'offline-ack':334,'offline-ack-fetch':5*334,'empty-fetch':profile.requesterEmptyInboxFetches};
  const costs=['original','nested','compact'].map(format=>{
    const data=Object.entries(counts).reduce((n,[k,v])=>n+Number(v)*methodCosts.get(k)[format],0);
    const target=334*5*methodCosts.get('offline-target')[format];
    return {format,countedDataBytes:data,MiBPer997Good:data/minimumGood/mib,marginAt997Good:minimumGood*mib-data,
      separateFiveTargetLookupBytes:target,marginAfterFiveTargetLookup:minimumGood*mib-data-target,
      residualSetupAndFailureSensitivity:[0,50,100,200].map(reserveMiB=>({reserveMiB,totalBytes:data+target+reserveMiB*mib,marginAt997Good:minimumGood*mib-data-target-reserveMiB*mib}))};
  });return {allocation:profile.allocation,pairs:profile.pairs,counts,costs};
});
const inputs = [mailboxInputPath,'scripts/dec026-offline-envelope-representation.ts','scripts/dec026-offline-envelope-codec.ts','packages/core/src/private-envelope.ts','packages/core/src/private-forward.ts','packages/core/src/relay-discovery.ts','packages/core/src/client-held-rpc-v1.ts','packages/core/src/protocol.ts','packages/core/src/admission-v2.ts','packages/core/src/crypto.ts','packages/core/src/content-delivery-v1.ts','packages/core/src/index.ts','package-lock.json','docs/handover/2026-12-05/dec026-content-handoff-desktop/followup-observation.json'];
const out = { schemaVersion: 1, kind: 'offline-reversible-envelope-representation', networkConnections: 0, productionChanges: 0, qualifiedCoverage: false, defaultActivation: false,
  originalSourceSha256: sha(source), instrumentedSourceSha256: sha(instrumented), compactSourceSha256: sha(compactSource), destinationBucketMap, instrumentedChanges: replacements.map(x => x[0]), originalEntryAndDestinationParserBodiesUnchanged: true,
  negativeControls: { codecChecks: checks(), compactMetadataAndLengthNegatives:4, safeIntegerExpiryWidthsExercised:16, eachExpiryWidthExactOldBucketBoundaryProbes:2, symbolicEntryLengthClasses:symbolicClasses.length, descriptorClassChecks, descriptorExtremes:['outbound-only-empty','one-endpoint','8x2048B-endpoints-plus64x128B-fully-JSON-escaped-groups'], crossDomainKeyAndLegacyParserNegatives:5, timestampControls, wrongEntryDomainRejectedPerProbe: rows.length * 2, fullForwardPackingSplitsOldEqualLength: { oldBytesEach: Buffer.byteLength(ambiguous), incorrectNewBytes: ambiguousFull, fixedPrefixPreservesEquality: true, compactForwardPaddingPreservesEquality: true, legalWhitespaceVariantAlsoDefeatsLargerPrefix:true, legalNoncanonicalMarkerVariantRejectedByPrototype:true } },
  signedApplicationControl: { requestBytes: Buffer.byteLength(application), signedResponseBytes: Buffer.byteLength(signedReply), originalRecipientParserAccepted: true, requestAndAdmissionBytesIdentical: true, bindingIdentical: true, signedReplyVerified: true, cryptographicAdmissionRedemptionExercised: false, compactBucketVariant: true },
  observerContract: { partitionPreservedForCanonicalConstructorProfiles: true, arbitraryLegacyJsonWireVariantsSupported:false, allVariableDescriptorForwardSizesUseOldLengthFunction: true, absoluteSizesPreserved: false, uniformPinnedVersionRequired: true,
    conditionalFallbackOrProbe: false, retriesAdded: 0, messagesAdded: 0, schedulingChanges: 0, timingGameTested: false, mixedVersionDeploymentQualified: false, invalidCarrierTimingQualified: false },
  rows, forecasts, mailboxMix, mailboxMethodCosts:Object.fromEntries(methodCosts), frozenFailureInclusiveLedger: { classification:'Conditional format bound only; aggregates do not retain individual typed frames. Small direct replies are excluded. No application success or complete physical byte forecast follows.', completeness:frozenLedger.completeness, rows:frozenRows, conditionalMinimumSavedBytes:frozenRows.reduce((n: number,x: any)=>n+x.conditionalMinimumSavedBytes,0) }, failedAttemptFormula: { entryRequestOnly: rows[0].compact.entryRequest, bothRequestsNoResponse: rows[0].compact.entryRequest + rows[0].compact.destinationRequest,
    completeExchange: rows[0].compact.bothHopDataBytes, noDataBeforeContact: 0, note: 'Count actual transmitted eligible frames; no saving credited to absent frames, discovery, handshake, controls, or unchanged errors. Exact retry is another full attempt.' },
  lowerBounds: [{ scope: 'Layout-conditioned only: unchanged8KiB request and response padding; no metadata/signature; not an information-theoretic optimum', total: 4 * 8192 + 5 * 65 + 5 * 16 }, { scope: 'Layout-conditioned only: compact6211B request bucket, unchanged8192B response,65B encapsulations,16B tags; no metadata/signature; not a global codec optimum', total: 2 * destinationBucketMap[0].compact + 2 * 8192 + 5 * 65 + 5 * 16 }],
  node: process.version, dependencies: ['@hpke/core','@hpke/common','tweetnacl','tsx'].map(name => { const p = `node_modules/${name}/package.json`, raw = readFileSync(p); return { name, version: JSON.parse(raw.toString()).version, packageJsonSha256: sha(raw) }; }),
  inputs: inputs.map(path => ({ path, sha256: sha(readFileSync(path)) })) };
if (measureWire) {
  console.log(JSON.stringify({ kind: 'isolated-canonical-envelope-WSS', qualified: false, tcpDrainAttested: false,
    boundary: 'Actual received WS frames on two fresh TLS connections. Envelopes are generated, opened, signature checked where indicated and byte-compared in the same fixture process. Encrypted stream counters span setup through WS close and fixture teardown. The proxy closes remaining sockets, so later natural TLS/TCP drain is unmeasured. Admission, discovery, production handlers and packet counters are outside this control.',
    inputs: [...out.inputs, ...['scripts/dec026-nested-wire.ts', 'packages/relay/src/__tests__/fixtures/relay-test-endpoint.ts'].map(path => ({path, sha256: sha(readFileSync(path))}))],
    wireRows }, null, 2));
} else console.log(JSON.stringify(out, null, 2));

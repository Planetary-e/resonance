// Offline representation and privacy controls. No relay or client calls this model.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfflineRequestStore } from '../packages/node/src/offline-request-store.js';
import nacl from 'tweetnacl';
import {
  createLeasedIndexV1, generateLeasedIndexKeyMaterialV1, createOriginalCommitmentV1, generateOriginalCommitmentKeyV1,
  createOfflineDiscoveryRequestV1, encryptOfflineDiscoveryRequestV1, createOfflineDiscoveryDepositV1,
  serializeOfflineDiscoveryDepositV1, parseOfflineDiscoveryDepositV1, decryptOfflineDiscoveryEnvelopeV1,
  generateSigningKeyPair, generateIdentity, offlineDiscoveryAdmissionBindingV1,
  parseOfflineDiscoveryAckV1, verifyOfflineDiscoveryAckForDepositV1,
  generateRelayTransportKeyV1, createPrivateRequestV1, openPrivateEntryRequestV1, openPrivateDestinationRequestV1,
  PrivateRequestReplayCacheV1, createPrivateResponseV1, serializePrivateResponseV1, parsePrivateResponseV1, openPrivateResponseV1,
} from '../packages/core/src/index.js';
import { pack, unpack } from './dec026-offline-envelope-codec.js';

const now = 1_800_000_000_000;
const slotPlain = 10240, sealBytes = 32 + 24 + 16;
const domain = Buffer.from('dec026/offline-full-mailbox-page/v1\0');
const relay = nacl.sign.keyPair(), keys = generateLeasedIndexKeyMaterialV1(), sender = generateSigningKeyPair();
const commitment = createOriginalCommitmentV1(new Uint8Array(8), generateOriginalCommitmentKeyV1());
const index = (leaseSequence:number) => createLeasedIndexV1({ leaseSequence,semanticRevision:0,groupId:'public',itemType:'need',
  derivationId:'fixed-v1',fingerprintEpoch:'epoch-1',fingerprint:new Uint8Array(64).fill(1),originalCommitment:commitment,
  createdAt:now,expiresAt:now+86400000 },keys);
const original = index(0), successor = index(1);
const inputs = { requestNonce:randomBytes(16),createdAt:now,expiresAt:now+60000,payload:'application message',replyCapability:'reply' };
const request = createOfflineDiscoveryRequestV1(inputs,original,sender);
const envelope = encryptOfflineDiscoveryRequestV1(request);
const deposit = createOfflineDiscoveryDepositV1(envelope,request,sender);
const replacement = createOfflineDiscoveryRequestV1({ ...inputs,previousGenerationId:request.generationId,previousEnvelopeId:envelope.envelopeId },successor,sender);
const linked = createOfflineDiscoveryDepositV1(encryptOfflineDiscoveryRequestV1(replacement),replacement,sender);

function packDeposit(raw:string) {
  const deposit = parseOfflineDiscoveryDepositV1(raw);
  assert.equal(serializeOfflineDiscoveryDepositV1(deposit),raw,'Noncanonical storage bytes require full read');
  const bytes = pack(raw,deposit.envelope.ciphertext);
  assert(bytes.length + 2 <= slotPlain,'Oversize row requires full read');
  return bytes;
}
function slot(raw?:string) {
  const plain = randomBytes(slotPlain);
  let recipient = keys.mailboxKeyPair.publicKey;
  if (raw === undefined) recipient = nacl.box.keyPair().publicKey;
  else {
    const bytes = packDeposit(raw);
    recipient = Buffer.from(parseOfflineDiscoveryDepositV1(raw).envelope.mailboxEncryptionKey,'base64');
    plain.writeUInt16BE(bytes.length);
    plain.set(bytes,2);
  }
  const key = nacl.box.keyPair(), nonce = randomBytes(24);
  return Buffer.concat([key.publicKey,nonce,nacl.box(plain,nonce,recipient,key.secretKey)]);
}

function page(capacity:number, deposits:string[]) {
  // Fixed header carries version, schedule capacity, public overflow, previous/current epoch and expiry.
  const header = Buffer.alloc(32);
  header[0] = 1; header[1] = capacity; header[2] = Number(deposits.length > capacity);
  header.writeBigUInt64BE(9n,8); header.writeBigUInt64BE(10n,16); header.writeBigUInt64BE(BigInt(now+30000),24);
  const bytes = Buffer.concat([header,...Array.from({ length:capacity },(_,i) => slot(deposits[i]))]);
  return Buffer.concat([bytes,nacl.sign.detached(Buffer.concat([domain,bytes]),relay.secretKey)]);
}
function openPage(bytes:Buffer,capacity:number,expectedSigner:Uint8Array,recipients:readonly Uint8Array[],previousEpoch:bigint,at:number) {
  assert.equal(bytes.length,32+capacity*(slotPlain+sealBytes)+64);
  const body = bytes.subarray(0,-64);
  assert(nacl.sign.detached.verify(Buffer.concat([domain,body]),bytes.subarray(-64),expectedSigner),'Untrusted page');
  assert(body[0]===1 && body[1]===capacity && body[2]===0 && body.subarray(3,8).every(v=>v===0),'Unsupported or overflow');
  assert(body.readBigUInt64BE(8)===previousEpoch && body.readBigUInt64BE(16)===previousEpoch+1n && body.readBigUInt64BE(24)>BigInt(at),'Gap, replay or expiry');
  const deposits = [];
  for(const recipient of recipients) for(let i=0;i<capacity;i++) {
    const raw = body.subarray(32+i*(slotPlain+sealBytes),32+(i+1)*(slotPlain+sealBytes));
    const plain = nacl.box.open(raw.subarray(56),raw.subarray(32,56),raw.subarray(0,32),recipient);
    if (!plain) continue;
    const length = Buffer.from(plain.buffer,plain.byteOffset,plain.length).readUInt16BE();
    assert(length>0 && length<=slotPlain-2);
    const decoded = unpack(plain.subarray(2,2+length)).toString();
    const deposit = parseOfflineDiscoveryDepositV1(decoded);
    assert.equal(serializeOfflineDiscoveryDepositV1(deposit),decoded);
    decryptOfflineDiscoveryEnvelopeV1(deposit.envelope,{ secretKey:recipient });
    deposits.push(decoded);
  }
  return deposits;
}

const raw = serializeOfflineDiscoveryDepositV1(deposit), next = serializeOfflineDiscoveryDepositV1(linked);
const positive = page(3,[raw,next]), again = page(3,[raw,next]), empty = page(3,[]);
const get = (bytes:Buffer,key=keys.mailboxKeyPair.secretKey) => openPage(bytes,3,relay.publicKey,[key],9n,now);
assert.deepEqual(get(positive),[raw,next]);
assert.deepEqual(get(positive,nacl.box.keyPair().secretKey),[]);
assert.deepEqual(get(empty),[]);
assert.equal(positive.length,empty.length);
assert(!positive.equals(again));
for(let i=0;i<3;i++) {
  const slice = (p:Buffer) => p.subarray(32+i*(slotPlain+sealBytes),32+(i+1)*(slotPlain+sealBytes));
  assert(!slice(positive).equals(slice(again)));
}
assert.deepEqual(get(positive).map(s=>offlineDiscoveryAdmissionBindingV1(parseOfflineDiscoveryDepositV1(s))),
  [deposit,linked].map(offlineDiscoveryAdmissionBindingV1));
const dir = mkdtempSync(join(tmpdir(),'dec026-sealed-full-page-'));
const storeOptions = { path:join(dir,'inbox'),encryptionKey:randomBytes(32),now:()=>now+1 };
let store = OfflineRequestStore.open(storeOptions);
try {
  assert.throws(()=>store.receive(raw,now+1),/keys are unavailable/);
  store.retainGeneration(original,keys);
  store.retainGeneration(successor,keys);
  const bytes = get(positive);
  const acknowledgements = bytes.map((d,i)=>{
    const result = store.receive(d,now+1);
    assert.equal(result.status,i ? 'duplicate' : 'committed');
    assert(verifyOfflineDiscoveryAckForDepositV1(parseOfflineDiscoveryAckV1(result.ackBytes),i ? linked : deposit,i ? successor : original));
    return result.ackBytes;
  });
  store.close();
  store = OfflineRequestStore.open(storeOptions);
  assert.equal(store.listInbox().length,1);
  assert.deepEqual(bytes.map(d=>store.receive(d,now+2).ackBytes),acknowledgements);
  assert.throws(()=>store.receive(raw,request.expiresAt),/Expired/);
  store.withdraw(request.clientLeaseId);
  assert.throws(()=>store.receive(raw,now+1),/Withdrawn/);
} finally {
  store.close();
  rmSync(dir,{ recursive:true,force:true });
}
const numericFields = [linked.createdAt,linked.expiresAt,linked.envelope.createdAt,linked.envelope.expiresAt,
  linked.envelope.leaseSequence,linked.envelope.semanticRevision];
const maxPackedCanonical = packDeposit(next).length + numericFields.reduce((n,value)=>n+16-String(value).length,0);
assert(maxPackedCanonical+2 <= slotPlain);
assert.throws(()=>packDeposit(' '+raw));
assert.throws(()=>packDeposit(raw.replace(deposit.signature,linked.signature)));
assert.throws(()=>openPage(positive,3,nacl.sign.keyPair().publicKey,[keys.mailboxKeyPair.secretKey],9n,now));
assert.throws(()=>openPage(positive,3,relay.publicKey,[keys.mailboxKeyPair.secretKey],8n,now));
assert.throws(()=>openPage(positive,3,relay.publicKey,[keys.mailboxKeyPair.secretKey],9n,now+30000));
assert.throws(()=>get(page(3,[raw,raw,raw,raw])));
const tampered = Buffer.from(positive); tampered[40]^=1; assert.throws(()=>get(tampered));
assert.throws(()=>get(positive.subarray(0,-1)));

const entry = await generateRelayTransportKeyV1(generateIdentity(),now), dest = await generateRelayTransportKeyV1(generateIdentity(),now);
const exchange = await createPrivateRequestV1(new Uint8Array(1024),entry.attestation,dest.attestation,now+1);
const fwd = await openPrivateEntryRequestV1(exchange.request,entry,new PrivateRequestReplayCacheV1(),now+2);
const opened = await openPrivateDestinationRequestV1(fwd,dest,new PrivateRequestReplayCacheV1(),now+2);
const codec = JSON.parse(readFileSync('docs/handover/2026-12-05/dec026-offline-envelope-representation/result.json','utf8'));
const probe = codec.rows.find((row:{plaintextRequestBytes:number})=>row.plaintextRequestBytes===64);
const sizes = [];
for(const capacity of [1,2,3,4,8,16]) {
  const bytes = page(capacity,[raw]);
  const reply = await createPrivateResponseV1(bytes,opened.responseKey,exchange.request.requestId,dest.attestation.relayId);
  const encoded = serializePrivateResponseV1(reply);
  const compact = pack(encoded,reply.ciphertext);
  const decoded = parsePrivateResponseV1(unpack(compact).toString());
  assert.deepEqual(Buffer.from(await openPrivateResponseV1(decoded,exchange.responsePrivateKey,exchange.request.requestId,dest.attestation.relayId)),bytes);
  sizes.push({ capacity,bodyBytes:bytes.length,responsePerHopOriginal:Buffer.byteLength(encoded),responsePerHopCompact:compact.length,
    compactFiveRelayBothHopData:5*(probe.compact.entryRequest+probe.compact.destinationRequest+2*compact.length),
    originalFiveRelayBothHopData:5*(probe.original.entryRequest+probe.original.destinationRequest+2*Buffer.byteLength(encoded)) });
}
const compute = [];
if(process.argv.includes('--reader-cost')) {
  for(const resident of [1,17]) for(const capacity of [1,3]) {
    const recipients = [...Array.from({ length:resident-1 },()=>nacl.box.keyPair().secretKey),keys.mailboxKeyPair.secretKey];
    for(const owned of [false,true]) {
      const wallMs = [], cpuMs = [];
      for(let run=0;run<3;run++) {
        const pages = Array.from({ length:5 },()=>page(capacity,owned ? [raw] : []));
        const start = performance.now(), cpu = process.cpuUsage();
        const opened = pages.flatMap(bytes=>openPage(bytes,capacity,relay.publicKey,recipients,9n,now));
        const usage = process.cpuUsage(cpu);
        wallMs.push(performance.now()-start); cpuMs.push((usage.user+usage.system)/1000);
        assert.equal(opened.length,owned ? 5 : 0);
        if(owned) assert.deepEqual([...new Set(opened)],[raw]);
      }
      compute.push({ resident,capacity,owned,signatures:5,trialOpens:5*capacity*resident,wallMs,cpuMs });
    }
  }
}
console.log(JSON.stringify({ kind:'offline-signed-fixed-full-deposit-page',slotPlainBytes:slotPlain,slotOuterSealBytes:sealBytes,
  inputCanonicalBytes:[raw.length,next.length],packedBytes:[packDeposit(raw).length,packDeposit(next).length],maxPackedCanonical,sizes,compute,node:process.version,platform:process.platform,arch:process.arch,
  controls:['normal and linked exact signed originals','original admission bindings and durable recipient ACK verification','encrypted store restart and exact replay','unknown generation, expired and withdrawn refused','wrong recipient and all-cover page',
    'independent resealing','wrong signer','corrupt page','truncated page','gap','expiry','overflow','invalid deposit signature','noncanonical storage refusal'],
  sourceSha256:createHash('sha256').update(readFileSync('scripts/dec026-full-deposit-page.ts')).digest('hex'),
  excludes:['live policy or admission','journal completeness or omission proof','K6 unlinkability','multi-host behavior','physical costs','rate and residency'] },null,2));

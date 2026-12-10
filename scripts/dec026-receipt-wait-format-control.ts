/** Offline only: actual HPKE and admission verifier, no sockets or held-work authorization. */
import assert from 'node:assert/strict';
import { randomBytes,createHash } from 'node:crypto';
import { mkdtempSync,rmSync,readFileSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateIdentity,generateSigningKeyPair,generateRelayTransportKeyV1,createOfflineAckFetchRequestV1,createAdmissionRequestBindingV2,OFFLINE_ACK_FETCH_FRAME_TYPE,parseClientHeldFrameV1,createPrivateRequestV1,openPrivateEntryRequestV1,openPrivateDestinationRequestV1,PrivateRequestReplayCacheV1,serializePrivateRequestLayerV1 } from '../packages/core/src/index.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { encodeReceiptWait,decodeReceiptWait } from './dec026-receipt-wait-format.js';
const directory=mkdtempSync(join(tmpdir(),'receipt-wait-format-')),endpoint='wss://format-only.invalid',checks:string[]=[];
const funding=await createHandoffAdmission(directory,endpoint,1);
try {
 const now=Date.now(),sender=generateSigningKeyPair(),entry=await generateRelayTransportKeyV1(generateIdentity(),now),destination=await generateRelayTransportKeyV1(generateIdentity(),now);
 const scope={relayId:destination.attestation.relayId,endpoint};
 const query=createOfflineAckFetchRequestV1({offlineRequestId:'oreq_'+randomBytes(32).toString('base64url'),clientLeaseId:'lease_'+randomBytes(32).toString('base64url'),generationId:'gen_'+randomBytes(32).toString('base64url'),createdAt:now,expiresAt:now+10000},sender);
 const binding=createAdmissionRequestBindingV2('mailbox-fetch',query),admission=funding.senderProvider({relayUrl:endpoint,action:'mailbox-fetch',requestBinding:binding});assert(admission);
 const raw=JSON.stringify({type:OFFLINE_ACK_FETCH_FRAME_TYPE,request:query,admission}),candidate=encodeReceiptWait(raw,scope,sender.secretKey);
 async function transport(text:string){
  const measurements:Array<{plaintextBytes:number;paddedPlaintextBytes:number;ciphertextBytes:number;encapsulatedBytes:number}>=[];
  const exchange=await createPrivateRequestV1(Buffer.from(text),entry.attestation,destination.attestation,now+1,m=>measurements.push(m));
  const inner=await openPrivateEntryRequestV1(exchange.request,entry,new PrivateRequestReplayCacheV1(),now+2);
  const opened=await openPrivateDestinationRequestV1(inner,destination,new PrivateRequestReplayCacheV1(),now+2);
  assert.equal(Buffer.from(opened.data).toString('utf8'),text);
  return {text:Buffer.from(opened.data).toString('utf8'),sizes:{applicationBytes:Buffer.byteLength(text),entryRequestBytes:Buffer.byteLength(serializePrivateRequestLayerV1(exchange.request)),destinationRequestBytes:Buffer.byteLength(serializePrivateRequestLayerV1(inner)),measurements}};
 }
 const original=await transport(raw),optIn=await transport(candidate),decoded=decodeReceiptWait(optIn.text,scope,now+3);
 assert.equal(decoded.originalBytes,raw);assert.deepEqual(decoded.frame.request,query);assert.deepEqual(decoded.frame.admission,admission);checks.push('two-hop exact original query and admission preserved');
 assert.equal((await funding.destinationVerifier.verifyAndSpend(admission,{action:'mailbox-fetch',requestBinding:binding,now:now+3})).status,'accepted');
 assert.equal((await funding.destinationVerifier.verifyAndSpend(decoded.frame.admission!,{action:'mailbox-fetch',requestBinding:binding,now:now+4})).status,'replay');checks.push('one original independent admission spend; exact comparison replay');
 assert.throws(()=>parseClientHeldFrameV1(optIn.text));checks.push('stock old peer rejects unknown opt-in frame without downgrade');
 for(const [name,changedScope,time] of [['wrong relay',{...scope,relayId:entry.attestation.relayId},now+3],['wrong endpoint',{...scope,endpoint:endpoint+'/other'},now+3],['expired',scope,query.expiresAt],['future',scope,now-1]] as const){assert.throws(()=>decodeReceiptWait(optIn.text,changedScope,time));checks.push(name+' rejected');}
 const mutations:Array<[string,(x:any)=>void]>=[
  ['intent signature',x=>{x.signature=Buffer.alloc(64).toString('base64');}],
  ['intent expiry',x=>{x.intent.expiresAt++;}],
  ['extra field',x=>{x.extra=true;}],
  ['original query',x=>{const f=JSON.parse(Buffer.from(x.original,'base64').toString());f.request.expiresAt++;x.original=Buffer.from(JSON.stringify(f)).toString('base64');}],
  ['original admission',x=>{const f=JSON.parse(Buffer.from(x.original,'base64').toString());f.admission.requestProof=Buffer.alloc(64).toString('base64');x.original=Buffer.from(JSON.stringify(f)).toString('base64');}],
 ];
 for(const [name,mutate] of mutations){const x=JSON.parse(candidate);mutate(x);const opened=await transport(JSON.stringify(x));assert.throws(()=>decodeReceiptWait(opened.text,scope,now+3));checks.push(name+' rejected after actual two-hop open');}
 const wrongSigner=await transport(encodeReceiptWait(raw,scope,generateSigningKeyPair().secretKey));assert.throws(()=>decodeReceiptWait(wrongSigner.text,scope,now+3));checks.push('wrong intent signer rejected after actual two-hop open');
 assert.equal(original.sizes.entryRequestBytes,optIn.sizes.entryRequestBytes);assert.equal(original.sizes.destinationRequestBytes,optIn.sizes.destinationRequestBytes);checks.push('fixture request padding classes unchanged on both hops');
 const result={schema:'dec026-receipt-wait-format-v1',scope:'isolated offline representation feasibility, not integrated authority or complete wire proof',checks:checks.length,passed:checks,sourceHashes:Object.fromEntries(['scripts/dec026-receipt-wait-format.ts','scripts/dec026-receipt-wait-format-control.ts'].map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')])),original:original.sizes,optIn:optIn.sizes,marginalRequestBytes:{application:optIn.sizes.applicationBytes-original.sizes.applicationBytes,entry:optIn.sizes.entryRequestBytes-original.sizes.entryRequestBytes,destination:optIn.sizes.destinationRequestBytes-original.sizes.destinationRequestBytes},admissionDecisions:funding.stats(),inventory:funding.inventory(),limits:['No sockets, response sizing, resource grant, hold admission, freshness, cancellation or integrated deadline proof.','Original signed query expires at 10 seconds; existing HPKE envelope lifetime remains independently 30 seconds.','Synthetic correctly signed query identifiers; no mailbox contents or durable ACK claimed.','Exact capability checked once as accepted and once as same-binding replay; no new spend authorization created.','Equal size is for this finite query fixture only; larger inputs can cross padding buckets.','Unknown stock frame refusal is not authenticated feature negotiation; no automatic retry/downgrade.','Destination sees an explicit feature marker and sender intent; no privacy or K6 approval.']};
 const output=process.argv[2];if(output)writeFileSync(output,JSON.stringify(result,null,2)+'\n');else console.log(JSON.stringify(result,null,2));
} finally {await funding.close();rmSync(directory,{recursive:true,force:true});}

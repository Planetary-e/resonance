import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { publicVerif } from '@cloudflare/privacypass-ts';
import { createAdmissionRequestBindingV2, createBlindAdmissionRequestV2, issueBlindAdmissionRequestV2,
 createPairwiseChannelId, deriveSharedSecret, generateIdentity, generateRelationshipKeyMaterial, parseContentChannelOperationV2 } from '@resonance/core';
import { ClientHeldRuntime, type ClientHeldTransportFactory } from '../client-held-runtime.js';
import { openManagedAdmissionWallet, type ManagedAdmissionWallet, type AdmissionWalletProfileV1 } from '../managed-admission-wallet.js';
import { MemoryClientHeldNetwork, TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';
const NOW=1800000000000;
let profile:AdmissionWalletProfileV1,tokens:string[];
const cleanup:Array<()=>Promise<void>>=[];
beforeAll(async()=>{
 const scope={issuer:'owner-budget-control',community:'public',epoch:'test'};
 const keys=await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSS,{modulusLength:2048,publicExponent:new Uint8Array([1,0,1])});
 const issuer=new publicVerif.Issuer(publicVerif.BlindRSAMode.PSS,scope.issuer,keys.privateKey,keys.publicKey);
 const der=Buffer.from(await crypto.subtle.exportKey('spki',keys.publicKey)).toString('base64');
 profile={version:1,scope,issuerPublicKey:`-----BEGIN PUBLIC KEY-----\n${der}\n-----END PUBLIC KEY-----`,relayUrls:Array.from({length:5},(_,i)=>`ws://127.0.0.1:${20000+i}/`)};
 tokens=[];for(let i=0;i<3;i++){const request=await createBlindAdmissionRequestV2(scope,keys.publicKey);tokens.push(await request.finalize(await issueBlindAdmissionRequestV2(issuer,request.request)));}
});
afterEach(async()=>{for(const close of cleanup.splice(0).reverse())await close();});
async function fixture(handoff=false){
 const root=mkdtempSync(join(tmpdir(),'owner-reply-budget-'));let now=NOW,charge=false,fetches=0,polls=0,handoffs=0;
 let prepareGate:Promise<void>|undefined;
 const network=new MemoryClientHeldNetwork(join(root,'network'),()=>now,5),identity=generateIdentity();
 const wallet=await openManagedAdmissionWallet({directory:join(root,'wallet'),encryptionKey:randomBytes(32),now:()=>now});
 await wallet.configure(profile);await wallet.importTokens(tokens);
 let runtime:ClientHeldRuntime;let sender:ClientHeldRuntime|undefined;
 const factory:ClientHeldTransportFactory=(destination,provider)=>{
  const client=network.transportFactory(destination,provider);
  const admit=(action:'mailbox-fetch'|'mailbox-deposit',request:unknown)=>{if(charge)provider({relayUrl:destination.relayUrl,action,requestBinding:createAdmissionRequestBindingV2(action,request)});};
  return {...client,
   async pollContent(request){polls++;admit('mailbox-fetch',request);return client.pollContent(request);},
   async sendContentOperation(bytes,valid){if(prepareGate)await prepareGate;valid?.();admit('mailbox-deposit',parseContentChannelOperationV2(bytes));return client.sendContentOperation(bytes,valid);},
   ...(handoff?{async handoffContentOperation(){handoffs++;throw new Error('unexpected unfunded successor');}}:{}),
   async fetchOfflineDiscovery(request){fetches++;admit('mailbox-fetch',request);return client.fetchOfflineDiscovery(request);},
  };
 };
 const start=()=>ClientHeldRuntime.start({directory:join(root,'owner'),identity,now:()=>now,autoSchedule:false,
  admissionWallet:wallet,transportFactory:factory,experimentalOwnerReplyBudget:true,experimentalContentHandoff:handoff});
 runtime=await start();
 cleanup.push(async()=>{await runtime.stop();await sender?.stop();wallet.close();rmSync(root,{recursive:true,force:true});});
 sender=await ClientHeldRuntime.start({directory:join(root,'sender'),identity:generateIdentity(),now:()=>now,autoSchedule:false,
  admissionWallet:{provider:()=>()=>TEST_ADMISSION},transportFactory:network.transportFactory});
 const pub=(itemType:'need'|'offer')=>({originalBytes:new TextEncoder().encode('original'),groupId:'public',itemType,derivationId:'test',fingerprintEpoch:'test',
  fingerprint:new Uint8Array(64).fill(1),selectedRelays:network.destinations,createdAt:now,expiresAt:now+86400000});
 const own=await runtime.publish(pub('offer')),peer=await sender.publish(pub('need'));
 const a=generateRelationshipKeyMaterial(),b=generateRelationshipKeyMaterial();
 const channelId=createPairwiseChannelId(`match_${'B'.repeat(43)}`,a.relationshipId,b.relationshipId);
 await runtime.registerContentChannel({channelId,localPublicationId:own.publicationId,partnerPublicationId:peer.publicationId,localRelationshipKeys:a,
  partnerRelationshipId:b.relationshipId,partnerRelationshipKey:Buffer.from(b.signingKeyPair.publicKey).toString('base64'),sharedKey:deriveSharedSecret(a.channelKeyPair.secretKey,b.channelKeyPair.publicKey)});
 await sender.registerContentChannel({channelId,localPublicationId:peer.publicationId,partnerPublicationId:own.publicationId,localRelationshipKeys:b,
  partnerRelationshipId:a.relationshipId,partnerRelationshipKey:Buffer.from(a.signingKeyPair.publicKey).toString('base64'),sharedKey:deriveSharedSecret(b.channelKeyPair.secretKey,a.channelKeyPair.publicKey)});
 const request=()=>sender!.requestContent({channelId,index:runtime.currentIndex(own.publicationId)!,createdAt:now,expiresAt:NOW+60000});
 return {network,wallet,channelId,publicationId:own.publicationId,request,get owner(){return runtime;},sender,enable(){charge=true;},counts:()=>({fetches,polls,handoffs}),holdPreparation:(gate:Promise<void>)=>{prepareGate=gate;},advance:(ms:number)=>{now+=ms;},
  async addChannel(){
   const c=generateRelationshipKeyMaterial(),d=generateRelationshipKeyMaterial();const id=createPairwiseChannelId(`match_${'E'.repeat(43)}`,c.relationshipId,d.relationshipId);
   await runtime.registerContentChannel({channelId:id,localPublicationId:own.publicationId,partnerPublicationId:peer.publicationId,localRelationshipKeys:c,partnerRelationshipId:d.relationshipId,partnerRelationshipKey:Buffer.from(d.signingKeyPair.publicKey).toString('base64'),sharedKey:deriveSharedSecret(c.channelKeyPair.secretKey,d.channelKeyPair.publicKey)});
   await sender!.registerContentChannel({channelId:id,localPublicationId:peer.publicationId,partnerPublicationId:own.publicationId,localRelationshipKeys:d,partnerRelationshipId:c.relationshipId,partnerRelationshipKey:Buffer.from(c.signingKeyPair.publicKey).toString('base64'),sharedKey:deriveSharedSecret(d.channelKeyPair.secretKey,c.channelKeyPair.publicKey)});
  },
  async restart(){await runtime.stop();runtime=await start();return runtime;}};
}
function compete(wallet:ManagedAdmissionWallet){return wallet.capabilityFor({relayUrl:profile.relayUrls[0],action:'search',requestBinding:createAdmissionRequestBindingV2('search',{unrelated:true})});}

it('protects the real final reply from a whole five-front scan and competing explicit allocation',async()=>{
 const f=await fixture();const requestId=await f.request();f.enable();const before=f.counts();const report=await f.owner.runOnce();
 expect(f.counts().fetches-before.fetches).toBe(5);expect(report.errors.some(x=>x.includes('budget unavailable'))).toBe(true);
 expect(f.owner.listContentRequests().some(x=>x.requestId===requestId)).toBe(true);expect(f.wallet.status()).toMatchObject({available:1,reserved:2});
 expect(()=>compete(f.wallet)).toThrow('budget unavailable');
 await f.owner.grantContent({requestId,expiresAt:NOW+60000});expect(f.owner.listContentGrants()[0].state).toBe('used');
 expect(f.wallet.status()).toMatchObject({available:0,reserved:3});expect(f.wallet.replyCapacityStatus()).toMatchObject({funded:1,active:0});
});

it('reconstructs a pending receive hold before restart maintenance, including global scan failure',async()=>{
 const f=await fixture();const requestId=await f.request();f.enable();await f.owner.runOnce();expect(f.wallet.status().available).toBe(1);
 await f.restart();expect(()=>compete(f.wallet)).toThrow('budget unavailable');
 await f.owner.grantContent({requestId,expiresAt:NOW+60000});expect(f.owner.listContentGrants()[0].state).toBe('used');expect(f.wallet.status().available).toBe(0);
});

it('keeps already-paid exact response retry usable after restart at zero while fresh polls stay blocked',async()=>{
 const f=await fixture();const requestId=await f.request();f.enable();await f.owner.runOnce();f.network.failNextContentSend=true;
 await expect(f.owner.grantContent({requestId,expiresAt:NOW+60000})).rejects.toThrow('injected content send failure');
 const exact=f.owner.listContentPendingOperations()[0].operationBytes;expect(f.wallet.status()).toMatchObject({available:0,reserved:3});const before=f.counts().polls;
 await f.restart();expect(f.counts().polls).toBe(before);expect(f.owner.listContentGrants()[0].state).toBe('used');
 expect(f.wallet.status()).toMatchObject({available:0,reserved:3});expect(parseContentChannelOperationV2(exact).kind).toBe('channel-message');
});

it.each(['deny','consent','expiry','withdraw'] as const)('releases future reply protection on %s and refuses later unauthorized grant',async mode=>{
 const f=await fixture();const requestId=await f.request();f.enable();await f.owner.runOnce();
 if(mode==='withdraw')await f.owner.withdraw(f.publicationId);
 if(mode==='deny')await f.owner.denyContent(requestId);if(mode==='consent')await f.owner.setContentConsent(f.channelId,false);
 if(mode==='expiry'){f.advance(60000);await f.owner.runOnce();}
 expect(f.wallet.replyCapacityStatus().active).toBe(0);
 if(mode!=='expiry')expect(()=>compete(f.wallet)).not.toThrow();
 await expect(f.owner.grantContent({requestId,expiresAt:NOW+60000})).rejects.toThrow();
});

it('refuses a low-funded fresh poll before transport, while exact existing capabilities remain valid',async()=>{
 const f=await fixture();const known=compete(f.wallet);compete(f.wallet);
 f.wallet.capabilityFor({relayUrl:profile.relayUrls[0],action:'search',requestBinding:createAdmissionRequestBindingV2('search',{another:true})});
 expect(f.wallet.status().available).toBe(1);f.enable();const before=f.counts().polls;
 const report=await f.owner.runOnce();expect(f.counts().polls).toBe(before);expect(report.errors.some(x=>x.includes('budget unavailable'))).toBe(true);
 expect(compete(f.wallet)).toEqual(known);
});

it('protects the reply through asynchronous receive and response preparation from independent work',async()=>{
 const f=await fixture();const requestId=await f.request();f.enable();const gate=f.network.gateNextContentPoll();
 const run=f.owner.runOnce();await gate.entered;await expect.poll(()=>f.wallet.status().available).toBe(1);
 expect(()=>compete(f.wallet)).toThrow('budget unavailable');gate.release();await run;
 let release!:()=>void;const prepare=new Promise<void>(resolve=>{release=resolve;});f.holdPreparation(prepare);
 const granting=f.owner.grantContent({requestId,expiresAt:NOW+60000});await Promise.resolve();
 expect(()=>compete(f.wallet)).toThrow('budget unavailable');release();await granting;expect(f.wallet.status().available).toBe(0);
});

it('does not admit two concurrent fresh polls against the same final receive/reply units',async()=>{
 const f=await fixture();await f.addChannel();await f.request();f.enable();const gate=f.network.gateNextContentPoll(),before=f.counts().polls;
 const run=f.owner.runOnce();await gate.entered;gate.release();const report=await run;
 expect(f.counts().polls-before).toBe(1);expect(report.errors.some(x=>x.includes('budget unavailable'))).toBe(true);
 expect(f.wallet.status().reserved).toBe(2);expect(f.wallet.replyCapacityStatus().active).toBe(1);
});

it('ACKs independent durable receipt when a hold expires just before transfer, and reports unprotected state',async()=>{
 const f=await fixture();const requestId=await f.request();f.enable();const gate=f.network.gateNextContentPoll();
 const run=f.owner.runOnce();await gate.entered;await expect.poll(()=>f.wallet.status().available).toBe(1);
 f.advance(10000);gate.release();const report=await run;
 expect(f.owner.listContentRequests().some(x=>x.requestId===requestId)).toBe(true);expect(f.network.contentAcks.length).toBe(1);
 expect(f.wallet.replyCapacityStatus().active).toBe(0);expect(report.errors.some(x=>x.includes('budget unavailable'))).toBe(true);
 await expect(f.owner.grantContent({requestId,expiresAt:NOW+60000})).rejects.toThrow('budget unavailable');
});

it('uses the original ACK-only path when successor receive/reply capacity is unavailable',async()=>{
 const f=await fixture(true);const requestId=await f.request();f.enable();await f.owner.runOnce();
 expect(f.network.contentAcks.length).toBe(1);expect(f.counts().handoffs).toBe(0);expect(f.wallet.replyCapacityStatus().active).toBe(1);
 await f.owner.grantContent({requestId,expiresAt:NOW+60000});expect(f.owner.listContentGrants()[0].state).toBe('used');
});


it('releases reply capacity and skips owner reads immediately when a withdrawal cannot sign', async()=>{
 const f=await fixture(); await f.request(); await f.owner.runOnce();
 expect(f.wallet.replyCapacityStatus().active).toBe(1);
 f.network.failLookups=true;
 await expect(f.owner.withdraw(f.publicationId)).rejects.toThrow('Publication must reconcile ready');
 expect(f.wallet.replyCapacityStatus().active).toBe(0);
 const fetches=f.counts().fetches;
 await f.owner.refreshMailboxes(); expect(f.counts().fetches).toBe(fetches);
 await f.restart(); expect(f.wallet.replyCapacityStatus().active).toBe(0);
});

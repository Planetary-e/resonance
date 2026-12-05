import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { rootCertificates,setDefaultCACertificates } from 'node:tls';
import WebSocket from 'ws';
import { expect,it,vi } from 'vitest';
import { createLeasedIndexV1,createOriginalCommitmentV1,generateLeasedIndexKeyMaterialV1,generateOriginalCommitmentKeyV1,OFFLINE_DEPOSIT_FRAME_TYPE } from '@resonance/core';
import { createRelayServer } from '@resonance/relay';
import { createRelayClient } from '../relay-client.js';
import { OfflineRequestStore } from '../offline-request-store.js';
import { TEST_ADMISSION } from './fixtures/client-held-runtime-transport.js';

it.each(['direct','private'] as const)('checks the %s reserved-deposit guard at actual WSS open before DATA',async mode=>{
 const root=mkdtempSync(join(tmpdir(),'offline-send-guard-'));
 const tls=join(import.meta.dirname,'../../../relay/src/__tests__/fixtures/tls');
 setDefaultCACertificates([...rootCertificates,readFileSync(join(tls,'test-ca.crt'))]);
 const servers=[['127.0.0.1','wss://127.0.0.1:0/'],['::1','wss://[::1]:0/']].map(([host,url],i)=>createRelayServer({port:0,host,persistDir:join(root,String(i)),identityPassphrase:'synthetic WSS guard control',privateEntryMix:false,privateReplyMix:false,
  tls:{cert:readFileSync(join(tls,'localhost.crt')),key:readFileSync(join(tls,'localhost.key'))},relayDiscovery:{endpoints:[url],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}}}));
 let store:OfflineRequestStore|undefined;
 try{
  for(const server of servers)await server.start();
  const entry=servers[0].getRelayDescriptor()!.endpoints[0],destination=servers[1].getRelayDescriptor()!.endpoints[0];
  expect(servers[0].observeRelayDescriptor(servers[1].getRelayDescriptor()!)).toBe('accepted');
  const now=Date.now();const index=createLeasedIndexV1({groupId:'public',itemType:'need',derivationId:'guard-control',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64),
   originalCommitment:createOriginalCommitmentV1(new Uint8Array(8),generateOriginalCommitmentKeyV1()),createdAt:now,expiresAt:now+60000},generateLeasedIndexKeyMaterialV1());
  store=OfflineRequestStore.open({path:join(root,'outbox.json'),encryptionKey:randomBytes(32)});
  const prepared=store.createDeposit({index,requestNonce:randomBytes(16),payload:'synthetic reserved-send guard',replyCapability:'guard-control',createdAt:now,expiresAt:now+60000,
   destinations:[{relayUrl:destination,relayId:servers[1].getRelayDescriptor()!.relayId}],reserveAdmission:()=>structuredClone(TEST_ADMISSION)});
  const reservation=store.reservationFor(prepared.requestId,prepared.generationId,servers[1].getRelayDescriptor()!.relayId,destination);
  for(const withdrawnAtOpen of [false,true]){
   let active=true,opens=0,writes=0,guardChecks=0;
   const emit=WebSocket.prototype.emit,send=WebSocket.prototype.send;
   const emitSpy=vi.spyOn(WebSocket.prototype,'emit').mockImplementation(function(this:WebSocket,event,...args){
    if(event==='open'&&this.url===(mode==='private'?entry:destination)){
     opens++;if(withdrawnAtOpen&&opens===(mode==='private'?3:1))active=false;
    }
    return Reflect.apply(emit,this,[event,...args]);
   });
   const sendSpy=vi.spyOn(WebSocket.prototype,'send').mockImplementation(function(this:WebSocket,data,...args){
    if(typeof data==='string'){
     let frame:any;try{frame=JSON.parse(data);}catch{}
     if(mode==='private'?this.url===entry&&frame?.stage==='entry':this.url===destination&&frame?.type===OFFLINE_DEPOSIT_FRAME_TYPE)writes++;
    }
    return Reflect.apply(send,this,[data,...args]);
   });
   const client=createRelayClient({relayUrl:destination,fallbackUrls:[],...(mode==='private'?{privateEntryUrls:[entry],privateTraffic:{batchWindowMs:10,jitterMs:0}}:{})});
   try{
    const result=client.depositOfflineDiscoveryReserved(prepared.depositBytes,reservation,()=>{guardChecks++;if(!active)throw new Error('reply consent withdrawn before DATA');});
    if(withdrawnAtOpen)await expect(result).rejects.toThrow('consent withdrawn');
    else await expect(result).resolves.toMatchObject({status:'verification_unavailable'}); // No verifier is configured; this arm proves DATA transmission only.
    expect(guardChecks).toBeGreaterThan(0);expect(writes).toBe(withdrawnAtOpen?0:1);
    expect(opens).toBe(mode==='private'?3:1);
   }finally{client.disconnect();emitSpy.mockRestore();sendSpy.mockRestore();}
  }
 }finally{store?.close();for(const server of servers.reverse())await server.stop({graceful:false});setDefaultCACertificates(rootCertificates);rmSync(root,{recursive:true,force:true});}
},15000);

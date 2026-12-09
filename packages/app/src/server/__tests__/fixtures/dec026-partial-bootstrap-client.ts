/** Disposable real-client process; never starts a relay or model workload. */
import { channel } from 'node:diagnostics_channel';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Socket } from 'node:net';
import { createRelayClient, ClientHeldRuntime, openManagedAdmissionWallet } from '@resonance/node';
import { generateIdentity } from '@resonance/core';
import { refreshClientHeldDestinations, refreshClientHeldPublicationBindings } from '../../session.js';
import { openClientHeldSessionState } from '../../client-held-session.js';
const peers:number[]=[];let announcedSockets=0;
channel('net.client.socket').subscribe(value=>{
 const socket=(value as {socket:Socket}).socket;announcedSockets++;
 socket.once('connect',()=>{if(socket.remotePort)peers.push(socket.remotePort);});
});
let session:Parameters<typeof refreshClientHeldDestinations>[0];
let client:ReturnType<typeof createRelayClient>;
let root='',entry='',urls:string[]=[],calls:number[]=[],discoveryErrors:string[]=[];
const key=randomBytes(32);
const state=()=>openClientHeldSessionState({path:join(root,'desktop.json'),encryptionKey:key});
async function command(message:any){
 if(message.kind==='init'){
  root=message.root;entry=message.entry;urls=message.urls;
  client=createRelayClient({relayUrl:urls[0],fallbackUrls:urls.slice(1),privateEntryUrls:[entry],privateTraffic:{batchWindowMs:10,jitterMs:0}});
  session={privatePublicationRoute:{relayUrl:urls[0],fallbackUrls:urls.slice(1)},relayClient:{discoverPrivateDestinationId:async(url:string,signal:AbortSignal)=>{
   calls.push(urls.indexOf(url));try{return await client.discoverPrivateDestinationId!(url,signal);}catch(error){discoveryErrors.push(error instanceof Error?error.message:String(error));throw error;}
  }},clientHeldState:state(),clientHeldMaintenance:{controller:new AbortController()},clientHeldDiscovery:{refreshRequired:false,failures:0,nextAttemptAt:0}} as unknown as typeof session;
 }
 if(message.kind==='reopen'){
  session.clientHeldState.close();session.clientHeldState=state();
  session.clientHeldDiscovery={refreshRequired:false,failures:0,nextAttemptAt:0};
 }
 if(message.kind==='bootstrap'||message.kind==='reopen')await refreshClientHeldDestinations(session,[]);
 if(message.kind==='repair'){
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,session.clientHeldDiscovery.nextAttemptAt-Date.now())+1));
  const leading=refreshClientHeldDestinations(session,[]),follower=refreshClientHeldDestinations(session,[]);
  const controller=new AbortController();const cancelled=refreshClientHeldDestinations(session,[],controller.signal).then(()=>false,()=>true);controller.abort();
  const [a,b,c]=await Promise.all([leading,follower,cancelled]);
  if(JSON.stringify(a)!==JSON.stringify(b)||!c)throw new Error('singleflight/cancel control failed');
 }
 let operation:unknown;
 if(message.kind==='operation'){
  const wallet=await openManagedAdmissionWallet({directory:join(root,'wallet'),encryptionKey:randomBytes(32)});
  const selected:number[]=[];
  const identity=generateIdentity();
  const startRuntime=()=>ClientHeldRuntime.start({directory:join(root,'runtime'),identity,admissionWallet:wallet,autoSchedule:false,
   transportFactory:destination=>{selected.push(urls.indexOf(destination.relayUrl));return createRelayClient({relayUrl:destination.relayUrl,privateEntryUrls:[entry],fallbackUrls:[],privateTraffic:{batchWindowMs:10,jitterMs:0}});}});
  let runtime=await startRuntime();
  try{
   const exact=new TextEncoder().encode('local pending original for legacy binding');
   const publication=await runtime.publish({originalBytes:exact,groupId:'public',itemType:'offer',derivationId:'bounded-legacy',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64),selectedRelays:[]});
   await runtime.rebind(session.clientHeldState.destinations().slice(0,4));
   const legacySelection=runtime.listPublications()[0].selectedRelays.length;
   session.clientHeldRuntime=runtime;
   let bindingChanges=0;const actualRebind=runtime.rebind.bind(runtime);runtime.rebind=next=>{bindingChanges++;return actualRebind(next);};
   await refreshClientHeldPublicationBindings(session,[]);await refreshClientHeldPublicationBindings(session,[]);
   const recoveredSelection=runtime.listPublications()[0].selectedRelays.length;
   const originalPreserved=Buffer.from(runtime.original(publication.publicationId,0)!).equals(Buffer.from(exact));
   const result=await runtime.searchDetailed({groupId:'public',itemType:'need',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64),limit:5,destinations:session.clientHeldState.destinations()});
   operation={selected,rejectedRoutes:result.rejectedRoutes.length,results:result.operations.length,legacySelection,recoveredSelection,bindingChanges,originalPreserved};
  }finally{await runtime.stop();wallet.close();}
 }
 if(message.kind==='close'){session.clientHeldMaintenance.controller.abort();client.disconnect();session.clientHeldState.close();return {closed:true};}
 return {announcedSockets,discoveryErrors,saved:session.clientHeldState.destinations().map(x=>urls.indexOf(x.relayUrl)),calls,peers,failures:session.clientHeldDiscovery.failures,
  backoffPending:session.clientHeldDiscovery.nextAttemptAt>Date.now(),operation};
}
process.on('message',(message:any)=>{void command(message).then(result=>process.send?.({id:message.id,result}),error=>process.send?.({id:message.id,error:error instanceof Error?error.message:String(error)}));});
process.send?.({ready:true});

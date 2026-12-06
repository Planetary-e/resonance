/** Standalone fixture only. Prospective marker is NOT supported by product private transport. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:https';
import { once } from 'node:events';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import WebSocket, { WebSocketServer } from 'ws';
import {
 generateIdentity,generateLeasedIndexKeyMaterialV1,generateRelationshipKeyMaterial,generateOriginalCommitmentKeyV1,
 createLeasedIndexV1,createOriginalCommitmentV1,createPairwiseChannelId,deriveSharedSecret,
 createContentPollRequestV1,createContentDeliveryAckV1,createAdmissionRequestBindingV2,parseContentChannelOperationV2,
 CONTENT_POLL_FRAME_TYPE,CONTENT_SEND_FRAME_TYPE,CONTENT_ACK_FRAME_TYPE,parseClientHeldFrameV1,
 createMessage,serializeMessage,parseMessage,verifyMessage,MessageTypes,CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
 generateRelayTransportKeyV1,createRelayDescriptorV1,createPrivateRequestV1,serializePrivateRequestLayerV1,parsePrivateRequestLayerV1,
 openPrivateEntryRequestV1,openPrivateDestinationRequestV1,createPrivateResponseV1,serializePrivateResponseV1,parsePrivateResponseV1,openPrivateResponseV1,
 PrivateRequestReplayCacheV1,createRelayPrivateForwardV1,serializeRelayPrivateForwardV1,parseRelayPrivateForwardV1,isRelayPrivateForwardActiveV1,
 setClientHeldDiagnosticObserver,relayTlsClientOptions,
} from '../packages/core/src/index.js';
import { createRelayServer,RateLimiter } from '../packages/relay/src/index.js';
import { createRelayClient } from '../packages/node/src/relay-client.js';
import { ContentGrantStore } from '../packages/node/src/content-grant-store.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
const tlsRoot='packages/relay/src/__tests__/fixtures/tls/';
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
setDefaultCACertificates([...rootCertificates,readFileSync(tlsRoot+'test-ca.crt')]);
const tls={cert:readFileSync(tlsRoot+'localhost.crt'),key:readFileSync(tlsRoot+'localhost.key')};
const sleep=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
function deferred<T=void>(){let resolve!:(x:T)=>void,reject!:(e:Error)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});void promise.catch(()=>{});return{promise,resolve,reject};}
let assertions=0;function check(x:unknown,label:string){assert.ok(x,label);assertions++;}
const rows:any[]=[];const MARKER='dec026-poll-registered',MARKER_PLAINTEXT_BYTES=1024;
const originalStdout=process.stdout.write.bind(process.stdout);
process.stdout.write=((_chunk:any,encodingOrCallback?:any,callback?:any)=>{const done=typeof encodingOrCallback==='function'?encodingOrCallback:callback;done?.();return true;}) as typeof process.stdout.write;
const root=mkdtempSync(join(tmpdir(),'dec026-prearm-'));
type Poll=ReturnType<typeof createContentPollRequestV1>;
type Flight={done:Promise<string>;registered:Promise<void>;cancel:()=>void;live:()=>boolean};
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
function marker(identity:ReturnType<typeof generateIdentity>,poll:Poll){
 const payload={version:1,pollId:poll.pollId,expiresAt:poll.expiresAt,requestBinding:digest(createAdmissionRequestBindingV2('mailbox-fetch',poll)),padding:''};
 const base=serializeMessage(createMessage(MARKER,payload,identity));
 payload.padding=' '.repeat(MARKER_PLAINTEXT_BYTES-Buffer.byteLength(base));
 const raw=serializeMessage(createMessage(MARKER,payload,identity));check(Buffer.byteLength(raw)===MARKER_PLAINTEXT_BYTES,'fixed marker plaintext bytes');return raw;
}
function verifyMarker(raw:string,poll:Poll,destination:string,now=Date.now()){
 const m=parseMessage(raw);assert(Buffer.byteLength(raw)===MARKER_PLAINTEXT_BYTES&&verifyMessage(m)&&m.from===destination&&m.type===MARKER);
 const p=m.payload as any;assert(Object.keys(p).sort().join()==='expiresAt,padding,pollId,requestBinding,version');
 assert(p.version===1&&p.pollId===poll.pollId&&p.expiresAt===poll.expiresAt&&p.requestBinding===digest(createAdmissionRequestBindingV2('mailbox-fetch',poll)));
 assert(typeof p.padding==='string'&&/^ *$/.test(p.padding)&&now>=poll.createdAt&&now<poll.expiresAt);
}
async function recordFixture(path:string){
 const owner=generateLeasedIndexKeyMaterialV1(),requester=generateLeasedIndexKeyMaterialV1(),a=generateRelationshipKeyMaterial(),b=generateRelationshipKeyMaterial();
 const sharedKey=deriveSharedSecret(a.channelKeyPair.secretKey,b.channelKeyPair.publicKey);
 const channelId=createPairwiseChannelId(`match_${'M'.repeat(43)}`,a.relationshipId,b.relationshipId);
 const original=Buffer.from('bounded exact original from independently consented owner'),commitmentKey=generateOriginalCommitmentKeyV1(),now=Date.now();
 const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'prearm-fixture',fingerprintEpoch:'pilot-static-v1',fingerprint:new Uint8Array(64).fill(7),originalCommitment:createOriginalCommitmentV1(original,commitmentKey),createdAt:now-1000,expiresAt:now+60000},owner);
 const ownerKey=randomBytes(32),requesterKey=randomBytes(32);
 const own=ContentGrantStore.open({path:join(path,'owner.json'),encryptionKey:ownerKey}),req=ContentGrantStore.open({path:join(path,'requester.json'),encryptionKey:requesterKey});
 own.registerChannel({channelId,localPublicationId:owner.publicationId,partnerPublicationId:requester.publicationId,publicationKeys:owner,localRelationshipKeys:a,partnerRelationshipId:b.relationshipId,partnerRelationshipKey:Buffer.from(b.signingKeyPair.publicKey).toString('base64'),sharedKey});
 req.registerChannel({channelId,localPublicationId:requester.publicationId,partnerPublicationId:owner.publicationId,publicationKeys:requester,localRelationshipKeys:b,partnerRelationshipId:a.relationshipId,partnerRelationshipKey:Buffer.from(a.signingKeyPair.publicKey).toString('base64'),sharedKey});
 own.retainOriginal(index,original,commitmentKey);
 const requestId=req.createRequest({channelId,index,createdAt:now,expiresAt:now+60000});
 const raw=req.prepareRequest(requestId).operationBytes;
 return{own,req,a,b,channelId,requestId,raw,original,ownerKey,requesterKey,
  reopen(){own.close();req.close();const o=ContentGrantStore.open({path:join(path,'owner.json'),encryptionKey:ownerKey}),r=ContentGrantStore.open({path:join(path,'requester.json'),encryptionKey:requesterKey});return{o,r};}};
}
type Transport={endpoint:string;ownerProvider:any;requesterProvider:any;poll:(p:Poll,provider:any,reverse:boolean)=>Flight;
 send:(raw:string,provider:any,valid:()=>void)=>Promise<void>;ack:(a:any)=>Promise<void>;release:()=>void;entered:Promise<void>;registered:Promise<void>;abort:()=>void;close:()=>Promise<void>;cleanupStatus:()=>any;stats:()=>any};
async function originalTransport(path:string,reverse:Poll,event:(s:string)=>void):Promise<Transport>{
 const entered=deferred(),release=deferred(),registered=deferred(),ownerReady=deferred();const clients:any[]=[],relays:any[]=[];
 const bytes:any={entry:{data:0,sockets:0,api:0},destination:{data:0,sockets:0,api:0}};let observerErrors=0;
 let closed=false,aborted=false;let reverseMap:Map<unknown,unknown>|undefined;let credentials:any;const reverseBinding=()=>createAdmissionRequestBindingV2('mailbox-fetch',reverse);
 const nativeSet=Map.prototype.set;
 (Map.prototype as any).set=function(key:any,value:any){const result=nativeSet.call(this,key,value);if(value&&key===reverse.pollId&&value.pollId===key&&value.channelId===reverse.channelId&&typeof value.deliver==='function'){reverseMap=this;event('reverse-registered');registered.resolve();}else if(value&&key===value.pollId&&typeof value.deliver==='function')ownerReady.resolve();return result;};
 setClientHeldDiagnosticObserver(()=>{},{digestKey:randomBytes(32),onError:()=>observerErrors++});
 for(const role of ['entry','destination'] as const){
  const relay=createRelayServer({port:0,host:role==='entry'?'127.0.0.1':'::1',persistDir:join(path,role),identityPassphrase:'synthetic bounded prearm fixture',tls,privateEntryMix:false,privateReplyMix:false,
   diagnosticObserver:e=>{if(e.observerRole!=='relay-inbound')return;if(e.frameKind==='raw')bytes[role].data+=e.frameBytes;if(e.transportLifecycle){bytes[role].sockets++;bytes[role].api+=e.transportLifecycle.closeBytes;}},diagnosticObserverError:()=>observerErrors++,
   admissionVerifier:{async verifyAndSpend(cap,context){if(context.requestBinding===reverseBinding()){event('reverse-admission-entered');entered.resolve();await release.promise;}
    return credentials.destinationVerifier.verifyAndSpend(cap,context);}},
   relayDiscovery:{endpoints:[role==='entry'?'wss://127.0.0.1:0/':'wss://[::1]:0/'],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}}});
  relays.push(relay);await relay.start();
 }
 check(relays[0].observeRelayDescriptor(relays[1].getRelayDescriptor())==='accepted','actual entry knows independently signed destination');
 const endpoint=`wss://[::1]:${relays[1].getListeningPort()}/`,route={relayUrl:endpoint,privateEntryUrls:[`wss://127.0.0.1:${relays[0].getListeningPort()}/`],fallbackUrls:[],privateTraffic:{batchWindowMs:10,jitterMs:0}};
 credentials=await createHandoffAdmission(join(path,'funding'),endpoint,8);
 const make=(provider:any)=>{assert(!aborted,'original active scope aborted');const c=createRelayClient({...route,admissionCapabilityProvider:provider});clients.push(c);return c;};
 return{endpoint,ownerProvider:credentials.receiverProvider,requesterProvider:credentials.senderProvider,entered:entered.promise,registered:registered.promise,release:()=>release.resolve(),
  poll(p,provider,isReverse){const c=make(provider);let live=true;const done=c.pollContent(p).finally(()=>{live=false;});void done.catch(()=>{});return{done,registered:isReverse?registered.promise:ownerReady.promise,cancel:()=>{live=false;c.disconnect();},live:()=>live};},
  async send(raw,provider,valid){const result=await make(provider).sendContentOperation(raw,valid);assert(result.status==='ok');},
  async ack(a){const result=await make(credentials.receiverProvider).acknowledgeContentOperation(a);assert(result.status==='ok');},
  cleanupStatus:()=>({closed,observedReverseStillPending:reverseMap?.has(reverse.pollId)??null}),
  stats:()=>({bytes,admission:credentials.stats(),inventory:credentials.inventory(),observerErrors,wire:'unchanged original two-relay private protocol; full metadata included',registrationVisibleToOrdinaryClient:false}),
  abort(){aborted=true;for(const c of clients)c.disconnect();},
  async close(){if(closed)return;closed=true;release.resolve();for(const c of clients)c.disconnect();for(const r of relays.reverse())await r.stop({graceful:false});await credentials.close();(Map.prototype as any).set=nativeSet;setClientHeldDiagnosticObserver(undefined);}};
}
async function prospectiveTransport(path:string,reverse:Poll,event:(s:string)=>void,loseMarker=false):Promise<Transport>{
 const entered=deferred(),release=deferred(),registered=deferred(),ownerReady=deferred();
 const sockets=new Set<WebSocket>(),jobs:Promise<unknown>[]=[],nodes:any[]=[];
 const bytes:any={entry:{received:0,sent:0,sockets:0},destination:{received:0,sent:0,sockets:0},marker:{CE:0,ED:0,messages:0},reverseMarker:{CE:0,ED:0,messages:0}};
 const gates={entry:new RateLimiter(),destination:new RateLimiter()},units={entry:0,destination:0};
 const pending=new Map<string,any>(),deliveries=new Map<string,any>();let credentials:any,stopped=false,aborted=false;
 function spawn(p:Promise<unknown>){jobs.push(p);void p.catch(error=>console.error('PROSPECTIVE_JOB_ERROR',error));}
 function counted(ws:WebSocket,role:'entry'|'destination'){
  sockets.add(ws);bytes[role].sockets++;ws.on('error',()=>{});ws.on('message',raw=>bytes[role].received+=Buffer.byteLength(raw as Buffer));
 }
 function emit(ws:WebSocket,role:'entry'|'destination',raw:string){assert(ws.readyState===WebSocket.OPEN);bytes[role].sent+=Buffer.byteLength(raw);ws.send(raw);}
 for(const role of ['destination','entry'] as const){
  const server=createServer(tls),wss=new WebSocketServer({server,perMessageDeflate:false,maxPayload:1024*1024});
  await new Promise<void>(r=>server.listen(0,role==='entry'?'127.0.0.1':'::1',r));
  const identity=generateIdentity(),now=Date.now(),material=await generateRelayTransportKeyV1(identity,now-1000);
  const endpoint=`wss://${role==='entry'?'127.0.0.1':'[::1]'}:${(server.address() as any).port}/`;
  const descriptor=createRelayDescriptorV1({sequence:now,endpoints:[endpoint],reachability:'direct',supportedGroups:['public'],capabilities:{storesPublications:true,storesMailboxes:true,answersQueries:true,forwardsQueries:true,replicaExchange:false},storage:{capacityBytes:1000000,availableBytes:900000},issuedAt:now-1000,expiresAt:now+60000},identity);
  nodes.push({role,server,wss,identity,material,endpoint,descriptor});
 }
 const [D,E]=nodes;
 credentials=await createHandoffAdmission(join(path,'funding'),D.endpoint,8);
 const outerReplay=new PrivateRequestReplayCacheV1(),innerReplay=new PrivateRequestReplayCacheV1();
 E.wss.on('connection',(ws:WebSocket)=>{counted(ws,'entry');let used=false;
  ws.on('message',raw=>spawn((async()=>{assert(!used);used=true;assert(gates.entry.check('fixture','discovery'));units.entry++;
   const layer=parsePrivateRequestLayerV1(raw.toString()),opened=await openPrivateEntryRequestV1(layer,E.material,outerReplay,Date.now());assert(opened.relayId===D.identity.did);
   const back=new WebSocket(D.endpoint,{...relayTlsClientOptions,rejectUnauthorized:true,perMessageDeflate:false,followRedirects:false});sockets.add(back);back.on('error',()=>ws.terminate());
   const timer=setTimeout(()=>{ws.terminate();back.terminate();},Math.max(1,layer.expiresAt-Date.now()));
   ws.once('close',()=>{clearTimeout(timer);back.terminate();});back.once('close',()=>{clearTimeout(timer);if(ws.readyState===WebSocket.OPEN)ws.close();});
   let replies=0;
   back.on('message',data=>{assert(++replies<=2,'one marker plus one final response ceiling');const reply=parsePrivateResponseV1(data.toString());assert(reply.requestId===layer.requestId&&reply.destinationRelayId===D.identity.did);emit(ws,'entry',data.toString());});
   await once(back,'open');back.send(serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(opened,E.descriptor,E.identity)));
  })()));
 });
 D.wss.on('connection',(ws:WebSocket)=>{counted(ws,'destination');let used=false;
  ws.on('message',raw=>spawn((async()=>{assert(!used);used=true;assert(gates.destination.check('fixture','discovery'));units.destination++;
   const forward=parseRelayPrivateForwardV1(raw.toString());assert(isRelayPrivateForwardActiveV1(forward,Date.now())&&forward.entryDescriptor.relayId===E.identity.did);
   const opened=await openPrivateDestinationRequestV1(forward.destination,D.material,innerReplay,Date.now());
   const frame=parseClientHeldFrameV1(Buffer.from(opened.data).toString()) as any;event('fixture-destination-'+frame.type);
   async function respond(message:string,final=true){if(stopped||aborted||ws.readyState!==WebSocket.OPEN)return;
    const reply=serializePrivateResponseV1(await createPrivateResponseV1(Buffer.from(message),opened.responseKey,forward.destination.requestId,D.identity.did));
    if(stopped||aborted||ws.readyState!==WebSocket.OPEN)return;emit(ws,'destination',reply);if(!final){bytes.marker.ED+=Buffer.byteLength(reply);bytes.marker.CE+=Buffer.byteLength(reply);bytes.marker.messages++;if(frame.type===CONTENT_POLL_FRAME_TYPE&&frame.request.pollId===reverse.pollId){bytes.reverseMarker.CE+=Buffer.byteLength(reply);bytes.reverseMarker.ED+=Buffer.byteLength(reply);bytes.reverseMarker.messages++;}}else ws.close();}
   const ack=(ref:string,status:string,message:string)=>respond(serializeMessage(createMessage(MessageTypes.ACK,{ref,status,message},D.identity)));
   if(frame.type===CONTENT_ACK_FRAME_TYPE){const a=frame.request,d=deliveries.get(a.operationId);assert(Date.now()>=a.createdAt&&Date.now()<a.expiresAt);assert(d&&d.operation.channelId===a.channelId&&d.operation.recipientRelationshipId===a.relationshipId);
    d.acknowledged=true;d.raw=null;event('durable-ACK-at-destination');await d.release();await ack(a.ackId,'ok','acknowledged');return;}
   const action=frame.type===CONTENT_POLL_FRAME_TYPE?'mailbox-fetch':'mailbox-deposit';
   const request=frame.type===CONTENT_POLL_FRAME_TYPE?frame.request:parseContentChannelOperationV2(frame.operationBytes);
   if(action==='mailbox-fetch'&&request.pollId===reverse.pollId){event('reverse-admission-entered');entered.resolve();await release.promise;}
   const decision=await credentials.destinationVerifier.verifyAndSpend(frame.admission,{action,requestBinding:createAdmissionRequestBindingV2(action,request),now:Date.now()});
   assert(decision.status==='accepted');if(ws.readyState!==WebSocket.OPEN||stopped||aborted)return;
   if(Date.now()>=request.expiresAt){await ack(request.pollId??request.channelId,'error','expired');return;}
   if(frame.type===CONTENT_POLL_FRAME_TYPE){
    assert(pending.size<16&&!pending.has(request.pollId));
    const item={request,ws,deliver:(operationBytes:string)=>respond(serializeMessage(createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE,{kind:'content',requestId:request.pollId,operationBytes},D.identity)))};
    pending.set(request.pollId,item);const timer=setTimeout(()=>{if(pending.delete(request.pollId))void ack(request.pollId,'error','poll_expired');},request.expiresAt-Date.now());
    ws.once('close',()=>{clearTimeout(timer);pending.delete(request.pollId);});
    if(request.pollId===reverse.pollId){event('reverse-registered');registered.resolve();}else ownerReady.resolve();
    // New cohort only: fresh authenticated marker, once, after actual map insertion.
    if(!(loseMarker&&request.pollId===reverse.pollId))await respond(marker(D.identity,request),false);
    return;
   }
   assert(frame.type===CONTENT_SEND_FRAME_TYPE);
   const p=[...pending.values()].find(x=>x.request.channelId===request.channelId&&x.request.relationshipId===request.recipientRelationshipId&&Date.now()<x.request.expiresAt&&x.ws.readyState===WebSocket.OPEN);
   event(p?'fixture-matched-poll':'fixture-no-poll');if(!p){await ack(request.channelId,'error','counterparty_offline');return;}
   assert(deliveries.size<16);deliveries.set(request.messageId,{operation:request,raw:frame.operationBytes,acknowledged:false,release:()=>ack(request.channelId,'ok','delivered_online')});
   pending.delete(p.request.pollId);await p.deliver(frame.operationBytes);
  })()));
 });
 function rpc(frame:any,onMarker?:()=>void,poll?:Poll,valid=()=>{}):Flight{
  let live=true,ws:WebSocket|undefined,markerCount=0,receiving=0,transportClosed=false;let chain=Promise.resolve();const done=deferred<string>(),ready=deferred();
  const deadline=performance.now()+10000;let timer:ReturnType<typeof setTimeout>|undefined;
  const fail=(e:Error)=>{if(timer)clearTimeout(timer);live=false;done.reject(e);ready.reject(e);ws?.terminate();};
  spawn((async()=>{
   assert(!aborted,'original active scope aborted');valid();const exchange=await createPrivateRequestV1(Buffer.from(JSON.stringify(frame)),E.material.attestation,D.material.attestation);
   if(!live||performance.now()>=deadline)return;valid();
   ws=new WebSocket(E.endpoint,{...relayTlsClientOptions,rejectUnauthorized:true,followRedirects:false,perMessageDeflate:false});sockets.add(ws);ws.on('error',fail);
   timer=setTimeout(()=>fail(Error('original operation deadline')),Math.max(1,deadline-performance.now()));
   ws.on('close',()=>{transportClosed=true;if(live&&!receiving)fail(Error('closed before final'));});
   ws.on('message',data=>{receiving++;chain=chain.then(async()=>{
    const plain=Buffer.from(await openPrivateResponseV1(parsePrivateResponseV1(data.toString()),exchange.responsePrivateKey,exchange.request.requestId,D.identity.did)).toString();
    assert(live&&performance.now()<deadline);const m=parseMessage(plain);assert(verifyMessage(m)&&m.from===D.identity.did);
    if(m.type===MARKER){assert(poll&&++markerCount===1);verifyMarker(plain,poll,D.identity.did);event(poll.pollId===reverse.pollId?'reverse-marker-verified':'owner-marker-verified');ready.resolve();onMarker?.();return;}
    live=false;if(timer)clearTimeout(timer);if(m.type===MessageTypes.ACK){const p=m.payload as any;if(p.status!=='ok'){done.reject(Error(p.message));return;}done.resolve('ACK');}
    else{assert(m.type===CLIENT_HELD_RESPONSE_MESSAGE_TYPE);const p=m.payload as any;assert(poll&&p.requestId===poll.pollId&&p.kind==='content');done.resolve(p.operationBytes);}
    ws?.close();
   }).catch(fail).finally(()=>{receiving--;if(transportClosed&&live&&!receiving)fail(Error('closed before final'));});spawn(chain);});
   await once(ws,'open');if(!live||performance.now()>=deadline){fail(Error('expired before dispatch'));return;}
   valid();ws.send(serializePrivateRequestLayerV1(exchange.request));
  })().catch(fail));
  return{done:done.promise,registered:ready.promise,cancel:()=>fail(Error('cancelled')),live:()=>live};
 }

 return{endpoint:D.endpoint,ownerProvider:credentials.receiverProvider,requesterProvider:credentials.senderProvider,entered:entered.promise,registered:registered.promise,release:()=>release.resolve(),
  poll(p,provider){const admission=provider({relayUrl:D.endpoint,action:'mailbox-fetch',requestBinding:createAdmissionRequestBindingV2('mailbox-fetch',p)});return rpc({type:CONTENT_POLL_FRAME_TYPE,request:p,admission},undefined,p,()=>assert(Date.now()>=p.createdAt&&Date.now()<p.expiresAt));},
  async send(raw,provider,valid){valid();const operation=parseContentChannelOperationV2(raw);const admission=provider({relayUrl:D.endpoint,action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',operation)});valid();await rpc({type:CONTENT_SEND_FRAME_TYPE,operationBytes:raw,admission},undefined,undefined,valid).done;},
  async ack(a){await rpc({type:CONTENT_ACK_FRAME_TYPE,request:a}).done;},
  cleanupStatus:()=>({stopped,activeSockets:[...sockets].filter(ws=>ws.readyState!==WebSocket.CLOSED).length,pendingPolls:pending.size,retainedPayloads:[...deliveries.values()].filter(x=>x.raw!==null).length}),
  stats:()=>({bytes,gateUnits:units,admission:credentials.stats(),inventory:credentials.inventory(),wire:'prospective fixture-only two-reply carrier; trusted fresh fixture keys injected; discovery excluded',registrationVisibleToOrdinaryClient:true,pendingPolls:pending.size,retainedUnacknowledged:[...deliveries.values()].filter(x=>!x.acknowledged).length}),
  abort(){aborted=true;for(const ws of sockets)ws.terminate();},
  async close(){if(stopped)return;stopped=true;release.resolve();const closures=[...sockets].filter(ws=>ws.readyState!==WebSocket.CLOSED).map(ws=>new Promise<void>(resolve=>ws.once('close',()=>resolve())));for(const ws of sockets)ws.terminate();await Promise.allSettled(jobs);await Promise.all(closures);for(const n of nodes){await new Promise<void>(r=>n.wss.close(()=>r()));await new Promise<void>(r=>n.server.close(()=>r()));}await credentials.close();},};
}
type Arm='unarmed-race'|'observer-prearm'|'marker-prearm'|'lost-marker'|'expired-after-marker'|'withdrawn-after-marker'|'cancelled-after-marker'|'cancel-on-M1-completion';
async function arm(name:Arm){
 const path=join(root,name),R=await recordFixture(path),events:{event:string;ms:number}[]=[];
 let started=performance.now(),deadline=started+10000;const event=(s:string)=>events.push({event:s,ms:Math.round((performance.now()-started)*1000)/1000});
 const reverse=createContentPollRequestV1({channelId:R.channelId,createdAt:Date.now(),expiresAt:Date.now()+4000},R.b);
 const original=name==='unarmed-race'||name==='observer-prearm';
 const T=await(original?originalTransport(path,reverse,event):prospectiveTransport(path,reverse,event,name==='lost-marker'));
 started=performance.now();deadline=started+10000;
 Object.assign(reverse,createContentPollRequestV1({channelId:R.channelId,createdAt:Date.now(),expiresAt:Date.now()+4000},R.b));
 const ownerPoll=createContentPollRequestV1({channelId:R.channelId,createdAt:Date.now(),expiresAt:Date.now()+6000},R.a);
 let finalStats:any;let ownFlight:Flight|undefined,reverseFlight:Flight|undefined,grantId:string|undefined,sendCount=0,responseStatus='not-attempted',qualified=false;
 const tasks:Promise<any>[]=[];const keep=(p:Promise<any>)=>{tasks.push(p);void p.catch(()=>{});return p;};
 const continueGrant=deferred();
 const hardStop=setTimeout(()=>{event('original-active-ceiling-abort');T.abort();},Math.max(1,deadline-performance.now()));
 try{
  ownFlight=T.poll(ownerPoll,T.ownerProvider,false);keep(ownFlight.done);await Promise.race([ownFlight.registered,ownFlight.done.then(()=>{throw Error('owner poll ended before registration');})]);event('owner-poll-registered');
  reverseFlight=T.poll(reverse,T.requesterProvider,true);keep(reverseFlight.done);event('reverse-poll-started');
  await Promise.race([T.entered,reverseFlight.done.then(()=>{throw Error('reverse poll ended before admission');})]);
  if(name==='unarmed-race'){
   // Deliberately hold registration through the first owner's response rejection.
  }else{setTimeout(()=>T.release(),442);}
  if(name==='observer-prearm'){await T.registered;event('test-oracle-release-M1');}
  else if(name!=='unarmed-race'){
   if(name==='lost-marker'){
    const result=await Promise.race([reverseFlight.registered.then(()=>true),sleep(900).then(()=>false)]);
    check(!result,'lost marker never licenses M1');reverseFlight.cancel();event('marker-wait-bounded-refusal');
   }else{await reverseFlight.registered;event('authenticated-marker-release-M1');}
  }
  if(name==='expired-after-marker')await sleep(Math.max(0,reverse.expiresAt-Date.now()+20));
  if(name==='withdrawn-after-marker')R.req.setConsent(R.channelId,false);
  if(name==='cancelled-after-marker')reverseFlight.cancel();
  const valid=()=>{
   assert(performance.now()<deadline,'original active deadline');
   assert(R.req.listChannels().find(c=>c.channelId===R.channelId)?.consentActive,'requester consent');
   assert(R.req.listPendingOperations().some(p=>p.operationBytes===R.raw),'exact pending M1');
   if(name!=='unarmed-race')assert(reverseFlight!.live()&&Date.now()<reverse.expiresAt,'original reverse poll remains live');
  };
  const refusing=['lost-marker','expired-after-marker','withdrawn-after-marker','cancelled-after-marker'].includes(name);
  if(refusing){assert.throws(valid);assertions++;event('M1-refused-before-send');}
  else{
   const reverseReceive=keep((async()=>{const raw=await reverseFlight!.done;const received=R.req.receiveResponse(raw,Date.now());event('requester-response-durable');
    check(received.requestId===R.requestId&&Buffer.from(received.originalBytes!).equals(R.original),'exact original grant/request text at recipient');
    await T.ack(createContentDeliveryAckV1({operationBytes:raw,createdAt:Date.now(),expiresAt:Math.min(parseContentChannelOperationV2(raw).expiresAt,Date.now()+10000)},R.b));event('requester-response-ACK-complete');})());
   const receiveAndGrant=keep((async()=>{const raw=await ownFlight!.done;const received=R.own.receiveRequest(raw,Date.now());event('M1-durable');check(received.requestId===R.requestId,'exact M1 at owning recipient');
    await T.ack(createContentDeliveryAckV1({operationBytes:raw,createdAt:Date.now(),expiresAt:Math.min(parseContentChannelOperationV2(raw).expiresAt,Date.now()+10000)},R.a));event('M1-ACK-complete');
    if(name==='cancel-on-M1-completion')await continueGrant.promise;
    const grant=R.own.grantRequest({requestId:R.requestId,createdAt:Date.now(),expiresAt:Math.min(parseContentChannelOperationV2(raw).expiresAt,Date.now()+6000)});assert(grant.grantId);grantId=grant.grantId;
    event('explicit-owner-grant');const prepared=R.own.prepareResponse(grantId).operationBytes;
    try{event('owner-response-send');await T.send(prepared,T.ownerProvider,()=>{assert(performance.now()<deadline);assert(R.own.listPendingOperations().some(x=>x.operationBytes===prepared));});
     R.own.markResponseSent(grantId);responseStatus='ok';event('owner-response-ACK-success');
    }catch(error){responseStatus=String(error).includes('counterparty_offline')?'counterparty_offline':'other';R.own.markResponseOutcomeUnknown(grantId);event('owner-response-'+responseStatus);}
   })());
   valid();sendCount++;event('M1-send');await T.send(R.raw,T.requesterProvider,valid);R.req.markRequestSent(R.requestId);event('M1-sender-ACK-success');
   if(name==='cancel-on-M1-completion'){reverseFlight.cancel();event('reverse-cancelled-on-M1');await sleep(30);continueGrant.resolve();}
   await receiveAndGrant;
   if(name==='unarmed-race'){check(responseStatus==='counterparty_offline','unarmed owner response refused before reverse registration');await sleep(442);T.release();await T.registered;reverseFlight.cancel();}
   else if(name==='cancel-on-M1-completion')check(responseStatus==='counterparty_offline','M1 success must not cancel still-required reverse receiver');
   else{await reverseReceive;qualified=performance.now()<deadline&&R.req.listRequests().find(x=>x.requestId===R.requestId)?.responseReceived===true&&R.own.grantState(grantId!)==='used';check(qualified,'both durable records before unchanged deadline');}
  }
  if(name==='observer-prearm'||name==='marker-prearm'){
   const registered=events.findIndex(e=>e.event==='reverse-registered'),sent=events.findIndex(e=>e.event==='M1-send');check(registered>=0&&sent>registered,'actual destination reverse registration precedes M1');
   if(!original)check(events.findIndex(e=>e.event==='reverse-marker-verified')>registered,'marker validates after actual destination map insertion');
  }
  if(refusing)check(sendCount===0&&R.own.listRequests().length===0,'no M1 or disclosed original on refusal');
  ownFlight.cancel();reverseFlight.cancel();await Promise.allSettled(tasks);
  const stats=T.stats();finalStats=stats;await T.close();const cleanup=T.cleanupStatus();
  check(original?cleanup.observedReverseStillPending===false:cleanup.activeSockets===0&&cleanup.pendingPolls===0&&cleanup.retainedPayloads===0,'joined cleanup leaves no registered poll or retained payload');
  const reopened=R.reopen();const persisted={requests:reopened.o.listRequests().length,responseReceived:reopened.r.listRequests().find(x=>x.requestId===R.requestId)?.responseReceived===true,grantsUsed:reopened.o.listGrants().filter(g=>g.state==='used').length};reopened.o.close();reopened.r.close();
  check(persisted.responseReceived===qualified&&persisted.grantsUsed===(qualified?1:0),'reopen independently preserves qualified versus incomplete');
  check(stats.admission['mailbox-fetch:accepted']===2,'two independent fresh paid receiver polls');
  check((stats.admission['mailbox-deposit:accepted']??0)===(refusing?0:2),'M1 and response each independently paid, including offline refusal');
  rows.push({name,wire:original?'unchanged':'prospective-marker',qualified,sendCount,responseStatus,originalActiveCeilingMs:10000,elapsedMs:performance.now()-started,events,persisted,stats,cleanup,
   noOfflineSendBuffering:true,helperRetries:0,requesterFundingChanged:false,newProtocol:!original,routeMetadataComparable:original,hardSharedDeadlineAbortInstalled:true});
 }catch(error){console.error('ARM_FAILED',name,error,events,finalStats,T.cleanupStatus());throw error;}
 finally{clearTimeout(hardStop);continueGrant.resolve();T.release();ownFlight?.cancel();reverseFlight?.cancel();await Promise.allSettled(tasks);await T.close();R.own.close();R.req.close();}
}
try{
 const cases=['unarmed-race','observer-prearm','marker-prearm','lost-marker','expired-after-marker','withdrawn-after-marker','cancelled-after-marker','cancel-on-M1-completion'] as const;
 for(const name of cases)if(!process.env.DEC026_PREARM_ARM||process.env.DEC026_PREARM_ARM===name)await arm(name);
 const identity=generateIdentity(),keys=generateRelationshipKeyMaterial(),now=Date.now(),p=createContentPollRequestV1({channelId:createPairwiseChannelId(`match_${'N'.repeat(43)}`,keys.relationshipId,generateRelationshipKeyMaterial().relationshipId),createdAt:now,expiresAt:now+1000},keys);
 const raw=marker(identity,p);verifyMarker(raw,p,identity.did);
 const another=createContentPollRequestV1({channelId:p.channelId,createdAt:now,expiresAt:now+1000},keys);
 for(const [label,work] of [
  ['another fresh poll',()=>verifyMarker(raw,another,identity.did)],['wrong destination',()=>verifyMarker(raw,p,generateIdentity().did)],
  ['expiry equality',()=>verifyMarker(raw,p,identity.did,p.expiresAt)],['tampering',()=>verifyMarker(raw.replace('registered','registrered'),p,identity.did)],
 ] as const){assert.throws(work,label);assertions++;}
 check(process.env.DEC026_PREARM_ARM?rows.length===1:rows.length===8&&rows.filter(r=>r.qualified).length===2,'two conditional successes, six honest incomplete outcomes');
 const paths=['scripts/dec026-requester-prearm-control.ts','packages/node/src/private-relay-client.ts','packages/relay/src/server.ts','packages/node/src/content-grant-store.ts','packages/core/src/private-envelope.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts'];
 originalStdout(JSON.stringify({kind:'fixture-only-requester-reverse-prearm',qualified:false,productChanges:0,assertions,markerPlaintextBytes:MARKER_PLAINTEXT_BYTES,initialAllowancePerRole:8,
  discoveryCostCreditedAsSaved:0,markerIncrementHasNoNewSocket:true,commonActiveClockStartsAfterFixtureCredentialSetup:true,
  originalClientRegistrationObservable:false,originalEntrySupportsMultipleReplies:false,prospectiveMarkerRequiresWirePrivacyReview:true,
  physicalAudit:false,rows,source:paths.map(path=>({path,sha256:digest(readFileSync(path).toString())}))},null,2)+'\n');
}finally{setDefaultCACertificates(rootCertificates);rmSync(root,{recursive:true,force:true});}

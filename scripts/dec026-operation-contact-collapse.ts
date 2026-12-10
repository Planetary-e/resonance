/** Isolated fresh-contact WSS cost/control. NOT a product protocol or live session. */
import assert from 'node:assert/strict';
import { createHash, randomInt, randomBytes } from 'node:crypto';
import { createServer as httpsServer } from 'node:https';
import { connect as tcpConnect, createServer as tcpServer, type Socket } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rootCertificates, setDefaultCACertificates } from 'node:tls';
import WebSocket, { WebSocketServer } from 'ws';
import { createRequire } from 'node:module';
const { Sender } = createRequire(import.meta.url)('ws');
import {
 generateIdentity, createRelayDescriptorV1, generateRelayTransportKeyV1, createRelayPeerRequestV1,
 createRelayPeerResponseV1, createRelayPeerRequestFrameV1, createRelayPeerResponseFrameV1,
 serializeRelayPeerRequestFrameV1, serializeRelayPeerResponseFrameV1, parseRelayPeerRequestFrameV1,
 parseRelayPeerResponseFrameV1, isRelayPeerResponseActiveV1, isRelayPeerRequestActiveV1,
 createPrivateDiscoveryRequestV1, serializePrivateDiscoveryRequestV1, parsePrivateDiscoveryRequestV1,
 createPrivateDiscoveryResponseV1, verifyPrivateDiscoveryResponseV1, relayTlsClientOptions,

 createPrivateResponseV1, openPrivateResponseV1, PrivateRequestReplayCacheV1,
 parsePrivateRequestLayerV1, serializePrivateRequestLayerV1, parsePrivateResponseV1, serializePrivateResponseV1,
 createRelayPrivateForwardV1, parseRelayPrivateForwardV1, serializeRelayPrivateForwardV1, isRelayPrivateForwardActiveV1,
 createLeasedIndexLookupRequestV1, LEASED_INDEX_LOOKUP_FRAME_TYPE, parseClientHeldFrameV1,
 createAdmissionRequestBindingV2, createMessage, serializeMessage, parseMessage, verifyMessage, CLIENT_HELD_RESPONSE_MESSAGE_TYPE,
} from '../packages/core/src/index.js';
import { verifyPrivateDestinationAddressV1 } from '../packages/node/src/private-destination-dns.js';
import { RateLimiter } from '../packages/relay/src/rate-limiter.js';
import { createHandoffAdmission } from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import { assertClosedStream, type ClosedStream } from './dec026-closed-stream-proxy.js';
import * as stockEnvelope from '../packages/core/src/private-envelope.js';
import { loadFixtureEnvelopeModules } from './dec026-envelope-fixture-module.js';
import { pack, unpack, packCompactForward, unpackCompactForward } from './dec026-offline-envelope-codec.js';
import { packFixedPrefix, unpackFixedPrefix } from './dec026-fixed-prefix-codec.js';
import { packMetadata, unpackMetadata, metadataDictionary, METADATA_SLOT_BYTES, unavailableMetadata } from './dec026-operation-metadata-codec.js';
import * as staticMetadata from './dec026-static-metadata-codec.js';
import * as extendedMetadata from './dec026-extended-metadata-codec.js';
const extendedSchema = process.argv.includes('--static-extended');
const staticSchema = process.argv.includes('--static-schema') || extendedSchema;
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const nested = process.argv.includes('--nested-data');
assert(!staticSchema || nested, 'static schema control requires natural-drain nested DATA');
const envelope = nested ? (await loadFixtureEnvelopeModules()).compactModule : stockEnvelope;
const { createPrivateRequestV1, openPrivateEntryRequestV1, openPrivateDestinationRequestV1 } = envelope;
const tlsRoot='packages/relay/src/__tests__/fixtures/tls/';
setDefaultCACertificates([...rootCertificates,readFileSync(tlsRoot+'test-ca.crt')]);
const credentials={cert:readFileSync(tlsRoot+'localhost.crt'),key:readFileSync(tlsRoot+'localhost.key')};
const root=mkdtempSync(join(tmpdir(),'dec026-operation-contact-'));
let assertions=0;const controls:string[]=[];
const check=(value:unknown,label:string)=>{assert.ok(value,label);assertions++;};
function rejects(work:()=>unknown,label:string){assert.throws(work);assertions++;controls.push(label);}
const json=(value:unknown)=>JSON.stringify(value);
function wsBytes(data:Buffer|string,mask:boolean,binary:boolean){return (Sender as any).frame(Buffer.from(data),{fin:true,opcode:binary?2:1,mask,readOnly:true,rsv1:false}).reduce((n:number,p:Buffer)=>n+p.length,0);}
function deferred<T>(){let resolve!:(value:T)=>void,reject!:(error:Error)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
async function proxy(host:'127.0.0.1'|'::1'){
 let target=0,accepted=0,readUp=0,readDown=0;const sockets=new Set<Socket>(),waiters=new Set<()=>void>();
 const records: ClosedStream[] = [];
 const listener = tcpServer({ allowHalfOpen: nested }, client => {
  accepted++;
  const back = tcpConnect({ port: target, host, allowHalfOpen: nested });
  const side = () => ({ dataBytes: 0, endObserved: false, closed: false, closeHadError: false,
   apiRead: 0, apiWritten: 0, readableResidue: -1, writableResidue: -1 });
  const record: ClosedStream = { connections: 1, forcedCleanup: false, errors: 0, frontend: side(), backend: side() };
  records.push(record);
  for (const [sock, other, stats] of [[client,back,record.frontend],[back,client,record.backend]] as const) {
   sockets.add(sock);
   sock.on('data', data => { stats.dataBytes += data.length; if (sock === client) readUp += data.length; else readDown += data.length; });
   sock.on('end', () => { stats.endObserved = true; });
   sock.on('error', () => { record.errors++; other.destroy(); });
   sock.on('close', hadError => {
    Object.assign(stats, { closed: true, closeHadError: hadError, apiRead: sock.bytesRead, apiWritten: sock.bytesWritten,
     readableResidue: sock.readableLength, writableResidue: sock.writableLength });
    sockets.delete(sock);
    if (!nested) { record.forcedCleanup = true; other.destroy(); }
    if (!sockets.size) for (const done of waiters) done();
   });
  }
  client.pipe(back); back.pipe(client);
 });
 await new Promise<void>(resolve=>listener.listen(0,host,resolve));const port=(listener.address() as any).port;
 return{endpoint:`wss://${host==='::1'?'[::1]':host}:${port}/`,forward:(value:number)=>{target=value;},
  audit: (index: number) => records[index],
  snapshot:()=>({accepted,readUp,readDown,total:readUp+readDown,active:sockets.size}),
  async drained(){if(!sockets.size)return;const done=deferred<void>();const finish=()=>{waiters.delete(finish);done.resolve();};waiters.add(finish);
   let timer:ReturnType<typeof setTimeout>|undefined;try{await Promise.race([done.promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('proxy drain timeout')),2000);})]);}finally{if(timer)clearTimeout(timer);waiters.delete(finish);}},
  async close(){for(const socket of sockets)socket.destroy();await new Promise<void>(resolve=>listener.close(()=>resolve()));}};
}
type Proxy=Awaited<ReturnType<typeof proxy>>;
type Role={identity:ReturnType<typeof generateIdentity>;material:Awaited<ReturnType<typeof generateRelayTransportKeyV1>>;descriptor:ReturnType<typeof createRelayDescriptorV1>;endpoint:string;proxy:Proxy;server:ReturnType<typeof httpsServer>;wss:WebSocketServer;gate:RateLimiter};
type Mode='data-reference'|'same-operation-full'|'same-operation-dictionary';
const roles:Role[]=[],admissions:Array<Awaited<ReturnType<typeof createHandoffAdmission>>>=[];
const rows:any[]=[];let dictionary:Buffer;
const allSockets=new Set<WebSocket>();
async function role(host:'127.0.0.1'|'::1'){
 const p=await proxy(host),server=httpsServer(credentials),wss=new WebSocketServer({server,maxPayload:1024*1024,perMessageDeflate:false});
 await new Promise<void>(resolve=>server.listen(0,host,resolve));p.forward((server.address() as any).port);
 const identity=generateIdentity(),now=Date.now(),material=await generateRelayTransportKeyV1(identity,now-1000);
 const descriptor=createRelayDescriptorV1({sequence:now,endpoints:[p.endpoint],reachability:'direct',capabilities:{storesPublications:true,storesMailboxes:true,answersQueries:true,forwardsQueries:true,replicaExchange:true},supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000},issuedAt:now-1000,expiresAt:now+3600000},identity);
 return{identity,material,descriptor,endpoint:p.endpoint,proxy:p,server,wss,gate:new RateLimiter()};
}
function socket(url:string){const ws=new WebSocket(url,{...relayTlsClientOptions,...(nested ? { agent: false } : {}),perMessageDeflate:false,rejectUnauthorized:true,followRedirects:false,maxPayload:1024*1024,handshakeTimeout:8000});allSockets.add(ws);ws.on('error',()=>{});return ws;}
async function open(ws:WebSocket){
 if (ws.readyState !== WebSocket.OPEN) await once(ws,'open');
 if (nested) assert.equal((ws as any)._socket.isSessionReused(), false, 'fresh TLS handshake');
}
async function reply(ws:WebSocket,data:string|Buffer){const next=once(ws,'message');ws.send(data,{binary:typeof data!=='string'});const [raw,binary]=await next;return{raw:Buffer.from(raw as Buffer),binary:binary as boolean};}
async function close(ws:WebSocket){if(ws.readyState===WebSocket.CLOSED)return;const done=once(ws,'close');ws.close();await done;}
function decodeMeta(raw:Buffer,binary:boolean,mode:Mode,phase:staticMetadata.Phase){check(binary===(mode==='same-operation-dictionary'),'fixed metadata cohort mode');return mode==='same-operation-dictionary'?(extendedSchema?extendedMetadata.unpackExtendedMetadata(raw,phase):staticSchema?staticMetadata.unpackStaticMetadata(raw,phase):unpackMetadata(raw,dictionary)):raw.toString();}
function encodeMeta(raw:string,mode:Mode,phase:staticMetadata.Phase){if(mode!=='same-operation-dictionary')return raw;try{return extendedSchema?extendedMetadata.packExtendedMetadata(raw,phase):staticSchema?staticMetadata.packStaticMetadata(raw,phase):packMetadata(raw,dictionary);}catch{return staticSchema?staticMetadata.unavailableStaticMetadata(phase):unavailableMetadata();}}
function dataDecode(raw: Buffer, role: 'layer' | 'forward' | 'reply') {
  if (!nested) return unpackFixedPrefix(raw).toString();
  return (role === 'forward' ? unpackCompactForward(raw) : unpack(raw)).toString();
}
function dataEncode(raw: string, role: 'layer' | 'forward' | 'reply') {
  if (!nested) return packFixedPrefix(raw);
  if (role === 'forward') return packCompactForward(raw, parseRelayPrivateForwardV1(raw).destination.ciphertext);
  const frame = role === 'layer' ? parsePrivateRequestLayerV1(raw) : parsePrivateResponseV1(raw);
  return pack(raw, frame.ciphertext);
}
async function arm(target:number,entryIndex:number,mode:Mode,fault?:'dictionary-mismatch'|'dictionary-overflow'|'permission-withdrawn'|'cancel-after-proof'|'deadline-after-proof',wideRoster=false){
 const D=roles[target],E=roles[5+entryIndex],now=Date.now(),deadline=performance.now()+10000,started=performance.now();
 let active=true;
 const ledger={entry:0,destination:0,application:0};const payload={CE:0,ED:0,CEws:0,EDws:0,metadataCE:0,metadataED:0,metadataCEws:0,metadataEDws:0};
 const received={CE:0,ED:0,CEws:0,EDws:0};
 const bounded=()=>{if(!active||performance.now()>=deadline)throw Error('original operation deadline');};
 const charge=(r:Role,which:'entry'|'destination')=>{bounded();check(r.gate.check('transport:fixture','discovery'),'unchanged discovery gate');ledger[which]++;};
 const record=(hop:'CE'|'ED',raw:string|Buffer,mask:boolean,metadata=false)=>{const bytes=Buffer.byteLength(raw);payload[hop]+=bytes;payload[hop+'ws' as 'CEws'|'EDws']+=wsBytes(raw,mask,typeof raw!=='string');if(metadata){payload['metadata'+hop as 'metadataCE'|'metadataED']+=bytes;payload['metadata'+hop+'ws' as 'metadataCEws'|'metadataEDws']+=wsBytes(raw,mask,typeof raw!=='string');}};
 const rx=(hop:'CE'|'ED',raw:Buffer,mask:boolean,binary:boolean)=>{received[hop]+=raw.length;received[hop+'ws' as 'CEws'|'EDws']+=wsBytes(raw,mask,binary);};
 const exchangeOn=async(ws:WebSocket,data:string|Buffer,hop:'CE'|'ED')=>{const got=await reply(ws,data);rx(hop,got.raw,false,got.binary);return got;};
 const beforeE=E.proxy.snapshot(),beforeD=D.proxy.snapshot(),failure=deferred<never>();void failure.promise.catch(()=>{});
 const guard=(work:()=>Promise<void>)=>{void work().catch(error=>failure.reject(error instanceof Error?error:Error('fixture failure')));};
 let downstream:WebSocket|undefined;
 const freshRequest=createRelayPeerRequestV1({supportedGroups:[],maxPeers:32,createdAt:now,expiresAt:now+10000});
 let freshDestinationRequest:ReturnType<typeof createPrivateDiscoveryRequestV1>|undefined;
 const lookup=createLeasedIndexLookupRequestV1({publicationId:`pub_${'P'.repeat(43)}`,createdAt:now,expiresAt:now+10000},generateIdentity());
 let appBytes:Buffer|undefined;
 let verifiedEntryKey=E.material.attestation,verifiedDestinationKey=D.material.attestation;
 let privateExchange:Awaited<ReturnType<typeof createPrivateRequestV1>>|undefined;
 const destinationHandler=(ws:WebSocket)=>{
  allSockets.add(ws);ws.on('error',()=>{});let state=mode==='data-reference'?1:0;
  ws.on('message',(data,binary)=>guard(async()=>{
   const raw=Buffer.from(data as Buffer);rx('ED',raw,true,binary);bounded();charge(D,'destination');
   if(state===0){state=1;const frame=parseRelayPeerRequestFrameV1(decodeMeta(raw,binary,mode,'peer-request'));
    check(freshDestinationRequest!==undefined&&json(frame.request)===json(freshDestinationRequest.peerRequest),'forward unchanged fresh challenge');
    check(isRelayPeerRequestActiveV1(frame.request,Date.now()),'active destination challenge');
    const response=createRelayPeerResponseV1(frame.request,[D.descriptor],D.identity,Date.now(),D.material.attestation);
    const out=encodeMeta(serializeRelayPeerResponseFrameV1(createRelayPeerResponseFrameV1(response)),mode,'destination-response');record('ED',out,false,true);ws.send(out,{binary:typeof out!=='string'});return;}
   check(state===1,'one operation per downstream connection');state=2;check(binary,'fixed data cohort');
   const forward=parseRelayPrivateForwardV1(dataDecode(raw,'forward'));check(isRelayPrivateForwardActiveV1(forward,Date.now()),'original signed forward parser/expiry');
   const opened=await openPrivateDestinationRequestV1(forward.destination,D.material,new PrivateRequestReplayCacheV1(),Date.now());
   bounded();check(ws.readyState===WebSocket.OPEN,'downstream still open');check(appBytes!==undefined&&Buffer.from(opened.data).equals(appBytes),'exact original application frame at recipient');
   const frame=parseClientHeldFrameV1(Buffer.from(opened.data).toString());check(frame.type===LEASED_INDEX_LOOKUP_FRAME_TYPE,'original application signature/parser');
   const decision=await admissions[target].destinationVerifier.verifyAndSpend((frame as any).admission,{action:'search',requestBinding:createAdmissionRequestBindingV2('search',(frame as any).request),now:Date.now()});
   bounded();check(ws.readyState===WebSocket.OPEN,'admission completion still owned');check(decision.status==='accepted','independent configured one-use admission');ledger.application++;
   const signed=serializeMessage(createMessage(CLIENT_HELD_RESPONSE_MESSAGE_TYPE,{requestId:lookup.requestId,response:{kind:'lookup',operationBytes:null}},D.identity));
   const encrypted=await createPrivateResponseV1(Buffer.from(signed),opened.responseKey,forward.destination.requestId,D.identity.did);
   bounded();check(ws.readyState===WebSocket.OPEN,'reply still owned');const out=dataEncode(serializePrivateResponseV1(encrypted),'reply');record('ED',out,false);ws.send(out,{binary:true});
  }));
 };
 const entryHandler=(ws:WebSocket)=>{
  allSockets.add(ws);ws.on('error',()=>{});let state=mode==='data-reference'?2:0;
  ws.on('message',(data,binary)=>guard(async()=>{
   const raw=Buffer.from(data as Buffer);rx('CE',raw,true,binary);bounded();charge(E,'entry');
   if(state===0){state=1;const frame=parseRelayPeerRequestFrameV1(decodeMeta(raw,binary,mode,'peer-request'));check(json(frame.request)===json(freshRequest),'fresh entry challenge');
    const descriptors=[E,...roles.slice(0,5)].map(r=>(fault==='dictionary-overflow'||wideRoster)?createRelayDescriptorV1({...r.descriptor,sequence:r.descriptor.sequence+1,issuedAt:Date.now(),storage:{...r.descriptor.storage,availableBytes:0},...(staticSchema?{supportedGroups:Array.from({length:64},()=>randomBytes(24).toString('hex'))}:{})},r.identity):r.descriptor);
    const response=createRelayPeerResponseV1(frame.request,descriptors,E.identity,Date.now(),E.material.attestation);
    if(staticSchema&&(fault==='dictionary-overflow'||wideRoster))check(isRelayPeerResponseActiveV1(response,frame.request,Date.now()),'oversized response is originally signed and valid before carrier refusal');
    const out=encodeMeta(serializeRelayPeerResponseFrameV1(createRelayPeerResponseFrameV1(response)),mode,'entry-response');record('CE',out,false,true);ws.send(out,{binary:typeof out!=='string'});return;}
   if(state===1){state=2;const request=parsePrivateDiscoveryRequestV1(decodeMeta(raw,binary,mode,'indirect-request'));
    check(fault!=='permission-withdrawn'&&request.targetEndpoint===D.endpoint&&roles.slice(0,5).some(r=>r.endpoint===request.targetEndpoint),'unchanged exact directory forwarding permission');
    check(freshDestinationRequest!==undefined&&json(request)===json(freshDestinationRequest),'fresh indirect request');
    downstream=socket(D.endpoint);await open(downstream);const out=encodeMeta(serializeRelayPeerRequestFrameV1(createRelayPeerRequestFrameV1(request.peerRequest)),mode,'peer-request');record('ED',out,true,true);
    const received=await exchangeOn(downstream,out,'ED');bounded();check(ws.readyState===WebSocket.OPEN,'indirect response still owned');const peer=parseRelayPeerResponseFrameV1(decodeMeta(received.raw,received.binary,mode,'destination-response')).response;
    check(isRelayPeerResponseActiveV1(peer,request.peerRequest,Date.now()),'original fresh destination response verification');
    const forwarded=createPrivateDiscoveryResponseV1(request,(downstream as any)._socket.remoteAddress,peer,E.identity);const carrier=encodeMeta(forwarded,mode,'indirect-response');record('CE',carrier,false,true);ws.send(carrier,{binary:typeof carrier!=='string'});return;}
   check(state===2,'one operation per entry connection');state=3;check(binary,'fixed data cohort');
   const layer=parsePrivateRequestLayerV1(dataDecode(raw,'layer'));const inner=await openPrivateEntryRequestV1(layer,E.material,new PrivateRequestReplayCacheV1(),Date.now());bounded();check(ws.readyState===WebSocket.OPEN,'entry DATA still owned');
   check(inner.relayId===D.identity.did,'DATA target matches freshly permitted destination');
   if(!downstream){downstream=socket(D.endpoint);await open(downstream);}
   const forward=serializeRelayPrivateForwardV1(createRelayPrivateForwardV1(inner,E.descriptor,E.identity));const out=dataEncode(forward,'forward');record('ED',out,true);
   const received=await exchangeOn(downstream,out,'ED');bounded();check(ws.readyState===WebSocket.OPEN,'forward reply still owned');check(received.binary,'binary response mode');parsePrivateResponseV1(dataDecode(received.raw,'reply'));record('CE',received.raw,false);ws.send(received.raw,{binary:true});
  }));
 };
 E.wss.on('connection',entryHandler);D.wss.on('connection',destinationHandler);
 const client=socket(E.endpoint);let timeout:ReturnType<typeof setTimeout>|undefined;
 try{
  const run=async()=>{await open(client);
   if(mode!=='data-reference'){
    const query=encodeMeta(serializeRelayPeerRequestFrameV1(createRelayPeerRequestFrameV1(freshRequest)),mode,'peer-request');record('CE',query,true,true);
    const got=await exchangeOn(client,query,'CE');
    const entryRaw=fault==='dictionary-mismatch'?(staticSchema?staticMetadata.unpackStaticMetadata(got.raw,'entry-response',Buffer.from('wrong schema')):unpackMetadata(got.raw,Buffer.from('different public snapshot'))):decodeMeta(got.raw,got.binary,mode,'entry-response');
    const response=parseRelayPeerResponseFrameV1(entryRaw).response;
    check(response.responderId===E.identity.did&&isRelayPeerResponseActiveV1(response,freshRequest,Date.now()),'actual selected entry identity/fresh nonce');
    check(response.transportKey!==undefined&&json(response.transportKey)===json(E.material.attestation),'verified entry attestation exactly matches advertised current key');verifiedEntryKey=response.transportKey!;
    if(fault==='cancel-after-proof'){active=false;bounded();}
    if(fault==='deadline-after-proof')await new Promise(()=>{});
    freshDestinationRequest=createPrivateDiscoveryRequestV1(D.endpoint);const request=encodeMeta(serializePrivateDiscoveryRequestV1(freshDestinationRequest),mode,'indirect-request');record('CE',request,true,true);
    const discovered=await exchangeOn(client,request,'CE');const verified=verifyPrivateDiscoveryResponseV1(decodeMeta(discovered.raw,discovered.binary,mode,'indirect-response'),freshDestinationRequest,E.identity.did,Date.now());
    check(verified.descriptor.relayId===D.identity.did&&verified.transportKey.keyId===D.material.attestation.keyId,'original indirect endpoint/current key authority');
    await verifyPrivateDestinationAddressV1(D.endpoint,verified.destinationRemoteAddress,(client as any)._socket.remoteAddress);verifiedDestinationKey=verified.transportKey;
   }
   bounded();const capability=admissions[target].senderProvider({relayUrl:D.endpoint,action:'search',requestBinding:createAdmissionRequestBindingV2('search',lookup)});
   appBytes=Buffer.from(json({type:LEASED_INDEX_LOOKUP_FRAME_TYPE,request:lookup,admission:capability}));
   privateExchange=await createPrivateRequestV1(appBytes,verifiedEntryKey,verifiedDestinationKey,Date.now());bounded();
   const sent=dataEncode(serializePrivateRequestLayerV1(privateExchange.request),'layer');record('CE',sent,true);const got=await exchangeOn(client,sent,'CE');check(got.binary,'binary data response');
   const plain=await openPrivateResponseV1(parsePrivateResponseV1(dataDecode(got.raw,'reply')),privateExchange.responsePrivateKey,privateExchange.request.requestId,D.identity.did);
   const message=parseMessage(Buffer.from(plain).toString());check(verifyMessage(message),'original reply signature');
   check((message.payload as any).requestId===lookup.requestId,'reply exact original request binding');
   await close(client);if(downstream)await close(downstream);};
  await Promise.race([run(),failure.promise,new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('original operation deadline')),10000);})]);
  await E.proxy.drained();await D.proxy.drained();const afterE=E.proxy.snapshot(),afterD=D.proxy.snapshot();
  check(payload.CE===received.CE&&payload.ED===received.ED&&payload.CEws===received.CEws&&payload.EDws===received.EDws,'paired actual sent/received DATA and WS totals');
  check(afterE.active===0&&afterD.active===0,'joined all proxy TCP sockets');check(ledger.entry===(mode==='data-reference'?1:3)&&ledger.destination===(mode==='data-reference'?1:2),'per-frame gates unchanged');check(ledger.application===1,'one real independent application admission');
  const streamCE=afterE.total-beforeE.total,streamED=afterD.total-beforeD.total;
  let closedHops;
  if (nested) {
   assert.equal(afterE.accepted - beforeE.accepted, 1);
   assert.equal(afterD.accepted - beforeD.accepted, 1);
   closedHops = { CE: E.proxy.audit(beforeE.accepted), ED: D.proxy.audit(beforeD.accepted) };
   for (const [hop, stream] of [[closedHops.CE, streamCE], [closedHops.ED, streamED]] as const) {
    assertClosedStream(hop);
    assert.equal(hop.frontend.dataBytes + hop.backend.dataBytes, stream);
   }
  }
  rows.push({mode,fault:null,wideRoster,success:true,closedHops,targetOrdinal:target,entryOrdinal:entryIndex,elapsedMs:performance.now()-started,gateUnits:ledger,applicationAccepted:true,
   data:{CE:payload.CE,ED:payload.ED,total:payload.CE+payload.ED},webSocketBytes:{CE:payload.CEws,ED:payload.EDws,total:payload.CEws+payload.EDws},
   metadataData:{CE:payload.metadataCE,ED:payload.metadataED,total:payload.metadataCE+payload.metadataED},
   metadataWebSocketBytes:{CE:payload.metadataCEws,ED:payload.metadataEDws,total:payload.metadataCEws+payload.metadataEDws},
   stream:{CE:streamCE,ED:streamED,total:streamCE+streamED},connections:{CE:afterE.accepted-beforeE.accepted,ED:afterD.accepted-beforeD.accepted},proxyTcpJoined:true,
   streamBoundary:nested?'Natural proxy TCP payload closure verified on both hops; IP overhead and retransmissions excluded':'sampled encrypted TCP bytes read by transparent proxies; opposite end destroyed on first close, not lossless drain or physical upper bound'});
 }catch(error){
  if(!fault)throw error;
  if(staticSchema&&fault==='dictionary-overflow')check(staticMetadata.measurements.at(-1)?.phase==='entry-response'&&staticMetadata.measurements.at(-1)?.overflow===true,'expected valid descriptor slot overflow');
  active=false;for(const ws of allSockets)ws.terminate();await E.proxy.drained();await D.proxy.drained();const afterE=E.proxy.snapshot(),afterD=D.proxy.snapshot();
  check(ledger.application===0&&appBytes===undefined,'failed metadata cannot reserve/present application token');
  rows.push({mode,fault,success:false,targetOrdinal:target,entryOrdinal:entryIndex,elapsedMs:performance.now()-started,gateUnits:ledger,applicationAccepted:false,
   data:{CE:payload.CE,ED:payload.ED,total:payload.CE+payload.ED},receivedData:{CE:received.CE,ED:received.ED,total:received.CE+received.ED},
   stream:{CE:afterE.total-beforeE.total,ED:afterD.total-beforeD.total,total:afterE.total+afterD.total-beforeE.total-beforeD.total},
   connections:{CE:afterE.accepted-beforeE.accepted,ED:afterD.accepted-beforeD.accepted},proxyTcpJoined:afterE.active===0&&afterD.active===0,failureClass:'bounded-metadata-incomplete',fallback:false});
 }finally{active=false;if(timeout)clearTimeout(timeout);E.wss.off('connection',entryHandler);D.wss.off('connection',destinationHandler);for(const ws of allSockets){if(ws.readyState!==WebSocket.CLOSED)ws.terminate();}allSockets.clear();await E.proxy.drained();await D.proxy.drained();}
}
try{
 for(let i=0;i<8;i++)roles.push(await role(i<5?'::1':'127.0.0.1'));
 dictionary=staticSchema?staticMetadata.SCHEMA_DICTIONARY:metadataDictionary(roles.map(r=>({descriptor:r.descriptor,key:r.material.attestation})));
 if(staticSchema)for(const r of roles){r.material=await generateRelayTransportKeyV1(r.identity,Date.now()-1);r.descriptor=createRelayDescriptorV1({...r.descriptor,sequence:r.descriptor.sequence+1,issuedAt:Date.now(),storage:{...r.descriptor.storage,availableBytes:123456}},r.identity);}

 for(let i=0;i<5;i++)admissions.push(await createHandoffAdmission(join(root,'admission-'+i),roles[i].endpoint,extendedSchema&&i===0?4:3));
 const draws=Array.from({length:5},()=>randomInt(3));
 for(let target=0;target<5;target++)for(const mode of ['data-reference','same-operation-full','same-operation-dictionary'] as const)await arm(target,draws[target],mode);
 if(extendedSchema)await arm(0,draws[0],'same-operation-dictionary',undefined,true);
 for(const fault of ['dictionary-mismatch','dictionary-overflow','permission-withdrawn','cancel-after-proof','deadline-after-proof'] as const){if(extendedSchema&&fault==='dictionary-overflow')continue;await arm(0,randomInt(3),'same-operation-dictionary',fault);}
 let sameLengthCounterexample;
 if(extendedSchema){
  const now=Date.now(),r=roles[0],request=createRelayPeerRequestV1({supportedGroups:[],maxPeers:32,createdAt:now,expiresAt:now+10000});
  const response=(entropy:boolean,width=64)=>{const descriptor=createRelayDescriptorV1({...r.descriptor,supportedGroups:Array.from({length:64},(_,i)=>entropy?randomBytes(width*3/4).toString('base64url'):String(i).padStart(2,'0')+'a'.repeat(width-2))},r.identity);
   const value=createRelayPeerResponseV1(request,[descriptor],r.identity,now,r.material.attestation);check(isRelayPeerResponseActiveV1(value,request,now),'equal-length valid signed response');return serializeRelayPeerResponseFrameV1(createRelayPeerResponseFrameV1(value));};
  const low=response(false),high=response(true);check(Buffer.byteLength(low)===Buffer.byteLength(high),'same original serialized length');
  check(Buffer.byteLength(low)<=extendedMetadata.CUTOFFS['entry-response'],'same small public length class');
  const small=extendedMetadata.packExtendedMetadata(low,'entry-response');check(extendedMetadata.unpackExtendedMetadata(small,'entry-response')===low,'compressible same-length original accepted');
  rejects(()=>extendedMetadata.packExtendedMetadata(high,'entry-response'),'valid high-entropy same-length original explicitly rejected, no dynamic class');
  sameLengthCounterexample={originalBytes:Buffer.byteLength(low),wireClass:small.length,lowAccepted:true,highAccepted:false,compressed:staticMetadata.measurements.slice(-2).map(v=>v.compressedBytes)};
  const largeLow=response(false,128),largeHigh=response(true,128);
  check(Buffer.byteLength(largeLow)===Buffer.byteLength(largeHigh),'large canonical originals have equal size');
  parseRelayPeerResponseFrameV1(largeLow);parseRelayPeerResponseFrameV1(largeHigh);
  for(const raw of [largeLow,largeHigh])extendedMetadata.extendedCodecNegatives(raw,'entry-response');
  check(extendedMetadata.packExtendedMetadata(largeLow,'entry-response').length===extendedMetadata.packExtendedMetadata(largeHigh,'entry-response').length,'large class independent of entropy');
 }
 const raw=serializeRelayPeerRequestFrameV1(createRelayPeerRequestFrameV1(createRelayPeerRequestV1({supportedGroups:[],maxPeers:32,createdAt:Date.now(),expiresAt:Date.now()+10000})));
 if(!staticSchema){check(unpackMetadata(packMetadata(raw,dictionary),dictionary)===raw,'lossless original fresh metadata bytes');
 rejects(()=>unpackMetadata(packMetadata(raw,dictionary),Buffer.from('wrong public dictionary')),'wrong dictionary cannot supply fresh authority');
 rejects(()=>unpackMetadata(unavailableMetadata(),dictionary),'fixed failure is incomplete, no legacy fallback');
 const damaged=packMetadata(raw,dictionary);damaged[11]^=1;rejects(()=>unpackMetadata(damaged,dictionary),'tampered metadata restored digest refused');
 rejects(()=>unpackMetadata(Buffer.alloc(513),dictionary),'fixed slot bound');
 rejects(()=>packMetadata(randomBytes(4096).toString('base64'),dictionary),'uncompressible metadata is bounded failure');
 }else{staticMetadata.runStaticControls(raw);controls.push('static phase, length, digest, dictionary, overflow and roundtrip negatives');}
 const old=createRelayPeerRequestV1({supportedGroups:[],maxPeers:1,createdAt:Date.now(),expiresAt:Date.now()+10000});
 const fresh=createRelayPeerRequestV1({supportedGroups:[],maxPeers:1,createdAt:Date.now(),expiresAt:Date.now()+10000});
 const response=createRelayPeerResponseV1(old,[roles[0].descriptor],roles[0].identity,Date.now(),roles[0].material.attestation);
 check(!isRelayPeerResponseActiveV1(response,fresh,Date.now()),'snapshot plus old signed response fails fresh nonce');controls.push('fresh nonce not replaced by public dictionary');
 const pairs=Array.from({length:5},(_,target)=>{const group=rows.filter(r=>r.targetOrdinal===target&&r.success),base=group.find(r=>r.mode==='data-reference'),full=group.find(r=>r.mode==='same-operation-full'),compact=group.find(r=>r.mode==='same-operation-dictionary');
  for(const sample of [full,compact])for(const hop of ['CE','ED'])check(sample.data[hop]-sample.metadataData[hop]===base.data[hop],'same DATA payload size; no double credit');
  return{targetOrdinal:target,
  metadataData:compact.metadataData,metadataWs:compact.metadataWebSocketBytes,
  dictionaryMarginalStream:{CE:compact.stream.CE-base.stream.CE,ED:compact.stream.ED-base.stream.ED,total:compact.stream.total-base.stream.total},
  fullMarginalStream:{CE:full.stream.CE-base.stream.CE,ED:full.stream.ED-base.stream.ED,total:full.stream.total-base.stream.total},
  referenceResidual:{CE:base.stream.CE-base.data.CE,ED:base.stream.ED-base.data.ED,total:base.stream.total-base.data.total}};});
 check(rows.length===20&&rows.filter(r=>r.success).length===(extendedSchema?16:15),'expected successful and failing arms for explicit fixture mode');
 check(rows.every(r=>r.proxyTcpJoined),'all proxy endpoints closed after sampled bytes');
 check(rows.filter(r=>!r.success).every(r=>!r.applicationAccepted&&!r.fallback),'all failures incomplete without application or fallback');
 const paths=['scripts/dec026-fixed-prefix-codec.ts','scripts/dec026-operation-contact-collapse.ts','scripts/dec026-operation-metadata-codec.ts','scripts/dec026-static-metadata-codec.ts','scripts/dec026-extended-metadata-codec.ts','packages/core/src/relay-discovery.ts','packages/core/src/private-discovery.ts','packages/core/src/private-forward.ts','packages/node/src/private-relay-client.ts','packages/relay/src/server.ts'];
 console.log(json({kind:'preflight-only-same-operation-fresh-contact-control',dataRepresentation:nested?'nested-canonical':'fixed-prefix',qualified:false,productChanges:0,privateSession:false,applicationAdmission:'genuine configured blind tokens and original recipient parser',
  currentProtocolSupportsReusingTheseSockets:false,publicDictionaryBytes:dictionary.length,publicSnapshotRows:staticSchema?0:8,rotatedTransportKeysAfterDictionary:staticSchema?8:0,rotatedDescriptorsAfterDictionary:staticSchema?8:0,metadataSlotBytes:staticSchema?staticMetadata.SLOTS:METADATA_SLOT_BYTES,staticSchemaDictionary:staticSchema,extendedSchema,extendedCutoffs:extendedSchema?extendedMetadata.CUTOFFS:undefined,sameLengthCounterexample,extendedMeasurements:extendedSchema?extendedMetadata.extendedMeasurements:undefined,
  copiedPrivateIdentifiers:false,staticMetadataMeasurements:staticSchema?staticMetadata.measurements:undefined,assertions,controls,rows,pairs,
  dictionaryFreshnessAuthority:false,metadataEliminated:0,metadataConnectionsAvoidedPerColdRPC:3,operationDeadlineMs:10000,
  successfulArmsNaturalCloseAttested:nested,proxyLosslessDrainAttested:false,marginalBoundary:nested?'Paired closed TCP payload differences include TLS variation; no deployment-wide upper bound':'paired sampled encrypted proxy-read difference; opposite end destroyed on first close; TLS variance and unobserved suffix possible, not a closed upper bound',
  source:[...paths,...(nested?['scripts/dec026-envelope-fixture-module.ts','scripts/dec026-offline-envelope-codec.ts','scripts/dec026-closed-stream-proxy.ts','packages/core/src/private-envelope.ts']:[])].map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))}));
}finally{
 for(const ws of allSockets)ws.terminate();
 for(const admission of admissions)await admission.close();
 for(const r of roles){await new Promise<void>(resolve=>r.wss.close(()=>resolve()));await new Promise<void>(resolve=>r.server.close(()=>resolve()));await r.proxy.close();}
 rmSync(root,{recursive:true,force:true});
}

/** Offline-only field/framing model. NOT a wire protocol or live procedure. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { verifyPrivateDestinationAddressV1 } from '../packages/node/src/private-destination-dns.js';
import { Sender,Receiver } from 'ws';
import { Aes128Gcm,CipherSuite,DhkemP256HkdfSha256,HkdfSha256 } from '@hpke/core';
import { generateIdentity,createRelayDescriptorV1,generateRelayTransportKeyV1,verifyRelayDescriptorV1,
 verifyRelayTransportKeyV1,isRelayDescriptorActiveV1,isRelayTransportKeyActiveV1,publicKeyToDid,
 sign,verify,MAX_PRIVATE_DISCOVERY_FRAME_BYTES,type RelayDescriptorV1,type RelayTransportKeyV1 } from '@resonance/core';
const NOW=1_800_000_000_100,DEADLINE=NOW+10000,DOMAIN='DEC026-OFFLINE-NOT-WIRE-cold-metadata-v0';
const suite=new CipherSuite({kem:new DhkemP256HkdfSha256(),kdf:new HkdfSha256(),aead:new Aes128Gcm()});
const json=(value:unknown)=>Buffer.from(JSON.stringify(value));
const hash=(value:unknown)=>createHash('sha256').update(json(value)).digest('base64url');
const nonce=()=>randomBytes(16).toString('base64url');
const b64url=(value:string)=>Buffer.from(value,'base64').toString('base64url');
function b64(value:unknown,length:number){assert(typeof value==='string'&&Buffer.from(value,'base64url').length===length&&Buffer.from(value,'base64url').toString('base64url')===value,'Noncanonical compact bytes');return Buffer.from(value,'base64url').toString('base64');}
const capNames=['storesPublications','storesMailboxes','answersQueries','forwardsQueries','replicaExchange'] as const;
const tests:string[]=[];function check(value:unknown,label:string){assert(value,label);tests.push(label);}
function reject(work:()=>unknown,label:string){assert.throws(work);tests.push(label);}
function encodeDescriptor(d:RelayDescriptorV1,endpoint:string){
 assert(verifyRelayDescriptorV1(d)&&d.version===1&&d.kind==='relay-descriptor','Unknown/invalid descriptor needs ordinary fallback');
 return [0,b64url(d.relayKey),d.sequence,d.endpoints.map(e=>e===endpoint?0:e),d.reachability==='direct'?0:1,
  capNames.reduce((bits,name,i)=>bits+(d.capabilities[name]?2**i:0),0),d.supportedGroups,d.storage.capacityBytes,d.storage.availableBytes,d.issuedAt,d.expiresAt,b64url(d.signature)];
}
function decodeDescriptor(value:any,endpoint:string):RelayDescriptorV1{
 assert(Array.isArray(value)&&value.length===12&&value[0]===0&&[0,1].includes(value[4])&&Number.isInteger(value[5])&&value[5]>=0&&value[5]<32,'Unknown compact descriptor shape');
 const relayKey=b64(value[1],32),capabilities=Object.fromEntries(capNames.map((name,i)=>[name,!!(value[5]&(2**i))]));
 const d={version:1,kind:'relay-descriptor',relayId:publicKeyToDid(Buffer.from(relayKey,'base64')),relayKey,sequence:value[2],
  endpoints:value[3].map((e:unknown)=>e===0?endpoint:e),reachability:value[4]===0?'direct':'outbound-only',capabilities,supportedGroups:value[6],
  storage:{capacityBytes:value[7],availableBytes:value[8]},issuedAt:value[9],expiresAt:value[10],signature:b64(value[11],64)};
 assert(verifyRelayDescriptorV1(d),'Reconstructed descriptor signature/fields invalid');return d;
}
function encodeKey(k:RelayTransportKeyV1,d:RelayDescriptorV1){assert(verifyRelayTransportKeyV1(k)&&k.relayId===d.relayId,'Mismatched or invalid key');return [0,b64url(k.publicKey),k.issuedAt,k.expiresAt,b64url(k.signature)];}
function decodeKey(value:any,d:RelayDescriptorV1):RelayTransportKeyV1{
 assert(Array.isArray(value)&&value.length===5&&value[0]===0,'Unknown compact key shape');const publicKey=b64(value[1],65);
 const key={version:1,kind:'relay-transport-key',relayId:d.relayId,keyId:createHash('sha512').update(Buffer.from(publicKey,'base64')).digest().subarray(0,16).toString('base64url'),publicKey,issuedAt:value[2],expiresAt:value[3],signature:b64(value[4],64)};
 assert(verifyRelayTransportKeyV1(key),'Reconstructed key invalid');return key;
}
async function relay(role:number,endpoint:string,extraEndpoints:string[]=[],groups=['public']){
 const identity=generateIdentity(),material=await generateRelayTransportKeyV1(identity,NOW-1000);
 const descriptor=createRelayDescriptorV1({sequence:NOW,endpoints:[endpoint,...extraEndpoints],reachability:'direct',
 capabilities:{storesPublications:true,storesMailboxes:true,answersQueries:true,forwardsQueries:true,replicaExchange:true},supportedGroups:groups,
 storage:{capacityBytes:10_000_000,availableBytes:7_500_000},issuedAt:NOW-1000,expiresAt:NOW+3_600_000},identity);
 return{role,endpoint,identity,material,descriptor,connection:nonce()};
}
type Relay=Awaited<ReturnType<typeof relay>>;
const entry=await relay(0,'wss://127.0.0.1:19001/'),destination=await relay(1,'wss://[::1]:19002/');
const roster=new Map([[entry.endpoint,entry.identity.did],[destination.endpoint,destination.identity.did]]);
function query(r:Relay,format:number,permitted=true){assert(permitted,'Owner permission not active before metadata dispatch');return[0,'metadata',format,r.role,nonce(),DEADLINE];}
function metadata(r:Relay,q:any[],format:number){
 const body=[0,format,r.role,hash(q),r.connection,DEADLINE,hash(r.endpoint),format===0?r.descriptor:encodeDescriptor(r.descriptor,r.endpoint),format===0?r.material.attestation:encodeKey(r.material.attestation,r.descriptor)];
 return[...body,Buffer.from(sign(json([DOMAIN,body]),r.identity.secretKey)).toString('base64url')];
}
function authenticate(packet:any[],q:any[],r:Relay,pins:Map<string,string>,minimumSequence=0,at=NOW,permitted=true,requiredCapabilities:readonly string[]=[]){
 assert(permitted,'Local permission not active');
 assert(packet.length===10&&packet[0]===0&&packet[1]===q[2]&&packet[2]===q[3]&&packet[3]===hash(q),'Wrong codec/role/audience');
 assert(packet[5]===q[5]&&at<packet[5]&&packet[5]<=DEADLINE&&packet[6]===hash(r.endpoint),'Wrong expiry/exact endpoint');
 const d=packet[1]===0?packet[7]:decodeDescriptor(packet[7],r.endpoint);
 const k=packet[1]===0?packet[8]:decodeKey(packet[8],d);
 assert(isRelayDescriptorActiveV1(d,at)&&isRelayTransportKeyActiveV1(k,at)&&d.relayId===k.relayId&&d.relayId===pins.get(r.endpoint),'No authorized pinned identity/current signed fields');
 assert(requiredCapabilities.every(name=>d.capabilities[name]===true),'Required role unavailable');
 assert(d.sequence>=minimumSequence&&d.reachability==='direct'&&d.endpoints.includes(r.endpoint),'Rollback/role/endpoint rejected');
 assert(verify(json([DOMAIN,packet.slice(0,9)]),Buffer.from(packet[9],'base64url'),Buffer.from(d.relayKey,'base64')),'Fresh metadata signature invalid');
 return{descriptor:d as RelayDescriptorV1,key:k as RelayTransportKeyV1,connection:packet[4] as string};
}
async function proveAdvertisedKey(r:Relay,decoded:ReturnType<typeof authenticate>){
 const secret=randomBytes(32),publicKey=await suite.kem.deserializePublicKey(Buffer.from(decoded.key.publicKey,'base64'));
 const q:any[]=[0,r.role,nonce(),DEADLINE,r===entry?destination.identity.did:entry.identity.did];
 const aad=json([DOMAIN,q,decoded.connection]);
 const send=await suite.createSenderContext({recipientPublicKey:publicKey,info:Buffer.from(DOMAIN)}),cipher=await send.seal(secret,aad);
 const actualAad=json([DOMAIN,q,r.connection]);
 const receive=await suite.createRecipientContext({recipientKey:r.material.privateKey,enc:send.enc,info:Buffer.from(DOMAIN)});
 const opened=new Uint8Array(await receive.open(cipher,actualAad));assert(Buffer.from(opened).equals(secret),'Current advertised private key not possessed');
 q.push(Buffer.from(send.enc).toString('base64url'),Buffer.from(cipher).toString('base64url'));
 const body=[0,r.role,hash(q),r.connection,nonce(),DEADLINE,hash([r.role,decoded.descriptor,decoded.key,r.endpoint]),0,createHash('sha256').update(opened).digest('base64url')];
 const proof=[...body,Buffer.from(sign(json([DOMAIN,body]),r.identity.secretKey)).toString('base64url')];
 assert(verify(json([DOMAIN,body]),Buffer.from(proof[9],'base64url'),Buffer.from(decoded.descriptor.relayKey,'base64')));
 return{q,proof};
}
function frame(value:unknown,masked:boolean){const data=json(value);const parts=(Sender as any).frame(data,{fin:true,opcode:1,mask:masked,readOnly:true,rsv1:false});return{dataBytes:data.length,wsBytes:parts.reduce((n:number,p:Buffer|string)=>n+Buffer.byteLength(p),0),parts};}
async function roundtrip(value:unknown,masked:boolean){const f=frame(value,masked);assert(f.dataBytes<=MAX_PRIVATE_DISCOVERY_FRAME_BYTES,'Ordinary frame cap');const receiver=new(Receiver as any)({isServer:masked,maxPayload:MAX_PRIVATE_DISCOVERY_FRAME_BYTES});await new Promise<void>((resolve,reject)=>{receiver.once('error',reject);receiver.once('message',(data:Buffer)=>{try{assert(data.equals(json(value)));resolve();}catch(e){reject(e);}});receiver.write(Buffer.concat(f.parts.map((p:Buffer|string)=>Buffer.from(p))));});receiver.end();return{dataBytes:f.dataBytes,wsBytes:f.wsBytes};}
function authenticateForward(value:any[],q:any[],r:Relay,target:Relay,pins:Map<string,string>){
 const [body,signature,packet]=value;
 assert(pins.get(r.endpoint)===r.identity.did,'Unapproved forwarding identity');
 assert(verify(json([DOMAIN,'forward',body]),Buffer.from(signature,'base64url'),Buffer.from(r.descriptor.relayKey,'base64')),'Invalid entry observation signature');
 assert(body[0]===0&&body[1]===hash(q)&&body[2]===r.connection&&body[3]===packet[4]&&body[4]===hash(target.endpoint)
  &&body[6]===hash(packet)&&body[7]===DEADLINE,'Wrong target/connection/audience/metadata observation');
 return authenticate(packet,q,target,pins);
}
reject(()=>query(entry,0,false),'withdrawn owner permission prevents metadata dispatch before any frame');
const rows:any[]=[];
for(const format of [0,1]){
 const eq=query(entry,format),dq=query(destination,format),em=metadata(entry,eq,format),dm=metadata(destination,dq,format);
 const decodedE=authenticate(em,eq,entry,roster),decodedD=authenticate(dm,dq,destination,roster);
 assert.deepEqual(decodedE.descriptor,entry.descriptor);assert.deepEqual(decodedE.key,entry.material.attestation);
 assert.deepEqual(decodedD.descriptor,destination.descriptor);assert.deepEqual(decodedD.key,destination.material.attestation);
 check(true,`${format===0?'full':'compact'}: all signed descriptor/key fields and signatures reconstruct exactly`);
 const ep=await proveAdvertisedKey(entry,decodedE),dp=await proveAdvertisedKey(destination,decodedD);
 check(true,`${format===0?'full':'compact'}: decoded advertised keys pass actual independent fresh HPKE challenge`);
 const route=[0,destination.endpoint,dq],forwardBody=[0,hash(dq),entry.connection,destination.connection,hash(destination.endpoint),'::1',hash(dm),DEADLINE];
 const forward=[forwardBody,Buffer.from(sign(json([DOMAIN,'forward',forwardBody]),entry.identity.secretKey)).toString('base64url'),dm];
 const forwarded=authenticateForward(forward,dq,entry,destination,roster);
 await verifyPrivateDestinationAddressV1(destination.endpoint,forwardBody[5] as string,'127.0.0.1');
 check(forwarded.connection===decodedD.connection,`${format}: signed forward matches exact destination connection, endpoint and fresh metadata`);
 const falseForward=structuredClone(forward);falseForward[0][4]=hash('wss://changed.example.test/');
 reject(()=>authenticateForward(falseForward,dq,entry,destination,roster),`${format}: stale/altered intermediate observation rejected`);
 const denyBody=[0,'deny',hash(eq),entry.connection,DEADLINE,1],denial=[...denyBody,Buffer.from(sign(json([DOMAIN,'deny',denyBody]),entry.identity.secretKey)).toString('base64url')];
 const denialBytes=(await roundtrip(eq,true)).wsBytes+(await roundtrip(denial,false)).wsBytes;
 const metadataFrames=[{name:'entry metadata query C-E',value:eq,mask:true},{name:'entry signed metadata E-C',value:em,mask:false},
  {name:'routed destination metadata C-E',value:route,mask:true},{name:'destination metadata query E-D',value:dq,mask:true},
  {name:'destination signed metadata D-E',value:dm,mask:false},{name:'entry-attested destination metadata E-C',value:forward,mask:false}];
 const measured=[];for(const f of metadataFrames)measured.push({name:f.name,masked:f.mask,...await roundtrip(f.value,f.mask)});
 const pb=[0,hash(dp.q),entry.connection,destination.connection,hash(destination.endpoint),'::1',hash(dp.proof),DEADLINE];
 const pf=[pb,Buffer.from(sign(json([DOMAIN,'forward-proof',pb]),entry.identity.secretKey)).toString('base64url'),dp.proof];
 const proofFrames=[{name:'entry challenge',value:ep.q,mask:true},{name:'entry proof',value:ep.proof,mask:false},
  {name:'routed destination challenge',value:[0,destination.endpoint,dp.q],mask:true},{name:'destination challenge',value:dp.q,mask:true},
  {name:'destination proof',value:dp.proof,mask:false},{name:'entry-attested destination proof',value:pf,mask:false}];
 const proof=[];for(const f of proofFrames)proof.push({name:f.name,masked:f.mask,...await roundtrip(f.value,f.mask)});
 const metadataWs=measured.reduce((n,f)=>n+f.wsBytes,0),proofWs=proof.reduce((n,f)=>n+f.wsBytes,0);
 check(proofWs+85+12===2135,`${format}: complete new cold-key proof preserves measured six-frame2135-byte cost`);
 rows.push({format:format===0?'full':'lossless-compact',entryDeniedQueryAndSignedDenialWsBytes:denialBytes,metadataFrames:measured,metadataWsBytes:metadataWs,proofFrames:proof,proofWithGrantCarrierAndHeaderBytes:proofWs+85+12,
  coldCombinedWsAndCarrierBytes:metadataWs+proofWs+85+12,extraProofRounds:2,metadataRounds:2,totalLogicalRoundsBeforeApplication:4,
  originalTwoTransientWssConnections:2,extraDiscoveryTcpConnections:0,perColdRpcDiscoveryGates:{entry:5,destination:3},perWarmConfirmationRpcDiscoveryGates:{entry:3,destination:2}});
 // Freshly signed outer packet cannot bless altered inner signatures or dropped fields.
 const bad=structuredClone(em);if(format===0)bad[7].storage.availableBytes--;else bad[7][8]--;
 reject(()=>authenticate(bad,eq,entry,roster),`${format}: altered signed storage fails`);
 reject(()=>authenticate(em,query(entry,format),entry,roster),`${format}: old metadata cannot satisfy a new nonce`);
 reject(()=>authenticate(em,eq,entry,roster,0,NOW,false),`${format}: withdrawn local permission cannot reuse fresh metadata`);
 reject(()=>authenticate(em,eq,entry,new Map()),`${format}: unknown permission/fingerprint retains ordinary fallback`);
 reject(()=>authenticate(em,eq,entry,roster,entry.descriptor.sequence+1),`${format}: known newer descriptor rejects rollback`);
 reject(()=>authenticate(em,eq,entry,roster,0,DEADLINE),`${format}: original expiry boundary rejects late metadata`);
 const limitedRole={...entry.descriptor,capabilities:{...entry.descriptor.capabilities,forwardsQueries:false}};
 const restricted={...entry,descriptor:createRelayDescriptorV1(limitedRole,entry.identity)};const rolePacket=metadata(restricted,eq,format);
 reject(()=>authenticate(rolePacket,eq,entry,roster,0,NOW,true,['forwardsQueries']),`${format}: authentic changed public role still cannot satisfy required local role`);
 const wrongFormat=structuredClone(em);wrongFormat[1]=7;reject(()=>authenticate(wrongFormat,eq,entry,roster),`${format}: unsupported codec cannot downgrade silently`);
}
const knownQuery=query(entry,1),knownPacket=metadata(entry,knownQuery,1),known=authenticate(knownPacket,knownQuery,entry,roster);
const originalConnection=entry.connection;entry.connection=nonce();let otherConnectionRejected=false;try{await proveAdvertisedKey(entry,known);}catch{otherConnectionRejected=true;}entry.connection=originalConnection;
check(otherConnectionRejected,'metadata from another actual transient connection cannot satisfy the key challenge');
let wrongAddress=false;try{await verifyPrivateDestinationAddressV1(destination.endpoint,'127.0.0.1','127.0.0.1');}catch{wrongAddress=true;}check(wrongAddress,'signed address observation still requires independent destination DNS/domain check');
const compact=encodeDescriptor(entry.descriptor,entry.endpoint);reject(()=>decodeDescriptor(compact.slice(0,-1),entry.endpoint),'lost field/signature cannot reconstruct');
const unknown=structuredClone(compact);unknown[0]=1;reject(()=>decodeDescriptor(unknown,entry.endpoint),'unknown future descriptor codec retains full fallback');
const bits=structuredClone(compact);bits[5]=63;reject(()=>decodeDescriptor(bits,entry.endpoint),'unknown role bits rejected rather than discarded');
const wrongKey=structuredClone(destination.material.attestation);reject(()=>encodeKey(wrongKey,entry.descriptor),'different valid relay key cannot be normalized into expected identity');
const cached=destination.material;destination.material=await generateRelayTransportKeyV1(destination.identity,NOW);
let absent=false;try{await proveAdvertisedKey(destination,{descriptor:destination.descriptor,key:cached.attestation,connection:destination.connection});}catch{absent=true;}
check(absent,'still-time-active old metadata without its advertised private key cannot pass possession');
check(isRelayTransportKeyActiveV1(cached.attestation,NOW),'rotation negative retains a valid historical attestation');destination.material=cached;
// Field-lossless held-out variant: second endpoint, extra scope/group and different flags.
const heldout=await relay(1,'wss://[::1]:19004/',['wss://[::1]:19005/'],['public','tools']);
assert.deepEqual(decodeDescriptor(encodeDescriptor(heldout.descriptor,heldout.endpoint),heldout.endpoint),heldout.descriptor);check(true,'held-out multiple endpoints/groups preserve complete signed scope');
const unsupported={...entry.descriptor,version:2};reject(()=>encodeDescriptor(unsupported as any,entry.endpoint),'unknown signed descriptor version requires ordinary fallback');
const longEndpoints=Array.from({length:8},(_,i)=>{const prefix=`wss://relay${i}.example.test/`;return prefix+'x'.repeat(2048-prefix.length);});
const rich=await relay(1,longEndpoints[0],longEndpoints.slice(1),Array.from({length:64},(_,i)=>'g'+String(i).padStart(2,'0')+'x'.repeat(61)));
assert.deepEqual(decodeDescriptor(encodeDescriptor(rich.descriptor,rich.endpoint),rich.endpoint),rich.descriptor);
check(true,'held-out maximum endpoint/group counts remain lossless; no fixed small-metadata assumption');
const richSizes=[0,1].map(format=>{const q=query(rich,format),packet=metadata(rich,q,format);return{format:format?'lossless-compact':'full',singleSignedMetadataWsBytes:frame(packet,false).wsBytes,allFieldsFitExistingFrameCap:frame(packet,false).dataBytes<=MAX_PRIVATE_DISCOVERY_FRAME_BYTES};});
const source='docs/handover/2026-12-05/dec026-route-confirmation-offline/result.json',prior=JSON.parse(readFileSync(source,'utf8'));
const sensitivity=rows.map(row=>({format:row.format,chargedInitialPairCases:[240,660,720].map(pairs=>({pairs,
 oldColdStreamSpliceBytes:pairs*21948,newMetadataWsBytes:pairs*row.metadataWsBytes,
 reclaimedBeforeNewMetadataTlsIp:pairs*(21948-row.metadataWsBytes),
 reclaimedWithSixRecord132BMetadataSensitivity:pairs*(21948-row.metadataWsBytes-132)})),
 nominalOldConditionalMarginAfter240ColdPairs:29323664,nominalWithInband240BeforeMetadataTlsIp:29323664+240*(21948-row.metadataWsBytes),
 parentSuppliedC11:{rpcs:16324,stableScopes:48,initialPairs:720,originalRemainingBytesAfter2135Plus836AndColdAndReserve:3114560,
 newRemainingBeforeAdditionalMetadataTlsIp:3114560+720*(21948-row.metadataWsBytes),
 newRemainingWith132BPerMetadataSensitivity:3114560+720*(21948-row.metadataWsBytes-132),
 perRefreshEpisodeIfSocketsRemainAuthorizedWs:row.metadataWsBytes+2135,
 extraInitialMetadataGateCharges:{entry:1440,destination:720},
 alwaysMetadataBeforeEveryRpcMargin:3114560+720*21948-16324*row.metadataWsBytes,
 extraScheduledTimeOrAgeMetadataEpisodesWithZeroNewTransport:Math.floor((3114560+720*(21948-row.metadataWsBytes))/row.metadataWsBytes),
 extraUnexpectedRefreshAndFullRechallengeEpisodesWithZeroNewTransport:Math.floor((3114560+720*(21948-row.metadataWsBytes))/(row.metadataWsBytes+2135)),
 extraUntrustedFallbackSplicePerFailureBeforeTransport:row.metadataWsBytes+21948+10254+2135}}));
const require=createRequire(import.meta.url),wp=require.resolve('ws/package.json');
console.log(JSON.stringify({kind:'offline-paid-cold-metadata-before-key-challenge',base:'0185e9a',implementedProtocol:false,networkSockets:0,tests,rows,heldOutRichDescriptorSizes:richSizes,sensitivity,
 completeFieldLists:{descriptor:['version','kind','relayId','relayKey','sequence','allEndpoints','reachability','all5Capabilities','allSupportedGroups','capacityBytes','availableBytes','issuedAt','expiresAt','signature'],
 key:['version','kind','relayId','keyId','all65PublicKeyBytes','issuedAt','expiresAt','signature'],reconstruction:'Ed25519 relayId and HPKE keyId recomputed losslessly; exact selected endpoint reference0 is reconstructed only from paid authenticated query context. No field/signature truncation.'},
 fallback:'Any unapproved identity/endpoint/role/permission, invalid/unknown codec, bad signature/nonce, missing private key, cancellation or expired deadline refuses. Ordinary original discovery/fresh authorized rebind remains separately paid; no arbitrary cross-consent reuse.',
 versionEvents:{descriptorTime:'Default1h; getOwnRelayDescriptor refreshes when <=60s remains, lazily on observation.',
 storage:'Advertised availability is computed from legacy replicaStorageLedger/operationLog, not directly the separate client-held LeasedIndexStore/generation mailbox. Do not equate every client-held write with a descriptor bucket event. Rounded64KiB availability bucket; ordinary changed bucket may update after60s, positive-to-zero immediately. A lookup/metadata observation can trigger publication; not one unconditional update/minute.',
 transportKey:'15min attestation; getter may rotate at <35s remaining and retains old material until actual expiry. Rotation/current-advertised change and hard invalidity differ.',
 counting:'Count only versions touched after an actual prior cache observation and before a subsequent authorized use; no inference all pairs lived across a refresh or full4h31m. Keep K_time, K_storage, K_key and age/rebind/permission epochs separate.'},
 limits:['Offline new metadata handler/retained transient WSS phase only; no live procedure or private session exists.',
 'Both ordinary operation WSS setups remain paid. Only the three additional cold discovery TCP/TLS sockets are removed in the authorized same-connection hypothetical; every metadata/proof frame and original gate remains.',
 'The complete original operation still has ten seconds shared across metadata, proof, policy/admission and application. Cold metadata adds two logical rounds to the six-frame warm proof, not faster/safer behavior.',
 'Current-key possession is measured after decoding freshly signed full/compact metadata. It does not create a global revocation oracle, prevent all post-proof changes, or prove a malicious entry actual remote address.',
 'Strict pinned-roster mode cannot eliminate first-use discovery where no existing authorized identity/endpoint binding exists. A URL-only first-use rule would need explicit baseline-equivalent authority/privacy review; not assumed.',
 'The parent-supplied C11 arithmetic is a frozen sensitivity, not measured policy/CPU/packet data. Reclaimed bytes cannot pay free network/time/failed-contact work or alter scopes/gates.',
 'All full/compact fields remain public metadata; format/cold-vs-warm timing/nonce traffic and earlier target disclosure still change observer view. No static owner/roster/client tag is added, but K6 equivalence is unproven.',
 'Malformed/denied/changed cases keep their paid frames and any new fallback sockets. No previously accepted deposit or exact reservation is withdrawn or retargeted.'],
 framer:{version:JSON.parse(readFileSync(wp,'utf8')).version,senderSha256:createHash('sha256').update(readFileSync(join(dirname(wp),'lib/sender.js'))).digest('hex')},
 sourceSha256:Object.fromEntries([source,'scripts/dec026-cold-route-metadata.ts','packages/core/src/relay-discovery.ts','packages/core/src/private-envelope.ts','packages/node/src/private-destination-dns.ts','packages/relay/src/server.ts','package-lock.json'].map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')]))},null,2));

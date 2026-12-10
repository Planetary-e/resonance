/** Matched paid prelookup, five-target write barrier, exact readback and publication-watch installation. */
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getCACertificates,setDefaultCACertificates} from 'node:tls';
import {createAdmissionRequestBindingV2,createLeasedIndexV1,createLeasedIndexSearchRequestV1,createOfflineDiscoveryRequestV1,verifyOfflineDiscoveryRequestV1,createLeasedIndexLookupRequestV1,createLeasedIndexOperationFrameV1,createLeasedIndexGenerationIdV1,
  createOriginalCommitmentV1,generateOriginalCommitmentKeyV1,generateLeasedIndexKeyMaterialV1,generateSigningKeyPair,publicKeyToDid,
  serializeLeasedIndexOperationV1,parseClientHeldFrameV1,LEASED_INDEX_OPERATION_FRAME_TYPE,createMessage,parseMessage,verifyMessage,serializeMessage,MessageTypes} from '../packages/core/src/index.js';
import {fixedFingerprint,fixtureText,INTEGRATED_FIXTURE_DERIVATION,INTEGRATED_FIXTURE_EPOCH} from '../packages/eval/src/client-held-integrated-fixtures.js';
import {ActiveFixtureState,validateSearchResults} from '../packages/eval/src/client-held-search-validation.js';
import {LeasedIndexStore} from '../packages/relay/src/leased-index-store.js';
import {createRelayClient} from '../packages/node/src/relay-client.js';
import {createHandoffAdmission} from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import {openFixtureRpcProxy} from './dec026-feed-rpc-proxy.js';
import {installGapPriceCarrier} from './dec026-gap-price-carrier.js';
import {loadRoutedWatchModules,type RouteChallenge} from './dec026-routed-watch-modules.js';
import {makePublicationWatch,publicationWatchService,checkPublicationWatchReply} from './dec026-publication-watch.js';
import {issueFixtureWakeCoupon} from './dec026-fixture-wake-coupon.js';

const mode=process.argv[2];assert(mode==='separate'||mode==='bundled'||mode==='queries');
const hash=(raw:string|Buffer)=>createHash('sha256').update(raw).digest('hex');
const fronts=[0,1,2,3,4],root=mkdtempSync(join(tmpdir(),'res-pub-bundle-')),tlsRoot='packages/relay/src/__tests__/fixtures/tls/';
const routes=await loadRoutedWatchModules(true),trusted=getCACertificates('default');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');setDefaultCACertificates([...trusted,readFileSync(tlsRoot+'test-ca.crt','utf8')]);
const write=process.stdout.write;process.stdout.write=(()=>true) as typeof write;
const carrier=installGapPriceCarrier(),proxies:Awaited<ReturnType<typeof openFixtureRpcProxy>>[]=[],relays:ReturnType<typeof routes.createRelayServer>[]=[];
const coupons:Awaited<ReturnType<typeof issueFixtureWakeCoupon>>[]=[],services:ReturnType<typeof publicationWatchService>[]=[];
const funding:Awaited<ReturnType<typeof createHandoffAdmission>>[]=[];
const keys=generateLeasedIndexKeyMaterialV1(),owner={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)},now=Date.now();
const queryMode=mode==='queries';
const fingerprint=queryMode?fixedFingerprint(fixtureText(1)):randomBytes(64);
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:queryMode?INTEGRATED_FIXTURE_DERIVATION:'routed-full-publication',
  fingerprintEpoch:queryMode?INTEGRATED_FIXTURE_EPOCH:'test',fingerprint,originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),
  createdAt:now,expiresAt:now+7*86400000},keys);
const exact=serializeLeasedIndexOperationV1(index),generation=createLeasedIndexGenerationIdV1(index),magic=Buffer.from('PWW1'),standalone=Buffer.from('{"kind":"publication-watch",');
const typed='fixture-publication-write-and-active-watch';
function pack(frame:string,watch:Buffer){
  const original=Buffer.from(frame),head=Buffer.alloc(8);magic.copy(head);head.writeUInt32BE(original.length,4);return Buffer.concat([head,original,watch]);
}
function unpack(raw:Buffer){
  assert(raw.length<=24*1024&&raw.length>8&&raw.subarray(0,4).equals(magic));const n=raw.readUInt32BE(4);
  assert(n>0&&n<=16*1024&&8+n<raw.length);const original=raw.subarray(8,8+n),watch=raw.subarray(8+n);
  const frame=original.toString('utf8');assert(original.equals(Buffer.from(frame)));
  const parsed=parseClientHeldFrameV1(frame);assert(parsed.type===LEASED_INDEX_OPERATION_FRAME_TYPE&&parsed.admission);
  return {frame,operation:parsed.operationBytes,watch};
}
function writeAck(raw:string,front:string){
  const m=parseMessage(raw);assert(verifyMessage(m)&&m.from===front&&m.type===MessageTypes.ACK);
  assert.deepEqual(m.payload,{ref:index.publicationId,status:'ok',message:'accepted'});
}
const context=(ctx:RouteChallenge)=>({privateId:ctx.privateRequestId,responseKey:ctx.responseKey,transportExpiresAt:ctx.transportExpiresAt,front:ctx.relayId});
const scopes=()=>fronts.map(i=>({index,front:relays[3+i].getRelayDescriptor()!.relayId,endpoint:proxies[5+i].endpoint}));
const passed:string[]=[],phases:string[]=[],exceptions:string[]=[],rows:{phase:string;front:number;ok:boolean;ms:number;error?:string}[]=[];
const times:Record<string,number>={};let start=0,wall=0,error:string|null=null,deadline:AbortSignal,complete=false;
const valid=()=>{deadline.throwIfAborted();assert(performance.now()<start+10000&&Date.now()<Math.min(wall+10000,index.expiresAt));};
const config=(i:number)=>({relayUrl:proxies[i+5].endpoint,privateEntryUrls:[proxies[i].endpoint],fallbackUrls:[]});
async function stock<T>(i:number,op:(c:ReturnType<typeof createRelayClient>)=>Promise<T>){
  valid();const c=createRelayClient({...config(i),admissionCapabilityProvider:queryMode?funding[i].senderProvider:funding[i].receiverProvider});
  const stop=()=>c.disconnect();deadline.addEventListener('abort',stop,{once:true});try{const v=await op(c);valid();return v;}finally{deadline.removeEventListener('abort',stop);c.disconnect();}
}
async function group(name:string,op:(i:number)=>Promise<void>){
  phases.push(name);for(const proxy of proxies)proxy.phase(name);carrier.phase(name);
  const results=await Promise.allSettled(fronts.map(async i=>{
    const t=performance.now();try{valid();await op(i);valid();rows.push({phase:name,front:i,ok:true,ms:performance.now()-t});}
    catch(e){rows.push({phase:name,front:i,ok:false,ms:performance.now()-t,error:e instanceof Error?e.message:'failed'});throw e;}
  }));
  for(const row of results)if(row.status==='rejected')throw row.reason;
  passed.push(name);times[name]=performance.now()-start;
}
try{
  // Five individually metered entry URLs route into three entry identities. Each advertised endpoint is genuine.
  for(let n=0;n<10;n++)proxies.push(await openFixtureRpcProxy(n<5?'127.0.0.1':'::1'));
  for(let n=0;n<8;n++){
    const isEntry=n<3,i=n-3,endpoints=isEntry?fronts.filter(f=>f%3===n).map(f=>proxies[f].endpoint):[proxies[i+5].endpoint];
    const persistDir=join(root,'relay-'+n),directory=join(persistDir,'client-held');
    if(!isEntry){
      if(queryMode){const seed=new LeasedIndexStore();assert.equal(seed.apply(exact,Date.now()).status,'accepted');seed.save(directory);}
      else coupons[i]=await issueFixtureWakeCoupon();
      funding[i]=await createHandoffAdmission(join(root,'wallet-'+i),endpoints[0],3);
    }
    const relay=routes.createRelayServer({host:isEntry?'127.0.0.1':'::1',port:0,persistDir,identityPassphrase:'routed publication watch',
      tls:{cert:readFileSync(tlsRoot+'localhost.crt'),key:readFileSync(tlsRoot+'localhost.key')},
      admissionVerifier:isEntry?undefined:funding[i].destinationVerifier,
      relayDiscovery:{endpoints,reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}},
      fixtureRoute:isEntry||queryMode?undefined:({identity,leased})=>{
        const current=(publication:string)=>{
          const mem=leased.currentByPublication(publication);if(!mem)return;
          const original=new LeasedIndexStore();original.load(directory);
          return original.getActiveExactBytes(publication,createLeasedIndexGenerationIdV1(mem),Date.now())===serializeLeasedIndexOperationV1(mem)?mem:undefined;
        };
        const service=publicationWatchService({path:join(persistDir,'watch','registry'),encryptionKey:randomBytes(32),
          endpoint:endpoints[0],identity,current,now:Date.now,verifyCoupon:coupons[i].verify,initialize:true});services[i]=service;
        return {accepts:raw=>raw.subarray(0,4).equals(magic)||raw.subarray(0,standalone.length).equals(standalone),handle:async(raw,ctx)=>{
          const live=()=>!ctx.signal.aborted&&Date.now()<Math.min(ctx.transportExpiresAt,wall+10000,index.expiresAt),watchCtx={requestId:ctx.privateRequestId,valid:live};
          try{
            if(!raw.subarray(0,4).equals(magic))return await service.install(raw,watchCtx);
            const {frame,operation,watch}=unpack(raw);assert(ctx.commitPublication&&operation===exact&&live());
            const original=await ctx.commitPublication(frame);writeAck(original,identity.did);
            assert(live()&&current(index.publicationId)?.signature===index.signature);
            const active=await service.install(watch,watchCtx);assert(live()&&current(index.publicationId)?.signature===index.signature);
            return serializeMessage(createMessage(typed,{...context(ctx),endpoint:endpoints[0],operationHash:hash(frame),watchHash:hash(watch),original,active},identity));
          }catch(e){exceptions.push(e instanceof Error?e.message:'destination failed');throw e;}
        }};
      }});
    relays.push(relay);await relay.start();for(const id of isEntry?fronts.filter(f=>f%3===n):[i+5])proxies[id].forward(relay.getListeningPort()!);
  }
  for(const entry of relays.slice(0,3))for(const front of relays.slice(3))assert.equal(entry.observeRelayDescriptor(front.getRelayDescriptor()!),'accepted');
  const scope=scopes();start=performance.now();wall=Date.now();deadline=AbortSignal.timeout(10000);
  if(queryMode){
    const original=createOfflineDiscoveryRequestV1({requestNonce:randomBytes(16),createdAt:wall,expiresAt:index.expiresAt,payload:'query quote',replyCapability:'bounded'},index,generateSigningKeyPair());
    assert(verifyOfflineDiscoveryRequestV1(original));const state=new ActiveFixtureState([index]);
    for(const matched of [true,false]){
      const request=createLeasedIndexSearchRequestV1({groupId:index.groupId,itemType:'need',fingerprintEpoch:index.fingerprint.epoch,
        fingerprint:matched?fingerprint:Uint8Array.from(fingerprint,b=>b^255),limit:10,createdAt:Date.now(),expiresAt:wall+10000},generateSigningKeyPair());
      await group(matched?'search-live-match':'search-live-miss',async i=>{
        const results=await stock(i,c=>c.searchLeasedIndexes(request));
        validateSearchResults({request,results,state,...(matched?{expectedPublicationId:index.publicationId,expectedGenerationId:generation}:{})});
        assert.deepEqual(results,matched?[exact]:[]);
      });
    }
    const target=createLeasedIndexLookupRequestV1({publicationId:original.publicationId,createdAt:Date.now(),expiresAt:Math.min(original.expiresAt,wall+10000)},generateSigningKeyPair());
    await group('requester-offline-target',async i=>{
      const raw=await stock(i,c=>c.lookupLeasedIndex(target));assert.equal(raw,exact);
      assert(original.clientLeaseId===index.clientLeaseId&&original.generationId===generation&&Date.now()<index.expiresAt);
    });
    for(const f of funding)assert.deepEqual(f.stats(),{'search:accepted':3});
  }else{
  const watch=fronts.map(i=>makePublicationWatch(scope[i],owner,coupons[i].coupon));
  async function lookup(name:string,expected:string|null){
    const req=createLeasedIndexLookupRequestV1({publicationId:index.publicationId,createdAt:Date.now(),expiresAt:wall+10000},generateSigningKeyPair());
    await group(name,async i=>assert.equal(await stock(i,c=>c.lookupLeasedIndex(req)),expected));
  }
  await lookup('initial-absence',null);
  if(mode==='separate')await group('stock-write',async i=>{
    const ack=await stock(i,c=>c.submitLeasedIndexOperation(exact));assert.deepEqual(ack,{ref:index.publicationId,status:'ok',message:'accepted'});
  });
  else await group('write-and-watch',async i=>{
    const provider=funding[i].receiverProvider,binding={relayUrl:scope[i].endpoint,action:'publication-write' as const,requestBinding:createAdmissionRequestBindingV2('publication-write',index)};
    const guard=()=>{valid();provider.assertCurrent?.(binding);};guard();const token=provider(binding);assert(token);
    const frame=JSON.stringify(createLeasedIndexOperationFrameV1(exact,token)),wire=pack(frame,watch[i].wire);
    await routes.send(config(i),wire,(reply,ctx)=>{
      guard();assert(verifyMessage(reply)&&reply.type===typed&&reply.from===scope[i].front&&ctx.relayId===scope[i].front);
      const p=reply.payload as {original:string;active:string};assert.deepEqual(p,{...context(ctx),endpoint:scope[i].endpoint,operationHash:hash(frame),watchHash:hash(watch[i].wire),original:p.original,active:p.active});
      writeAck(p.original,scope[i].front);checkPublicationWatchReply(p.active,scope[i],watch[i].grant,ctx.privateRequestId);
    },guard,deadline);
  });
  await lookup('post-write-exact-readback',exact);
  if(mode==='separate')await group('separate-watch',async i=>{
    await routes.send(config(i),watch[i].wire,(reply,ctx)=>{valid();assert.equal(ctx.relayId,scope[i].front);
      checkPublicationWatchReply(serializeMessage(reply),scope[i],watch[i].grant,ctx.privateRequestId);},valid,deadline);
  });
  for(const i of fronts){
    assert.equal(services[i].stats(coupons[i].coupon).grants,1);
    assert.deepEqual(funding[i].stats(),{'search:accepted':2,'publication-write:accepted':1});
    const original=new LeasedIndexStore();original.load(join(root,'relay-'+(i+3),'client-held'));assert.equal(original.getActiveExactBytes(index.publicationId,generation),exact);
  }
  }
  valid();times.durableComplete=performance.now()-start;complete=true;
}catch(e){error=e instanceof Error?e.message:'fixture failed';}
finally{
  const streams=(await Promise.all(proxies.map(async(p,id)=>(await p.audit(false)).map(s=>({front:id%5,leg:id<5?'entry':'destination',...s}))))).flat();
  const prices=phases.flatMap(phase=>fronts.map(front=>{
    const data=streams.filter(row=>row.phase===phase&&row.front===front);
    const leg=(name:string)=>data.filter(row=>row.leg===name).reduce((n,s)=>n+s.up+s.down,0);
    return {phase,front,clientEntryBytes:leg('entry'),entryFrontBytes:leg('destination'),encryptedTcpBytes:leg('entry')+leg('destination'),connections:data.length,
      independentClosed:data.length>0&&data.every(s=>s.independentlyClosed),strictCloseFailures:data.filter(s=>!s.naturalClosePass).length};
  }));
  const files=['packages/node/src/client-held-runtime.ts','packages/eval/src/client-held-integrated-fixtures.ts','packages/eval/src/client-held-search-validation.ts','scripts/dec026-publication-write-watch-control.ts','scripts/dec026-publication-watch.ts','scripts/dec026-fixture-wake-coupon.ts','scripts/dec026-routed-watch-modules.ts','scripts/dec026-gap-price-carrier.ts'];
  const result={mode,qualified:false,complete,error,exceptions,sourceOfferMonotonicMs:start,originalWindowMs:10000,times,passed,rows,prices,
    funding:funding.map(f=>f.stats()),wallets:funding.map(f=>f.inventory()),grants:services.map((s,i)=>s.stats(coupons[i].coupon)),source:Object.fromEntries(files.map(f=>[f,hash(readFileSync(f))])),provenance:routes.provenance,restored:carrier.counts(),streams};
  write.call(process.stdout,JSON.stringify(result,null,2)+'\n');
  for(const relay of relays.reverse())await relay.stop({graceful:false});for(const proxy of proxies)await proxy.close();for(const f of funding)await f.close();
  carrier.close();setDefaultCACertificates(trusted);process.stdout.write=write;rmSync(root,{recursive:true,force:true});if(!complete)process.exitCode=1;
}

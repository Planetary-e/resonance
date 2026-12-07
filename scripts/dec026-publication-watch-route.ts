/** Fresh five-front installation prices on the stock protected route with a fixture-only grant action. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync,readFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCACertificates,setDefaultCACertificates } from 'node:tls';
import { createLeasedIndexV1,createOriginalCommitmentV1,generateOriginalCommitmentKeyV1,generateLeasedIndexKeyMaterialV1,
  publicKeyToDid,serializeLeasedIndexOperationV1,serializeMessage } from '../packages/core/src/index.js';
import { LeasedIndexStore } from '../packages/relay/src/leased-index-store.js';
import { openFixtureRpcProxy } from './dec026-feed-rpc-proxy.js';
import { installGapPriceCarrier } from './dec026-gap-price-carrier.js';
import { loadRoutedWatchModules } from './dec026-routed-watch-modules.js';
import { makePublicationWatch,publicationWatchService,checkPublicationWatchReply } from './dec026-publication-watch.js';
import { issueFixtureWakeCoupon } from './dec026-fixture-wake-coupon.js';

const root=mkdtempSync(join(tmpdir(),'watch-publish-price-')), tlsRoot='packages/relay/src/__tests__/fixtures/tls/';
const routes=await loadRoutedWatchModules(), trusted=getCACertificates('default');
setDefaultCACertificates([...trusted,readFileSync(tlsRoot+'test-ca.crt','utf8')]);
const write=process.stdout.write;process.stdout.write=(()=>true) as typeof write;
const carrier=installGapPriceCarrier(),proxies:Awaited<ReturnType<typeof openFixtureRpcProxy>>[]=[],relays=[];
const coupons:Awaited<ReturnType<typeof issueFixtureWakeCoupon>>[]=[], services:ReturnType<typeof publicationWatchService>[]=[];
const rows:{front:number;phase:string;elapsedMs:number;success:boolean;error?:string;grantWrites:number}[]=[];
const keys=generateLeasedIndexKeyMaterialV1(),owner={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)}, start=Date.now();
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',
  derivationId:'routed-publication-watch',fingerprintEpoch:'test',fingerprint:randomBytes(64),
  originalCommitment:createOriginalCommitmentV1(randomBytes(32),generateOriginalCommitmentKeyV1()),
  createdAt:start-1000,expiresAt:start+7200000},keys);
const sameScope = Buffer.from('{"kind":"publication-watch",');
try {
  for(let i=0;i<6;i++) {
    const host=i===0?'127.0.0.1':'::1',proxy=await openFixtureRpcProxy(host);proxies.push(proxy);
    const persistDir=join(root,'relay-'+i);
    if(i>0) {
      const leases=new LeasedIndexStore();assert.equal(leases.apply(serializeLeasedIndexOperationV1(index),Date.now()).status,'accepted');
      leases.save(join(persistDir,'client-held'));coupons[i]=await issueFixtureWakeCoupon();
    }
    const relay=routes.createRelayServer({host,port:0,persistDir,identityPassphrase:'routed publication watch',
      tls:{cert:readFileSync(tlsRoot+'localhost.crt'),key:readFileSync(tlsRoot+'localhost.key')},
      relayDiscovery:{endpoints:[proxy.endpoint],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}},
      ...(i===0?{}:{fixtureRoute:({identity,leased})=>{
        const service=publicationWatchService({path:join(persistDir,'watch','registry'),encryptionKey:randomBytes(32),
          endpoint:proxy.endpoint,identity,current:(publicationId:string)=>leased.currentByPublication(publicationId),
          now:Date.now,verifyCoupon:coupons[i].verify,initialize:true});
        services[i]=service;
        return {accepts:bytes=>bytes.subarray(0,sameScope.length).equals(sameScope),
          handle:(bytes,ctx)=>service.install(bytes,{requestId:ctx.privateRequestId,
            valid:()=>!ctx.signal.aborted && Date.now()<ctx.transportExpiresAt})};
      }})});
    relays.push(relay);await relay.start();proxy.forward(relay.getListeningPort()!);
  }
  for(const dest of relays.slice(1))assert.equal(relays[0].observeRelayDescriptor(dest.getRelayDescriptor()!),'accepted');
  for(let i=1;i<=5;i++) {
    const scope={index,front:relays[i].getRelayDescriptor()!.relayId,endpoint:proxies[i].endpoint};
    const watch=makePublicationWatch(scope,owner,coupons[i].coupon);
    const phase='install-'+i;
    for(const p of proxies)p.phase(phase);carrier.phase(phase);
    const began=performance.now(),signal=AbortSignal.timeout(10000);
    const valid=()=>assert(!signal.aborted && performance.now()<began+10000 && Date.now()<index.expiresAt);
    let error:string|undefined;
    try {
      await routes.send({relayUrl:scope.endpoint,privateEntryUrls:[proxies[0].endpoint],fallbackUrls:[]},watch.wire,
        (reply,ctx)=>{valid();assert.equal(ctx.relayId,scope.front);checkPublicationWatchReply(serializeMessage(reply),scope,watch.grant,ctx.privateRequestId);},valid,signal);
    } catch(e) {error=e instanceof Error?e.message:'failed';}
    const grantWrites=services[i].stats(coupons[i].coupon).grants;
    rows.push({front:i,phase,elapsedMs:performance.now()-began,success:error===undefined && grantWrites===1,error,grantWrites});
  }
  const streams=(await Promise.all(proxies.map(async(p,role)=>(await p.audit(false)).map(row=>({role,...row}))))).flat();
  const phases=rows.map(row=>{
    const stream=streams.filter(s=>s.phase===row.phase);
    assert(stream.every(s=>s.independentlyClosed));
    const per=(role:number)=>stream.filter(s=>s.role===role).reduce((n,s)=>n+s.up+s.down,0);
    assert(stream.every(s=>s.role===0||s.role===row.front));
    return {...row,connections:stream.length,clientEntryBytes:per(0),entryFrontBytes:per(row.front),
      totalTcpBytes:per(0)+per(row.front),strictCloseFailures:stream.filter(s=>!s.naturalClosePass).length};
  });
  const result={qualified:false,complete:phases.every(p=>p.success),carrier:'RSC1',restored:carrier.counts(),phases,streams,
    source:routes.provenance,limits:['Five sequential fresh cold calls at independent configured origins, one entry and one preinstalled original lease. Both stream directions counted. No native packet bound.',
      'One exact signed origin verification and durable grant activation per funded call. The evaluation endpoint handles the new application message inside the original protected route. Existing product peers do not negotiate this action. Issuer transport and mixed scheduling remain unpriced.']};
  write.call(process.stdout,JSON.stringify(result,null,2)+'\n');if(!result.complete)process.exitCode=1;
} finally {
  for(const relay of relays.reverse())await relay.stop({graceful:false});
  for(const proxy of proxies)await proxy.close();
  carrier.close();setDefaultCACertificates(trusted);process.stdout.write=write;rmSync(root,{recursive:true,force:true});
}

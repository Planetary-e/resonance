/** Single-operation paid placement, signed partial live feed and genuine delayed recovery. */
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {copyFileSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {getCACertificates,setDefaultCACertificates} from 'node:tls';
import {createLeasedIndexV1,generateLeasedIndexKeyMaterialV1,createOriginalCommitmentV1,generateOriginalCommitmentKeyV1,generateSigningKeyPair,
  serializeLeasedIndexOperationV1,createLeasedIndexGenerationIdV1,createLeasedIndexLookupRequestV1,createOfflineFetchRequestV1,createOfflineAckFetchRequestV1,
  parseOfflineDiscoveryDepositV1,createMessage,serializeMessage,publicKeyToDid,OFFLINE_DEPOSIT_FRAME_TYPE,parseMessage,parseClientHeldResponsePayloadV1,
  createAdmissionRequestBindingV2,verifyOfflineDiscoveryReceiptForDepositV1,type Identity,type OfflineDiscoveryReplicaReceiptV1} from '../packages/core/src/index.js';
import {createRelayClient} from '../packages/node/src/relay-client.js';
import {OfflineRequestStore} from '../packages/node/src/offline-request-store.js';
import {createHandoffAdmission} from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import {LeasedIndexStore} from '../packages/relay/src/leased-index-store.js';
import type {MailboxGenerationStore} from '../packages/relay/src/mailbox-generation-store.js';
import {loadRoutedWatchModules} from './dec026-routed-watch-modules.js';
import {openFixtureRpcProxy} from './dec026-feed-rpc-proxy.js';
import {installGapPriceCarrier} from './dec026-gap-price-carrier.js';
import {openGeometryFeed} from './dec026-feed-geometry-wire.js';
import {openLiveCustody,type LiveCustody} from './dec026-two-origin-live-custody.js';
import {LocalSelectorIndex,selectorCodec} from './dec026-selector-format.js';
import {openPairedFeedCustody} from './dec026-selector-paired-feed.js';
import {FixtureTicketIndex,TICKET_LIMIT,wakeTicket} from './dec026-feed-tickets.js';
import {issueFixtureWakeCoupon} from './dec026-fixture-wake-coupon.js';
import {packDepositWatch,unpackDepositWatch,watchHash} from './dec026-deposit-watch-format.js';
import {createWatchAuthority} from './dec026-routed-watch-authority.js';
import {verifyWatchActivationReply} from './dec026-watch-activation-reply.js';
import {makePublicationWatch,publicationWatchService,checkPublicationWatchReply} from './dec026-publication-watch.js';

const mode=process.argv[2];assert(mode==='reachable'||mode==='singleton');const positive=mode==='reachable';
assert(process.argv.length===3||(process.argv.length===4&&['--public-reanchor','--selector-pair','--selector-pair-loss-old','--selector-pair-loss-visible'].includes(process.argv[3])));
const routeVariant=process.argv[3],controlledLoss=routeVariant==='--selector-pair-loss-old'||routeVariant==='--selector-pair-loss-visible';
const repairedVisibility=routeVariant==='--selector-pair-loss-visible';
const selectorPair=controlledLoss||routeVariant==='--selector-pair',publicReanchor=selectorPair||process.argv[3]==='--public-reanchor';
const fronts=[0,1,2,3,4],healthy=fronts.slice(0,4),root=mkdtempSync(join(tmpdir(),'res-outage-route-'));
const tlsFile=(name:string)=>readFileSync(join('packages/relay/src/__tests__/fixtures/tls',name));
const oldCAs=getCACertificates('default');assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
setDefaultCACertificates([...oldCAs,tlsFile('test-ca.crt').toString()]);const write=process.stdout.write;process.stdout.write=(()=>true) as typeof write;
const adapter=await loadRoutedWatchModules(),carrier=installGapPriceCarrier();
const proxies:Awaited<ReturnType<typeof openFixtureRpcProxy>>[]=[],relays:ReturnType<typeof adapter.createRelayServer>[]=[],identities:Identity[]=[];
const stores:Array<()=>MailboxGenerationStore>=[],authorities:ReturnType<typeof createWatchAuthority>[]=[],services:ReturnType<typeof publicationWatchService>[]=[];
const funding:Awaited<ReturnType<typeof createHandoffAdmission>>[]=[],watchCoupons:Awaited<ReturnType<typeof issueFixtureWakeCoupon>>[]=[],ownerCoupons:typeof watchCoupons=[];
const ledgerKeys=fronts.map(()=>randomBytes(32)),pubLedgerKeys=fronts.map(()=>randomBytes(32)),senderKeys=fronts.map(()=>randomBytes(32));
const ownerWatches:ReturnType<typeof makePublicationWatch>[]=[],indexes=[new FixtureTicketIndex<number>(),new FixtureTicketIndex<number>()];
const localSelectors=[new LocalSelectorIndex(20),new LocalSelectorIndex(20)],localScopes:string[][]=[[],[]],unresolvedSelectors=new Set<string>();
const selectorWork:{role:number;front:number;kind:string;count:number}[]=[];
let paired:ReturnType<typeof openPairedFeedCustody>|undefined;
function registerLocal(role:number,front:number,key:Buffer,grant:string){
  const scope=watchHash(grant);localScopes[role][front]=scope;
  for(let ordinal=1;ordinal<=TICKET_LIMIT;ordinal++)
    if(localSelectors[role].register(front,wakeTicket(key,ordinal),scope,ordinal,eligible)!=='registered')unresolvedSelectors.add(scope);
}
const keys=generateLeasedIndexKeyMaterialV1(),setup=Date.now(),ownerSigner={...keys.signingKeyPair,did:publicKeyToDid(keys.signingKeyPair.publicKey)};
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'outage-route',fingerprintEpoch:'test',fingerprint:randomBytes(64),
  originalCommitment:createOriginalCommitmentV1(randomBytes(8),generateOriginalCommitmentKeyV1()),createdAt:setup,expiresAt:setup+7*86400000},keys);
const exact=serializeLeasedIndexOperationV1(index),generation=createLeasedIndexGenerationIdV1(index);
const local=(name:string)=>({path:join(root,name),encryptionKey:randomBytes(32)});const ownerPath=local('owner'),requesterPath=local('requester');
let owner=OfflineRequestStore.open(ownerPath),requester=OfflineRequestStore.open(requesterPath);owner.retainGeneration(index,keys);
const queue:Array<{role:'owner'|'sender';scope:string;ordinal:number;token:Buffer;eligible:()=>boolean}[]>=fronts.map(()=>[]),available=fronts.map(()=>true);
let faultRound=0,faultWireDigest='';
const faultTrace:{event:string;entry:number;round:number;offerMs:number;digest?:string;present?:boolean}[]=[];
const ownerReads:{method:string;front:number;offerMs:number;count:number;digests:string[];originalDigest:string;exact:boolean}[]=[];
let recipientOutcomes:{front:number;status:string;reason?:string}[]=[];
const clientGap=Array.from({length:16},()=>new Set<number>()),presence:boolean[][]=[],feedHits:{role:number;front:number;ms:number}[]=[];
const verifiedSlots:Array<{round:number;present:readonly boolean[]}|undefined>=Array(16);
const receivedRounds=Array<number>(16).fill(0);
const times:Record<string,number>={},failureMessages:string[]=[],rpcRows:{phase:string;method:string;front:number;ok:boolean;startMs:number;endMs:number;failure?:string}[]=[];
let started=0,wall=0,endWall=0,until=0,signal:AbortSignal,phaseName='setup',cutTime=0;
let stopPromise:Promise<void>|undefined,custody:LiveCustody|undefined,feed:Awaited<ReturnType<typeof openGeometryFeed>>|undefined,timer:ReturnType<typeof setInterval>|undefined;
let ticks=0,deliveredRounds=0,requestExpires=0,stage='foreground',error:string|null=null,complete=false;
let diagnosis:Record<string,unknown>|null=null,recovery:Record<string,unknown>|null=null,availabilityCut:Record<string,unknown>|null=null,deadlineSnapshot:Record<string,unknown>|null=null;
const ms=()=>performance.now()-started;const eligible=()=>Date.now()<Math.min(index.expiresAt,requestExpires);
const valid=()=>{signal.throwIfAborted();assert(performance.now()<until&&Date.now()<endWall&&eligible(),'expired original work window or target');};
function phase(name:string){phaseName=name;carrier.phase(name);proxies.forEach(p=>p.phase(name));}
function beginWindow(w:number,at:number,duration:number){endWall=w+duration;until=at+duration;signal=AbortSignal.timeout(Math.max(1,Math.floor(until-performance.now())));}
const config=(front:number)=>({relayUrl:proxies[front+3].endpoint,privateEntryUrls:[proxies[front%3].endpoint],fallbackUrls:[]});
async function rpc<T>(method:string,front:number,op:()=>Promise<T>){
  const at=ms(),phase=phaseName;try{valid();const value=await op();valid();rpcRows.push({phase,method,front,ok:true,startMs:at,endMs:ms()});return value;}
  catch(e){rpcRows.push({phase,method,front,ok:false,startMs:at,endMs:ms(),failure:e instanceof Error?e.message:'failed'});throw e;}
}
async function stock<T>(method:string,i:number,requesterRole:boolean,op:(client:ReturnType<typeof createRelayClient>)=>Promise<T>){
  return rpc(method,i,async()=>{const tokenProvider=requesterRole?funding[i].senderProvider:funding[i].receiverProvider;
    const c=createRelayClient({...config(i),admissionCapabilityProvider:tokenProvider});const originalSignal=signal,abort=()=>c.disconnect();
    originalSignal.addEventListener('abort',abort,{once:true});try{return await op(c);}finally{originalSignal.removeEventListener('abort',abort);c.disconnect();}
  });
}
function cut(){
  assert(available[4]);available[4]=false;cutTime=performance.now();
  stopPromise=relays[7].stop({graceful:false});void stopPromise.catch(()=>{});
}
function captureStoreState(){
  return {inbox:owner.listInbox().length,pendingAcks:owner.pendingAcks().length,requesterState:requester.listOutbox()[0]?.state,
    placementReceipts:requester.listOutbox()[0]?.generations[0]?.receipts.length??0,requesterHasExactAck:!!requester.listOutbox()[0]?.generations[0]?.ackBytes,
    journals:stores.map(s=>s().syncEvents(0,32).events.map(e=>e.kind)),available:[...available],wallets:funding.map(f=>f.inventory())};
}
function reopen(){owner.close();requester.close();owner=OfflineRequestStore.open(ownerPath);requester=OfflineRequestStore.open(requesterPath);}
function emitOwner(i:number,raw:string){
  const watch=ownerWatches[i],read=()=>stores[i]().fetch(index.mailbox.id,Date.now());
  const s=services[i].signal(watch.coupon,watch.grant,raw,read);
  if(s)queue[i].push({role:'owner',scope:watchHash(JSON.stringify([watchHash(watch.grant),watchHash(raw)])),ordinal:s.ordinal,token:s.token,eligible:()=>available[i]&&eligible()&&services[i].recoverReserved(watch.coupon,watch.grant,read).tickets.some(t=>t.token.equals(s.token))});
}
function server(n:number,restoring:boolean){
  const front=n-3,proxy=proxies[n],directory=join(root,'relay-'+n);
  return adapter.createRelayServer({host:n<3?'127.0.0.1':'::1',port:0,persistDir:directory,identityPassphrase:'routed outage fixture',tls:{cert:tlsFile('localhost.crt'),key:tlsFile('localhost.key')},
    admissionVerifier:front>=0?funding[front].destinationVerifier:undefined,
    acceptNewWork:()=>positive||front<0||front===4,
    relayDiscovery:{endpoints:[proxy.endpoint],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}},
    fixtureRoute:front<0?undefined:({identity,openMailbox,leased,refreshCommittedReadView})=>{
      if(restoring)assert.equal(identities[front].did,identity.did);identities[front]=identity;stores[front]=openMailbox;
      const current=()=>leased.currentByPublication(index.publicationId)?.signature===index.signature&&Date.now()<index.expiresAt;
      services[front]=publicationWatchService({path:join(directory,'owner-watch','registry'),encryptionKey:pubLedgerKeys[front],identity,endpoint:proxy.endpoint,
        current:pub=>leased.currentByPublication(pub),now:Date.now,verifyCoupon:ownerCoupons[front].verify,initialize:!restoring});
      authorities[front]=createWatchAuthority({directory,endpoint:proxy.endpoint,identity,ledgerKey:ledgerKeys[front],mode:restoring?'open-existing':'create-new',openMailbox,
        current:d=>current()&&d.generationId===generation,verifyDeposit:async(cap,d,t)=>(await funding[front].destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',
          requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',d),now:t})).status,verifyCoupon:watchCoupons[front].verify});
      return {accepts:raw=>raw.subarray(0,4).toString()==='DWR1',handle:async(raw,ctx)=>{
        let confirmed:Promise<void>|undefined;
        try{const response=await authorities[front].handle(raw,{...ctx,operationDeadline:Math.min(ctx.transportExpiresAt,wall+10000)},{afterStored:()=>{
          const material=unpackDepositWatch(raw,{relayId:identity.did,endpoint:proxy.endpoint},Date.now());
          times['sourceCommit-'+front]=ms();
          if(!positive&&front===4){cut();throw Error('singleton source stopped after original durable commit');}
          if(repairedVisibility){
            ctx.signal.throwIfAborted();valid();assert(current());
            refreshCommittedReadView(index.mailbox.id,material.frame.depositBytes,Date.now());
            times['stockViewRefresh-'+front]=ms();
          }
          emitOwner(front,material.frame.depositBytes);times['ownerSignalQueued-'+front]=ms();const item=queue[front].at(-1);assert(item);
          if(paired){
            const stillAuthorized=()=>{
              if(ctx.signal.aborted||!available[front]||!current()||!eligible())return false;
              const watch=ownerWatches[front],store=openMailbox();
              const persisted=services[front].recoverReserved(watch.coupon,watch.grant,()=>store.fetch(index.mailbox.id,Date.now()));
              const original=store.preflightDeposit(material.frame.depositBytes,Date.now());
              return persisted.complete&&original.status==='duplicate'&&!!original.receipt&&!store.isGenerationQuarantined(material.deposit.clientLeaseId,generation);
            };
            confirmed=paired.waitFor(front,item.scope,item.ordinal,item.token,signal,Math.min(wall+10000,ctx.transportExpiresAt,requestExpires),stillAuthorized);
          }else confirmed=custody!.waitFor(front,item.token,signal);
          void confirmed.catch(()=>{});
        }});
        if(confirmed)await confirmed;valid();ctx.signal.throwIfAborted();return response;
        }catch(e){failureMessages.push(e instanceof Error?e.message:'source failed');throw e;}
      },afterAck:ack=>{
        times['durableAck-'+front]=ms();const s=authorities[front].notifyCommittedAck(ack);if(!s)return;
        const binding=authorities[front].ledgerState().binding;
        queue[front].push({role:'sender',scope:watchHash(JSON.stringify([binding,watchHash(ack)])),ordinal:s.ordinal,token:s.ticket,eligible:()=>available[front]&&eligible()&&!!authorities[front].pendingSignal(binding)?.ticket.equals(s.ticket)});
      }};
    }});
}
const deferred=<T,>()=>{let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};};
const quorum=deferred<void>(),firstSender=deferred<number>(),recoverySender=deferred<number>(),firstMissing=deferred<void>(),ownerHit=fronts.map(()=>deferred<void>());
const deadlineTasks:Promise<unknown>[]=[],seen=[new Set<number>(),new Set<number>()];
async function untilHit<T>(pending:Promise<T>){valid();const saved=signal;
  let stop!:()=>void;try{return await Promise.race([pending,new Promise<never>((_,reject)=>{stop=()=>reject(Error('original wait deadline'));saved.addEventListener('abort',stop,{once:true});})]);}
  finally{saved.removeEventListener('abort',stop);}
}
try{
  for(let n=0;n<8;n++)proxies.push(await openFixtureRpcProxy(n<3?'127.0.0.1':'::1'));
  for(const i of fronts){
    funding[i]=await createHandoffAdmission(join(root,'fund-'+i),proxies[3+i].endpoint,6);watchCoupons[i]=await issueFixtureWakeCoupon();ownerCoupons[i]=await issueFixtureWakeCoupon();
    const leases=new LeasedIndexStore();assert.equal(leases.apply(exact,Date.now()).status,'accepted');leases.save(join(root,'relay-'+(3+i),'client-held'));
  }
  for(let n=0;n<8;n++){relays[n]=server(n,false);await relays[n].start();proxies[n].forward(relays[n].getListeningPort()!);}
  for(const e of relays.slice(0,3))for(const d of relays.slice(3))assert.equal(e.observeRelayDescriptor(d.getRelayDescriptor()!),'accepted');
  const destinations=fronts.map(i=>({relayId:identities[i].did,relayUrl:proxies[3+i].endpoint}));
  for(const i of fronts){
    const scope={index,front:identities[i].did,endpoint:proxies[3+i].endpoint},watch=makePublicationWatch(scope,ownerSigner,ownerCoupons[i].coupon);ownerWatches[i]=watch;
    const id=randomBytes(16).toString('hex');checkPublicationWatchReply(await services[i].install(watch.wire,{requestId:id,valid:()=>Date.now()<index.expiresAt}),scope,watch.grant,id);
    if(selectorPair)registerLocal(0,i,Buffer.from(watch.key,'base64url'),watch.grant);
    indexes[0].register(i,Buffer.from(watch.key,'base64url'),i,eligible);indexes[1].register(i,senderKeys[i],i,eligible);
  }
  if(selectorPair){
    const epoch=randomBytes(8),codec=selectorCodec(20,identities,epoch).codec;
    paired=openPairedFeedCustody(join(root,'paired-custody'),identities,codec,epoch);
    custody=openLiveCustody(join(root,'custody'),identities,codec);
  }else custody=openLiveCustody(join(root,'custody'),identities);
  feed=await openGeometryFeed(2,(desktop,body)=>{
    const round=++receivedRounds[desktop],verified=verifiedSlots[desktop];
    assert(verified?.round===round && verified.present.length===fronts.length,'missing verified presence for current desktop round');
    if(desktop===15)deliveredRounds++;if(desktop>1)return;
    for(const i of fronts){
      if(!verified.present[i])continue;
      for(let slot=0;slot<4;slot++){
        const width=selectorPair?20:32,start=(4*i+slot)*width,cell=body.subarray(start,start+width);
        if(selectorPair){
          const found=localSelectors[desktop].inspect(i,cell,verified.present[i]);
          if(found.kind==='no-hint')continue;
          selectorWork.push({role:desktop,front:i,kind:found.kind,count:found.work.length});
          if(found.kind==='ambiguous-needs-reconciliation')for(const scope of found.work)unresolvedSelectors.add(scope);
          if(found.kind!=='needs-paid-reconciliation')continue;
          assert.deepEqual(found.work,[localScopes[desktop][i]]);
        }else{
          const m=indexes[desktop].eligible(i,cell);if(!m)continue;
          m.consume();
        }
        seen[desktop].add(i);feedHits.push({role:desktop,front:i,ms:ms()});
        if(desktop===0)ownerHit[i].resolve();else(stage==='foreground'?firstSender:recoverySender).resolve(i);
      }
    }
  },true,custody,false,{pairedCustody:paired,publicReanchor,periodicCompact:publicReanchor,available:(i:number)=>available[i],
    delayMs:(entry,front,round)=>controlledLoss&&entry===2&&front===2&&round===faultRound?500:0,
    observe:controlledLoss?(event,entry,front,round,wire)=>{
      if(!faultRound||front!==2||(entry!==2&&entry!==0))return;
      const digest=wire?watchHash(wire):undefined;
      if(event==='sent'&&round===faultRound&&wire)faultWireDigest=digest!;
      if(round!==faultRound&&(event!=='received'||!digest||digest!==faultWireDigest))return;
      faultTrace.push({event,entry,round,offerMs:ms(),digest,present:event==='cutoff'?!!wire:undefined});
    }:undefined,mark:(id:number,round:number,present:readonly boolean[])=>{
    verifiedSlots[id]={round,present:[...present]};
    if(id===0)presence[round-1]=[...present];present.forEach((v,f)=>{if(!v)clientGap[id].add(f);});
    if(id===0&&!present[4])firstMissing.resolve();
  }});
  if(positive){cut();await stopPromise;}
  timer=setInterval(()=>{try{ticks++;feed!.publish(queue.map((items,i)=>{
    const cells:Buffer[]=Array.from({length:4},()=>randomBytes(32));
    if(available[i])for(let slot=0;slot<4&&items.length;){
      const item=items.shift()!;if(!item.eligible())continue;
      if(controlledLoss&&i===2&&item.role==='owner'&&!faultRound)faultRound=ticks;
      cells[slot]=item.token;paired?.assign(i,ticks,slot,item.scope,item.ordinal,item.token);slot++;
    }
    return Buffer.concat(cells.map(token=>selectorPair?token.subarray(0,20):token));
  }));}catch(e){error??=e instanceof Error?e.message:'feed failure';clearInterval(timer);}},1000);
  started=performance.now();wall=Date.now();requestExpires=index.expiresAt;beginWindow(wall,started,10000);phase('foreground');
  const made=requester.createDeposit({index,requestNonce:randomBytes(16),payload:'one original outage route',replyCapability:'bounded reply',createdAt:wall,expiresAt:requestExpires,destinations,reserveAdmission:r=>{
    const f=destinations.findIndex(d=>d.relayUrl===r.relayUrl);return funding[f].senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding});
  }});
  const sent=requester.beginSend(made.requestId,made.generationId),deposit=parseOfflineDiscoveryDepositV1(sent.depositBytes),secret=Buffer.from(requester.listOutbox()[0].senderSecretKey,'base64url');
  const signer={secretKey:secret,publicKey:secret.subarray(32),did:publicKeyToDid(secret.subarray(32))};
  const materials=fronts.map(i=>{
    const dest=destinations[i],reservation=requester.reservationFor(made.requestId,made.generationId,dest.relayId,dest.relayUrl);
    const frame=JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes:sent.depositBytes,admission:reservation.admission});
    const grant=serializeMessage(createMessage('fixture-request-receipt-grant',{front:dest.relayId,endpoint:dest.relayUrl,generation:deposit.generationId,request:deposit.requestId,
      requestDigest:watchHash(sent.depositBytes),originalFrameDigest:watchHash(frame),originalExpiresAt:deposit.expiresAt,direction:'receipt',route:randomBytes(24).toString('base64url'),
      emissions:16,couponHash:watchHash(watchCoupons[i].coupon),ticketKeyHash:watchHash(senderKeys[i])},signer));
    if(selectorPair)registerLocal(1,i,senderKeys[i],grant);
    return {frame,grant,wire:packDepositWatch(frame,grant,watchCoupons[i].coupon,senderKeys[i])};
  });
  const ownerRead=async(method:string,i:number)=>{
    const rows=await stock(method,i,false,c=>c.fetchOfflineDiscovery(createOfflineFetchRequestV1({index,createdAt:Date.now(),expiresAt:endWall},keys)));
    ownerReads.push({method,front:i,offerMs:ms(),count:rows.length,digests:rows.map(r=>watchHash(r)),originalDigest:watchHash(sent.depositBytes),exact:rows.length===1&&rows[0]===sent.depositBytes});
    return rows;
  };
  async function submitAck(i:number,ack:string){
    const r=await stock('recipient-ack',i,false,c=>c.acknowledgeOfflineDiscovery(ack));assert.equal(r.status,'ok');times['ownerAckReply-'+i]=ms();
  }
  async function proof(i:number,expectAck:boolean){
    const q=createOfflineAckFetchRequestV1({offlineRequestId:deposit.requestId,clientLeaseId:deposit.clientLeaseId,generationId:deposit.generationId,createdAt:Date.now(),expiresAt:endWall},signer);
    const r=await stock('requester-proof',i,true,c=>c.fetchOfflineDiscoveryAck(q));valid();
    if(expectAck){const pending=owner.pendingAcks()[0]??owner.listInbox()[0]?.deliveredAcks?.[0];assert(r.status==='acknowledged'&&r.ackBytes===pending);requester.recordGenerationAck(made.requestId,r.ackBytes);times[stage+'ExactProof']=ms();}
    else assert(r.status==='not_found');return r.status;
  }
  const lookup=createLeasedIndexLookupRequestV1({publicationId:deposit.publicationId,createdAt:Date.now(),expiresAt:endWall},generateSigningKeyPair());
  const targets=fronts.map(i=>stock('requester-target',i,true,c=>c.lookupLeasedIndex(lookup)));
  const settledTargets=Promise.allSettled(targets);deadlineTasks.push(settledTargets);
  const targetRows=await settledTargets,found=targetRows.filter(row=>row.status==='fulfilled').map(row=>row.value);
  assert(found.length>0&&found.every(row=>row===exact),'all returned targets must match the one pinned current generation');
  times.allTargetOutcomes=ms();
  const installs=fronts.map(i=>rpc('funded-deposit-and-watch',i,async()=>{
    const dest=destinations[i],m=materials[i];await adapter.send(config(i),m.wire,(reply,ctx)=>{
      valid();assert.equal(ctx.relayId,dest.relayId);const activation=verifyWatchActivationReply(serializeMessage(reply),{...ctx,endpoint:dest.relayUrl,now:Date.now(),operationDeadline:wall+10000,
        depositBytes:sent.depositBytes,originalFrame:m.frame,grantBytes:m.grant,authorized:eligible});
      const original=parseClientHeldResponsePayloadV1(parseMessage(activation.originalReply).payload,deposit.requestId,'offline-deposit');
      assert(original.kind==='offline-deposit'&&original.receipt&&!activation.deliveryAcknowledged&&verifyOfflineDiscoveryReceiptForDepositV1(original.receipt as OfflineDiscoveryReplicaReceiptV1,deposit));
      requester.recordReceipt(made.requestId,original.receipt as OfflineDiscoveryReplicaReceiptV1);if(requester.listOutbox()[0].generations[0].receipts.length>=3)quorum.resolve();times['placement-'+i]=ms();
    },valid,signal);
  }));
  const placements=Promise.allSettled(installs);deadlineTasks.push(placements);
  const missingProbe=(async()=>{await untilHit(firstMissing.promise);assert(!available[4]);await ownerRead('missing-origin-scope-probe',4);throw Error('outage unexpectedly returned a readable result');})();
  const assessedProbe=Promise.allSettled([missingProbe]);deadlineTasks.push(assessedProbe);
  if(positive){
    const delivered=healthy.map(async i=>{
      await untilHit(ownerHit[i].promise);const records=await ownerRead('signalled-owner-read',i);assert(records.length===1&&records[0]===sent.depositBytes,'owner fetch did not return the exact original deposit');
      const ack=owner.receive(records[0],Date.now(),destinations[i]).ackBytes;times['ownerReceive-'+i]=ms();await submitAck(i,ack);return ack;
    });
    const acked=Promise.allSettled(delivered);deadlineTasks.push(acked);
    const proven=(async()=>{const front=await untilHit(firstSender.promise);await proof(front,true);})();void proven.catch(()=>{});
    const settledProof=Promise.allSettled([proven]);deadlineTasks.push(settledProof);
    const [replicaOutcomes,proofOutcome]=await Promise.all([acked,settledProof]);
    recipientOutcomes=replicaOutcomes.map((row,i)=>({front:healthy[i],status:row.status,...(row.status==='rejected'?{reason:String(row.reason)}:{})}));
    if(replicaOutcomes.every(row=>row.status==='fulfilled')&&proofOutcome[0].status==='fulfilled')await untilHit(quorum.promise);
    if(replicaOutcomes.every(row=>row.status==='fulfilled')&&proofOutcome[0].status==='fulfilled'){
      const ack=(replicaOutcomes[0] as PromiseFulfilledResult<string>).value;owner.markAcknowledged(ack);times.ownerFinalMark=ms();reopen();times.firstEndpointReopen=ms();
      const state=captureStoreState();if(state.placementReceipts>=3&&state.requesterHasExactAck&&state.requesterState==='acknowledged'&&state.inbox===1&&!state.pendingAcks&&ms()<10000)times.originalDurableCompletion=ms();
    }
  }else await placements;
  await delay(Math.max(0,started+10015-performance.now()));await Promise.allSettled(deadlineTasks);await stopPromise;
  deadlineSnapshot=captureStoreState();const snapshot=deadlineSnapshot as ReturnType<typeof captureStoreState>;
  diagnosis={originalGood:times.originalDurableCompletion!==undefined,originalCompletionMs:times.originalDurableCompletion??null,
    unresolvedHistoricalFronts:[...clientGap[0]],all16RecognizedGap:clientGap.every(s=>s.has(4)),activePublicationPermission:eligible(),freshMailboxResultForMissingOrigin:false};
  assert(!available[4]&&clientGap.every(s=>s.has(4)));
  if(positive)assert(snapshot.journals.slice(0,4).every(log=>log.includes('deposit'))&&!snapshot.journals[4].includes('deposit'));
  else assert(snapshot.journals[4].includes('deposit')&&snapshot.journals.slice(0,4).every(log=>!log.includes('deposit'))&&!snapshot.inbox&&!snapshot.requesterHasExactAck&&!snapshot.placementReceipts);
  assert(!rpcRows.some(r=>r.method==='missing-origin-scope-probe'&&r.ok),'down front cannot give a current inbox result');
  await delay(Math.max(0,cutTime+10030-performance.now()));
  availabilityCut={outageBeganMs:cutTime-started,outageEndedMs:ms(),actualOfflineMs:performance.now()-cutTime,originalWindowMs:10000};
  stage='background';phase('background');const bg=performance.now();beginWindow(Date.now(),bg,10000);
  authorities[4].close();relays[7]=server(7,true);await relays[7].start();proxies[7].forward(relays[7].getListeningPort()!);available[4]=true;
  for(const e of relays.slice(0,3))e.observeRelayDescriptor(relays[7].getRelayDescriptor()!);assert.equal(relays[7].getRelayDescriptor()!.relayId,destinations[4].relayId);
  let readback:string[],status:string;
  if(positive){readback=await ownerRead('returned-origin-current-scope',4);assert.deepEqual(readback,[]);status=await proof(4,false);}
  else{
    const state=authorities[4].ledgerState();assert(state.binding&&!state.active);assert(authorities[4].recoverReservedGrant(state.binding).recovered);
    const reopenedStore=stores[4](),events=reopenedStore.syncEvents(0,32);assert(events.events.length<32&&events.events.filter(e=>e.kind==='deposit'&&e.deposit.requestId===made.requestId&&e.deposit.generationId===generation).length===1);
    const raw=reopenedStore.fetch(index.mailbox.id,Date.now());assert.deepEqual(raw,[sent.depositBytes]);emitOwner(4,raw[0]);
    await untilHit(ownerHit[4].promise);readback=await ownerRead('returned-origin-signalled-owner-read',4);assert.deepEqual(readback,[sent.depositBytes]);
    const ack=owner.receive(readback[0],Date.now(),destinations[4]).ackBytes;await submitAck(4,ack);owner.markAcknowledged(ack);await untilHit(recoverySender.promise);status=await proof(4,true);
  }
  reopen();const final=captureStoreState();recovery={elapsedMs:performance.now()-bg,verifiedAtOfferMs:ms(),reopenedOriginalIdentity:true,ownerCurrentScopeResultCount:readback.length,
    requesterCurrentScopeStatus:status,requesterHasExactAck:final.requesterHasExactAck,snapshot:final,originalOutcomeUnchanged:true,historicalUnresolved:[...clientGap[0]]};
  assert(final.inbox===1&&final.requesterHasExactAck&&final.pendingAcks===0);
  if(positive&&final.placementReceipts){
    const original=requester.listOutbox()[0],clone={...requesterPath,path:join(root,'late-receipt-clone')};copyFileSync(requesterPath.path,clone.path);
    const copied=OfflineRequestStore.open(clone);try{
      const receipt=original.generations[0].receipts[0];assert(verifyOfflineDiscoveryReceiptForDepositV1(receipt,deposit));
      copied.recordReceipt(made.requestId,receipt);const after=copied.listOutbox()[0];
      recovery.lateDuplicateReceipt={before:original.state,after:after.state,exactAckPreserved:original.generations[0].ackBytes===after.generations[0].ackBytes,
        signedReplicaCountPreserved:original.generations[0].receipts.length===after.generations[0].receipts.length};
    }finally{copied.close();}
  }
  complete=true;
}catch(e){error=e instanceof Error?e.message:'fixture failure';}
finally{
  if(timer)clearInterval(timer);let feedResult:unknown;
  if(feed)try{for(let n=0;deliveredRounds<ticks&&n<400;n++)await delay(5);feed.verify(ticks);
    feedResult={ticks,wire:feed.tickBytes(),receiptWire:feed.receiptStreamBytes(),custodyLosses:feed.custodyLosses()};}catch(e){error??=e instanceof Error?e.message:'feed verification failed';}
  if(feed)try{feedResult={metrics:feedResult,life:await feed.closed()};}catch(e){error??=e instanceof Error?e.message:'feed teardown failed';}
  const streams=(await Promise.all(proxies.map(async(p,role)=>(await p.audit(false)).map(row=>({role,...row}))))).flat();
  const phases=['foreground','background'].map(phase=>{const s=streams.filter(r=>r.phase===phase);
    return {phase,connections:s.length,clientEntry:s.filter(r=>r.role<3).reduce((n,r)=>n+r.up+r.down,0),entryDestination:s.filter(r=>r.role>=3).reduce((n,r)=>n+r.up+r.down,0),
      strictFlags:s.filter(r=>!r.naturalClosePass).length,independentBothClosed:s.every(r=>r.independentlyClosed),socketErrors:s.reduce((n,r)=>n+r.errorCount,0)};});
  let restored:unknown;try{restored=carrier.counts();}catch{restored='unrestored frames retained after transport error';}
  const sources=['scripts/dec026-outage-route.ts','scripts/dec026-feed-geometry-wire.ts','scripts/dec026-two-origin-live-custody.ts','scripts/dec026-routed-watch-authority.ts','scripts/dec026-publication-watch.ts','scripts/dec026-routed-watch-modules.ts'];
  if(selectorPair)sources.push('scripts/dec026-selector-format.ts','scripts/dec026-selector-paired-feed.ts');
  write.call(process.stdout,JSON.stringify({mode,publicReanchor,selectorPair,routeVariant,controlledLoss,repairedVisibility,faultRound,faultTrace,ownerReads,recipientOutcomes,selectorWork,unresolvedSelectorScopes:unresolvedSelectors.size,complete:complete&&!error,qualified:false,error,failureMessages,times,availabilityCut,diagnosis,deadlineSnapshot,recovery,feedHits,presence,ticks,feedResult,
    custody:paired?paired.stats():custody?.stats(),funding:funding.map(f=>f.stats()),wallets:funding.map(f=>f.inventory()),authority:authorities.map(a=>a.stats()),restored,rpcRows,phases,streams,
    source:Object.fromEntries(sources.map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')]))},null,2)+'\n');
  carrier.close();owner.close();requester.close();for(const relay of relays.reverse())await relay.stop({graceful:false});for(const a of authorities)a.close();
  for(const p of proxies)await p.close();for(const f of funding)await f.close();process.stdout.write=write;setDefaultCACertificates(oldCAs);rmSync(root,{recursive:true,force:true});if(!complete||error)process.exitCode=1;
}

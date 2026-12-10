/** Matched cold five-origin transport observations with ordinary mixes, independent funding and local ACK proof. */
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {getCACertificates,setDefaultCACertificates} from 'node:tls';
import {createLeasedIndexV1,createLeasedIndexWithdrawalV1,generateLeasedIndexKeyMaterialV1,createOriginalCommitmentV1,generateOriginalCommitmentKeyV1,
  serializeLeasedIndexOperationV1,createLeasedIndexGenerationIdV1,createOfflineFetchRequestV1,createOfflineAckFetchRequestV1,
  parseOfflineDiscoveryDepositV1,createMessage,serializeMessage,publicKeyToDid,OFFLINE_DEPOSIT_FRAME_TYPE,
  parseMessage,parseClientHeldResponsePayloadV1,createAdmissionRequestBindingV2,verifyOfflineDiscoveryReceiptForDepositV1,
  type Identity,type OfflineDiscoveryReplicaReceiptV1} from '../packages/core/src/index.js';
import {createRelayClient} from '../packages/node/src/relay-client.js';
import {OfflineRequestStore} from '../packages/node/src/offline-request-store.js';
import {createHandoffAdmission} from '../packages/node/src/__tests__/fixtures/dec026-configured-admission.js';
import {LeasedIndexStore} from '../packages/relay/src/leased-index-store.js';
import {loadRoutedWatchModules} from './dec026-routed-watch-modules.js';
import {openFixtureRpcProxy} from './dec026-feed-rpc-proxy.js';
import {installGapPriceCarrier} from './dec026-gap-price-carrier.js';
import {compactFeedControls} from './dec026-two-origin-compact-feed.js';
import {openLiveCustody,type LiveCustody} from './dec026-two-origin-live-custody.js';
import {openGeometryFeed} from './dec026-feed-geometry-wire.js';
import {FixtureTicketIndex,wakeTicket} from './dec026-feed-tickets.js';
import {issueFixtureWakeCoupon} from './dec026-fixture-wake-coupon.js';
import {packDepositWatch,unpackDepositWatch,watchHash} from './dec026-deposit-watch-format.js';
import {createWatchAuthority,packStandaloneWatch} from './dec026-routed-watch-authority.js';
import {verifyWatchActivationReply} from './dec026-watch-activation-reply.js';

const mode=process.argv[2];assert(mode==='separate'||mode==='bundled'||mode==='interrupted'||mode==='early'||mode==='custody'||mode==='custody-compact'||mode==='custody-concurrent');
const compact=mode==='custody-compact'||mode==='custody-concurrent';
const firstSignal=mode==='early'||mode==='custody'||compact;
const sourceIdentities:Identity[]=[];
let custody:LiveCustody|undefined, custodyControls:unknown, receiptStreamBytes:number|undefined;
const root=mkdtempSync(join(tmpdir(),'res-watch-route-'));
const tlsFile=(name:string)=>readFileSync(join('packages/relay/src/__tests__/fixtures/tls',name));
const oldCAs=getCACertificates('default');assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
setDefaultCACertificates([...oldCAs,tlsFile('test-ca.crt').toString()]);
const write=process.stdout.write;process.stdout.write=(()=>true) as typeof write;
const adapter=await loadRoutedWatchModules(),carrier=installGapPriceCarrier();
const proxies:Awaited<ReturnType<typeof openFixtureRpcProxy>>[]=[];
const relays:ReturnType<typeof adapter.createRelayServer>[]=[];
const funding:Awaited<ReturnType<typeof createHandoffAdmission>>[]=[];
const coupons:Awaited<ReturnType<typeof issueFixtureWakeCoupon>>[]=[];
const authorities:ReturnType<typeof createWatchAuthority>[]=[];
const openers:Array<()=>ReturnType<typeof createWatchAuthority>>=[];
const authorityHistory:ReturnType<ReturnType<typeof createWatchAuthority>['stats']>[]=[];
const recipientKeys=Array.from({length:5},()=>randomBytes(32)),senderKeys=Array.from({length:5},()=>randomBytes(32));
const routes=Array.from({length:5},()=>randomBytes(24).toString('base64url'));
type Candidate={token:Buffer;eligible:()=>boolean};
const held:Candidate[]=[],withdraw:Array<()=>void>=[],revoked=new Set<number>();
let requestExpires=0,suppressed=0,adverse:Record<string,unknown>|null=null;
const pending:Array<Candidate[]>=Array.from({length:5},()=>[]);
const ticketIndex=[new FixtureTicketIndex<number>(),new FixtureTicketIndex<number>()],hits=[new Set<number>(),new Set<number>()];
let firstSenderResolve!:(i:number)=>void;
const firstSender=new Promise<number>(resolve=>{firstSenderResolve=resolve;});
const readerLog:string[]=[];let ticks=0,deliveredRounds=0;
let feed:Awaited<ReturnType<typeof openGeometryFeed>>|undefined,timer:ReturnType<typeof setInterval>|undefined;
const keys=generateLeasedIndexKeyMaterialV1(),now=Date.now();
const index=createLeasedIndexV1({leaseSequence:0,semanticRevision:0,groupId:'public',itemType:'offer',derivationId:'routed-watch',fingerprintEpoch:'test',fingerprint:randomBytes(64),originalCommitment:createOriginalCommitmentV1(randomBytes(8),generateOriginalCommitmentKeyV1()),createdAt:now-1000,expiresAt:firstSignal?now-1000+7*86400000:now+600000},keys);
const generation=createLeasedIndexGenerationIdV1(index);
const local=(label:string)=>({path:join(root,label),encryptionKey:randomBytes(32)});
const ownerPath=local('owner'),senderPath=local('sender');
const owner=OfflineRequestStore.open(ownerPath),sender=OfflineRequestStore.open(senderPath);owner.retainGeneration(index,keys);
const activeFronts=mode==='interrupted'?[4]:[0,1,2,3,4];
const rpcRows:Array<{phase:string;front:number;ok:boolean;elapsedMs:number;failure?:string}>=[],phases:string[]=[];
let faultInjected=false,interruptedState:Record<string,unknown>|null=null,completion:Record<string,unknown>|null=null,error:string|null=null,currentPhase='setup',started=0,wall=0;
const signalTimes:{firstSenderMatchMs:number|null;proofDispatchedMs:number|null;outstandingAcksAtDispatch:number|null;durableReopenMs:number|null}={firstSenderMatchMs:null,proofDispatchedMs:null,outstandingAcksAtDispatch:null,durableReopenMs:null};
let ackReplies=0;
const eligibleLocal=(i:number)=>!revoked.has(i)&&Date.now()<Math.min(requestExpires,index.expiresAt);
function guardFront(i:number){valid();assert(eligibleLocal(i),'locally withdrawn or expired');}
const times:{activationMs:number|null;firstOwnerAckCreatedMs:number|null;firstDurableAckMs:number|null;lastReplicaAckMs:number|null;exactSenderProofMs:number|null}={activationMs:null,firstOwnerAckCreatedMs:null,firstDurableAckMs:null,lastReplicaAckMs:null,exactSenderProofMs:null};
let activeDeadline=0;let stopSignal:AbortSignal;
const diagnosticFailures:string[]=[];
function valid(){assert(performance.now()<activeDeadline&&Date.now()<wall+10000,'original foreground deadline');}
function phase(name:string){currentPhase=name;phases.push(name);for(const proxy of proxies)proxy.phase(name);carrier.phase(name);}
async function rpc<T>(front:number,operation:()=>Promise<T>){
  const at=performance.now();try{valid();const result=await operation();valid();rpcRows.push({phase:currentPhase,front,ok:true,elapsedMs:performance.now()-at});return result;}
  catch(e){const failure=e instanceof Error?e.message:'failed';rpcRows.push({phase:currentPhase,front,ok:false,elapsedMs:performance.now()-at,failure});throw e;}
}
async function group<T>(name:string,fronts:number[],operation:(i:number)=>Promise<T>){
  phase(name);const rows=await Promise.allSettled(fronts.map(i=>rpc(i,()=>operation(i))));
  const failed=rows.find(row=>row.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
  return rows.map(row=>(row as PromiseFulfilledResult<T>).value);
}
const config=(front:number)=>({relayUrl:proxies[front+3].endpoint,privateEntryUrls:[proxies[front%3].endpoint],fallbackUrls:[]});
async function stock<T>(front:number,operation:(c:ReturnType<typeof createRelayClient>)=>Promise<T>,requester=false){
  const paid=requester?funding[front].senderProvider:funding[front].receiverProvider;
  const c=createRelayClient({...config(front),admissionCapabilityProvider:req=>{guardFront(front);return paid(req);}});
  const abort=()=>c.disconnect();stopSignal.addEventListener('abort',abort,{once:true});
  try{guardFront(front);const result=await operation(c);guardFront(front);return result;}finally{stopSignal.removeEventListener('abort',abort);c.disconnect();}
}
async function awaitHits(role:number,fronts:number[]){while(fronts.some(i=>!hits[role].has(i))){valid();await delay(5);}}
try{
  for(let n=0;n<8;n++)proxies.push(await openFixtureRpcProxy(n<3?'127.0.0.1':'::1'));
  for(let i=0;i<5;i++){
    funding.push(await createHandoffAdmission(join(root,'fund'+i),proxies[i+3].endpoint,3));
    coupons.push(await issueFixtureWakeCoupon());
    ticketIndex[0].register(i,recipientKeys[i],i,()=>eligibleLocal(i));ticketIndex[1].register(i,senderKeys[i],i,()=>eligibleLocal(i));
  }
  for(let n=0;n<8;n++){
    const front=n-3,proxy=proxies[n],persistDir=join(root,'relay'+n),ledgerKey=randomBytes(32);
    if(front>=0){const leased=new LeasedIndexStore();assert.equal(leased.apply(serializeLeasedIndexOperationV1(index),Date.now()).status,'accepted');leased.save(join(persistDir,'client-held'));}
    const relay=adapter.createRelayServer({host:n<3?'127.0.0.1':'::1',port:0,persistDir,identityPassphrase:'routed-watch fixture',
      tls:{cert:tlsFile('localhost.crt'),key:tlsFile('localhost.key')},
      admissionVerifier:front>=0?funding[front].destinationVerifier:undefined,
      relayDiscovery:{endpoints:[proxy.endpoint],reachability:'direct',supportedGroups:['public'],storage:{capacityBytes:1000000,availableBytes:900000}},
      fixtureRoute:front<0?undefined:({identity,openMailbox,leased})=>{
        sourceIdentities[front]=identity;
        const live=()=>leased.currentByPublication(index.publicationId)?.signature===index.signature&&Date.now()<index.expiresAt;
        const queueOwner=(raw:string)=>{
          const d=parseOfflineDiscoveryDepositV1(raw);
          pending[front].push({token:wakeTicket(recipientKeys[front],1),eligible:()=>d.publicationId===index.publicationId&&d.generationId===generation&&Date.now()<d.expiresAt&&live()&&!openMailbox().isGenerationQuarantined(d.clientLeaseId,d.generationId)});
        };
        withdraw[front]=()=>{
          const w=createLeasedIndexWithdrawalV1(index,keys,Date.now());
          assert.equal(leased.apply(serializeLeasedIndexOperationV1(w),Date.now()).status,'accepted');
          assert.equal(openMailbox().withdraw(w).status,'acknowledged');
        };
        const open=(how:'create-new'|'open-existing')=>createWatchAuthority({
          directory:persistDir,endpoint:proxy.endpoint,identity,ledgerKey,mode:how,openMailbox,
          current:d=>leased.currentByPublication(d.publicationId)?.signature===index.signature&&d.generationId===generation&&Date.now()<index.expiresAt,
          verifyDeposit:async(cap,d,t)=>(await funding[front].destinationVerifier.verifyAndSpend(cap,{action:'mailbox-deposit',requestBinding:createAdmissionRequestBindingV2('mailbox-deposit',d),now:t})).status,
          verifyCoupon:coupons[front].verify});
        authorities[front]=open('create-new');openers[front]=()=>open('open-existing');
        return {accepts:bytes=>['DWR1','DWS1'].includes(bytes.subarray(0,4).toString()),
          handle:async(bytes,challenge)=>{
            let confirmed:Promise<void>|undefined;
            try{const reply=await authorities[front].handle(bytes,{...challenge,operationDeadline:challenge.transportExpiresAt},{
              afterStored:()=>{
                if(custody){
                  confirmed=custody.waitFor(front,wakeTicket(recipientKeys[front],1),stopSignal);
                  void confirmed.catch(()=>{}); // The handler below observes the same promise.
                }
                queueOwner(unpackDepositWatch(bytes,{relayId:identity.did,endpoint:proxy.endpoint},Date.now()).frame.depositBytes);
                if(mode==='interrupted'&&!faultInjected){faultInjected=true;throw new Error('injected-after-durable-deposit');}
              }
            });
              if(confirmed){await confirmed;guardFront(front);assert(!challenge.signal.aborted);}
              return reply;
            }catch(e){diagnosticFailures.push(e instanceof Error?e.message:'destination-failure');throw e;}
          },
          afterStockDeposit:queueOwner,
          afterAck:raw=>{times.firstDurableAckMs??=performance.now()-started;const signal=authorities[front].notifyCommittedAck(raw);if(signal){
            const binding=authorities[front].ledgerState().binding;
            const candidate={token:signal.ticket,eligible:()=>{const current=authorities[front].pendingSignal(binding);return !!current&&current.route===signal.route&&current.ticket.equals(signal.ticket);}};
            held[front]=candidate;pending[front].push(candidate);
          }}
        };
      }});
    relays.push(relay);await relay.start();proxy.forward(relay.getListeningPort()!);
  }
  for(const entry of relays.slice(0,3))for(const destination of relays.slice(3))assert.equal(entry.observeRelayDescriptor(destination.getRelayDescriptor()!),'accepted');
  if(mode==='custody'||compact) custody=openLiveCustody(join(root,'durable-feed'),sourceIdentities);
  feed=await openGeometryFeed(2,(desktop,body)=>{
    if(desktop===15)deliveredRounds++;
    if(desktop>1)return;
    for(let i=0;i<5;i++)for(let j=0;j<4;j++){
      const token=body.subarray(i*128+j*32,i*128+(j+1)*32),match=ticketIndex[desktop].eligible(i,token);
      if(match){if(desktop===1&&!hits[desktop].size){signalTimes.firstSenderMatchMs=performance.now()-started;firstSenderResolve(i);}hits[desktop].add(i);match.consume();readerLog.push((desktop?'sender':'recipient')+'-'+i);}
    }
  },true,custody,compact);
  const startedFeed=performance.now();
  timer=setInterval(()=>{
    try {
      ticks++;
      feed!.publish(pending.map(queue=>{
        const row=randomBytes(128);
        for(let slot=0;slot<4 && queue.length;) {
          const item=queue.shift()!;
          if(item.eligible())item.token.copy(row,32*slot++);
          else suppressed++;
        }
        return row;
      }));
    } catch(e) {
      error??=e instanceof Error?e.message:'feed publication failed';
      clearInterval(timer);
    }
  },1000);
  started=performance.now();wall=Date.now();activeDeadline=started+10000;stopSignal=AbortSignal.timeout(10000);
  const destinations=relays.slice(3).map((relay,i)=>({relayId:relay.getRelayDescriptor()!.relayId,relayUrl:proxies[i+3].endpoint}));
  const made=sender.createDeposit({index,requestNonce:randomBytes(16),payload:'matched bounded routed watch',replyCapability:'bounded reply',
    createdAt:wall,expiresAt:firstSignal?index.expiresAt:wall+60000,destinations:activeFronts.map(i=>destinations[i]),reserveAdmission:r=>{
      const i=destinations.findIndex(d=>d.relayUrl===r.relayUrl);return funding[i].senderProvider({relayUrl:r.relayUrl,action:'mailbox-deposit',requestBinding:r.requestBinding});
    }});
  const sent=sender.beginSend(made.requestId,made.generationId),deposit=parseOfflineDiscoveryDepositV1(sent.depositBytes),outbox=sender.listOutbox()[0];
  requestExpires=deposit.expiresAt;
  const secretKey=Buffer.from(outbox.senderSecretKey,'base64url'),signer={secretKey,publicKey:secretKey.subarray(32),did:publicKeyToDid(secretKey.subarray(32))};
  const materials=new Map(activeFronts.map(front=>{
    const dest=destinations[front],reservation=sender.reservationFor(made.requestId,made.generationId,dest.relayId,dest.relayUrl);
    const originalFrame=JSON.stringify({type:OFFLINE_DEPOSIT_FRAME_TYPE,depositBytes:sent.depositBytes,admission:reservation.admission});
    const grantBytes=serializeMessage(createMessage('fixture-request-receipt-grant',{front:dest.relayId,endpoint:dest.relayUrl,generation:deposit.generationId,
      request:deposit.requestId,requestDigest:watchHash(sent.depositBytes),originalFrameDigest:watchHash(originalFrame),originalExpiresAt:deposit.expiresAt,
      direction:'receipt',route:routes[front],emissions:16,couponHash:watchHash(coupons[front].coupon),ticketKeyHash:watchHash(senderKeys[front])},signer));
    return [front,{originalFrame,grantBytes,augmented:packDepositWatch(originalFrame,grantBytes,coupons[front].coupon,senderKeys[front]),reservation}];
  }));
  async function install(front:number,standalone=false){
    const material=materials.get(front)!,dest=destinations[front];
    await adapter.send(config(front),standalone?packStandaloneWatch(material.augmented):material.augmented,(reply,challenge)=>{
      guardFront(front);assert.equal(challenge.relayId,dest.relayId);
      const ack=verifyWatchActivationReply(serializeMessage(reply),{...challenge,endpoint:dest.relayUrl,now:Date.now(),operationDeadline:wall+10000,
        depositBytes:sent.depositBytes,originalFrame:material.originalFrame,grantBytes:material.grantBytes,authorized:()=>eligibleLocal(front)});
      const original=parseClientHeldResponsePayloadV1(parseMessage(ack.originalReply).payload,deposit.requestId,'offline-deposit');
      assert(original.kind==='offline-deposit'&&original.receipt&&!ack.deliveryAcknowledged);
      const receipt=original.receipt as OfflineDiscoveryReplicaReceiptV1;assert(verifyOfflineDiscoveryReceiptForDepositV1(receipt,deposit));
      sender.recordReceipt(made.requestId,receipt);
    },()=>guardFront(front),stopSignal);
  }
  // The receiving owner reacts only to an authenticated ticket and uses its own wallet.
  // Run its paid reads as an independent actor during the concurrent arm.
  async function recipientReads() {
    await awaitHits(0,activeFronts);
    const results=await Promise.allSettled(activeFronts.map(i=>rpc(i,()=>stock(i,async c=>{
      const at=Date.now();const records=await c.fetchOfflineDiscovery(createOfflineFetchRequestV1({index,createdAt:at,expiresAt:wall+10000},keys));
      guardFront(i);assert.deepEqual(records,[sent.depositBytes]);owner.receive(records[0],Date.now(),destinations[i]);times.firstOwnerAckCreatedMs??=performance.now()-started;
    }))));
    for(const result of results)if(result.status==='rejected')throw result.reason;
  }
  let readWhileInstalling:Promise<void>|undefined;
  if(mode==='custody-concurrent'){
    readWhileInstalling=recipientReads();
    void readWhileInstalling.catch(()=>{});
  }
  if(mode==='separate'){
    await group('deposit',activeFronts,i=>stock(i,async c=>{const r=await c.depositOfflineDiscoveryReserved(sent.depositBytes,materials.get(i)!.reservation,valid);
      assert(r.status==='stored'&&r.receipt);sender.recordReceipt(made.requestId,r.receipt);}));
    await group('standalone',activeFronts,i=>install(i,true));
  } else if(mode==='interrupted'){
    await assert.rejects(group('interrupted-deposit',activeFronts,i=>install(i)));assert(faultInjected);
    const inactive=authorities[4].ledgerState();assert(!inactive.active&&inactive.binding);
    authorityHistory.push(authorities[4].stats());authorities[4].close();authorities[4]=openers[4]();
    interruptedState={reservedInactiveOnReopen:!authorities[4].ledgerState().active,clientAcceptedNoActivation:sender.listOutbox()[0].generations[0].receipts.length===0};
    await group('exact-retry',activeFronts,i=>install(i));
  }else await group(mode==='custody-concurrent'?'bundled-and-recipient-reads':'bundled',activeFronts,i=>install(i));
  const activationMs=times.activationMs=performance.now()-started;
  const stored=sender.listOutbox()[0];assert.equal(stored.generations[0].receipts.length,activeFronts.length);assert.notEqual(stored.state,'acknowledged');
  if(readWhileInstalling)await readWhileInstalling;
  else {await awaitHits(0,activeFronts);phase('recipient-read');await recipientReads();}
  const ackBytes=owner.pendingAcks()[0];assert(ackBytes);
  const submitAck=(i:number)=>stock(i,async c=>{const r=await c.acknowledgeOfflineDiscovery(ackBytes);guardFront(i);assert.equal(r.status,'ok');ackReplies++;});
  const readProof=(i:number)=>stock(i,async c=>{
    signalTimes.proofDispatchedMs=performance.now()-started;
    signalTimes.outstandingAcksAtDispatch=activeFronts.length-ackReplies;
    const at=Date.now(),q=createOfflineAckFetchRequestV1({offlineRequestId:deposit.requestId,clientLeaseId:deposit.clientLeaseId,
      generationId:deposit.generationId,createdAt:at,expiresAt:wall+10000},signer);
    const r=await c.fetchOfflineDiscoveryAck(q);guardFront(i);assert(r.status==='acknowledged'&&r.ackBytes===ackBytes);sender.recordGenerationAck(made.requestId,r.ackBytes);times.exactSenderProofMs=performance.now()-started;
  },firstSignal);
  if(firstSignal){
    phase('five-acks-and-one-first-signalled-proof');
    const proof=(async()=>{
      const front=await Promise.race([firstSender,new Promise<never>((_,reject)=>{
        stopSignal.addEventListener('abort',()=>reject(Error('original deadline before first sender match')),{once:true});
      })]);
      guardFront(front);await rpc(front,()=>readProof(front));
    })();
    const acks=Promise.allSettled(activeFronts.map(i=>rpc(i,()=>submitAck(i)))).then(results=>{
      for(const row of results)if(row.status==='rejected')throw row.reason;
      times.lastReplicaAckMs=performance.now()-started;owner.markAcknowledged(ackBytes);
    });
    for(const result of await Promise.allSettled([acks,proof]))if(result.status==='rejected')throw result.reason;
  }else{
    await group('recipient-ack',activeFronts,submitAck);
    times.lastReplicaAckMs=performance.now()-started;owner.markAcknowledged(ackBytes);
    await awaitHits(1,activeFronts);
    await group('sender-proof',[[...hits[1]][0]],readProof);
  }
  owner.close();sender.close();const reOwner=OfflineRequestStore.open(ownerPath),reSender=OfflineRequestStore.open(senderPath);
  try{assert(reOwner.listInbox().length===1&&!reOwner.pendingAcks().length&&reSender.listOutbox()[0].generations[0].ackBytes===ackBytes);}finally{reOwner.close();reSender.close();}
  valid();signalTimes.durableReopenMs=performance.now()-started;completion={activationMs,activeMs:performance.now()-started,feedMs:performance.now()-startedFeed,exactRecipientAndSenderReopen:true,activatedFronts:activeFronts.length};
  if(firstSignal){
    const front=[...hits[1]][0],candidate=held[front],calls=rpcRows.length,startTick=ticks,pre=suppressed;
    assert(candidate.eligible());
    const unconsumed=new FixtureTicketIndex<number>();unconsumed.register(front,senderKeys[front],front,()=>eligibleLocal(front));
    assert(unconsumed.eligible(front,candidate.token));pending[front].push(candidate);
    withdraw[front]();revoked.add(front);assert(!candidate.eligible()&&!unconsumed.eligible(front,candidate.token));
    const until=performance.now()+2200;
    while((ticks===startTick||deliveredRounds<startTick+1)&&performance.now()<until)await delay(5);
    assert(ticks>startTick&&deliveredRounds>=startTick+1&&suppressed>pre&&rpcRows.length===calls);
    adverse={signedWithdrawalAfterForeground:true,front,sourceSuppressed:suppressed-pre,unconsumedClientMatchRefused:true,additionalProtectedCalls:rpcRows.length-calls,positiveTicks:startTick,checkedTick:startTick+1};
  }
}catch(e){error=e instanceof Error?e.message:'fixture-failure';}
finally{
  if(timer)clearInterval(timer);
  let feedStats:unknown,tickWireBytes:number[]|undefined;try{for(let i=0;feed&&deliveredRounds<ticks&&i<300;i++)await delay(5);feed?.verify(ticks);
    if(custody){
      for(let i=0;i<200 && custody.stats().verified.some(v=>v<ticks);i++)await delay(5);
      assert(custody.stats().verified.every(v=>v===ticks));
      tickWireBytes=feed?.tickBytes();
      receiptStreamBytes=feed?.receiptStreamBytes();
      custodyControls={...custody.controls(),...(compact?compactFeedControls(custody.codec):{})};
    }
  } catch(e){error??=e instanceof Error?e.message:'feed failure';}
  try {feedStats=await feed?.closed();}
  catch(e){error??=e instanceof Error?e.message:'feed teardown failure';}
  const streams=(await Promise.all(proxies.map(async(p,role)=>(await p.audit(false)).map(s=>({role,...s}))))).flat();
  const prices=phases.map(name=>{const sockets=streams.filter(row=>row.phase===name);const bytes=(first:boolean)=>sockets.filter(s=>(s.role<3)===first).reduce((n,s)=>n+s.up+s.down,0);
    return {phase:name,calls:rpcRows.filter(r=>r.phase===name).length,connections:sockets.length,clientEntryBytes:bytes(true),entryDestinationBytes:bytes(false),encryptedTcpBytes:bytes(true)+bytes(false),
      strictCloseFailures:sockets.filter(r=>!r.naturalClosePass).length,independentBothSidesClosed:sockets.every(r=>r.independentlyClosed)};});
  let restored:unknown;try{restored=carrier.counts();}catch(e){error??='carrier restoration incomplete';}
  const result={mode,...(custody?{custody:custody.stats(),custodyControls,receiptStreamBytes,tickWireBytes}:{}),qualified:false,complete:!!completion&&!error,originalWindowMs:10000,requestLifetimeMs:requestExpires-wall,sourceOfferMonotonicMs:started,times,signalTimes,adverse,error,diagnosticFailures,completion,interruptedState,faultInjected,rpcRows,prices,authorityHistory,
    authority:authorities.map(s=>s.stats()),funding:funding.map(f=>f.stats()),wallets:funding.map(f=>f.inventory()),readerLog,ticks,feedStats,restored,streams,
    provenance:adapter.provenance,source:Object.fromEntries(['scripts/dec026-routed-watch-modules.ts','scripts/dec026-routed-watch-authority.ts','scripts/dec026-routed-watch-control.ts','scripts/dec026-gap-price-carrier.ts','scripts/dec026-feed-geometry-wire.ts','scripts/dec026-two-origin-live-custody.ts','scripts/dec026-two-origin-compact-feed.ts','scripts/dec026-feed-origin-batch.ts','scripts/dec026-closed-stream-proxy.ts'].map(p=>[p,createHash('sha256').update(readFileSync(p)).digest('hex')]))};
  write.call(process.stdout,JSON.stringify(result,null,2)+'\n');
  carrier.close();owner.close();sender.close();for(const relay of relays.reverse())await relay.stop({graceful:false});
  for(const a of authorities)a.close();for(const p of proxies)await p.close();for(const f of funding)await f.close();
  process.stdout.write=write;setDefaultCACertificates(oldCAs);rmSync(root,{recursive:true,force:true});
  if(!result.complete)process.exitCode=1;
}

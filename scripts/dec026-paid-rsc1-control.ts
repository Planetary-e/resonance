/** Explicit-process-only RSC1 A/B. The external paced driver and product sources are read-only. */
import assert from 'node:assert/strict';
import { createHash,createHmac,randomBytes } from 'node:crypto';
import { readFileSync,statSync,realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname,resolve,basename,isAbsolute } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import type WebSocket from 'ws';
import { installCompactReceiptLossHook } from './dec026-compact-receipt-loss-hook.js';
import { packFixedPrefix,unpackFixedPrefix,FIXED_PREFIX_SAVING,MAX_FIXED_PREFIX_LEGACY_BYTES } from './dec026-fixed-prefix-codec.js';

const args=process.argv.slice(2),options=new Map<string,string>();
for(let i=0;i<args.length;i+=2){assert(['--driver','--driver-sha','--pairs','--mode','--baseline','--timing','--receipt-wait','--loss','--fallback-module'].includes(args[i])&&args[i+1]&&!options.has(args[i]));options.set(args[i],args[i+1]);}
const driver=options.get('--driver')!,expectedDriver=options.get('--driver-sha')!,pairs=Number(options.get('--pairs')),mode=options.get('--mode')!;
const ordinaryTiming=options.get('--timing')==='ordinary';assert(!options.has('--timing')||ordinaryTiming,'only explicit ordinary timing override is supported');
const timing=ordinaryTiming?'ordinary':'frozen';
const receiptWait=options.get('--receipt-wait')??'late';
assert(['late','early'].includes(receiptWait)&&(!options.has('--receipt-wait')||ordinaryTiming),'receipt comparison requires explicit ordinary timing');
assert(driver&&isAbsolute(driver)&&basename(driver)==='dec026-paced-feed-path.ts');
assert(/^[a-f0-9]{64}$/.test(expectedDriver)&&[1,2].includes(pairs)&&['raw','rsc1'].includes(mode));
const loss=options.get('--loss');assert(loss===undefined||loss==='alternate','only bounded alternate diagnostic');
assert(!loss||(pairs===1&&mode==='rsc1'&&ordinaryTiming&&receiptWait==='early'&&!options.has('--baseline')&&isAbsolute(options.get('--fallback-module')??'')),'loss diagnostic requires one compact early ordinary offer and exact selector');
assert(!options.has('--fallback-module')||!!loss);
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
const ownPath=fileURLToPath(import.meta.url),ownRoot=dirname(dirname(ownPath)),driverRoot=dirname(dirname(driver));
const sha=(v:string|Uint8Array)=>createHash('sha256').update(v).digest('hex');
const ownSource=sha(readFileSync(ownPath)),codecSource=sha(readFileSync(resolve(ownRoot,'scripts/dec026-fixed-prefix-codec.ts')));
assert.equal(sha(readFileSync(driver)),expectedDriver,'driver source differs from explicit frozen digest');
const driverFiles=['scripts/dec026-paced-feed-path.ts','scripts/dec026-feed-geometry-wire.ts','scripts/dec026-feed-origin-batch.ts','packages/relay/src/rate-limiter.ts','packages/relay/src/server.ts','packages/node/src/private-relay-client.ts','packages/node/src/relay-client.ts','scripts/dec026-feed-tickets.ts','scripts/dec026-feed-rpc-proxy.ts','scripts/dec026-feed-admission-wait.ts','packages/node/src/__tests__/fixtures/dec026-configured-admission.ts',...(ordinaryTiming?['packages/relay/src/private-entry-mix.ts','packages/node/src/private-traffic-scheduler.ts']:[]),...(options.has('--receipt-wait')?['scripts/dec026-deferred-ack.ts','scripts/dec026-deferred-ack-server.ts','scripts/dec026-deferred-ack-notify.ts']:[])];
const driverBefore=driverFiles.map(path=>({path,sha256:sha(readFileSync(resolve(driverRoot,path)))}));
for(const path of ['packages/core/src/private-envelope.ts','packages/core/src/private-forward.ts'])assert.equal(sha(readFileSync(resolve(ownRoot,path))),sha(readFileSync(resolve(driverRoot,path))),'codec parser source must equal driver source');
const require=createRequire(driver),WS=require('ws') as typeof WebSocket;
const wsPath=require.resolve('ws'),wsSource=sha(readFileSync(wsPath));
for(const path of ['packages/relay/src/server.ts','packages/node/src/private-relay-client.ts'])assert.equal(realpathSync(createRequire(resolve(driverRoot,path)).resolve('ws')),realpathSync(wsPath),'all original transport paths must share this exact WS constructor');
const wsImplementation=resolve(dirname(wsPath),'lib/websocket.js'),wsImplementationSha=sha(readFileSync(wsImplementation));
const prototype=WS.prototype as any,sendDescriptor=Object.getOwnPropertyDescriptor(prototype,'send')!,emitDescriptor=Object.getOwnPropertyDescriptor(prototype,'emit');
const originalSend=prototype.send,originalEmit=prototype.emit,originalWrite=process.stdout.write,originalArgv=process.argv,originalCwd=process.cwd();
const hmacKey=randomBytes(32),digest=(b:Buffer)=>createHmac('sha256',hmacKey).update(b).digest('hex');
type Kind='entry-request'|'destination-forward'|'destination-response'|'entry-response';
type Expected={raw:Buffer;kind:Kind;eligible:boolean;packed:boolean};
const awaiting=new Map<string,Expected[]>(),roles=new WeakMap<object,string>();let awaitingBytes=0;
const kinds=['entry-request','destination-forward','destination-response','entry-response'] as const;
const totals=Object.fromEntries(kinds.map(kind=>[kind,{sent:0,eligible:0,ineligible:0,received:0,restored:0,originalDataBytes:0,actualDataBytes:0,actualWsBytesByHeaderFormula:0,savedDataBytes:0}])) as Record<Kind,any>;
const controls:string[]=[];function check(v:unknown,label:string){assert(v,label);controls.push(label);}
function classify(raw:Buffer,socket:object):Kind|undefined{
 if(raw.length>MAX_FIXED_PREFIX_LEGACY_BYTES||raw[0]!==123)return;
 let p:any;try{p=JSON.parse(raw.toString('utf8'));}catch{return;}
 if(p.stage==='entry'&&p.version===1){roles.set(socket,'requester');return'entry-request';}
 if(p.type==='relay_private_forward'&&p.version===1){roles.set(socket,'entry-downstream');return'destination-forward';}
 if(p.type==='private_response'&&p.version===1){const role=roles.get(socket);assert(role==='destination'||role==='relay-entry','response must follow exact restored request socket');return role==='destination'?'destination-response':'entry-response';}
}
function enroll(wire:Buffer,row:Expected){
 assert(awaitingBytes+row.raw.length<=16*1024*1024&&[...awaiting.values()].reduce((n,r)=>n+r.length,0)<128,'bounded fixture ledger');
 const key=digest(wire),rows=awaiting.get(key)??[];rows.push(row);awaiting.set(key,rows);awaitingBytes+=row.raw.length;
}
function take(wire:Buffer,restored:Buffer){const key=digest(wire),rows=awaiting.get(key);assert(rows?.length,'unregistered or duplicate frame');const row=rows.shift()!;assert(row.raw.equals(restored),'actual receiver restores exact sender bytes');row.raw.fill(0);awaitingBytes-=restored.length;if(!rows.length)awaiting.delete(key);return row;}
// Pure ledger negatives; no capability is copied or redeemed in these tests.
const fake=Buffer.from('fixture transport negative'),sample:Expected={raw:Buffer.from(fake),kind:'entry-request',eligible:false,packed:false};
enroll(fake,sample);assert.throws(()=>take(Buffer.from('foreign'),fake));check(take(fake,Buffer.from(fake)).kind==='entry-request','bounded ledger recognizes only enrolled exact bytes');assert.throws(()=>take(fake,fake));controls.push('duplicate and foreign transport bytes fail closed');
enroll(fake,{...sample,raw:Buffer.from(fake)});assert.throws(()=>take(fake,Buffer.from('changed')));awaiting.clear();awaitingBytes=0;controls.push('changed reconstruction rejected before original parser');
assert.throws(()=>unpackFixedPrefix(Buffer.from('RSC1')));controls.push('malformed short binary carrier rejected');
let captured='',driverResult:any,exceptionClass:string|null=null,installed=false;
let lossHook:Awaited<ReturnType<typeof installCompactReceiptLossHook>>|undefined,lossDiagnostic:ReturnType<Awaited<ReturnType<typeof installCompactReceiptLossHook>>['snapshot']>|undefined;
try{
 if(loss)lossHook=await installCompactReceiptLossHook(options.get('--fallback-module')!);
 prototype.send=function(data:any,options?:any,callback?:any){
  const binary=typeof options==='object'&&options!==null&&options.binary!==undefined?!!options.binary:typeof data!=='string';
  if(binary||!(typeof data==='string'||Buffer.isBuffer(data)))return originalSend.apply(this,arguments);
  const raw=Buffer.from(data),kind=classify(raw,this);if(!kind)return originalSend.apply(this,arguments);
  const row=totals[kind];let packed:Buffer|undefined;
  try{packed=packFixedPrefix(raw.toString('utf8'));assert(unpackFixedPrefix(packed).equals(raw));}catch{row.ineligible++;}
  if(packed)row.eligible++;
  const wire=mode==='rsc1'&&packed?packed:raw;
  row.sent++;row.originalDataBytes+=raw.length;row.actualDataBytes+=wire.length;row.savedDataBytes+=raw.length-wire.length;
  row.actualWsBytesByHeaderFormula+=wire.length+(wire.length<=125?2:wire.length<=65535?4:10)+(this._isServer?0:4);
  enroll(wire,{raw:Buffer.from(raw),kind,eligible:!!packed,packed:mode==='rsc1'&&!!packed});
  if(mode==='rsc1'&&packed){if(typeof options==='function')return originalSend.call(this,wire,{binary:true},options);return originalSend.call(this,wire,{...(options??{}),binary:true},callback);}
  return originalSend.apply(this,arguments);
 };
 prototype.emit=function(event:string,...args:any[]){
  if(event!=='message'||!Buffer.isBuffer(args[0]))return originalEmit.call(this,event,...args);
  const wire=args[0] as Buffer,binary=!!args[1];
  if(binary&&wire.subarray(0,4).equals(Buffer.from('RSC1'))){
   assert(mode==='rsc1','raw comparator never receives RSC1');const restored=unpackFixedPrefix(wire),row=take(wire,restored),counter=totals[row.kind];assert(row.packed&&row.eligible);counter.received++;counter.restored++;
   if(row.kind==='entry-request')roles.set(this,'relay-entry');if(row.kind==='destination-forward')roles.set(this,'destination');
   return originalEmit.call(this,event,restored,false,...args.slice(2));
  }
  if(!binary&&wire.length<=MAX_FIXED_PREFIX_LEGACY_BYTES&&wire[0]===123){
   let p:any;try{p=JSON.parse(wire.toString('utf8'));}catch{}
   if(p&&(p.stage==='entry'||p.type==='relay_private_forward'||p.type==='private_response')){
    const row=take(wire,wire);totals[row.kind].received++;if(row.kind==='entry-request')roles.set(this,'relay-entry');if(row.kind==='destination-forward')roles.set(this,'destination');
   }
  }
  return originalEmit.call(this,event,...args);
 };
 installed=true;
 process.stdout.write=((data:any,a?:any,b?:any)=>{const text=Buffer.isBuffer(data)?data.toString('utf8'):String(data);assert(captured.length+text.length<=8*1024*1024,'bounded sanitized driver result');captured+=text;(typeof a==='function'?a:b)?.();return true;}) as typeof process.stdout.write;
 process.argv=[originalArgv[0],driver,String(pairs),...(ordinaryTiming?['--ordinary-timing']:[]),...(receiptWait==='early'?['--receipt-wait','early']:[])];process.chdir(driverRoot);
 await import(pathToFileURL(driver).href);
 driverResult=JSON.parse(captured);assert(driverResult.kind===(ordinaryTiming?'paced-signed-packed-feed-ordinary-timing':'paced-signed-packed-feed-real-two-hop')&&driverResult.pairs===pairs);
 if(ordinaryTiming)check(driverResult.timingProfile?.relayEntryMix==='ordinary default (option omitted)'&&driverResult.timingProfile?.relayReplyMix==='ordinary default (option omitted)'&&driverResult.timingProfile?.sdkTraffic==='ordinary default (option omitted)','external driver explicitly reports unchanged ordinary relay/SDK timing');
 if(options.has('--receipt-wait'))check(driverResult.receiptWait===receiptWait,'new shared driver explicitly confirms the requested receipt semantics');
 if(receiptWait==='early'){const evidence=driverResult.earlyAck;check(evidence?.enabled===true&&evidence.externalLifecycleHook===!!loss&&evidence.serverAdapter?.changedSemanticSites===2&&evidence.serverAdapter.originalModuleIdentityMatched===true&&evidence.serverAdapter.originalAdmissionAndSearchPreserved===true&&evidence.serverAdapter.productFileWritten===false&&evidence.serverAdapter.originalSha256===driverBefore.find(r=>r.path==='packages/relay/src/server.ts')!.sha256,'eval-only post-admission wait and final-response guards retain original module identity, authority and source');}
 for(const row of driverBefore){assert.equal(sha(readFileSync(resolve(driverRoot,row.path))),row.sha256,'driver dependency changed during arm');assert(driverResult.source.some((s:any)=>s.path===row.path&&s.sha256===row.sha256));}
 check(awaiting.size===0&&awaitingBytes===0,'every selected transmitted frame reached receiver and exact comparison');
 for(const kind of kinds)check(totals[kind].sent===totals[kind].received,'actual receiver occurrence count equals send for '+kind);
 if(lossHook){lossDiagnostic=lossHook.snapshot(driverResult);for(const [label,ok] of Object.entries(lossDiagnostic.checks))check(ok,'bounded paid loss: '+label);
  check(driverResult.rpcRows.length===17&&driverResult.rpcRows.filter((r:any)=>r.ok).length===16,'one paid primary fails plus sixteen original successful RPCs');
  for(const kind of kinds)check(totals[kind].sent===((kind==='entry-request'||kind==='destination-forward')?17:16),'actual compact loss direction count: '+kind);
 }else if(!driverResult.failure){
  check(driverResult.rpcRows.length===16*pairs&&driverResult.rpcRows.every((r:any)=>r.ok),'all sixteen independent original paid/routed RPCs per mailbox complete');
  for(const kind of kinds)check(totals[kind].sent===16*pairs,'four ordinary DATA directions occur exactly once per completed RPC: '+kind);
  check(driverResult.reopened.length===pairs&&driverResult.reopened.every((r:any)=>r.inboxRows===1&&r.pendingAcks===0&&r.exactSenderAck),'original encrypted inbox and exact sender ACK reopen complete');
 }
}catch(error){exceptionClass=error instanceof Error?error.constructor.name:'non-error';process.exitCode=1;}
finally{
 Object.defineProperty(prototype,'send',sendDescriptor);if(emitDescriptor)Object.defineProperty(prototype,'emit',emitDescriptor);else delete prototype.emit;
 lossHook?.restore();
 process.stdout.write=originalWrite;process.argv=originalArgv;process.chdir(originalCwd);
}
const sum=(field:string)=>kinds.reduce((n,k)=>n+totals[k][field],0);
const streamRows=(driverResult?.rpcStreams??[]).flatMap((s:any)=>s.records.map((r:any)=>({...r,role:s.role})));
const streams=(phase?:string)=>{const rows=phase?streamRows.filter((r:any)=>r.phase===phase):streamRows;return{connections:rows.length,encryptedTcpPayloadBytes:rows.reduce((n:number,r:any)=>n+r.up+r.down,0),strictNaturalCloseFailures:rows.filter((r:any)=>!r.naturalClosePass).length,independentlyClosed:rows.every((r:any)=>r.independentlyClosed)};};
assert.equal(sha(readFileSync(wsImplementation)),wsImplementationSha,'WS implementation changed during arm');
const ownVerified=!exceptionClass&&!!driverResult&&!driverResult.failure&&driverResult.reopened.length===pairs&&driverResult.reopened.every((r:any)=>r.exactSenderAck)&&sum('ineligible')===0&&sum('sent')===(loss?66:64*pairs)&&sum('received')===(loss?66:64*pairs)&&(!loss||!!lossDiagnostic&&Object.values(lossDiagnostic.checks).every(Boolean));
if(!ownVerified)process.exitCode=1;
let comparison:any=null;
if(options.has('--baseline')){
 const path=options.get('--baseline')!;assert(statSync(path).size<=8*1024*1024);const baseline=JSON.parse(readFileSync(path,'utf8'));
 assert((baseline.receiptWait??'late')===receiptWait,'wire comparison cannot change receipt semantics');
 assert((baseline.timing??'frozen')===timing,'cannot compare different timing profiles');
 assert(mode==='rsc1'&&baseline.mode==='raw'&&baseline.pairs===pairs&&baseline.driverSourceSha256===expectedDriver&&baseline.codecSourceSha256===codecSource&&baseline.wrapperSourceSha256===ownSource);
 const comparable=ownVerified&&baseline.originalServiceVerified;
 comparison={baselineSha256:sha(readFileSync(path)),bothOriginalServicesVerified:comparable,ordinaryDataReductionBytes:comparable?baseline.transport.originalDataBytes-sum('actualDataBytes'):null,exactCodecReductionWithinThisArm:sum('savedDataBytes'),offeredRpcEncryptedTcpPayloadDifference:comparable?baseline.rpcStream.offered.encryptedTcpPayloadBytes-streams('offered-and-recovery').encryptedTcpPayloadBytes:null,offeredRpcDifferencePerMailbox:comparable?(baseline.rpcStream.offered.encryptedTcpPayloadBytes-streams('offered-and-recovery').encryptedTcpPayloadBytes)/pairs:null,strictClosedRpcComparisonEstablished:comparable&&baseline.rpcStream.offered.strictNaturalCloseFailures===0&&streams('offered-and-recovery').strictNaturalCloseFailures===0,targetReductionPerMailbox:93000,noPhysicalUpperBoundClaim:true};
}
const result={kind:'fixture-only-paced-paid-RSC1-comparison',qualified:false,mode,pairs,timing,receiptWait,lossDiagnostic:lossDiagnostic??null,lossHookSourceSha256:sha(readFileSync(resolve(ownRoot,'scripts/dec026-compact-receipt-loss-hook.ts'))),assertions:controls.length,controls,exceptionClass,originalServiceVerified:ownVerified,allSelectedEligible:sum('ineligible')===0,conditionalFallbackCount:sum('ineligible'),transport:{byDirection:totals,transmissions:sum('sent'),receives:sum('received'),restored:sum('restored'),originalDataBytes:sum('originalDataBytes'),actualDataBytes:sum('actualDataBytes'),exactSavedDataBytes:sum('savedDataBytes'),ineligible:sum('ineligible'),ledgerOutstanding:awaiting.size,wsHeaderBytesAreFormulaNotSocketCounters:true},rpcStream:{all:streams(),offered:streams('offered-and-recovery')},comparison,driverSourceSha256:expectedDriver,wrapperSourceSha256:ownSource,codecSourceSha256:codecSource,ws:{entrypointSha256:wsSource,implementationSha256:wsImplementationSha},driver:driverResult??null,limits:['Explicit-process monkeypatch only; no product import or transport activation. Exact original bytes restored before all original WS message listeners/parsers.','Four original private DATA messages per RPC only; metadata, feed, admissions, actual limiters, fixed routes, TLS and deadlines retained.','Both raw and RSC1 arms perform local eligibility/roundtrip checks. Timing is an instrumented fixture sample, not performance qualification.','RSC1 binary/text and size observables require independent privacy/version/rollout review; any ineligible fallback disqualifies uniform-carrier claim.','Original per-RPC transient strict-close failures remain red and charged; observed proxy bytes are not a physical upper bound.','External driver source/dependencies pinned before/after, not copied into this commit. No full workload, content, native packet or production session qualification.']};
for(const rows of awaiting.values())for(const row of rows)row.raw.fill(0);awaiting.clear();hmacKey.fill(0);
originalWrite.call(process.stdout,JSON.stringify(result,null,2)+'\n');

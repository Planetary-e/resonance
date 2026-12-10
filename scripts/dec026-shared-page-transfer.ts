/** Independent finite transport cost for the frozen600s signed public recovery-page format. */
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { readFileSync,writeFileSync,mkdtempSync,existsSync,openSync,fsyncSync,closeSync,rmSync } from 'node:fs';
import { dirname,join,resolve,isAbsolute } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { generateIdentity,type Identity } from '../packages/core/src/index.js';
import { fixtureOriginBatches } from './dec026-feed-origin-batch.js';
import { openSharedPageEndpoint,transferSharedPages } from './dec026-shared-page-wire.js';

const args=process.argv.slice(2);assert(args.length===4&&args[0]==='--codec'&&args[2]==='--codec-sha');
const codecPath=resolve(args[1]),codecSha=args[3];assert(isAbsolute(args[1])&&/^[a-f0-9]{64}$/.test(codecSha));
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED,'0');
const hash=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(readFileSync(codecPath)),codecSha,'frozen encoder source');
const externalRoot=dirname(dirname(codecPath)),externalPaths=[codecPath,resolve(externalRoot,'packages/core/src/crypto.ts')];
const witnessPath=resolve(dirname(codecPath),'dec026-recovery-witness.ts');if(existsSync(witnessPath))externalPaths.push(witnessPath);
const externalBefore=externalPaths.map(path=>({path,sha256:hash(readFileSync(path))}));
type Meta={epoch:Buffer;sequence:number;from:number;to:number;issuedAt:number;expiresAt:number;previousDigest:Buffer;complete:boolean};
type Api={SUMMARY_PAGE_BYTES:number;SUMMARY_INTERVAL_MS:number;SUMMARY_RETAINED_PAGES:number;SUMMARY_TICKET_SLOTS:number;
 summaryDigest(bytes:Uint8Array):Buffer;recoveryTicket(key:Buffer,c:{front:string;direction:'inbox'|'sender-ack';interval:number;ordinal:number}):Buffer;
 encodeSummaryPage(input:Meta&{identity:Identity;tickets:readonly Buffer[]}):Buffer;decodeSummaryPage(bytes:Buffer,signer:string):Meta&{version:number;signer:string};
 matchSummaryRange(input:any):{origins:any[];allSummariesComplete:boolean}};
const api=await import(pathToFileURL(codecPath).href) as Api;
assert.equal(api.SUMMARY_PAGE_BYTES,1024);assert.equal(api.SUMMARY_INTERVAL_MS,600000);assert.equal(api.SUMMARY_RETAINED_PAGES,36);assert.equal(api.SUMMARY_TICKET_SLOTS,26);
const root=mkdtempSync(join(tmpdir(),'dec026-summary-transfer-')),began=performance.now();
const checks:string[]=[];function check(v:unknown,label:string){assert(v,label);checks.push(label);}
const frontCount=5,entryCount=3,clients=16,intervals=36,intervalMs=600000,historyMs=21600000,originMs=Date.now()-historyMs;
const setup=performance.now(),identities=Array.from({length:frontCount},()=>generateIdentity()),epochs=Array.from({length:frontCount},()=>randomBytes(16));
const keySetupMs=performance.now()-setup,signers=identities.map(i=>i.did),sourcePages=Array.from({length:frontCount},()=>[] as Buffer[]);
const creationStarted=performance.now(),cpu=process.cpuUsage();let ticketComputations=0;
for(let f=0;f<frontCount;f++){
 let previousDigest:Buffer=Buffer.alloc(32);
 for(let seq=1;seq<=intervals;seq++){
  // Two fresh synthetic grants per interval,13ordinals each; never reuse livewakeTicket or exceed16/grant.
  const keys=[randomBytes(32),randomBytes(32)],tickets=Array.from({length:26},(_,slot)=>{ticketComputations++;return api.recoveryTicket(keys[slot<13?0:1],{front:signers[f],direction:slot<13?'inbox':'sender-ack',interval:seq,ordinal:slot%13+1});});
  const from=originMs+(seq-1)*intervalMs,to=from+intervalMs;
  const raw=api.encodeSummaryPage({identity:identities[f],epoch:epochs[f],sequence:seq,from,to,issuedAt:to,expiresAt:to+historyMs+120000,previousDigest,complete:true,tickets});
  assert.equal(raw.length,1024);sourcePages[f].push(raw);previousDigest=api.summaryDigest(raw);keys.forEach(k=>k.fill(0));
 }
}
const creationMs=performance.now()-creationStarted,creationCpuUs=process.cpuUsage(cpu);
const common=Array.from({length:intervals},(_,i)=>Buffer.concat(sourcePages.map(front=>front[i])));
const context=():{sequence:number;digest:Buffer;epoch:Buffer}[]=>Array.from({length:5},(_,f)=>({sequence:0,digest:Buffer.alloc(32),epoch:epochs[f]}));
function rangePlan(pages:readonly (readonly Buffer[]|null)[],nowMs=Date.now()){
 return api.matchSummaryRange({pages,expected:{signers,checkpoints:context(),afterSequence:0,throughSequence:intervals,originMs,nowMs},lookup:()=>undefined,fallbackScopes:Array.from({length:5},()=>[])});
}
function verifier(){let next=1,checkpoints=context();return{accept(bytes:Buffer,sequence:number){
 assert.equal(sequence,next);assert.equal(bytes.length,5120);
 const now=Date.now(),latestClosed=originMs+36*intervalMs;
 assert(now>=latestClosed&&now-latestClosed<=120000,'fresh pinned full-range cut, not each historical page end');
 const after=[] as {sequence:number;digest:Buffer;epoch:Buffer}[];
 for(let f=0;f<5;f++){
  const raw=Buffer.from(bytes.subarray(f*1024,(f+1)*1024)),p=api.decodeSummaryPage(raw,signers[f]);
  assert(p.version===1&&p.complete&&p.sequence===sequence&&p.from===originMs+(sequence-1)*intervalMs&&p.to===originMs+sequence*intervalMs);
  assert(p.epoch.equals(checkpoints[f].epoch)&&p.previousDigest.equals(checkpoints[f].digest)&&p.issuedAt<=now&&now<p.expiresAt);
  after.push({sequence,digest:api.summaryDigest(raw),epoch:p.epoch});
 }
 checkpoints=after;next++; // Never commit a complete interval before all five independently verify.
 },complete(){return next===37&&checkpoints.every(p=>p.sequence===36);}};}

let servers:Awaited<ReturnType<typeof openSharedPageEndpoint>>[]=[];
try{
 // Pure negative controls use copies; none adds a transport run or exposes private scopes.
 check(rangePlan(sourcePages).allSummariesComplete,'allfive original fixed signed ranges decode');
 const short=sourcePages.map(p=>[...p]);short[2]=short[2].slice(0,-1);const missingPlan=rangePlan(short);check(!missingPlan.allSummariesComplete&&missingPlan.origins.filter(p=>p.kind==='scoped-recovery').map(p=>p.front).join()==='2','missing origin interval leaves onlythat origin unqualified');
 const corrupt=sourcePages.map(p=>p.map(b=>Buffer.from(b)));corrupt[1][10][128]^=1;const broken=rangePlan(corrupt);check(!broken.allSummariesComplete&&broken.origins[1].kind==='scoped-recovery','altered ticket bytes fail original signature');
 const repeated=sourcePages.map(p=>[...p]);repeated[0][1]=repeated[0][0];check(!rangePlan(repeated).allSummariesComplete,'duplicate signed page cannot replace nextinterval');
 const reordered=sourcePages.map(p=>[...p]);[reordered[4][3],reordered[4][4]]=[reordered[4][4],reordered[4][3]];check(!rangePlan(reordered).allSummariesComplete,'reordered authentic pages fail interval/chain');
 assert.throws(()=>api.decodeSummaryPage(sourcePages[0][0],signers[1]));checks.push('wrong expected origin signer fails');
 assert.throws(()=>api.decodeSummaryPage(sourcePages[0][0].subarray(1),signers[0]));checks.push('malformed encoded size fails');
 check(!rangePlan(sourcePages,originMs+historyMs+120001).allSummariesComplete,'stale pinned latestcut cannot certify complete range');
 const split=verifier();for(let i=0;i<18;i++)split.accept(common[i],i+1);check(!split.complete(),'halfinterval doesnot advance complete frontier');for(let i=18;i<36;i++)split.accept(common[i],i+1);check(split.complete(),'locally retained cursor can resume exact nextpublic interval');
 const cache=Array.from({length:3},()=>Array.from({length:5},()=>[] as Buffer[]));
 for(let f=0;f<5;f++)servers.push(await openSharedPageEndpoint(sourcePages[f]));
 const distributionStart=performance.now();
 const publication=await Promise.all(Array.from({length:15},async(_,id)=>{
  const entry=Math.floor(id/5),front=id%5;let previous:Buffer=Buffer.alloc(32);
  const row=await transferSharedPages({port:servers[front].port,after:0,through:36,expected:sourcePages[front],verify(bytes,sequence){
   const p=api.decodeSummaryPage(bytes,signers[front]);assert(p.sequence===sequence&&p.from===originMs+(sequence-1)*intervalMs&&p.to===originMs+sequence*intervalMs&&p.complete&&p.epoch.equals(epochs[front])&&p.previousDigest.equals(previous)&&p.issuedAt<=Date.now()&&Date.now()<p.expiresAt);
   previous=api.summaryDigest(bytes);
  },onVerified(bytes){cache[entry][front].push(Buffer.from(bytes));}});
  return{entry,front,...row};
 }));
 const publicationElapsedMs=performance.now()-distributionStart;
 await Promise.all(servers.map(s=>s.close()));servers=[];
 if(publication.some(r=>!r.complete)){console.log(JSON.stringify({kind:'finite-signed-sixhour-shared-page-transfer',qualified:false,componentTransferComplete:false,phase:'publication-incomplete',publication},null,2));process.exitCode=1;throw new Error('bounded public publication incomplete');}
 const cacheStarted=performance.now(),retained:Buffer[][]=[];
 for(let entry=0;entry<3;entry++){
  assert(cache[entry].every(p=>p.length===36));const rows=Array.from({length:36},(_,i)=>Buffer.concat(cache[entry].map(front=>front[i])));
  const snapshot=Buffer.concat(rows),path=join(root,'entry-'+entry+'.bin'),fd=openSync(path,'wx',0o600);try{writeFileSync(fd,snapshot);fsyncSync(fd);}finally{closeSync(fd);}
  const reopened=readFileSync(path);check(reopened.equals(snapshot),'cache image reopens byteexact after actualsource publication');
  retained.push(Array.from({length:36},(_,i)=>Buffer.from(reopened.subarray(i*5120,(i+1)*5120))));
 }
 const cacheWriteReopenMs=performance.now()-cacheStarted;
 check(retained.every(rows=>rows.every((r,i)=>r.equals(common[i]))),'allthreecaches retain theidentical sixhour interval');
 for(let e=0;e<3;e++)servers.push(await openSharedPageEndpoint(retained[e]));
 const replayStart=performance.now();
 const replay=await Promise.all(Array.from({length:16},async(_,client)=>{
  const entry=client%3,v=verifier();const row=await transferSharedPages({port:servers[entry].port,after:0,through:36,expected:common,verify:(b,s)=>v.accept(b,s)});
  return{client,entry,matchedRequestedInterval:v.complete(),...row};
 }));
 const replayElapsedMs=performance.now()-replayStart;
 const totals=(rows:readonly Awaited<ReturnType<typeof transferSharedPages>>[])=>({connections:rows.length,complete:rows.every(r=>r.complete),naturalClosePass:rows.every(r=>r.naturalClosePass),strictCloseFailures:rows.filter(r=>!r.naturalClosePass).length,
  acceptedBodyBytes:rows.reduce((n,r)=>n+r.acceptedBodyBytes,0),publicRequestBytes:rows.reduce((n,r)=>n+r.publicRequestBytes,0),upBytes:rows.every(r=>r.encryptedTcpUpBytes!==null)?rows.reduce((n,r)=>n+r.encryptedTcpUpBytes!,0):null,
  downBytes:rows.every(r=>r.encryptedTcpDownBytes!==null)?rows.reduce((n,r)=>n+r.encryptedTcpDownBytes!,0):null,totalTcpBytes:rows.every(r=>r.encryptedTcpBytes!==null)?rows.reduce((n,r)=>n+r.encryptedTcpBytes!,0):null});
 const pub=totals(publication),read=totals(replay),healthyComplete=pub.complete&&read.complete&&replay.every(r=>r.matchedRequestedInterval);
 // Separate owner-requested replica arm: one alternate for the exact same public range, never a protected read.
 const missing=(index:number,front:number)=>common.map((row,i)=>i===index?Buffer.concat([row.subarray(0,front*1024),row.subarray((front+1)*1024)]):Buffer.from(row));
 const badPrimary=await openSharedPageEndpoint(missing(7,2));servers.push(badPrimary);
 const badAlternate=await openSharedPageEndpoint(missing(11,2));servers.push(badAlternate);
 const attempt=async(port:number)=>{const v=verifier();const row=await transferSharedPages({port,after:0,through:36,expected:common,verify:(b,s)=>v.accept(b,s)});return{matchedRequestedInterval:v.complete(),...row};};
 const healedStart=performance.now(),healedPrimary=await attempt(badPrimary.port);assert(!healedPrimary.complete);const healedAlternate=await attempt(servers[0].port);
 const healed={case:'one-cache-missing-origin-page-healthy-alternate',primary:healedPrimary,alternate:healedAlternate,attempts:2,frontierComplete:healedAlternate.complete&&healedAlternate.matchedRequestedInterval,elapsedMs:performance.now()-healedStart};
 const incompleteStart=performance.now(),incompletePrimary=await attempt(badPrimary.port);assert(!incompletePrimary.complete);const incompleteAlternate=await attempt(badAlternate.port);
 const incomplete={case:'both-selected-copies-incomplete',primary:incompletePrimary,alternate:incompleteAlternate,attempts:2,frontierComplete:false,elapsedMs:performance.now()-incompleteStart};
 check(healed.frontierComplete,'one public alternate repairs copy loss only with all original signed bytes');check(!incompleteAlternate.complete&&!incompleteAlternate.matchedRequestedInterval,'two incomplete copies remain unknown after bounded twoattempts');
 const absentOrigins=sourcePages.map((pages,f)=>f===2?null:pages),originUnavailable=rangePlan(absentOrigins);check(!originUnavailable.allSummariesComplete&&originUnavailable.origins[2].kind==='scoped-recovery','replication doesnot synthesize an unavailable origin signature');
 const replicaRecovery={cases:[healed,incomplete],sourcePublicationRecharged:false,protectedReads:0,paidChainJoinMeasured:false,originAbsence:{allOriginSignaturesRequired:true,unavailableOriginPlanComplete:originUnavailable.allSummariesComplete,cacheMissProvesOriginNeverSigned:false,interpretation:'The two-copy failure proves no full interval here; it cannot distinguish cache loss from never-signed origin data. A second copy cannot create authentic origin bytes that were never signed.'}};
 if(healthyComplete)check(pub.acceptedBodyBytes===552960&&read.acceptedBodyBytes===2949120,'actual sourcecopy anddesktop bodies agreewith600s geometry');else checks.push('incomplete primary remains explicit; no geometry pass inferred');
 // Separately requested worst-phase live tail; original1040-byte five-origin record format only.
 const liveCreationStarted=performance.now(),liveCodec=fixtureOriginBatches(2),liveAfter=21600,liveTicks=719;
 assert.equal(liveCodec.recordSize,208);
 const liveRows=Array.from({length:liveTicks},(_,i)=>Buffer.concat(Array.from({length:5},(_,front)=>liveCodec.encode(front,liveAfter+i+1,randomBytes(128)))));
 const liveCreationMs=performance.now()-liveCreationStarted,liveEndpoint=await openSharedPageEndpoint(liveRows,liveAfter);servers.push(liveEndpoint);
 const liveReplayStart=performance.now();
 const liveTransfers=await Promise.all(Array.from({length:16},async(_,client)=>({client,...await transferSharedPages({port:liveEndpoint.port,after:liveAfter,through:liveAfter+liveTicks,expected:liveRows,verify(bytes,sequence){assert.equal(bytes.length,1040);for(let front=0;front<5;front++)liveCodec.decode(front,sequence,bytes.subarray(front*208,(front+1)*208));}})})));
 const liveTotals=totals(liveTransfers),liveElapsedMs=performance.now()-liveReplayStart;
 const liveTailReplay={ticks:719,after:liveAfter,through:liveAfter+719,clients:16,originRecordBytes:208,fiveOriginTickBytes:1040,creationMs:liveCreationMs,elapsedMs:liveElapsedMs,totals:liveTotals,rows:liveTransfers,
  existingLiveCodec:true,healthySourceDistributionRecharged:false,summaryToTailCutBindingMeasured:false,sixHourLiveScan:false,logicalContext:'Separate preinstalled live epoch/signers and requested absolute719tick interval; not a joint summary-to-live freshness/authority proof.'};
 check(liveTotals.acceptedBodyBytes===11964160&&liveTotals.complete,'one sixteen-client719tick tail transfers exactexisting signedlive bytes');
 for(const source of externalBefore)assert.equal(hash(readFileSync(source.path)),source.sha256,'encoder dependency changed during finite transfer');
 const paths=['scripts/dec026-shared-page-transfer.ts','scripts/dec026-shared-page-wire.ts','scripts/dec026-closed-stream-proxy.ts','scripts/dec026-feed-origin-batch.ts'];
 console.log(JSON.stringify({kind:'finite-signed-sixhour-shared-page-transfer',qualified:false,componentTransferComplete:healthyComplete,strictAllStreamsClosed:pub.naturalClosePass&&read.naturalClosePass,assertions:checks.length,checks,
  geometry:{logicalHistoryMs:historyMs,actualSixHourWait:false,intervalMs,intervals,fronts:5,caches:3,clients:16,pageBytes:1024,opaqueSlotsPerPage:26,createdPages:180,sourcePublicationCopies:540,desktopIntervalMessages:576},
  creation:{keySetupMs,encoderElapsedMs:creationMs,encoderCpuUs:creationCpuUs,createdSignedBodyBytes:184320,recoveryHmacComputations:ticketComputations,productionPublisherAndJournalWritesMeasured:false},
  publication:{elapsedMs:publicationElapsedMs,totals:pub,rows:publication},cache:{files:3,bytesPerFile:184320,totalBodyBytes:552960,writeAndReopenMs:cacheWriteReopenMs},
  reconnect:{elapsedMs:replayElapsedMs,totals:read,rows:replay},replicaRecovery,liveTailReplay,analyticOnly60SecondAlternative:{intervals:360,desktopBodyBytes:29491200,sourcePublicationBodyBytes:5529600,executed:false,exceedsHealthyMargin:true},
  wholeBeforeTeardownMs:performance.now()-began,source:[...paths.map(path=>({path,sha256:hash(readFileSync(path))})),...externalBefore.map(s=>({path:'external/'+s.path.split('/').slice(-2).join('/'),sha256:s.sha256}))],
  limits:['Real cryptographic180page encoding and actual15source/cache +16desktop fresh verifiedTLS transfers; allsixhoursare logical andbackdated, notwalltime.','Syntheticfull26new-domainrecoverytickets perpage, notlivewake tags. Actualjournalpublishertruthfulness, grants, eligibility andprotectedfollowups are notimplemented orpriced bythistransportcontrol.','Knownpinned signers/epochs/latestcut are preinstalled. Freshhead discovery,keyrotation,publisherrestart/powerloss, malicious omissions andsixhouravailability are notqualified.','Publication isafinitehistoryburst with actualwire/creationcost; notsixhourhealthy cadence,idle/NAT/keepaliveorreconnectionchurnmeasurement. Desktopon-demandreplay isseparate; originalfeedcostnotdeleted orcounted twice.','Cachefileexactreopen with knownverificationcontext; no processdeath/crashqualification. Clientvalidationadvances onlyknown public interval, notprotectedinbox coverage.','Sixteenunrelatedclientsuseemptylocalgrant lookup; per-keymatchingCPU/paidscopedreconciliation remainadditionalsemantics/cost.','EncryptedTCPpayload andstrictnaturalclose counters only; no nativepackets, IP/TCPheaders/retransmissions, physicalupperbound,K6/privacyorDEC026GO.']},null,2));
 if(!healthyComplete||!pub.naturalClosePass||!read.naturalClosePass||!liveTotals.complete||!liveTotals.naturalClosePass)process.exitCode=1;
}finally{await Promise.all(servers.map(s=>s.close()));rmSync(root,{recursive:true,force:true});}

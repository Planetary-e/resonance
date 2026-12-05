import { expect,it } from 'vitest';
import { IntegratedEvidenceAttributionError,EVIDENCE_CLOCK,IntegratedEvidenceSource,IntegratedEvidenceJournal,publicationEvidence,searchEvidence,exactSearchRequestId,mailboxEvidence,integratedSearchScope } from '../client-held-integrated-evidence.js';
function sources(count=5){let now=100;const source=Array.from({length:count},()=>new IntegratedEvidenceSource(()=>now));const journal=new IntegratedEvidenceJournal(source.map(s=>async cursor=>s.read(cursor)));return {source,journal,time:(value:number)=>{now=value;}};}

it('commits drained events before any worker continuation and never consumes another worker evidence',async()=>{
 const f=sources(2);f.source[0].record({kind:'publication',publicationId:'worker-B'});
 const a=f.journal.collect();const b=f.journal.collect();
 // B must not depend on A appending its result into a separate history later.
 await b;const observed=f.journal.snapshot();expect(observed).toHaveLength(1);await a;
 await f.journal.collect();expect(f.journal.size).toBe(1);
 expect(()=>{observed[0].publicationId='changed';}).toThrow();
 expect(()=>{(observed as any[]).push({});}).toThrow();
});

it('partial source failure cannot advance any cursor or lose previously read events',async()=>{
 const f=sources(2);let fail=true;const journal=new IntegratedEvidenceJournal(f.source.map((s,i)=>async cursor=>{if(i===1&&fail)throw Error('IPC failed');return s.read(cursor);}));
 f.source[0].record({kind:'publication',publicationId:'A'});f.source[1].record({kind:'publication',publicationId:'B'});
 await expect(journal.collect()).rejects.toThrow('IPC failed');expect(journal.snapshot()).toHaveLength(0);
 fail=false;await journal.collect();expect(journal.size).toBe(2);await journal.collect();expect(journal.size).toBe(2);
});

it('retains the shutdown tail once and rejects changed or lost final prefixes',async()=>{
 const f=sources(1);f.source[0].record({kind:'publication'});await f.journal.collect();f.time(200);f.source[0].record({kind:'mailbox-ack'});
 const final=f.source[0].read();await f.journal.finalize([final]);expect(f.journal.size).toBe(2);await f.journal.finalize([final]);expect(f.journal.size).toBe(2);
 const changed=structuredClone(final);(changed.events[0] as any).kind='changed';await expect(f.journal.finalize([changed])).rejects.toThrow('immutable prefix');
 await expect(f.journal.finalize([{schemaVersion:1,cursor:0,events:[]}])).rejects.toThrow('immutable prefix');
});

it.each(['sequence','clock','time','cursor'] as const)('rejects invalid %s evidence without accepting a partial source batch',async mode=>{
 const f=sources(1);f.source[0].record({kind:'publication'});const raw=structuredClone(f.source[0].read());
 if(mode==='sequence')raw.events[0].evidenceSequence=2;if(mode==='clock')raw.events[0].evidenceClock='wall';if(mode==='time')raw.events[0].monotonicAtMicros=-1;if(mode==='cursor')raw.cursor=2;
 const journal=new IntegratedEvidenceJournal([async()=>raw]);await expect(journal.collect()).rejects.toThrow();expect(journal.snapshot()).toHaveLength(0);
});

it('late background publication after the response cannot complete a four-replica foreground publication',async()=>{
 const f=sources();const w=f.journal.begin('publish','new',90);for(const s of f.source.slice(0,4))s.record({kind:'publication',publicationId:'new',operationSha256:'exact',status:'accepted'});
 f.journal.close(w,150);f.time(151);f.source[4].record({kind:'publication',publicationId:'new',operationSha256:'exact',status:'accepted'});await f.journal.collect();
 expect(new Set(publicationEvidence(f.journal,w,'new').map(x=>x.relayIndex)).size).toBe(4);expect(f.journal.snapshot()).toHaveLength(5);
 const old=f.journal.begin('publish','other',200);f.journal.close(old,250);expect(publicationEvidence(f.journal,old,'new')).toEqual([]);
});

it('repeated identical searches use disjoint response windows, while late rows cannot fill a missing result',async()=>{
 const f=sources();const scope=integratedSearchScope('public','pilot-static-v1');
 const first=f.journal.begin('search','same',90);for(const s of f.source)s.record({kind:'search',requestId:'Q',fingerprint:'F',itemType:'need',scope});f.journal.close(first,150);
 const second=f.journal.begin('search','same',190);f.time(200);for(const s of f.source.slice(0,4))s.record({kind:'search',requestId:'Q',fingerprint:'F',itemType:'need',scope});f.journal.close(second,250);
 f.time(251);f.source[4].record({kind:'search',requestId:'Q',fingerprint:'F',itemType:'need',scope});await f.journal.collect();
 expect(searchEvidence(f.journal,first,'F','public','pilot-static-v1','Q')).toHaveLength(5);expect(searchEvidence(f.journal,second,'F','public','pilot-static-v1','Q')).toHaveLength(4);
});

it('overlapping indistinguishable search windows cannot share relay rows as two positive operations',async()=>{
 const f=sources(1);const a=f.journal.begin('search','same',90),b=f.journal.begin('search','same',95);f.source[0].record({kind:'search'});
 f.journal.close(a,150);f.journal.close(b,160);await f.journal.collect();expect(()=>f.journal.select(a,()=>true)).toThrow('Ambiguous');expect(()=>f.journal.select(b,()=>true)).toThrow('Ambiguous');
});

it.each(['positive','late-commit','equal-commit','late-relay-ack','late-deposit','wrong-generation'] as const)('mailbox %s cannot borrow later or other-generation completion evidence',async mode=>{
 const f=sources();const w=f.journal.begin('mailbox','request',90),generation='G';
 for(const [i,s]of f.source.entries()){
  f.time(mode==='late-deposit'&&i>=2?301:100);s.record({kind:'mailbox-deposit',requestId:'R',generationId:mode==='wrong-generation'&&i>=2?'other':generation,status:'stored'});
 }
 f.time(mode==='late-relay-ack'?301:225);f.source[0].record({kind:'mailbox-ack',requestId:'R',generationId:generation,status:'acknowledged'});
 f.time(mode==='late-relay-ack'?302:250);f.source[0].record({kind:'mailbox-ack-fetch',requestId:'R',generationId:generation,status:'acknowledged'});f.journal.close(w,300);await f.journal.collect();
 const result=mailboxEvidence(f.journal,w,'R',generation,200,{evidenceAckClock:EVIDENCE_CLOCK,evidenceAckCommits:[{generationId:generation,monotonicAtMicros:mode==='late-commit'?301:mode==='equal-commit'?300:260}]});
 const complete=new Set(result.deposits.map(x=>x.relayIndex)).size>=3&&result.acknowledged.length>0&&result.fetched.length>0&&result.committed;
 expect(complete).toBe(mode==='positive');
});


it('exact signed search IDs separate overlapping identical fingerprints and refuse missing/ambiguous client attribution',async()=>{
 const f=sources();const scope=integratedSearchScope('public','pilot-static-v1');
 const a=f.journal.begin('search','same',90),b=f.journal.begin('search','same',95);
 const observed=(id:string)=>Array.from({length:5},(_,i)=>({requestId:id,relayId:'R'+i,fingerprint:'F',itemType:'need',scope,evidenceClock:EVIDENCE_CLOCK,monotonicAtMicros:100}));
 for(const source of f.source){source.record({kind:'search',requestId:'A',fingerprint:'F',itemType:'need',scope});source.record({kind:'search',requestId:'B',fingerprint:'F',itemType:'need',scope});}
 f.journal.close(a,150);f.journal.close(b,160);await f.journal.collect();
 const aid=exactSearchRequestId(observed('A'),a,'F','public','pilot-static-v1',5);const bid=exactSearchRequestId(observed('B'),b,'F','public','pilot-static-v1',5);
 f.journal.identify(a,aid);f.journal.identify(b,bid);
 expect(searchEvidence(f.journal,a,'F','public','pilot-static-v1',aid)).toHaveLength(5);expect(searchEvidence(f.journal,b,'F','public','pilot-static-v1',bid)).toHaveLength(5);
 expect(()=>exactSearchRequestId([],a,'F','public','pilot-static-v1',5)).toThrow(IntegratedEvidenceAttributionError);
 expect(()=>exactSearchRequestId([...observed('A'),...observed('B')],a,'F','public','pilot-static-v1',5)).toThrow('ambiguous');
 expect(()=>searchEvidence(f.journal,a,'F','public','pilot-static-v1','')).toThrow('Missing');
 expect(searchEvidence(f.journal,a,'F','public','pilot-static-v1','other')).toEqual([]);
});

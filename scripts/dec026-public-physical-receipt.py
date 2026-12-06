"""Reusable OFFLINE public physical receipt; never starts a socket or workload.

build PRIVATE_RUN FRESH_OUTPUT [--audit-scripts PATH]
verify PUBLIC_RECEIPT [--audit-scripts PATH]

Only whitelisted header/native evidence and fixed outcome/count fields are exported.
Full original-vs-projection strict/native equality is mandatory before replay data
can be called available. Incomplete inputs still produce an explicit partial receipt.
"""
import argparse,collections,gzip,hashlib,importlib.util,io,json,math,re,sys
from pathlib import Path
sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('physical_projection',ROOT/'scripts/dec026-physical-projection.py')
projection=importlib.util.module_from_spec(spec);spec.loader.exec_module(projection)
MAX_BYTES=64*1024*1024
KINDS={'publish','search','mailbox'}
OUTCOMES={'good','refused','retry','uncertain','deadline_exceeded','inconclusive'}
EVALUATIONS={'revisedBudgetNetworkPass','publicationVectorPlansPass','fixedPairsPass','sixGoodOffersPass','operationShapePass','exactReplayPass','failedAdmissionPass','contentPass','protectedDecisionPass','privateOperationPass','networkCoveragePass','semanticReconciliationPass','diskReconciliationPass','applicationRssPass','aggregateRssPass','startupRssPass','relayRssPass'}
REASONS={'coverage_mismatch','duplicate_connection','duplicate_event','conflicting_terminal_outcome','duplicate_lifecycle','unknown_semantic_label','invalid_semantic_cost','missing_connection','ambiguous_connection','observer_connection_changed','observer_sequence_gap','missing_terminal_lifecycle','invalid_terminal_lifecycle','lifecycle_byte_mismatch','transport_occurrence_mismatch','missing_or_incomplete_wire_oracle','missing_occurrence_digest_key','independent_occurrence_mismatch','missing_terminal_outcome','inner_measurement_mismatch','incomplete_connection','invalid_physical_bytes','missing_connection_lifecycle','missing_semantic_events','unmatched_or_duplicate_frame','frame_pair_mismatch','negative_residual'}

def sha(raw):return hashlib.sha256(raw).hexdigest()
def mapping(value):return value if isinstance(value,dict) else {}
def numeric(value):return type(value)in(int,float) and math.isfinite(value) and 0<=value<2**53

def encoded(value):return (json.dumps(value,indent=2)+'\n').encode()
def read(path):
    actual=path if path.is_file() else path.with_name(path.name+'.gz')
    assert actual.is_file() and actual.stat().st_size<=MAX_BYTES
    stored=actual.read_bytes()
    if actual.suffix=='.gz':
        with gzip.GzipFile(fileobj=io.BytesIO(stored)) as stream:raw=stream.read(MAX_BYTES+1)
    else:raw=stored
    assert len(raw)<=MAX_BYTES
    return json.loads(raw),{'storedSha256':sha(stored),'decodedSha256':sha(raw)},raw

def headers_only(value,audits):
    assert value['schemaVersion']==1 and isinstance(value['records'],list)
    assert isinstance(value['pcapHeaderHex'],str) and re.fullmatch('[a-fA-F0-9]{48}',value['pcapHeaderHex'])
    rows=[]
    for row in value['records']:
        item={key:projection.number(row[key]) for key in ('seconds','micros','originalBytes')}
        assert item['seconds']<2**32 and item['micros']<1000000
        text=row['headersHex'];assert isinstance(text,str) and len(text)<=512 and re.fullmatch('(?:[a-fA-F0-9]{2})+',text)
        rows.append({**item,'headersHex':text})
    clean={'schemaVersion':1,'pcapHeaderHex':value['pcapHeaderHex'],'records':rows,
        'boundary':'Ethernet/IP/TCP headers only; no TCP payload bytes'}
    sys.path.insert(0,str(audits.resolve()))
    import audit_native_smoke
    count,packets,_=audit_native_smoke.read_packet_metadata(clean)
    import ipaddress
    assert all(ipaddress.ip_address(e[0]).is_loopback for _,direction in packets for e in direction)
    return clean,count

def capture_only(value):
    source=value['capture'];result={key:projection.number(source[key]) for key in ('records','kernelDrops')}
    if numeric(source.get('bufferKiB')):result['bufferKiB']=source['bufferKiB']
    result['timestamps']='libpcap-kernel' if source.get('timestamps')=='libpcap-kernel' else 'not-attested'
    return result

def process_counts(export,result):
    groups={}
    for name in ('locals','relays'):
        rows=export.get(name)
        if isinstance(rows,list) and not all(isinstance(row,dict) for row in rows):rows=None
        groups['desktop' if name=='locals' else 'relay']=None if not isinstance(rows,list) else {
            'rootsReported':len(rows),'stopped':sum(r.get('stopped') is True for r in rows),
            'closureStatusUnknown':sum(type(r.get('stopped'))is not bool for r in rows),
            'evidenceAvailable':sum(r.get('evidenceAvailable') is True for r in rows),
            'evidenceStatusUnknown':sum(type(r.get('evidenceAvailable'))is not bool for r in rows)}
    memory=mapping(result.get('processTreeMemory')); safe={key:memory[key] for key in ('peakBytes','membersAtPeak','samples','finalLiveMembers','samplingErrors','peakRelativeMicros','maximumStartGapMicros','maximumScanMicros','observedExcessOver2GiB') if numeric(memory.get(key))}
    safe['observedRssWithin2GiB']=safe['peakBytes']<=2*1024**3 if 'peakBytes'in safe and safe.get('samples',0)>0 else None
    a=mapping(memory.get('attribution'));peak=mapping(a.get('aggregateHighWater'));roles=mapping(peak.get('byRoleBytes'))
    if roles and set(roles)=={'parent','desktop','relay','loader-helper','unknown'} and all(numeric(v) for v in roles.values()):
        consistent=numeric(peak.get('totalBytes')) and sum(roles.values())==peak['totalBytes']==memory.get('peakBytes')
        safe['attributionConsistent']=consistent
        if consistent:safe['aggregateHighWater']={'totalBytes':peak['totalBytes'],'byRoleBytes':roles,
            'phase':peak.get('phase') if peak.get('phase')in('setup','foreground','content','shutdown','post-shutdown','mixed','unknown') else 'unknown',
            'unallocatedBytes':peak.get('unallocatedBytes') if numeric(peak.get('unallocatedBytes')) else None}
    if type(a.get('overflow'))is bool:safe['attributionOverflow']=a['overflow']
    if type(a.get('phaseJournalAccepted'))is bool:safe['phaseJournalAccepted']=a['phaseJournalAccepted']
    return {'roots':groups,'independentMemory':safe}

def semantic_counts(export,artifact):
    partial=mapping(export.get('partialSemantic'));body=mapping(mapping(artifact.get('semantic')).get('relay') or partial.get('relay'))
    counts=collections.Counter();unknown=0
    for failure in body.get('failures',[]):
        reason=mapping(failure).get('reason')
        if isinstance(reason,str) and reason in REASONS:counts[reason]+=1
        else:unknown+=1
    for reason,count in (body.get('reasons') or {}).items():
        if type(count)is int and count>=0:
            if isinstance(reason,str) and reason in REASONS:counts[reason]+=count
            else:unknown+=count
    local=[]
    for ordinal,row in enumerate(mapping(artifact.get('semantic')).get('desktopLocal',[])):
        reasons=collections.Counter(f.get('reason') for f in row.get('failures',[]) if f.get('reason')in REASONS)
        local.append({'ownerOrdinal':ordinal,'valid':row.get('valid') if type(row.get('valid'))is bool else None,
            'physicalCoveragePass':row.get('physicalCoveragePass') if type(row.get('physicalCoveragePass'))is bool else None,'failureReasons':dict(reasons)})
    return {'sourceLedgerValid':body.get('valid') if type(body.get('valid'))is bool else None,
        'failureReasons':dict(counts),'unexportedReasonEvents':unknown,'local':local,
        'completeObservers':partial.get('completeObservers') if type(partial.get('completeObservers'))is bool else None}

def operations(artifact,source_candidate):
    records=artifact.get('operationRecords');result={'artifactAvailable':bool(artifact),'recordsAvailable':isinstance(records,list),
        'artifactCandidateMatches':None,'sourceArtifactPass':artifact.get('pass') if type(artifact.get('pass'))is bool else None}
    head=mapping(artifact.get('candidate')).get('head')
    if head is not None:result['artifactCandidateMatches']=head==source_candidate
    result['evaluation']={key:value for key,value in mapping(artifact.get('evaluation')).items() if key in EVALUATIONS and type(value)is bool}
    if isinstance(records,list):
        assert len(records)<=1002
        clean=[]
        for row in records:
            row=mapping(row)
            item={key:row[key] for key in ('sequence','worker','pair','latencyMs','offeredWaitMs','pairReadinessWaitMs') if numeric(row.get(key))}
            item.update(kind=row.get('kind') if isinstance(row.get('kind'),str) and row['kind']in KINDS else 'unrecognized',
                outcome=row.get('outcome') if isinstance(row.get('outcome'),str) and row['outcome']in OUTCOMES else 'unrecognized')
            clean.append(item)
        result['records']=clean;result['recordsObserved']=len(clean)
        result['outcomeCounts']=dict(collections.Counter(r['outcome'] for r in clean))
        result['kindCounts']=dict(collections.Counter(r['kind'] for r in clean))
        primary=[r for r in clean if r['outcome']!='retry']
        retries=[r for r in clean if r['outcome']=='retry']
        result['primaryOffersObserved']=len(primary);result['intentionalRetryRecordsObserved']=len(retries)
        result['primaryOutcomeCounts']=dict(collections.Counter(r['outcome'] for r in primary))
        result['primaryKindCounts']=dict(collections.Counter(r['kind'] for r in primary))
        seq=[r.get('sequence') for r in primary]
        result['sixDistinctPrimaryOffersObserved']=len(primary)==6 and set(seq)==set(range(6))
    source=mapping(artifact.get('operations'))
    result['sourceOperationCounts']={key:source[key] for key in ('submitted','started','completed','failed','good','refused','uncertain','inconclusive','deadlineExceeded','retried','retries') if numeric(source.get(key))}
    if isinstance(records,list):
        compared=[]
        for key in ('submitted','good'):
            if key in result['sourceOperationCounts']:compared.append(result['sourceOperationCounts'][key]==(result['primaryOffersObserved'] if key=='submitted' else result['primaryOutcomeCounts'].get('good',0)))
        result['sourceCountsAgreeWithPrimaryOffers']=all(compared) if compared else None
        if 'retries'in result['sourceOperationCounts']:result['sourceRetryCountAgrees']=result['sourceOperationCounts']['retries']==result['intentionalRetryRecordsObserved']
        result['countsEvidence']='reported by frozen evaluator; application signatures are not exported or reverified here'
    if artifact.get('measuredOperations')==0:
        result['sourceKind']='startup-only';result['measuredOperations']=0
    warmups=artifact.get('warmups')or mapping(artifact.get('processTree')).get('warmups')
    if isinstance(warmups,list):result['warmupCounts']={'observed':len(warmups),'ready':sum(mapping(r).get('ready')is True for r in warmups),
        'fiveExactCommits':sum(mapping(r).get('selected')==5 and mapping(r).get('exactCommits')==5 for r in warmups)}
    return result

def selected_artifact(raw,hashes):
    folder=raw/'artifacts'
    if not folder.is_dir():return {}
    paths=sorted(p for p in folder.iterdir() if re.fullmatch(r'client-held-session-preflight-[a-zA-Z0-9-]+\.json',p.name) and 'seed' not in p.name)
    assert len(paths)<=32
    choices=[]
    for ordinal,path in enumerate(paths):
        try:value,digest,_=read(path)
        except (OSError,ValueError,TypeError,AssertionError):continue
        hashes['application-artifact-'+str(ordinal)]=digest
        if isinstance(value,dict):choices.append(value)
    for predicate in (lambda x:isinstance(x.get('operationRecords'),list),lambda x:'measuredOperations'in x,lambda x:'failureClass'in x,lambda x:'operations'in x):
        for value in choices:
            if predicate(value):return value
    return {}

def build(raw,out,audits):
    assert not out.exists() or out.is_dir() and not any(out.iterdir()),'Public output must be fresh and empty'
    objects={};hashes={};missing=[]
    for name in ('edges','packet-metadata','result'):
        try:
            value,digest,_=read(raw/(name+'.json'));assert isinstance(value,dict)
            objects[name]=value;hashes[name]=digest
        except (OSError,ValueError,TypeError,AssertionError):missing.append(name)
    summary={'schemaVersion':1,'scope':'public-physical-receipt-only','qualificationEligible':False,'overallPass':False,
        'receiptStatus':'partial','sourceResultAvailable':'result'in objects,'missingOrInvalidPhysicalInputs':missing,
        'physical':{'replayAvailable':False,'nativeReconciled':False,'reason':'missing_or_invalid_inputs'},'privateApplicationDataPublished':False}
    artifact=selected_artifact(raw,hashes)
    source=objects.get('result',{});export=objects.get('edges',{})
    candidate=mapping(source.get('prerequisites')).get('candidate')or mapping(export.get('candidate')).get('head')
    summary['sourceReportedNativeReconciled']=source.get('nativeReconciled') if type(source.get('nativeReconciled'))is bool else None
    strict_report=mapping(source.get('originalStrict'))
    summary['sourceReportedStrictReconciled']=strict_report.get('nativeReconciled') if type(strict_report.get('nativeReconciled'))is bool else None
    summary['sourceCandidate']=candidate if isinstance(candidate,str) and re.fullmatch('[0-9a-f]{40}',candidate) else None
    code=source.get('evaluatorExit');summary['sourceEvaluatorExit']=code if type(code)is int and -2**31<code<2**31 else None
    summary['processes']=process_counts(export,source);summary['operations']=operations(artifact,summary['sourceCandidate'])
    summary['semantic']=semantic_counts(export,artifact)
    summary['contentReportedCounts']={k:v for k,v in mapping(artifact.get('content')).items() if k in ('submitted','good','failures') and numeric(v)}
    summary['captureOwnershipBoundsStatus']=source.get('captureOwnershipBounds') if source.get('captureOwnershipBounds')in ('complete','incomplete','unavailable') else 'unknown'
    try:
        bounds,digest,_=read(raw/'capture-ownership-bounds.json');hashes['capture-ownership-bounds']=digest
        own=mapping(bounds.get('ownership'));namespace=mapping(bounds.get('namespace'))
        summary['captureOwnershipSummary']={'complete':own.get('complete') if type(own.get('complete'))is bool else None,
            'registeredRoots':own.get('registeredRoots') if numeric(own.get('registeredRoots')) else None,
            'closedRoots':own.get('closedRoots') if numeric(own.get('closedRoots')) else None,
            'namespaceKernelTasks':{k:mapping(namespace.get(k)).get('kernelTasks') if numeric(mapping(namespace.get(k)).get('kernelTasks')) else None for k in ('beforeEvaluator','afterEvaluator')}}
    except (OSError,ValueError,TypeError,AttributeError,AssertionError):pass
    products={};report=None
    if not missing:
        try:
            projected=projection.project(export);metadata,count=headers_only(objects['packet-metadata'],audits);capture=capture_only(source)
            assert count==capture['records']
            original=projection.check_replay(export,projected,objects['packet-metadata'],capture,audits)
            clean=projection.check_replay(export,projected,metadata,capture,audits)
            assert original==clean,'Header projection changed strict or native replay'
            # Public reports are regenerated only from the public, typed inputs.
            report=projection.check_replay(projected,projected,metadata,capture,audits)
            assert report==clean
            products={'edges.json.gz':projected,'packet-metadata.json.gz':metadata,
                'result.json':{'scope':'sanitized-physical-replay-input','capture':capture,'evaluatorExit':summary['sourceEvaluatorExit']},
                'strict-audit.json.gz':report['strict'],'native-audit.json.gz':report['native']}
            summary['physical']={'replayAvailable':True,'projectionReplayIdentical':True,
                'strictReconciled':report['strict']['strictReconciled'],'nativeReconciled':report['native']['nativeReconciled'],
                'strictCaptureDirections':report['strict'].get('captureDirections'),'strictUnconsumedDirections':report['strict'].get('unconsumedDirections'),
                'nativeCaptureDirections':report['native'].get('captureDirections'),'nativeConsumedDirections':report['native'].get('consumedDirections'),
                'nativeUnconsumedDirections':report['native']['captureDirections']-report['native']['consumedDirections'] if report['native']['nativeReconciled'] else None,
                'mappedWorkloadIpBytes':report['native'].get('mappedWorkloadIpBytes'),
                'nativeFailure':report['native'].get('reconciliationFailure'),
                'agreesWithSourceNativeReport':report['native']['nativeReconciled']==summary['sourceReportedNativeReconciled'] if summary['sourceReportedNativeReconciled']is not None else None}
            summary['receiptStatus']='physical-closed' if report['native']['nativeReconciled'] else 'physical-rejected'
        except (OSError,ValueError,KeyError,TypeError,AssertionError):summary['physical']['reason']='projection_or_replay_unavailable'
    products['summary.json']=summary
    out.mkdir(parents=True,exist_ok=True)
    manifest={'schemaVersion':1,'privateInputSha256':hashes,'products':{},'projectionReplayIdentical':bool(report),
        'privacy':'Only typed header/native evidence, fixed enums, numeric counts and whole-file provenance hashes; raw application/event/key/log data omitted.',
        'auditSourceSha256':{name:sha((audits/name).read_bytes()) for name in ('audit_native_smoke.py','native_edge_repaired_audit.py','native_edge_capture.py','native_edge_reconciliation.py','run_native_preflight.py')},
        'exporterSha256':sha(Path(__file__).read_bytes()),'projectionSourceSha256':sha((ROOT/'scripts/dec026-physical-projection.py').read_bytes())}
    for name,value in products.items():
        plain=encoded(value);stored=gzip.compress(plain,mtime=0) if name.endswith('.gz') else plain
        (out/name).write_bytes(stored);manifest['products'][name]={'storedSha256':sha(stored),'decodedSha256':sha(plain),'storedBytes':len(stored)}
    (out/'manifest.json').write_bytes(encoded(manifest))
    return summary

def verify(root,audits):
    manifest=json.loads((root/'manifest.json').read_bytes())
    for name,digest in manifest['products'].items():
        value,observed,_=read(root/name)
        assert observed['storedSha256']==digest['storedSha256'] and observed['decodedSha256']==digest['decodedSha256']
    summary=json.loads((root/'summary.json').read_bytes())
    if summary['physical']['replayAvailable']:
        export=read(root/'edges.json')[0];metadata=read(root/'packet-metadata.json')[0];source=read(root/'result.json')[0]
        assert projection.project(export)==export
        assert headers_only(metadata,audits)[0]==metadata
        report=projection.check_replay(export,export,metadata,source['capture'],audits)
        assert report['strict']==read(root/'strict-audit.json')[0] and report['native']==read(root/'native-audit.json')[0]
        assert report['native']['nativeReconciled']==summary['physical']['nativeReconciled']
    else:assert summary['receiptStatus']=='partial' and not summary['physical']['nativeReconciled']
    assert summary['qualificationEligible'] is False and summary['overallPass'] is False
    return {'productHashesVerified':True,'physicalReplayReproduced':summary['physical']['replayAvailable'],
        'receiptStatus':summary['receiptStatus'],'nativeReconciled':summary['physical']['nativeReconciled']}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);commands=parser.add_subparsers(dest='command',required=True)
    b=commands.add_parser('build');b.add_argument('source',type=Path);b.add_argument('output',type=Path)
    v=commands.add_parser('verify');v.add_argument('receipt',type=Path)
    for p in (b,v):p.add_argument('--audit-scripts',type=Path,default=ROOT/'packages/eval/scripts')
    args=parser.parse_args();value=build(args.source,args.output,args.audit_scripts) if args.command=='build' else verify(args.receipt,args.audit_scripts)
    print(json.dumps(value,indent=2))

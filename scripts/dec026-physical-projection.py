"""Offline physical-only projection: drops semantic events, hashes and payload summaries.

The native/stream fields are selected and type checked, never recursively copied.
Original vs projected replay must be exactly equal before publishing a receipt.
"""
import copy, gzip, hashlib, importlib, ipaddress, json, math, pathlib, sys
sys.dont_write_bytecode=True
SAFE_INTEGER=2**53-1

def number(value, integer=True):
    assert type(value) in (int,float) and math.isfinite(value) and 0<=value<=SAFE_INTEGER
    assert not integer or type(value) is int
    return value

def flag(value):
    assert type(value) is bool
    return value

def tuple_only(value):
    if value is None:return None
    result={}
    for key in ('localAddress','remoteAddress'):
        address=value[key];assert isinstance(address,str) and ipaddress.ip_address(address).is_loopback
        result[key]=address
    for key in ('localPort','remotePort'):
        result[key]=number(value[key]);assert 0<result[key]<65536
    return result

def native_only(value):
    assert value['schemaVersion']==1 and value['boundary']=='linux-tcp-info-before-handle-close'
    assert value['failure'] in (None,'initial-unavailable','terminal-unavailable','identity-changed','invalid-counter')
    result={'schemaVersion':1,'boundary':'linux-tcp-info-before-handle-close','valid':flag(value['valid']),'failure':value['failure']}
    for stage in ('initial','terminal'):
        sample=value[stage]
        result[stage]=None if sample is None else {key:number(sample[key]) for key in ('state','outstanding','unsent','unread','sentBytes','repeatedBytes','receivedSequenceBytes','ackedSequenceBytes','beforeMicros','afterMicros')}
    for key in ('apiReadAtDestroy','apiWrittenAtDestroy','observationCalls'):result[key]=number(value[key])
    result['observationMicros']=number(value['observationMicros'],False)
    for key in ('readableEndedAtDestroy','writableFinishedAtDestroy'):result[key]=flag(value[key])
    return result

def connection_only(value, proxy):
    result={key:number(value[key]) for key in ('connectionId','observedAtMicros','closedAtMicros','clientBytesRead','clientBytesWritten','authoritativeBytes')}
    for key in ('backendConnected','complete'):result[key]=flag(value[key])
    result['clientTuple']=tuple_only(value['clientTuple'])
    result['relayTuple']=tuple_only(value['relayTuple'])
    result['lifecycle']={key:(None if value['lifecycle'][key] is None else number(value['lifecycle'][key])) for key in ('acceptedBytes','backendConnectedBytes','closedBytes')}
    if proxy:
        for key in ('backendConnectedAtMicros','backendBytesRead','backendBytesWritten'):result[key]=number(value[key])
        result['nativeDisposition']={side:native_only(value['nativeDisposition'][side]) for side in ('front','back')}
    return result

def project(value):
    assert value['schemaVersion']==1
    return {'schemaVersion':1,
        'edges':[[connection_only(row,True) for row in rows] for rows in value['edges']],
        'locals':[{'connections':[connection_only(row,False) for row in owner['connections']]} for owner in value['locals']]}

def check_replay(original, projected, metadata, capture, audit_path):
    sys.path.insert(0,str(audit_path.resolve()))
    strict=importlib.import_module('audit_native_smoke')
    runner=importlib.import_module('run_native_preflight')
    # Full result/counters, not merely a boolean or matching failure name.
    a=strict.audit(original,metadata,capture,8);b=strict.audit(projected,metadata,capture,8)
    assert a==b,'Projection changed strict audit diagnostic'
    a2=runner.reconcile_capture(original,metadata,capture,8);b2=runner.reconcile_capture(projected,metadata,capture,8)
    assert a2==b2,'Projection changed repaired native audit'
    return {'strict':a,'native':a2,'projectionReplayIdentical':True}

def self_test(value, metadata, capture, audit_path):
    projected=project(value);check_replay(value,projected,metadata,capture,audit_path)
    # Inject sensitive-looking unknown fields at every selected record boundary.
    injected=copy.deepcopy(value);marker='PRIVATE_SENTINEL_DO_NOT_EXPORT'
    injected['semanticEvidence']={'events':[marker]}
    for rows in injected['edges']:
        for row in rows:
            row['wireOracle']={'digests':[marker]};row['semanticEvents']=[marker]
            row['clientTuple']['untrusted']=marker
            for native in row['nativeDisposition'].values():
                native['identity']=marker
                if native['initial']:native['initial']['identity']=marker
    for owner in injected['locals']:
        owner['semanticEvidence']={'events':[marker]}
        for row in owner['connections']:row['semanticEvents']=[marker]
    assert project(injected)==projected and marker not in json.dumps(project(injected))
    negative=[]
    for mode in ('nonloopback','string-counter','unknown-native-failure'):
        changed=copy.deepcopy(value);row=changed['edges'][0][0]
        if mode=='nonloopback':row['clientTuple']['localAddress']='192.0.2.1'
        elif mode=='string-counter':row['clientBytesRead']=marker
        else:row['nativeDisposition']['front']['failure']=marker
        try:project(changed)
        except AssertionError:pass
        else:raise AssertionError('Projection accepted '+mode)
        negative.append(mode)
    return {'projectionReplayIdentical':True,'unknownFieldsAndInjectedSensitiveValuesDropped':True,'negativeControlsRejected':negative}

def setup_source_windows(startup, relay):
    rows=[row for row in startup['sourceWindows'] if row['relayIndex']==relay]
    assert len(rows)==1 and rows[0]['observed']
    return rows[0]['windows']

def build_setup(raw, audits, out):
    value=json.loads((raw/'edges.json').read_bytes())
    metadata=json.loads((raw/'packet-metadata.json').read_bytes())
    result=json.loads((raw/'result.json').read_bytes())
    startup_path=raw/'artifacts/client-held-session-preflight-pair-startup-control.json'
    startup=json.loads(startup_path.read_bytes())
    candidate='16fa74eb0158519d51cf4c8d630cfe37aeb75ab0'
    assert result['prerequisites']['candidate']==startup['candidate']['head']==candidate
    assert result['evaluatorExit']==0 and result['nativeReconciled'] and result['startupChecksPassed']
    assert startup['measuredOperations']==0 and startup['qualificationEligible'] is False
    assert len(startup['warmups'])==4 and all(x['ready'] and x['selected']==x['exactCommits']==5 and x['elapsedMs']<=10000 for x in startup['warmups'])
    projected=project(value);tests=self_test(value,metadata,result['capture'],audits)
    report=check_replay(value,projected,metadata,result['capture'],audits)
    assert report['native']['nativeReconciled'] and report['native']['captureDirections']==report['native']['consumedDirections']==1774
    count,packets,_=importlib.import_module('audit_native_smoke').read_packet_metadata(metadata)
    assert count==result['capture']['records']==25865 and result['capture']['kernelDrops']==0
    assert all(ipaddress.ip_address(ep[0]).is_loopback for _,direction in packets for ep in direction)
    # The complete private observer export is NEVER a publishable product.
    known_reasons={'missing_connection','missing_or_incomplete_wire_oracle','missing_semantic_events'}
    def ledger(value):
        reasons=value['reasons'];assert set(reasons)<=known_reasons
        return {'valid':flag(value['valid']),**{key:None if value[key] is None else number(value[key]) for key in ('physicalBytes','semanticBytes','residualBytes')},
            'reasons':{key:number(count) for key,count in reasons.items()},
            **({'byteCoverage':flag(value['byteCoverage'])} if 'byteCoverage' in value else {})}
    semantic={'completeObservers':flag(value['partialSemantic']['completeObservers']),
        'valid':flag(value['partialSemantic']['valid']),'relay':ledger(value['partialSemantic']['relay']),
        'local':[ledger(x) for x in value['partialSemantic']['local']]}
    rates=[]
    for i,relay in enumerate(value['relays']):
        assert relay['relayIndex']==i
        rows=[]
        for row in relay['rateLimits']:
            assert row['action'] in ('discovery','publish','search','replica')
            rows.append({'action':row['action'],'accepted':flag(row['accepted']),**{key:number(row[key]) for key in ('timestamp','windowExpiresAt','count')}})
        rates.append({'relayIndex':i,'role':'destination' if i<5 else 'entry','stopped':flag(relay['stopped']),
            'evidenceAvailable':flag(relay['evidenceAvailable']),'attempts':rows})
    # Compare pre-cleanup summarized epochs with the final independent gate ledger.
    import collections
    rate_summary=[]
    for i,relay in enumerate(rates):
        windows=collections.defaultdict(lambda: {'accepted':0,'rejected':0})
        for row in relay['attempts']:
            windows[row['action'],row['windowExpiresAt']]['accepted' if row['accepted'] else 'rejected']+=row['count']
        expected={(row['action'],row['expiresAt']):{'accepted':row['accepted'],'rejected':row['rejected']} for row in setup_source_windows(startup,i)}
        assert dict(windows)==expected, 'Rate epochs changed between setup observation and final stop'
        rate_summary.append({'relayIndex':i,'role':relay['role'],
            'acceptedDiscovery':sum(v['accepted'] for (action,_),v in windows.items() if action=='discovery'),
            'acceptedPublish':sum(v['accepted'] for (action,_),v in windows.items() if action=='publish'),
            'refusedUnits':sum(v['rejected'] for v in windows.values()),
            'maximumDiscoveryWindowUnits':max((v['accepted'] for (action,_),v in windows.items() if action=='discovery'),default=0),
            'windowEpochs':len({expiry for _,expiry in windows})})
    demand={'qualificationEligible':False,'rateEpochsEqualAtSetupAndFinalStop':True,'rates':rate_summary,
        'sourceBound':{'unlockUnitsPerPossibleEntry':10,'firstPublicationUnitsPerPossibleEntry':45,
            'fourUnlockPlusFourPublicationUnitsPerPossibleEntryAcrossAllWindows':220,
            'assumptions':'no observer policy; each configured probe and each lookup/write/readback route counted; no product maintenance bound implied'},
        'nominalSuccessfulRouteAggregate':{'bootstrapEntryUnits':40,'fourPublicationEntryUnitsWithoutReuse':180,
            'plannedForegroundEntryUnitsWithoutMaintenanceOrReuse':220,'observedAllLifecycleEntryDiscoveryUnits':sum(x['acceptedDiscovery'] for x in rate_summary[5:]),
            'observedDestinationDiscoveryUnits':sum(x['acceptedDiscovery'] for x in rate_summary[:5]),
            'backgroundDesktopRpcLabels':20,'backgroundDesktopContactLabels':20,'backgroundDesktopIndirectLabels':20,
            'netUnitsBelowForegroundPlusBackgroundNoReuseBaseline':20,
            'attribution':'aggregate identity only; no exact per-RPC reuse or global semantic coverage claim'}}
    # No key/digest, observer identifier, address, operation binding or raw error is exported.
    import collections
    observed=collections.Counter()
    for owner in value['locals']:
        for event in owner['semanticEvidence']['events']:
            if event['observerRole']=='desktop-client' and event['frameKind']=='raw' and event['direction']=='client_to_relay':
                labels=(event['phase'],event['operationKind'],event['trafficClass'])
                assert labels in {('contact-discovery','discovery','background'),('contact-discovery','discovery','cold'),
                    ('indirect-discovery','discovery','background'),('indirect-discovery','discovery','cold'),
                    ('private-entry-request','mailbox','background'),('private-entry-request','publish','cold'),('private-entry-request','search','cold')}
                observed[labels]+=1
    assert observed=={('contact-discovery','discovery','background'):20,('contact-discovery','discovery','cold'):70,('indirect-discovery','discovery','background'):20,('indirect-discovery','discovery','cold'):70,('private-entry-request','mailbox','background'):20,('private-entry-request','publish','cold'):20,('private-entry-request','search','cold'):40}
    aggregates={'qualifiedCoverage':False,'reason':'global relay semantic ledger invalid; aggregate labels are observations, not exact socket attribution',
        'desktopOutboundFrames':[{'phase':phase,'operationKind':kind,'trafficClass':traffic,'frames':count} for (phase,kind,traffic),count in sorted(observed.items())]}
    owners=[]
    for i,owner in enumerate(value['locals']):
        owners.append({'ownerOrdinal':i,**{key:flag(owner[key]) for key in ('registeredAtCreation','stopped','evidenceAvailable','evidenceFailed')},
            'cleanupFailurePresent':owner['cleanupFailure'] is not None,'localConnections':len(owner['connections'])})
    assert len(owners)==4 and all(x['stopped'] and x['evidenceAvailable'] and not x['evidenceFailed'] for x in owners)
    setup={key:startup[key] for key in ('scope','qualificationEligible','measuredOperations','elapsedMs','pairCount','allPairsReady','startupChecksPassed','windowsObserved','refusedUnits','warmups','sourceWindows','publishScheduler','discoveryScheduler')}
    setup['candidate']={'head':candidate,'relevantStatus':startup['candidate']['relevantStatus']}
    products={'edges.json.gz':projected,'strict-audit.json.gz':report['strict'],'native-audit.json.gz':report['native'],
        'projection-tests.json':tests,'partial-semantic.json':semantic,'rates.json':rates,'owners.json':owners,
        'setup.json':setup,'observed-frames.json':aggregates,'demand.json':demand}
    import re
    forbidden=re.compile(r'did:key:|pub_[A-Za-z0-9_-]{20}|mbx_[A-Za-z0-9_-]{20}|Bearer |"(?:exchangeDigest|frameDigest|destinationDigest|observerId|semanticEvents|wireOracle|publicationKey|privateKey|sessionToken)"')
    for obj in [metadata,result,*products.values()]:assert not forbidden.search(json.dumps(obj)), 'Unsafe publishable field'
    out.mkdir(parents=True,exist_ok=True)
    manifest={'schemaVersion':1,'originalFullPrivateEdgeSha256':hashlib.sha256((raw/'edges.json').read_bytes()).hexdigest(),
        'originalSetupSha256':hashlib.sha256(startup_path.read_bytes()).hexdigest(),
        'projectionReplayIdentical':True,'rawObserverEventsPublished':False,'products':{},
        'auditSourceSha256':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (audits/n for n in ('audit_native_smoke.py','native_edge_repaired_audit.py','native_edge_capture.py','native_edge_reconciliation.py','run_native_preflight.py'))}}
    for name,obj in products.items():
        data=(json.dumps(obj,indent=2)+'\n').encode();stored=gzip.compress(data,mtime=0) if name.endswith('.gz') else data
        (out/name).write_bytes(stored)
        manifest['products'][name]={'sha256':hashlib.sha256(stored).hexdigest(),'bytes':len(stored),'uncompressedSha256':hashlib.sha256(data).hexdigest()}
    for name in ('packet-metadata.json','result.json'):
        data=(raw/name).read_bytes();stored=gzip.compress(data,mtime=0);assert gzip.decompress(stored)==data
        (out/(name+'.gz')).write_bytes(stored)
        manifest['products'][name+'.gz']={'sha256':hashlib.sha256(stored).hexdigest(),'bytes':len(stored),'uncompressedSha256':hashlib.sha256(data).hexdigest(),'byteExactOriginal':True}
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    return tests

def check_public(root, audits):
    manifest=json.loads((root/'manifest.json').read_bytes())
    for name,row in manifest['products'].items():
        data=(root/name).read_bytes();assert hashlib.sha256(data).hexdigest()==row['sha256']
        plain=gzip.decompress(data) if name.endswith('.gz') else data
        assert hashlib.sha256(plain).hexdigest()==row['uncompressedSha256']
    def read(name):return json.loads(gzip.decompress((root/(name+'.gz')).read_bytes()))
    projected,metadata,result=map(read,('edges.json','packet-metadata.json','result.json'))
    tests=self_test(projected,metadata,result['capture'],audits)
    replay=check_replay(projected,projected,metadata,result['capture'],audits)
    assert replay['strict']==read('strict-audit.json')
    assert replay['native']==read('native-audit.json')
    for key,value in replay['native'].items():assert result[key]==value,'Replayed native proof differs from original result'
    return {'archiveHashesValid':True,'originalNativeResultReproduced':True,'captureDirections':replay['native']['captureDirections'],
        'mappedWorkloadIpBytes':replay['native']['mappedWorkloadIpBytes'],'projectionControls':tests}

if __name__=='__main__':
    assert len(sys.argv)==4,'RAW_RUN AUDIT_SCRIPTS OUTPUT or --check-public RECEIPT AUDIT_SCRIPTS'
    if sys.argv[1]=='--check-public':print(json.dumps(check_public(*map(pathlib.Path,sys.argv[2:])),indent=2))
    else:print(json.dumps(build_setup(*map(pathlib.Path,sys.argv[1:])),indent=2))

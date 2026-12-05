"""Offline, fail-closed archive of the retained 290ef71 startup failure.

Usage: python3 scripts/dec026-startup-failure-receipt.py RAW_RUN AUDIT_SCRIPTS OUTPUT
AUDIT_SCRIPTS is packages/eval/scripts at bf9afad (or byte-identical sources).
No sockets, workload, payload decoding, rate inference, or residual allocation.
"""
import collections, gzip, hashlib, importlib, ipaddress, json, pathlib, re, sys, tempfile
sys.dont_write_bytecode = True

def sha(data): return hashlib.sha256(data).hexdigest()
def load(path): return json.loads(path.read_bytes())
def store(path, value): path.write_text(json.dumps(value, indent=2) + '\n')
def archive(raw, audits, output):
    sys.path.insert(0, str(audits.resolve()))
    audit = importlib.import_module('audit_native_smoke')
    repaired = importlib.import_module('native_edge_repaired_audit')
    edges, metadata, result = [load(raw / n) for n in ('edges.json','packet-metadata.json','result.json')]
    assert result['prerequisites']['candidate'] == '290ef71ee39ac8ec574e7ff58d7418d13ff4028c'
    assert result['evaluatorExit'] == 124 and not result['nativeReconciled']
    # Header parser rejects any retained payload; endpoints must all be loopback.
    count, packets, _ = audit.read_packet_metadata(metadata)
    assert count == result['capture']['records'] == 21672
    assert result['capture']['kernelDrops'] == 0
    assert all(ipaddress.ip_address(ep[0]).is_loopback for _, direction in packets for ep in direction)
    assert len(edges['edges']) == 8 and edges['locals'] == []
    strict = audit.audit(edges, metadata, result['capture'], 8)
    assert strict['headerOnly'] and not strict['strictReconciled']
    assert (strict['captureDirections'],strict['consumedDirections'],strict['unconsumedDirections']) == (1478,1436,42)
    try: repaired.reconcile_repaired(edges,metadata,result['capture'],8)
    except (ValueError, KeyError, AssertionError, TypeError) as error:
        repaired_failure = type(error).__name__ + ': ' + str(error)
    else: raise AssertionError('Unexpected physical reconciliation success')
    assert repaired_failure == 'AssertionError: Unassociated capture direction'
    failure_path = next((raw/'artifacts').glob('*failure*'))
    interruption_path = next((raw/'artifacts').glob('*interruption*'))
    failure, interruption = load(failure_path), load(interruption_path)
    assert failure['candidate']['head'] == result['prerequisites']['candidate']
    assert failure['candidate']['relevantStatus'] == ''
    assert failure['error'].startswith('Desktop pair warm-up failed: ')
    snapshot = json.loads(failure['error'].split(': ',1)[1])
    publications = []
    for role, state in [('source','sourceState'),('target','targetState')]:
        api, publication = snapshot[role], snapshot[state]['publication']
        errors = publication['errors']
        kinds = collections.Counter('local_discovery_cooldown' if text.endswith('Relay discovery capacity cooldown active') else
            'peer_private_request_rejected_outcome_unknown' if text.endswith('Private route closed: 4008 private_request_rejected; outcome unknown: the destination may have accepted the operation') else 'unclassified' for text in errors)
        assert 'unclassified' not in kinds
        publications.append({'role':role,'httpStatus':api['status'],'apiStatus':api['body']['status'],
            'state':publication['state'],'selectedRelays':len(publication['selectedRelays']),
            'timing':api['evidenceTiming'],'errors':dict(kinds)})
    assert all(p['selectedRelays']==5 and p['apiStatus']=='pending' for p in publications)
    assert interruption['operations']['good'] == 0 and interruption['operations']['completed'] == 0
    assert all(d['completedRequests']==0 and d['grantedPendingOperations']==0 for d in interruption['schedulers'].values())
    row_errors = collections.Counter(e for row in strict['rows'] for e in row['errors'])
    back_errors = collections.Counter(e for row in strict['rows'] for e in row.get('sides',{}).get('back',{}).get('errors',[]))
    summary = {'schemaVersion':1,'qualificationEligible':False,'complete':False,'pass':False,
        'sourceCandidate':failure['candidate'],'requested':failure['requested'],'failureClass':failure['failureClass'],
        'stage':failure['stage'],'publications':publications,'perRelayRateEvidenceRetained':False,
        'goodOperations':0,'physicalAudit':{'headerOnly':True,'loopbackOnly':True,'captureRecords':count,
            'captureDirections':1478,'consumedDirections':1436,'unassociatedDirections':42,
            'proxyConnections':sum(map(len,edges['edges'])),'exportedLocalOwners':len(edges['locals']),
            'strictReconciled':False,'strictErrors':strict['errors'],'rowErrors':dict(row_errors),
            'backErrors':dict(back_errors),'repairedReconciled':False,'repairedFailure':repaired_failure},
        'limits':['No per-relay rate/window ledger: capacity and entry attribution unknown.',
            'Local cooldown errors are not five independently observed destination refusals.',
            'Peer close reason is not independently verified gate evidence.',
            '42 unmatched directions cannot be assigned bytes or semantic roles.',
            'Zero good operations: no bytes-per-good ratio or passing forecast.']}
    # Explicitly selected sanitized products only. Raw errors, stack, application logs,
    # signed indices, wallet files, payloads, and native binary never enter the archive.
    products = {'result.json':result,'summary.json':summary,'interruption.json':interruption,'strict-audit.json':strict}
    forbidden = re.compile(r'did:key:|pub_[A-Za-z0-9_-]{20}|mbx_[A-Za-z0-9_-]{20}|Bearer |"(?:sessionToken|publicationKey|privateKey|walletInventory|headersHexPayload)"')
    for obj in [edges, metadata, *products.values()]: assert not forbidden.search(json.dumps(obj)), 'Unsafe publishable field'
    output.mkdir(parents=True,exist_ok=True)
    archived = {}
    for name in ('edges.json','packet-metadata.json'):
        data = (raw/name).read_bytes(); compressed = gzip.compress(data,mtime=0)
        (output/(name+'.gz')).write_bytes(compressed)
        assert gzip.decompress(compressed)==data
        archived[name] = {'uncompressedBytes':len(data),'sha256':sha(data),'gzipBytes':len(compressed),'gzipSha256':sha(compressed)}
    # Preserve the supervisor's original result byte-for-byte, including both failures.
    (output/'result.json').write_bytes((raw/'result.json').read_bytes())
    for name,obj in products.items():
        if name=='strict-audit.json': (output/(name+'.gz')).write_bytes(gzip.compress((json.dumps(obj,indent=2)+'\n').encode(),mtime=0))
        elif name!='result.json': store(output/name,obj)
    audit_files=['audit_native_smoke.py','native_edge_repaired_audit.py','native_edge_capture.py','native_edge_reconciliation.py','run_native_preflight.py']
    store(output/'manifest.json',{'schemaVersion':1,'archive':archived,
        'resultSha256':sha((raw/'result.json').read_bytes()),
        'sanitizedProductSha256':{n:sha((output/n).read_bytes()) for n in ('summary.json','interruption.json','strict-audit.json.gz')},
        'excludedInputs':{p.name:{'sha256':sha(p.read_bytes()),'reason':'Application snapshots or raw logs may contain identifiers and signed payloads; hash only.'} for p in [failure_path,raw/'evaluator.log']},
        'interruptionOriginalSha256':sha(interruption_path.read_bytes()),
        'auditSourceSha256':{n:sha((audits/n).read_bytes()) for n in audit_files},
        'privacy':{'payloadBytesRetained':False,'addresses':'isolated loopback only; transport tuples/sequence metadata retained for exact audit',
            'rawApplicationErrorsRetained':False,'walletOrNativeBinaryRetained':False},
        'checks':['header parser rejects payload bytes','all packet endpoints loopback','capture count and zero drops',
            'fixed source candidate and clean relevant tree','both expected physical failures reproduced',
            'sanitized export forbidden-field scan','gzip roundtrip byte equality']})
    return summary['physicalAudit']

def self_test(raw, audits):
    with tempfile.TemporaryDirectory(prefix='dec026-receipt-positive-') as name:
        archive(raw,audits,pathlib.Path(name)/'out')
    rejected = []
    for mode in ('candidate','drops','payload','nonloopback'):
        with tempfile.TemporaryDirectory(prefix='dec026-receipt-negative-') as name:
            root = pathlib.Path(name)
            for item in ('edges.json','packet-metadata.json','result.json','artifacts'):
                (root/item).symlink_to(raw/item)
            item = 'packet-metadata.json' if mode in ('payload','nonloopback') else 'result.json'
            value = load(root/item); (root/item).unlink()
            if mode=='candidate': value['prerequisites']['candidate']='other'
            elif mode=='drops': value['capture']['kernelDrops']=1
            elif mode=='payload': value['records'][0]['headersHex']+='ff'
            else:
                data=bytearray.fromhex(value['records'][0]['headersHex'])
                data[26:30]=bytes((192,0,2,1));value['records'][0]['headersHex']=data.hex()
            store(root/item,value)
            try: archive(root,audits,root/'out')
            except (AssertionError,ValueError): pass
            else: raise AssertionError('Negative accepted: '+mode)
            assert not (root/'out').exists(), 'Negative wrote publication output'
            rejected.append(mode)
    return {'positiveFrozenFailureReproduced':True,'negativeControlsRejectedBeforePublication':rejected}

if __name__=='__main__':
    assert len(sys.argv)==4, __doc__
    if sys.argv[1]=='--self-test': print(json.dumps(self_test(*map(pathlib.Path,sys.argv[2:])),indent=2))
    else: print(json.dumps(archive(*map(pathlib.Path,sys.argv[1:])),indent=2))

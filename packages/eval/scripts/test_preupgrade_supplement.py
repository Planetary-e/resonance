from test_native_namespace_census import model_census
"""Offline synthetic input-model controls; never retrospectively attest the real run."""
import collections,copy,hashlib,json,sys,unittest,subprocess,tempfile
from pathlib import Path
from unittest.mock import patch
sys.dont_write_bytecode=True
from preupgrade_supplement import analyze,read_packet_metadata
from preupgrade_capture_bounds import CaptureOwnershipBounds,MARKERS
FIXTURE=Path(__file__).parent/'testdata/dec026_preupgrade_input_model.json'

def data():return copy.deepcopy(json.loads(FIXTURE.read_bytes()))
def events(value):
    return [e for kind in ('locals','relays') for o in value['export'][kind] for e in o['semanticEvidence']['events']]
def clients(value):return [e for e in events(value) if e['observerRole']=='desktop-client' and e['frameKind']=='lifecycle']
def server(value,index):return next(e for e in events(value) if e['observerId']=='control-server-'+str(index))
def asym(value):
    c=clients(value)[1];s=server(value,1);p=copy.deepcopy(c['transportLifecycle']['protocol'])
    p.update(source='relay-http-server',httpObserved=True,upgradeObserved=True,webSocketEstablished=True,
        monotonicConnectedMicros=p['monotonicConnectedMicros']+1,monotonicClosedMicros=p['monotonicClosedMicros']+1)
    s['transportLifecycle']['protocol']=p

def bounds(value):
    ps=[e['transportLifecycle']['protocol'] for e in events(value) if e.get('transportLifecycle',{}).get('protocol')]
    packets=value['metadata']['records'];wall=[t for p in ps for t in (p['startedAtMicros'],p['closedAtMicros'])]
    wall.extend(p['seconds']*1000000+p['micros'] for p in packets)
    mono=[t for p in ps for t in (p['monotonicStartedMicros'],p['monotonicClosedMicros'])]
    lowm,highm=min(mono)-1000,max(mono)+1000;loww,highw=min(wall)-1000,max(wall)+1000
    points=[(lowm,loww),(lowm+1,loww+1),(lowm+2,loww+2),(highm,highw),(highm+1,highw+1),(highm+2,highw+2)]
    ticks=iter({'monotonicMicros':m,'wallMicros':w} for m,w in points)
    recorder=CaptureOwnershipBounds(lambda:next(ticks))
    for name in MARKERS[:3]:recorder.mark(name)
    roots=1+len(value['export']['edges'])+len(value['export']['locals'])
    recorder.closed(registered_roots=roots,closed_roots=roots,live_members=0,errors=0,complete_group_census=True)
    for name in MARKERS[-2:]:recorder.mark(name)
    eraw=json.dumps(value['export']).encode();mraw=json.dumps(value['metadata']).encode()
    result=recorder.finish(export_bytes=eraw,metadata_bytes=mraw,candidate=value['export']['candidate']['head'])
    result['ownership']['evaluatorPid']=9
    result['namespace']={key:model_census() for key in ('beforeEvaluator','afterEvaluator')}
    for key,census in result['namespace'].items():
        low=result['markers']['captureReady' if key=='beforeEvaluator' else 'ownedStartAfter']['monotonicMicros']
        high=result['markers']['ownedStartBefore' if key=='beforeEvaluator' else 'ownedEnd']['monotonicMicros']
        proof=census['threadCensus']
        proof['before'].update(beforeMicros=low,afterMicros=low)
        proof['counter'].update(beforeMicros=low,afterMicros=high)
        proof['after'].update(beforeMicros=high,afterMicros=high)
    return result
def run(value,proof=True):
    return analyze(value['export'],value['metadata'],value['result'],bounds(value) if proof else None)
def target(report,index=0):return report['sockets'][index]

class SupplementTests(unittest.TestCase):
    def test_missing_outer_brackets_never_supports_a_socket(self):
        report=run(data(),False)
        self.assertTrue(report['physical']['valid']);self.assertEqual(report['supportedSockets'],0)
        self.assertEqual(report['unknownSockets'],4)
        self.assertTrue(all(x['uniqueObservedKernelJoin'] for x in report['sockets']))
        self.assertFalse(report['fullSemanticPass']);self.assertTrue(report['historicalSemanticResultUnchanged'])
    def test_conditional_brackets_allow_three_pre_tls_but_missing_server_state_stays_unknown(self):
        report=run(data());self.assertEqual(report['supportedSockets'],3)
        self.assertEqual(target(report,1)['reason'],'missing_endpoint_protocol_attestation')
    def test_fabricated_positive_asymmetric_attestation_is_a_separate_input_model_only(self):
        value=data();asym(value);report=run(value)
        self.assertEqual(report['supportedSockets'],4)
        self.assertEqual(target(report,1)['classification'],'asymmetric-upgrade-zero-data')
        self.assertTrue(all(x['allTransportBytesRemainCharged'] for x in report['sockets']))
        self.assertFalse(report['qualificationEligible'])
    def test_clock_capture_and_owned_lifetime_negatives(self):
        for mode in ('binding','late-ready','early-stop','unclosed-owner','group-census','errors','count','endpoint-outside'):
            with self.subTest(mode=mode):
                value=data();proof=bounds(value)
                if mode=='binding':proof['binding']['metadataSha256']='0'*64
                if mode=='late-ready':proof['markers']['captureReady']['monotonicMicros']=proof['markers']['ownedStartAfter']['monotonicMicros']+1
                if mode=='early-stop':proof['markers']['captureStopAfter']['wallMicros']=1
                if mode=='unclosed-owner':value['export']['locals'][0]['stopped']=False;proof=bounds(value)
                if mode=='group-census':proof['ownership']['complete']=False
                if mode=='errors':proof['ownership']['errors']=1
                if mode=='count':proof['ownership']['closedRoots']-=1
                if mode=='endpoint-outside':
                    # Brackets remain ordered, but connected endpoint starts before collector readiness.
                    c=clients(value)[0]['transportLifecycle']['protocol'];c['monotonicStartedMicros']=proof['markers']['captureReady']['monotonicMicros']-1;proof=bounds(value)
                    proof['markers']['captureReady']['monotonicMicros']=c['monotonicStartedMicros']+1
                    proof['markers']['ownedStartBefore']['monotonicMicros']=c['monotonicStartedMicros']+2
                    proof['markers']['ownedStartAfter']['monotonicMicros']=c['monotonicStartedMicros']+3
                report=analyze(value['export'],value['metadata'],value['result'],proof)
                if mode=='endpoint-outside':self.assertEqual(target(report)['status'],'unknown')
                else:self.assertEqual(report['supportedSockets'],0)
    def test_namespace_missing_extra_process_and_collector_reuse_are_unknown(self):
        for mode in ('missing','extra-process','not-pid-one','changed-collector','duplicate-pid','error','incomplete','sample-error','task-three','not-root','collector-zombie','collector-unknown','missing-evaluator','duplicate-root','misplaced-census','reused-collector-birth'):
            with self.subTest(mode=mode):
                value=data();proof=bounds(value)
                if mode=='missing':proof.pop('namespace')
                elif mode=='sample-error':value['result']['processTreeMemory']['samplingErrors']=1
                elif mode=='missing-evaluator':proof['ownership'].pop('evaluatorPid')
                elif mode=='duplicate-root':proof['ownership']['evaluatorPid']=value['export']['locals'][0]['pid']
                else:
                    n=proof['namespace']['afterEvaluator']
                    if mode=='misplaced-census':
                        for side in ('before','counter','after'):
                            n['threadCensus'][side]['beforeMicros']=1;n['threadCensus'][side]['afterMicros']=1
                    elif mode=='reused-collector-birth':
                        for side in ('before','after'):
                            n['threadCensus'][side]['processes'][1]['birthTicks']+=1
                            n['threadCensus'][side]['processes'][1]['threads'][0]['birthTicks']+=1
                    elif mode=='extra-process':n['livePids'].append(17)
                    elif mode=='not-pid-one':n['supervisorPid']=2
                    elif mode=='changed-collector':n.update(capturePid=9,livePids=[1,9])
                    elif mode=='duplicate-pid':n['livePids']=[1,8,8]
                    elif mode=='error':n['error']='OSError'
                    elif mode=='task-three':n['kernelTasks']=3
                    elif mode=='not-root':n['dedicatedV2Root']=False
                    elif mode=='collector-zombie':n['collectorStateAfterCounter']='Z'
                    elif mode=='collector-unknown':n['collectorStateAfterCounter']='?'
                    else:n['complete']=False
                report=analyze(value['export'],value['metadata'],value['result'],proof)
                self.assertTrue(report['physical']['valid']);self.assertEqual(report['supportedSockets'],0)
    def test_malformed_bounds_retain_independent_physical_evidence(self):
        for proof in (None,[],{'markers':[]},{'schemaVersion':1,'clock':'linux-monotonic-micros-and-unix-micros','markers':None}):
            value=data();report=analyze(value['export'],value['metadata'],value['result'],proof)
            self.assertTrue(report['physical']['valid']);self.assertEqual(report['supportedSockets'],0)
    def test_cli_malformed_and_absent_sidecars_keep_physical_result(self):
        for mode in ('malformed','absent'):
            with self.subTest(mode=mode),tempfile.TemporaryDirectory(prefix='dec026-offline-cli-') as name:
                root=Path(name);value=data()
                for filename,key in (('edges.json','export'),('packet-metadata.json','metadata'),('result.json','result')):
                    (root/filename).write_text(json.dumps(value[key]))
                sidecar=root/'bounds.json'
                if mode=='malformed':sidecar.write_text('{')
                output=root/'safe.json'
                result=subprocess.run([sys.executable,str(Path(__file__).parent/'preupgrade_supplement.py'),str(root),'--bounds',str(sidecar),'--output',str(output)],capture_output=True)
                self.assertEqual(result.returncode,0,result.stderr.decode())
                report=json.loads(output.read_text());self.assertTrue(report['physical']['valid']);self.assertEqual(report['supportedSockets'],0)

    def test_duplicate_sequence_lifecycle_and_role_ownership_are_unknown(self):
        for mode in ('sequence','duplicate-lifecycle','duplicate-observer','wrong-role','other-owner','socket-change'):
            with self.subTest(mode=mode):
                value=data();owner=value['export']['locals'][0];es=owner['semanticEvidence']['events'];original=copy.deepcopy(es)
                if mode=='sequence':es[-1]['sequence']=4
                elif mode=='duplicate-lifecycle':es.append(copy.deepcopy(es[-1]))
                elif mode=='duplicate-observer':
                    for e in original:e['observerId']='duplicate-role-observer'
                    es.extend(original)
                elif mode=='wrong-role':
                    for e in es:e['observerRole']='relay-outbound'
                elif mode=='other-owner':value['export']['locals'][1]['semanticEvidence']['events'].extend(original)
                else:es[0]['socket']['remotePort']+=1
                self.assertEqual(target(run(value))['status'],'unknown')
    def test_true_connected_and_native_role_attestations_required(self):
        for mode in ('not-connected','null-connect','reversed-role','front-back-alias','server-not-connected'):
            with self.subTest(mode=mode):
                value=data();c=clients(value)[0]['transportLifecycle']['protocol']
                if mode=='not-connected':c['tcpConnected']=False
                elif mode=='null-connect':c['monotonicConnectedMicros']=None
                elif mode=='reversed-role':
                    for e in value['export']['locals'][0]['semanticEvidence']['events']:
                        t=e['socket'];e['socket']={**t,'localAddress':t['remoteAddress'],'localPort':t['remotePort'],'remoteAddress':t['localAddress'],'remotePort':t['localPort']}
                elif mode=='server-not-connected':server(value,0)['transportLifecycle']['protocol']['tcpConnected']=False
                else:
                    r=value['export']['edges'][5][0];r['relayTuple']=copy.deepcopy(r['clientTuple'])
                proof=None if mode=='null-connect' else bounds(value)
                if mode=='null-connect':
                    c['monotonicConnectedMicros']=c['monotonicStartedMicros'];proof=bounds(value);c['monotonicConnectedMicros']=None
                    proof['binding']['edgesSha256']=hashlib.sha256(json.dumps(value['export']).encode()).hexdigest()
                report=analyze(value['export'],value['metadata'],value['result'],proof)
                self.assertTrue(not report['physical']['valid'] or target(report)['status']=='unknown')
    def test_data_incomplete_frame_and_missing_lifecycle_are_not_zero_data(self):
        for mode in ('raw','wire-message','partial-frame','control-only-valid','server-protocol-missing','client-established'):
            with self.subTest(mode=mode):
                value=data();asym(value);s=server(value,1);c=clients(value)[1]
                if mode=='raw':
                    owner=value['export']['locals'][2];raw=copy.deepcopy(c);raw['frameKind']='raw';raw['frameBytes']=1;raw['sequence']=2;raw.pop('transportLifecycle');c['sequence']=3;owner['semanticEvidence']['events'].append(raw)
                elif mode=='wire-message':s['transportLifecycle']['wire']['received']['messages']=1
                elif mode=='partial-frame':s['transportLifecycle']['wire']['valid']=False
                elif mode=='control-only-valid':s['transportLifecycle']['wire']['sent']['controls']=1
                elif mode=='server-protocol-missing':s['transportLifecycle'].pop('protocol')
                else:c['transportLifecycle']['protocol']['webSocketEstablished']=True
                report=run(value)
                if mode=='control-only-valid':self.assertEqual(target(report,1)['status'],'supplement-supported')
                elif mode=='client-established':self.assertEqual(report['supportedSockets'],3)
                else:self.assertEqual(target(report,1)['status'],'unknown')
    def test_singleton_constraint_independently_rejects_reused_kernel_tuple(self):
        value=data();count,packets,tracker=read_packet_metadata(value['metadata'])
        row=value['export']['edges'][5][0];t=tuple(sorted(((row['clientTuple']['localAddress'],row['clientTuple']['localPort']),(row['clientTuple']['remoteAddress'],row['clientTuple']['remotePort']))))
        tracker.by_tuple[t].append(copy.copy(tracker.by_tuple[t][0]))
        with patch('preupgrade_supplement.read_packet_metadata',return_value=(count,packets,tracker)):
            report=run(value)
        self.assertTrue(report['physical']['valid']);self.assertEqual(target(report)['reason'],'reused_or_missing_whole_capture_tuple')
    def test_physical_bijection_drop_gap_and_native_change_cannot_be_bypassed(self):
        for mode in ('drop','gap','native-counter','duplicate-export'):
            with self.subTest(mode=mode):
                value=data()
                if mode=='drop':value['result']['capture']['kernelDrops']=1
                elif mode=='gap':value['metadata']['records'].pop()
                elif mode=='native-counter':value['export']['edges'][5][0]['nativeDisposition']['front']['apiReadAtDestroy']+=1
                else:value['export']['edges'][5].append(copy.deepcopy(value['export']['edges'][5][0]))
                report=run(value);self.assertFalse(report['physical']['valid']);self.assertFalse(report['sockets'])
    def test_observer_errors_and_overflow_do_not_become_empty_success(self):
        for field in ('observerErrors','observerOverflow'):
            value=data();value['export']['locals'][0]['semanticEvidence'][field]=['failure'] if field=='observerErrors' else True
            report=run(value);self.assertFalse(report['observerPrerequisite']['valid'])

if __name__=='__main__':unittest.main()

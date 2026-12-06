import copy,json,unittest
from pathlib import Path
from native_edge_repaired_audit import late_closed_read,NativeBracketLifetimes,reconcile_repaired
from native_edge_reconciliation import reconcile_direction,DispositionMismatch
from native_edge_capture import read_packet_metadata
from tcp_lifetimes import TcpLifetimes,Lifetime,CaptureAmbiguity
from test_native_edge_reconciliation import fixture


def mapping_fixture():
    tracker=TcpLifetimes();rows=[]
    def add(direction,start,end):
        flow=Lifetime(len(rows)+sum(len(x)for x in tracker.by_tuple.values())+1,direction,start,end,reset=True)
        tracker.by_tuple.setdefault(tuple(sorted(direction)),[]).append(flow)
    back=(('127.0.0.1',2000),('127.0.0.1',3000))
    def tuple_json(d):return dict(localAddress=d[0][0],localPort=d[0][1],remoteAddress=d[1][0],remotePort=d[1][1])
    for i,start in enumerate((100,300)):
        front=(('127.0.0.1',4000),('127.0.0.1',5000+i));add(front[::-1],start,start+100);add(back,start,start+100)
        sample=lambda:{'valid':True,'initial':{'beforeMicros':start+20,'afterMicros':start+25},'terminal':{'beforeMicros':start+80,'afterMicros':start+81}}
        rows.append({'clientTuple':tuple_json(front),'relayTuple':tuple_json(back),'observedAtMicros':start+10,
                     'backendConnectedAtMicros':start-1,'closedAtMicros':500,'complete':True,
                     'nativeDisposition':{'front':sample(),'back':sample()}})
    return tracker,{'edges':[rows],'locals':[]}


class RepairedAuditTest(unittest.TestCase):
    def test_fin_after_native_snapshot_has_independent_causal_chain(self):
        report,local,remote=fixture(33);local['trace'][1]['time_us']=55
        self.assertTrue(late_closed_read(local,remote,200,report['terminal']))
        with self.assertRaises(DispositionMismatch):reconcile_direction(report,local,remote)
    def test_each_causal_component_is_required(self):
        for mode in ('fin-in-snapshot','fin-after-data','fin-does-not-cover-all-sent','fin-prefix-ack','data-prefix-gap','data-before-snapshot','data-fin-ack','reset-before-data','reset-wrong-sequence','no-reset','no-fin'):
            with self.subTest(mode=mode):
                report,local,remote=fixture(33);local['trace'][1]['time_us']=55
                if mode=='fin-in-snapshot':local['trace'][1]['time_us']=50
                if mode=='fin-after-data':local['trace'][1]['time_us']=61
                if mode=='fin-does-not-cover-all-sent':local['trace'][1]['seq']-=1
                if mode=='fin-prefix-ack':local['trace'][1]['ack']+=1
                if mode=='data-prefix-gap':remote['trace'][1]['seq']+=1
                if mode=='data-before-snapshot':remote['trace'][1]['time_us']=50
                if mode=='data-fin-ack':remote['trace'][1]['ack']+=1
                if mode=='reset-before-data':local['trace'][-1]['time_us']=59
                if mode=='reset-wrong-sequence':local['trace'][-1]['seq']+=1
                if mode=='no-reset':local['trace'].pop()
                if mode=='no-fin':local['trace'].pop(1)
                self.assertFalse(late_closed_read(local,remote,200,report['terminal']))
    def test_native_bracket_resolves_reuse_when_js_timestamp_precedes_syn(self):
        tracker,export=mapping_fixture();mapper=NativeBracketLifetimes(tracker,export)
        first,second=export['edges'][0];direction=(('127.0.0.1',2000),('127.0.0.1',3000))
        self.assertNotEqual(mapper.match(direction,first['backendConnectedAtMicros'],500),mapper.match(direction,second['backendConnectedAtMicros'],500))
    def test_bracket_and_identity_distinguishing_negatives(self):
        for mode in ('overlap','swap','stale','future','offset','cross-future','missing','unclosed','duplicate'):
            with self.subTest(mode=mode):
                tracker,export=mapping_fixture();a,b=export['edges'][0];sample=a['nativeDisposition']['back'];other=b['nativeDisposition']['back']
                if mode=='overlap':sample['initial']={'beforeMicros':190,'afterMicros':320}
                if mode=='swap':sample['initial'],other['initial']=other['initial'],sample['initial']
                if mode=='stale':other['initial']=copy.deepcopy(sample['initial'])
                if mode=='future':sample['initial']=copy.deepcopy(other['initial'])
                if mode=='offset':sample['initial']={'beforeMicros':220,'afterMicros':225}
                if mode=='cross-future':sample['terminal']={'beforeMicros':350,'afterMicros':351}
                if mode=='missing':sample['valid']=False
                if mode=='unclosed':next(iter(tracker.by_tuple.values()))[0].reset=False
                if mode=='duplicate':export['edges'][0].append(copy.deepcopy(a))
                with self.assertRaises(CaptureAmbiguity):NativeBracketLifetimes(tracker,export)
    def test_actual_retained_fin_after_snapshot_requires_its_sequence_chain(self):
        root=Path(__file__).resolve().parents[3]
        case=json.loads((root/'docs/handover/2026-12-05/dec026-smoke-physical-audit/real-late-case.json').read_text())
        self.assertTrue(late_closed_read(case['local'],case['remote'],case['report']['terminal']['receivedSequenceBytes'],case['report']['terminal']))
        with self.assertRaisesRegex(DispositionMismatch,'unexplained_post_close_payload'):
            reconcile_direction(case['report'],case['local'],case['remote'])
        changed=copy.deepcopy(case);changed['local']['trace']=[p for p in changed['local']['trace'] if not p['flags']&4]
        self.assertFalse(late_closed_read(changed['local'],changed['remote'],changed['report']['terminal']['receivedSequenceBytes'],changed['report']['terminal']))
    def test_reusable_boundary_rejects_drop_payload_and_native_counter_corruptions(self):
        root=Path(__file__).resolve().parents[3]
        wss=json.loads((root/'docs/handover/2026-12-05/dec026-prospective-physical-repair/controls.json').read_text())['wss']
        for mode in ('drop','payload','sent','api','authoritative','missing-record','non-loopback'):
            with self.subTest(mode=mode):
                export=copy.deepcopy(wss['export']);metadata=copy.deepcopy(wss['packetMetadata']);stats=copy.deepcopy(wss['capture'])
                if mode=='drop':stats['kernelDrops']=1
                if mode=='payload':metadata['records'][0]['headersHex']+='ff'
                if mode=='sent':export['edges'][0][0]['nativeDisposition']['back']['terminal']['sentBytes']+=1
                if mode=='api':export['edges'][0][0]['backendBytesRead']+=1
                if mode=='authoritative':export['edges'][0][0]['authoritativeBytes']+=1
                if mode=='missing-record':metadata['records'].pop()
                if mode=='non-loopback':
                    for record in metadata['records']:
                        packet=bytearray.fromhex(record['headersHex'])
                        if packet[12:14]==bytes.fromhex('0800'):packet[26:30]=bytes((10,0,0,1));packet[30:34]=bytes((10,0,0,1))
                        record['headersHex']=packet.hex()
                with self.assertRaises((ValueError,AssertionError)):reconcile_repaired(export,metadata,stats,2)
    def test_prospective_report_preserves_the_original_six_operation_verdict(self):
        from audit_native_smoke import receipt_json
        from run_native_preflight import reconcile_capture
        directory = Path(__file__).resolve().parents[3] / 'docs/handover/2026-12-05/dec026-native-six-73f433a'
        result = receipt_json(directory / 'result.json')
        report = reconcile_capture(receipt_json(directory / 'edges.json'), receipt_json(directory / 'packet-metadata.json'), result['capture'], 8)
        self.assertEqual(report['originalStrict'], {'nativeReconciled': False, 'failure': result['reconciliationFailure']})
        self.assertTrue(report['nativeReconciled'])
        self.assertEqual((report['consumedDirections'], report['captureDirections']), (3642, 3642))
        self.assertEqual(report['mappedWorkloadIpBytes'], 18602990)

    def test_original_success_cannot_override_a_new_boundary_failure(self):
        from run_native_preflight import reconcile_capture
        directory = Path(__file__).resolve().parents[3] / 'docs/handover/2026-12-05/dec026-prospective-physical-repair'
        control = json.loads((directory / 'controls.json').read_text())['wss']
        stats = {**control['capture'], 'kernelDrops': 1}
        report = reconcile_capture(control['export'], control['packetMetadata'], stats, 2)
        self.assertTrue(report['originalStrict']['nativeReconciled'])
        self.assertFalse(report['nativeReconciled'])
        self.assertIn('Kernel capture drops', report['reconciliationFailure'])

    def test_retained_wss_positive_and_real_post_close_emission_negative(self):
        root=Path(__file__).resolve().parents[3];controls=json.loads((root/'docs/handover/2026-12-05/dec026-prospective-physical-repair/controls.json').read_text())
        wss=controls['wss'];self.assertTrue(reconcile_repaired(wss['export'],wss['packetMetadata'],wss['capture'],2)['nativeReconciled'])
        # TX after sampling remains outside the repaired proof's acceptance.
        from native_edge_reconciliation import reconcile_connection
        row=next(row for row in controls['proxyControls']['controls'] if row['mode']=='local-abort-drain')
        with self.assertRaisesRegex(DispositionMismatch,'native_sent_capture_mismatch'):
            reconcile_connection(row['after']['proxy']['connections'][0],row['capture']['front'],row['capture']['back'])


if __name__=='__main__':unittest.main()

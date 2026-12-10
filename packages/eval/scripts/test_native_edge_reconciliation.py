import copy,unittest
from native_edge_reconciliation import reconcile_direction,reconcile_connection,DispositionMismatch


def fixture(tail=0):
    sample={'state':1,'outstanding':0,'unsent':0,'unread':0,'sentBytes':0,'repeatedBytes':0,
            'receivedSequenceBytes':0,'ackedSequenceBytes':1,'beforeMicros':1,'afterMicros':2}
    terminal={**sample,'sentBytes':300,'receivedSequenceBytes':200 if tail else 201,'beforeMicros':50,'afterMicros':51}
    report={'schemaVersion':1,'boundary':'linux-tcp-info-before-handle-close','valid':True,'failure':None,
            'initial':sample,'terminal':terminal,'apiWrittenAtDestroy':380,'apiReadAtDestroy':200}
    def packet(time,seq,ack,flags,payload=0):return {'time_us':time,'seq':seq,'ack':ack,'flags':flags,'payload':payload}
    local={'initial':1000,'unique':300,'payload':300,'repeated_payload':0,
           'trace':[packet(10,1000,5000,24,300),packet(40,1300,5200,17)]}
    remote={'initial':5000,'unique':200+tail,'payload':200+tail,'repeated_payload':0,
            'trace':[packet(20,5000,1300,24,200)]}
    if tail:
        remote['trace'].append(packet(60,5200,1301,24,tail));local['trace'].append(packet(70,1301,0,4))
    else:remote['trace'].append(packet(30,5200,1300,17))
    return report,local,remote


class NativeEdgeTest(unittest.TestCase):
    def test_api_unemitted_is_predicted_by_native_sent_not_a_capture_residual_allowance(self):
        result=reconcile_direction(*fixture());self.assertEqual(result['apiCountedUnemittedBytes'],80)
        self.assertEqual(result['nativeReceivedPayload'],200)
    def test_late_reset_requires_sequence_order_not_a_24_byte_constant(self):
        for size in (24,33,151):self.assertEqual(reconcile_direction(*fixture(size))['postCloseCapturedBytes'],size)
    def test_held_out_counter_capture_and_missing_evidence_falsifications(self):
        for mutation in ('missing','initial','sent','repeat','api-read','fin-time','received','omitted-data','clock','future-send'):
            with self.subTest(mutation=mutation):
                report,local,remote=copy.deepcopy(fixture())
                if mutation=='missing':report['valid']=False
                if mutation=='initial':report['initial']=None
                if mutation=='sent':report['terminal']['sentBytes']+=24
                if mutation=='repeat':report['terminal']['repeatedBytes']+=1
                if mutation=='api-read':report['apiReadAtDestroy']=201
                if mutation=='fin-time':remote['trace'][-1]['time_us']=50
                if mutation=='received':report['terminal']['receivedSequenceBytes']-=24
                if mutation=='omitted-data':local['unique']-=24;local['payload']-=24
                if mutation=='clock':report['terminal']['beforeMicros']=52
                if mutation=='future-send':local['unique']+=1;local['payload']+=1
                with self.assertRaises(DispositionMismatch):reconcile_direction(report,local,remote)
    def test_late_signature_cannot_mask_wrong_prefix_ack_reset_or_time(self):
        for mutation in ('fin-ack','data-sequence','data-ack','rst-sequence','rst-time','no-reset','pre-close-data'):
            with self.subTest(mutation=mutation):
                report,local,remote=copy.deepcopy(fixture(24))
                if mutation=='fin-ack':local['trace'][1]['ack']+=1
                if mutation=='data-sequence':remote['trace'][1]['seq']+=1
                if mutation=='data-ack':remote['trace'][1]['ack']+=1
                if mutation=='rst-sequence':local['trace'][-1]['seq']+=1
                if mutation=='rst-time':local['trace'][-1]['time_us']=59
                if mutation=='no-reset':local['trace'].pop()
                if mutation=='pre-close-data':remote['trace'][1]['time_us']=49
                with self.assertRaises(DispositionMismatch):reconcile_direction(report,local,remote)

    def test_published_edge_counters_and_totals_cannot_diverge_from_the_native_observation(self):
        report,local,remote=fixture()
        connection={'complete':True,'backendConnected':True,'nativeDisposition':{'front':report,'back':copy.deepcopy(report)},
                    'clientBytesRead':200,'clientBytesWritten':380,'backendBytesRead':200,'backendBytesWritten':380,
                    'authoritativeBytes':580,'lifecycle':{'closedBytes':580}}
        reconcile_connection(connection,(local,remote),(local,remote))
        for field in ('clientBytesRead','clientBytesWritten','backendBytesRead','backendBytesWritten','authoritativeBytes'):
            with self.subTest(field=field):
                changed=copy.deepcopy(connection);changed[field]+=1
                with self.assertRaises(DispositionMismatch):reconcile_connection(changed,(local,remote),(local,remote))
        changed=copy.deepcopy(connection);changed['lifecycle']['closedBytes']+=1
        with self.assertRaises(DispositionMismatch):reconcile_connection(changed,(local,remote),(local,remote))
    def test_unread_queue_only_corroborates_established_state(self):
        report,local,remote=fixture();report['terminal']['unread']=1
        with self.assertRaises(DispositionMismatch):reconcile_direction(report,local,remote)
        report['terminal']['state']=7
        self.assertEqual(reconcile_direction(report,local,remote)['unreadQueueCorroboration'],'not-interpreted-in-terminal-state')


if __name__=='__main__':unittest.main()

"""Reusable-exporter offline tests; real retained-input controls take explicit paths."""
import argparse,copy,gzip,hashlib,importlib.util,json,sys,tempfile,unittest
from pathlib import Path
sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('public_receipt',ROOT/'scripts/dec026-public-physical-receipt.py');receipt=importlib.util.module_from_spec(spec);spec.loader.exec_module(receipt)
AUDITS=ROOT/'packages/eval/scripts'

class IncompleteTests(unittest.TestCase):
    def test_fresh_incomplete_result_is_partial_and_verifiable(self):
        with tempfile.TemporaryDirectory(prefix='dec026-public-incomplete-') as name:
            root=Path(name);raw=root/'raw';raw.mkdir();(raw/'result.json').write_text(json.dumps({'evaluatorExit':124}))
            out=root/'public';summary=receipt.build(raw,out,AUDITS)
            self.assertEqual(summary['receiptStatus'],'partial');self.assertEqual(summary['sourceEvaluatorExit'],124)
            self.assertFalse(summary['physical']['nativeReconciled']);self.assertFalse(summary['operations']['artifactAvailable'])
            self.assertFalse(receipt.verify(out,AUDITS)['physicalReplayReproduced'])
    def test_invalid_fresh_result_never_borrows_a_prior_trace(self):
        for value in (None,[],{'evaluatorExit':0}):
            with self.subTest(value=value),tempfile.TemporaryDirectory(prefix='dec026-public-missing-') as name:
                root=Path(name);raw=root/'raw';raw.mkdir();(raw/'result.json').write_text(json.dumps(value));out=root/'public'
                summary=receipt.build(raw,out,AUDITS);self.assertEqual(summary['receiptStatus'],'partial')
                self.assertIsNone(summary['sourceCandidate']);self.assertFalse(summary['physical']['replayAvailable'])
    def test_six_offers_and_separate_exact_retry_keep_the_original_denominator(self):
        rows=[{'sequence':i,'kind':('publish','search','mailbox')[i%3],'outcome':'good'} for i in range(6)]
        rows.append({'sequence':6,'kind':'publish','outcome':'retry'})
        summary=receipt.operations({'operationRecords':rows,'operations':{'submitted':6,'good':6,'retries':1}},None)
        self.assertEqual(summary['recordsObserved'],7);self.assertEqual(summary['primaryOffersObserved'],6)
        self.assertEqual(summary['intentionalRetryRecordsObserved'],1);self.assertTrue(summary['sixDistinctPrimaryOffersObserved'])
        self.assertTrue(summary['sourceCountsAgreeWithPrimaryOffers']);self.assertTrue(summary['sourceRetryCountAgrees'])

    def test_output_must_be_fresh(self):
        with tempfile.TemporaryDirectory(prefix='dec026-public-output-') as name:
            root=Path(name);(root/'existing').write_text('kept')
            with self.assertRaises(AssertionError):receipt.build(root,root,AUDITS)
            self.assertEqual((root/'existing').read_text(),'kept')


def retained_controls(source,rejected=None):
    with tempfile.TemporaryDirectory(prefix='dec026-public-retained-') as name:
        root=Path(name);summary=receipt.build(source,root/'base',AUDITS);assert summary['physical']['nativeReconciled'] and summary['physical']['nativeUnconsumedDirections']==0
        assert receipt.verify(root/'base',AUDITS)['physicalReplayReproduced']
        marker='PRIVATE_APPLICATION_EVENT_KEY_SENTINEL'
        raw=root/'injected';raw.mkdir();(raw/'artifacts').mkdir()
        for filename in ('edges.json','packet-metadata.json','result.json'):
            value=receipt.read(source/filename)[0];value['untrustedUnknown']={'privateKey':marker}
            if filename=='edges.json':
                for rows in value['edges']:
                    for row in rows:row['wireOracle']={'digests':[marker]};row['semanticEvents']=[marker]
                for owner in value['locals']:owner['semanticEvidence']={'events':[marker]}
            elif filename=='packet-metadata.json':value['records'][0]['unknownApplicationField']=marker
            else:value['processTreeMemory']['untrustedCommandLine']=marker
            (raw/filename).write_text(json.dumps(value))
        candidate=receipt.read(source/'result.json')[0]['prerequisites']['candidate']
        artifact={'candidate':{'head':candidate},'operationRecords':[{'sequence':0,'worker':0,'kind':'publish','outcome':'good','privateKey':marker,'details':marker}],
            'error':marker,'stack':marker,'environment':marker,'evaluation':{'semanticReconciliationPass':False,'privateKey':marker},'operations':{'submitted':1,'good':1,'untrusted':marker}}
        (raw/'artifacts/client-held-session-preflight-bundled-six-nominal-run-1.json').write_text(json.dumps(artifact))
        injected=receipt.build(raw,root/'injected-public',AUDITS);assert injected['physical']['nativeReconciled']
        assert injected['operations']['recordsObserved']==1 and not injected['operations']['sixDistinctPrimaryOffersObserved']
        assert receipt.verify(root/'injected-public',AUDITS)['physicalReplayReproduced']
        for file in (root/'injected-public').iterdir():
            text=gzip.decompress(file.read_bytes()) if file.suffix=='.gz' else file.read_bytes()
            assert marker.encode() not in text
        assert receipt.read(root/'base/edges.json')[0]==receipt.read(root/'injected-public/edges.json')[0]
        assert receipt.read(root/'base/packet-metadata.json')[0]==receipt.read(root/'injected-public/packet-metadata.json')[0]
        # Checksums alone cannot turn altered evidence into the retained proof.
        changed=root/'injected-public/summary.json';changed.write_bytes(changed.read_bytes()+b' ')
        try:receipt.verify(root/'injected-public',AUDITS)
        except AssertionError:pass
        else:raise AssertionError('Changed public product accepted')
        result={'positiveNativeReplay':True,'strictAndNativeOriginalProjectionEqual':True,'unknownPrivateFieldsDroppedAcrossAllInputs':True,
            'oneRecordNeverBecomesSix':True,'tamperedPublicProductRejected':True}
        if rejected:
            bad=receipt.build(rejected,root/'rejected',AUDITS)
            assert bad['physical']['replayAvailable'] and not bad['physical']['nativeReconciled'] and bad['receiptStatus']=='physical-rejected'
            assert not receipt.verify(root/'rejected',AUDITS)['nativeReconciled']
            result['retainedPhysicalFailurePreserved']=True
        return result

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--retained-control':
        args=argparse.ArgumentParser();args.add_argument('--retained-control',type=Path);args.add_argument('--rejected-control',type=Path);value=args.parse_args()
        print(json.dumps(retained_controls(value.retained_control,value.rejected_control),indent=2))
    else:unittest.main()

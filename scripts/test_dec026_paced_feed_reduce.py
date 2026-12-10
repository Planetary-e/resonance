import copy,json,runpy,unittest
from pathlib import Path
reduce=runpy.run_path(str(Path(__file__).with_name('dec026-paced-feed-reduce.py')))['reduce']
ROOT=Path(__file__).resolve().parents[1]
class ReceiptChecks(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.receipt=json.loads((ROOT/'docs/handover/2026-12-06/dec026-paced-feed-path/one.json').read_text())
 def test_valid(self):self.assertTrue(reduce(copy.deepcopy(self.receipt))['success'])
 def test_lost_rpc_fails(self):
  x=copy.deepcopy(self.receipt);x['rpcRows'].pop()
  with self.assertRaises(AssertionError):reduce(x)
 def test_missing_exact_reopen_fails(self):
  x=copy.deepcopy(self.receipt);x['reopened'][0]['exactSenderAck']=False
  with self.assertRaises(AssertionError):reduce(x)
 def test_extra_gate_debit_fails_expected_source_accounting(self):
  x=copy.deepcopy(self.receipt);x['rateRows'].append(dict(x['rateRows'][0]))
  with self.assertRaises(AssertionError):reduce(x)
 def test_close_failure_not_forgiven(self):
  x=copy.deepcopy(self.receipt)
  for s in x['rpcStreams']:
   for r in s['records']:r['naturalClosePass']=False
  self.assertEqual(reduce(x)['rpcStrictCloseFailures'],sum(len(s['records']) for s in x['rpcStreams']))
if __name__=='__main__':unittest.main()

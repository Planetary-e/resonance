import json,runpy,unittest,math
from pathlib import Path
m=runpy.run_path(str(Path(__file__).with_name('dec026-feed-budget.py')))
p=runpy.run_path(str(Path(__file__).with_name('dec026-resident-mailbox-forecast.py')))
class FeedBudgetTest(unittest.TestCase):
 def test_no_old_wake_or_scope_socket_double_charge(self):
  c=m['counts'](24,5)
  self.assertEqual(sum(c.values()),19330)
  self.assertEqual(c['empty-fetch'],3580)
  self.assertEqual(c['offline-ack'],1670)
  self.assertEqual(m['counts'](24,1)['offline-ack-fetch'],334)
  self.assertEqual(sum(c.values())-sum(m['counts'](24,1).values()),1336)
 def test_exact_common_feed_price(self):
  self.assertEqual(m['feed_tick'](2,16),20566)
  self.assertEqual(m['feed_tick'](4,16),32726)
  self.assertEqual(m['feed_tick'](2,4),7774)
  self.assertEqual(m['raw_feed_tick'](2,16),12966)
  self.assertEqual(m['feed_tick'](2,16)-m['raw_feed_tick'](2,16),7600)
 def test_inventory_preserves_independent_quotas(self):
  rows=p['allocated_profile'](8)['pairRows']
  for reads,requester in [(1,676),(5,740)]:
   values=m['inventory'](rows,reads)
   full=[r for r in values if r['offers']==48]
   self.assertEqual(len(full),16)
   self.assertTrue(all(v['owner']==100 and v['requester']==requester for v in full))
 def test_dwell_counts_queued_rate_service(self):
  self.assertEqual(m['service_ms'](19330),19260321)
  self.assertEqual(m['service_ms'](17994),17880298)
  self.assertGreater(m['service_ms'](19330),16200*1000)
 def test_full_cohort_interior_excludes_startup(self):
  calls=m['cohort_units'](8,5)
  self.assertEqual(calls[0],6905)
  self.assertGreater(m['service_ms'](calls[0]),120000*6)
if __name__=='__main__':unittest.main()

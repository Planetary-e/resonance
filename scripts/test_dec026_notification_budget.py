import json,runpy,unittest
from pathlib import Path
m=runpy.run_path(str(Path(__file__).with_name('dec026-notification-budget.py')))
class NotificationBudgetTest(unittest.TestCase):
 def test_exact_burst_lifetimes(self):
  rows=m['geometry']();self.assertEqual(len(rows),24)
  self.assertEqual(sum(r['operations'] for r in rows),1002)
  self.assertEqual(sum(1+r['publishes'] for r in rows),358)
  self.assertEqual(sum(r['mailboxes'] for r in rows),334)
  self.assertEqual(sum(r['operations']==48 for r in rows),16)
 def test_boundary_windows_favor_candidate(self):
  self.assertEqual(m['service_ms'](360),0)
  self.assertEqual(m['service_ms'](361),60001)
  self.assertEqual(m['service_ms'](1200),300005)
 def test_no_future_work_no_renewal(self):
  r=m['renewal_lower_bound']([0],25)
  self.assertEqual(r['requesterAdditionalRegistrationUnits'],0)
 def test_ten_second_authority_fails_even_with_contact_reuse(self):
  for p in m['geometry']():
   if p['operations']!=48:continue
   reused=m['renewal_lower_bound'](p['kinds'],25)
   cold=m['renewal_lower_bound'](p['kinds'],45)
   self.assertGreater(660+reused['requesterAdditionalRegistrationUnits'],1024)
   self.assertLessEqual(reused['requesterAdditionalRegistrationUnits'],cold['requesterAdditionalRegistrationUnits'])
 def test_all_five_fetch_minimum_grant_quota(self):
  import math
  prices={q:90+10*math.ceil(16/q) for q in range(1,17)}
  self.assertEqual(min(q for q,n in prices.items() if n<=128),6)
  self.assertEqual([prices[q] for q in (5,6,8,16)],[130,120,110,100])
 def test_phase_rounding_brackets_dwell(self):
  b=m['pulse_bounds'](16200,30);cycles=m['scope_seconds'](16200)['publicationFrontScopeSeconds']/30
  self.assertLessEqual(b['lowerCycles'],cycles);self.assertGreaterEqual(b['upperCycles'],cycles)
  self.assertLessEqual(b['upperCycles']-b['lowerCycles'],1910)
 def test_uniform_duration_is_linear_not_observed(self):
  a=m['scope_seconds'](16200);b=m['scope_seconds'](32400)
  self.assertEqual(a['peakPublicationFrontScopes'],720)
  self.assertAlmostEqual(b['publicationFrontScopeSeconds'],2*a['publicationFrontScopeSeconds'])
if __name__=='__main__':unittest.main()

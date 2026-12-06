import runpy,unittest
from pathlib import Path
m=runpy.run_path(str(Path(__file__).with_name('dec026-triggered-window.py')))
class TriggeredWindowTest(unittest.TestCase):
 def test_no_reset_twenty_call_boundary(self):
  self.assertTrue(m['admit']([(i,0,3) for i in range(20)]))
  self.assertFalse(m['admit']([(i,0,3) for i in range(21)]))
 def test_strict_reset_not_at_sixty_seconds(self):
  self.assertFalse(m['admit']([(60000,0,3)],used=(60,0,0)))
  self.assertTrue(m['admit']([(60001,0,3)],used=(60,0,0)))
 def test_stages_do_not_reset_shared_budget(self):
  self.assertFalse(m['admit']([(1000+i*100,0,3) for i in range(30)]))
  self.assertTrue(m['admit']([(1000+i*100,i%3,3) for i in range(30)]))
 def test_route_probability_is_not_admission_guarantee(self):
  self.assertEqual(m['probability'](20,[60]*3)['numerator'],0)
  self.assertGreater(m['probability'](25,[60]*3)['numerator'],0)
  self.assertEqual(m['probability'](25,[15]*3)['probability'],1)
 def test_exact_frozen_route_boundary_witness(self):
  calls=[(58000+i*100,0,3) for i in range(20)]+[(60001+i*100,0,3) for i in range(10)]
  self.assertTrue(m['admit'](calls));self.assertLess(calls[-1][0]-calls[0][0],10000)
if __name__=='__main__':unittest.main()

import sys,unittest
sys.dont_write_bytecode=True
from preupgrade_capture_bounds import CaptureOwnershipBounds,MARKERS

class CaptureBoundsTests(unittest.TestCase):
    def recorder(self):
        ticks=iter(range(1,20))
        return CaptureOwnershipBounds(lambda:{'monotonicMicros':next(ticks),'wallMicros':next(ticks)})
    def through_start(self):
        r=self.recorder()
        for name in MARKERS[:3]:r.mark(name)
        return r
    def test_exact_ready_spawn_end_stop_markers_and_hash_binding(self):
        r=self.through_start();r.closed(registered_roots=13,closed_roots=13,live_members=0,errors=0,complete_group_census=True)
        for name in MARKERS[-2:]:r.mark(name)
        result=r.finish(export_bytes=b'edges',metadata_bytes=b'headers',candidate='candidate')
        self.assertEqual(list(result['markers']),list(MARKERS));self.assertTrue(result['ownership']['complete'])
        self.assertEqual(result['binding']['edgesSha256'],'f394aa7979e5cc5d490493628d72a3847b31a79c38a81db1da7df4ef1cf8be23')
    def test_incomplete_census_still_records_actual_markers_without_claiming_complete(self):
        r=self.through_start();r.closed(registered_roots=13,closed_roots=12,live_members=None,errors=1,complete_group_census=False)
        for name in MARKERS[-2:]:r.mark(name)
        result=r.finish(export_bytes=b'e',metadata_bytes=b'm',candidate='c')
        self.assertFalse(result['ownership']['complete']);self.assertIn('ownedEnd',result['markers'])
    def test_out_of_order_duplicate_and_missing_hooks_fail(self):
        r=self.recorder()
        with self.assertRaises(AssertionError):r.mark('ownedStartBefore')
        r.mark('captureReady')
        with self.assertRaises(AssertionError):r.mark('captureReady')
        with self.assertRaises(AssertionError):r.finish(export_bytes=b'e',metadata_bytes=b'm',candidate='c')
    def test_complete_claim_requires_matching_roots_zero_live_and_zero_errors(self):
        for kwargs in ({'closed_roots':12},{'live_members':1},{'live_members':None},{'errors':1}):
            args={'registered_roots':13,'closed_roots':13,'live_members':0,'errors':0,'complete_group_census':True};args.update(kwargs)
            with self.subTest(kwargs=kwargs),self.assertRaises(AssertionError):self.through_start().closed(**args)
    def test_marker_clock_fields_are_positive_safe_integers(self):
        for value in ({'monotonicMicros':0,'wallMicros':1},{'monotonicMicros':1,'wallMicros':True},{'monotonicMicros':1,'wallMicros':2**53}):
            with self.subTest(value=value),self.assertRaises(AssertionError):CaptureOwnershipBounds(lambda:value).mark('captureReady')

if __name__=='__main__':unittest.main()

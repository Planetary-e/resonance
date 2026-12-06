import unittest
from replay_dec026_pair_demand import peak_by_relay, replay


class DemandTest(unittest.TestCase):
    def test_strict_reset_boundary(self):
        self.assertEqual(peak_by_relay([(0,3),(60000999,3),(60001000,3),(0,4)]), {3:2,4:1})

    def test_fifo_wait_is_charged_and_scopes_do_not_cross_entries(self):
        requests = [[0,100,5,0],[10,40,5,1],[20,30,5,1],[10,50,6,1]]
        short = replay(requests,1,1,1000,10000)
        self.assertEqual((short['opened'],short['refusedAllPinned']), (2,2))
        queued = replay(requests,1,1,1000,10000,True)
        self.assertEqual((queued['opened'],queued['reused'],queued['delayed'],queued['maximumQueueUs']), (3,1,2,110))

    def test_idle_limit_age_and_same_pair_concurrency(self):
        requests = [[0,20,5,0],[9,11,5,0],[15,17,5,0],[22,23,5,0],[28,29,5,0]]
        result = replay(requests,1,2,5,15)
        self.assertEqual((result['opened'],result['reused'],result['refusedBusyOrDraining']), (3,1,1))

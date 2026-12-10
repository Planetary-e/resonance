from itertools import product
from pathlib import Path
from collections import Counter
import runpy
import unittest

model = runpy.run_path(str(Path(__file__).with_name('dec026-mailbox-deadline.py')))


class MailboxDeadlineTest(unittest.TestCase):
    def test_exact_weight_and_moves_against_exhaustive_draws(self):
        for size in range(7):
            for cap in (1, 2, 3):
                moves = [sum(max(0, choices.count(entry) - cap) for entry in range(3))
                         for choices in product(range(3), repeat=size)]
                self.assertEqual(model['overflow'](size, cap),
                                 (sum(m > 0 for m in moves), sum(moves), len(moves)))

    def test_tolerates_exactly_five_events(self):
        tail = model['tail_after_five']
        self.assertEqual(tail([1] * 5), 0)
        self.assertEqual(tail([1] * 6), 1)
        self.assertAlmostEqual(tail([0.5] * 6), 1 / 64)

    def test_required_distinct_resets(self):
        for k, rpcs in enumerate((60, 80, 100, 120)):
            self.assertEqual(model['required_resets'](rpcs), k)
            self.assertEqual(model['required_resets'](rpcs + 1), k + 1)

    def test_interval_sweep_matches_millisecond_replay(self):
        replay = runpy.run_path(str(Path(__file__).with_name('dec026-native-window-phases.py')))['ten_second_capacity']
        rows = [[(0, 60_001, 12), (53_000, 60_001, 33), (61_000, 121_001, 3), (75_000, 121_001, 0)],
                [(100, 60_101, 2), (60_101, 120_102, 4), (75_300, 120_102, 1)],
                [(200, 60_201, 60), (61_500, 121_501, 60), (75_100, 121_501, 0)]]
        expected = Counter()
        for start in range(200, 65_001):
            max_rpcs = 0
            for source in rows:
                known = [r for r in source if r[0] <= start]
                expiry = known[-1][1]
                used = sum(n for _, e, n in known if e == expiry)
                units = 60 if expiry <= start else 60 - used
                if start < expiry < start + 10_000:
                    units += 60
                max_rpcs += units // 3
            expected[max_rpcs] += 1
        self.assertEqual(replay(rows)['millisecondsByMaximumColdRPCs'], dict(expected))

    def test_capacity_ceiling_and_residency(self):
        self.assertEqual(model['overflow'](40, 40)[0], 0)
        self.assertEqual(model['overflow'](41, 40)[0], 3)
        profiles = model['main']()['profiles']
        for p in profiles:
            self.assertEqual(sum(p['residentHistogram'].values()), 334)
        self.assertAlmostEqual(profiles[0]['scenarios'][0]['twoEmptyWindowsPerEntry']
                               ['expectedOffersExceedingFirstRouteCapacity'], 5.281090364)

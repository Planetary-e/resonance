import runpy
import unittest
from pathlib import Path

model = runpy.run_path(str(Path(__file__).with_name('dec026-roster-service-time.py')))


class RosterServiceTimeTest(unittest.TestCase):
    def test_credit_both_window_edges(self):
        cost = model['service_ms']
        self.assertEqual(cost(120, 3, 3), 0)
        self.assertEqual(cost(121, 3, 3), 60_001)
        self.assertEqual(cost(181, 3, 3), 120_002)

    def test_only_count_refreshes_strictly_inside_the_span(self):
        count = model['periodic_completions']
        self.assertEqual([count(n, 30) for n in (0, 29, 30, 31, 60, 61)], [0, 0, 0, 1, 1, 2])

    def test_worker_lifetime_and_boundary_counts_reconcile(self):
        rows = model['main']()['cases']
        self.assertEqual([r['cadence'][0]['minimumDownloads'] for r in rows], [20832, 22208, 9232, 9848])
        self.assertEqual([r['staticSchema']['minimumImportedTokensForHealthyWork'] for r in rows], [27682, 29352, 28716, 30386])
        self.assertEqual(rows[-1]['staticSchema']['remainingAfterTokenCharacters'], 9057440)
        for r in rows:
            self.assertEqual(sum(r['pairRPCs']), r['healthyRPCs'])
            self.assertGreater(r['entryMinimumSpanMs'], r['destinationMinimumSpanMs'])
            self.assertEqual(r['cadence'][0]['subtotalAtMinimumCount'] + r['cadence'][0]['remainingAtMinimumCount'], 1568145408)

import itertools
from pathlib import Path
import runpy
import unittest

model = runpy.run_path(str(Path(__file__).with_name('dec026-requester-funding.py')))


class RequesterFundingTest(unittest.TestCase):
    def test_short_traces_agree_with_every_subsequence(self):
        for size in range(5):
            for kinds in itertools.product(model['KIND'], repeat=size):
                for ack in (False, True):
                    costs = []
                    for keep in itertools.product((False, True), repeat=size):
                        cost, residents = 15, 1
                        for kind, good in zip(kinds, keep):
                            if good:
                                price, residents = model['transition'](kind, residents, ack)
                                cost += price
                        costs.append((cost, keep.count(False)))
                    for budget in (14, 15, 20, 25, 30, 36, 51, 86):
                        self.assertEqual(model['budget_frontier'](kinds, budget, ack),
                                         min((lost for cost, lost in costs if cost <= budget), default=None))

    def test_per_identity_budgets_are_nontransferable(self):
        burst, nominal = model['profiles']()
        self.assertEqual(sum(pair['offers'] for pair in burst['pairs']), 1002)
        self.assertEqual(burst['affectedLifetimesBeforeSenderAck'], 16)
        self.assertEqual(burst['totalIncludingSenderAck'] - burst['issued'], 34)
        self.assertEqual(burst['sumOfPerIdentityDeficitsIncludingSenderAck'], 3376)
        self.assertEqual(nominal['affectedLifetimesBeforeSenderAck'], 20)
        self.assertEqual(burst['freshRequesterStatusExceedingOneEmptyAggregateEntryWindow'], 76)
        self.assertEqual(nominal['freshRequesterStatusExceedingOneEmptyAggregateEntryWindow'], 100)

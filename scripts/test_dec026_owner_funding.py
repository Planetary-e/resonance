import importlib.util
from pathlib import Path
import unittest
spec = importlib.util.spec_from_file_location('funding', Path(__file__).with_name('dec026-owner-read-scenarios.py'))
funding = importlib.util.module_from_spec(spec); spec.loader.exec_module(funding)


class FundingBounds(unittest.TestCase):
    def test_original_full_sweep_does_not_fit_full_shape(self):
        self.assertEqual(funding.cost(9, 5)['margin'], 4)
        self.assertEqual(funding.cost(10, 5)['margin'], -1)
        self.assertEqual(funding.cost(14, 5)['ownerTokensRequired'], 85)
        self.assertEqual(funding.cost(16, 5)['ownerTokensRequired'], 95)
        source = (Path(__file__).resolve().parents[1] / 'packages/eval/src/client-held-integrated-fixtures.ts').read_text()
        self.assertIn('INTEGRATED_OPERATIONS = 1_002;', source)
        self.assertEqual(funding.MEASURED_OPERATIONS, 1002)
        report = funding.report()
        self.assertEqual([p['someOwnerMailboxMinimum'] for p in report['profiles']], [16, 14])
        self.assertEqual([p['allFiveReachableMailboxFailuresLowerBound'] for p in report['profiles']], [114, 94])

    def test_positive_first_has_finite_recovery_and_quiet_cost(self):
        self.assertEqual(funding.cost(16, 1)['margin'], 33)
        self.assertTrue(funding.cost(16, 1, extra_probes=32)['funded'])
        self.assertFalse(funding.cost(16, 1, extra_probes=36)['funded'])
        self.assertTrue(funding.cost(16, 1, other_paid=12, extra_probes=20)['funded'])
        self.assertFalse(funding.cost(16, 1, other_paid=12, extra_probes=24)['funded'])
        self.assertFalse(funding.cost(16, 5)['funded'])

    def test_truthful_replication_assumption_is_explicit(self):
        for stored in range(1, 6):
            distribution = funding.first_positive_distribution(stored)
            self.assertAlmostEqual(sum(distribution['probabilityByProbeCount'].values()), 1)
            self.assertAlmostEqual(distribution['expectedProbes'], 6 / (stored + 1))
        self.assertEqual(funding.first_positive_distribution(3)['maxProbes'], 3)
        self.assertEqual(funding.first_positive_distribution(1)['maxProbes'], 5)
        with self.assertRaises(ValueError): funding.first_positive_distribution(0)


if __name__ == '__main__': unittest.main()

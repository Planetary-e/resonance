from copy import deepcopy
from pathlib import Path
import runpy
import unittest

model = runpy.run_path(str(Path(__file__).with_name('dec026-joint-preflight.py')))


class JointPreflightTest(unittest.TestCase):
    def test_corrupt_closure_and_mispaired_paths_refuse(self):
        positive = model['load'](model['OUT'] / 'combined-wire.json')
        self.assertEqual(model['joint_cost'](positive), (3242, 10158))
        for key, value in [('endObserved', False), ('apiWritten', 0), ('readableResidue', 1)]:
            bad = deepcopy(positive)
            bad['rows'][0]['closedHops']['CE']['frontend'][key] = value
            with self.assertRaises(AssertionError):
                model['joint_cost'](bad)
        bad = deepcopy(positive)
        bad['rows'][0]['entryOrdinal'] += 10
        with self.assertRaises(AssertionError):
            model['joint_cost'](bad)

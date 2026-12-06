import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('paid', Path(__file__).with_name('dec026-paid-owner-frames.py'))
paid = importlib.util.module_from_spec(spec); spec.loader.exec_module(paid)


class PaidOwnerReduction(unittest.TestCase):
    def fixture(self, root):
        rows = [dict(frameKind='inner', observerRole='desktop-client', phase='application-request',
                     costs={'admissionCapabilityBytes': 517}, operationKind='mailbox', observedAtMicros=i,
                     exchangeDigest='private-exchange-' + str(i), frameDigest='private-frame-' + str(i))
                for i in range(42)]
        locals_ = [dict(pid=i, semanticEvidence=dict(events=rows if i == 1 else [],
                     observerErrors=[], observerOverflow=False)) for i in range(4)]
        edges = Path(root) / 'edges.json'; artifact = Path(root) / 'artifact.json'
        edges.write_text(json.dumps({'locals': locals_, 'rawSecret': 'PRIVATE_SENTINEL'}))
        artifact.write_text(json.dumps({'processTree': {'desktops': [{'pid': i} for i in range(4)]}}))
        return edges, artifact, locals_

    def test_numeric_only_reduction_and_uniqueness(self):
        with tempfile.TemporaryDirectory() as root:
            edges, artifact, locals_ = self.fixture(root)
            rows = locals_[1]['semanticEvidence']['events']; rows[1]['exchangeDigest'] = rows[0]['exchangeDigest']
            rows[1]['frameDigest'] = rows[0]['frameDigest']; rows[25]['operationKind'] = 'PRIVATE_SENTINEL'
            edges.write_text(json.dumps({'locals': locals_}))
            result = paid.reduce_paid_owner(edges, artifact)
            self.assertEqual(result['observedPaidApplicationFrames'], 42)
            self.assertEqual(result['uniqueRunLocalExchangeValues'], 41)
            self.assertEqual(result['uniqueRunLocalFrameValues'], 41)
            self.assertEqual(result['group26Through41'][0]['operationKind'], 'other')
            self.assertFalse(result['qualificationEligible'])
            rendered = json.dumps(result)
            for private in ('PRIVATE_SENTINEL', 'private-exchange-', 'private-frame-'):
                self.assertNotIn(private, rendered)

    def test_missing_or_ambiguous_desktop_projection_is_refused(self):
        with tempfile.TemporaryDirectory() as root:
            edges, artifact, _ = self.fixture(root)
            artifact.write_text(json.dumps({'processTree': {'desktops': [{'pid': 0}] * 4}}))
            with self.assertRaises(ValueError): paid.reduce_paid_owner(edges, artifact)

    def test_observer_failure_stays_visible(self):
        with tempfile.TemporaryDirectory() as root:
            edges, artifact, locals_ = self.fixture(root)
            locals_[1]['semanticEvidence'].update(observerOverflow=True, observerErrors=['PRIVATE_SENTINEL'])
            edges.write_text(json.dumps({'locals': locals_}))
            result = paid.reduce_paid_owner(edges, artifact)
            self.assertTrue(result['observerOverflow']); self.assertEqual(result['observerErrors'], 1)
            self.assertFalse(result['qualificationEligible']); self.assertNotIn('PRIVATE_SENTINEL', json.dumps(result))


if __name__ == '__main__': unittest.main()

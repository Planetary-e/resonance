"""Replay the checked-in evidence without a Docker daemon."""
import json
import unittest
from unittest.mock import patch
from run import CASES, ROOT, Lab, validate


class LabReceipt(unittest.TestCase):
    def setUp(self):
        path = ROOT/'docs/evals/v06-connectivity-lab-2026-12-14.jsonl'
        rows = [json.loads(line) for line in path.read_text().splitlines()]
        self.assertCountEqual([row['lab'] for row in rows], CASES)
        self.rows = {row['lab']: row for row in rows}

    def test_matrix(self):
        for case, row in self.rows.items():
            with self.subTest(case=case):
                self.assertIs(row['success'], True)
                validate(case, row['reports'], row['injectedDrops'])
                if case in ('loss', 'interruption', 'udp-blocked', 'handover'):
                    self.assertGreater(row['injectedDrops'], 0)
                if case == 'remap':
                    self.assertGreaterEqual(row['remappedFlows'], 2)

    def test_only_aggregate_observations_retained(self):
        names = set(CASES) | {
            'independent-turn', 'A', 'B', 'udp', 'turn', 'relay-bridged', 'peer',
            'deposit', 'ice', 'mailbox', 'restart', 'RuntimeError',
        }
        fields = set("""
            lab success injectedDrops remappedFlows reports scenario role attempts successes
            turnConfigured consentActive reopened closed connections sends inbound directFailures
            relayFailures failure route connectMs sequence receipt receiptMs via deliveryMs stage error
        """.split())

        def check(value):
            if isinstance(value, dict):
                self.assertLessEqual(value.keys(), fields)
                for nested in value.values():
                    check(nested)
            elif isinstance(value, list):
                for nested in value:
                    check(nested)
            elif isinstance(value, str):
                self.assertIn(value, names)
            elif value is not None:
                self.assertIsInstance(value, int)
                self.assertGreaterEqual(value, 0)
                self.assertLess(value, 120000)

        for file in (ROOT/'docs/evals').glob('v06-connectivity-lab*2026-12-14.jsonl'):
            for line in file.read_text().splitlines():
                check(json.loads(line))

    def test_mailbox_only_cannot_pass_home(self):
        with self.assertRaises(ValueError):
            validate('home', self.rows['udp-blocked']['reports'], 0)

    def test_deposit_alone_cannot_prove_mailbox_delivery(self):
        reports = self.rows['interruption']['reports']
        reports[1]['inbound'][1]['via'] = 'ice'
        with self.assertRaises(ValueError):
            validate('interruption', reports, 1)

    def test_missing_close(self):
        reports = self.rows['turn']['reports']
        reports[1]['inbound'].pop()
        with self.assertRaises(ValueError):
            validate('turn', reports, 0)

    def test_unobserved_drop(self):
        with self.assertRaises(ValueError):
            validate('loss', self.rows['loss']['reports'], 0)


class Cleanup(unittest.TestCase):
    def test_discovers_orphans_retries_partial_removal_and_cleans_network(self):
        lab = Lab('home')
        with patch('run.docker', side_effect=[
            'first second', RuntimeError(), 'second', '', '', 'bridge', '', '',
        ]) as docker:
            lab.close()
        calls = [call.args for call in docker.call_args_list]
        for call in calls:
            if call[1] == 'ls':
                self.assertIn('label='+lab.label, call)
        self.assertIn(('container', 'rm', '-f', 'second'), calls)
        self.assertIn(('network', 'rm', 'bridge'), calls)

import copy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from native_namespace_census import closed_preflight_roots, capture_namespace_census


class NamespaceCensusTest(unittest.TestCase):
    def test_namespace_rejects_an_unrelated_session_and_an_unreadable_process(self):
        with TemporaryDirectory() as directory:
            proc = Path(directory)
            (proc/'pids.current').write_text('2')
            def process(pid, state):
                d = proc / str(pid)
                d.mkdir(exist_ok=True)
                (d/'cgroup').write_text('0::/\n')
                (d/'stat').write_bytes(str(pid).encode() + b' (odd ) name) ' + state + b' 1 1')
            process(1, b'R')
            process(8, b'S')
            process(70, b'Z')
            self.assertTrue(capture_namespace_census(1, 8, proc, proc)['complete'])
            self.assertFalse(capture_namespace_census(5, 8, proc, proc)['complete'])
            (proc/'pids.current').write_text('3')
            self.assertFalse(capture_namespace_census(1, 8, proc, proc)['complete'])
            (proc/'pids.current').write_text('2')
            process(70, b'S')
            self.assertFalse(capture_namespace_census(1, 8, proc, proc)['complete'])
            (proc/'70'/'stat').unlink()
            self.assertEqual(capture_namespace_census(1, 8, proc, proc).get('error'), 'FileNotFoundError')

    def test_requires_the_four_registered_desktops_and_eight_closed_relays(self):
        proof = {'cleanup': {'joinedBeforeExport': True, 'registeredDesktops': 4},
                 'locals': [{'pid': i, 'stopped': True, 'registeredAtCreation': True} for i in range(10,14)],
                 'relays': [{'pid': i, 'stopped': True} for i in range(20,28)]}
        def count(e): return closed_preflight_roots(e, 9, 1, 8)
        self.assertEqual(count(proof), 13)
        for group, key, value in [('relays','pid',9), ('locals','stopped',False),
                                  ('locals','registeredAtCreation',False), ('relays','pid',8)]:
            changed = copy.deepcopy(proof)
            changed[group][0][key] = value
            self.assertIsNone(count(changed))
        self.assertIsNone(count(dict(proof, locals=proof['locals'][:-1])))

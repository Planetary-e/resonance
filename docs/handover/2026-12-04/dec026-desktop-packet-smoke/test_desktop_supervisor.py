"""A real parent/relay signal-order control, with no workload."""
import os
from pathlib import Path
import selectors
import subprocess
import sys
import tempfile
import unittest

from desktop_supervisor import live_group_members, wait_for_evaluator


class SupervisorTest(unittest.TestCase):
    def test_timeout_forces_an_unresponsive_evaluator_to_exit(self):
        evaluator = '''
import signal
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print('ready', flush=True)
while True:
    signal.pause()
'''
        with subprocess.Popen([sys.executable, '-c', evaluator], stdout=subprocess.PIPE,
                              start_new_session=True) as process:
            try:
                with selectors.DefaultSelector() as selector:
                    selector.register(process.stdout, selectors.EVENT_READ)
                    self.assertTrue(selector.select(timeout=3))
                    self.assertEqual(process.stdout.readline().strip(), b'ready')
                self.assertEqual(wait_for_evaluator(process, timeout=0.01,
                                                   parent_grace=0.05, cleanup_grace=0.05), 124)
                self.assertEqual(process.returncode, -9)
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, 9)

    def test_cleanup_kills_a_surviving_relay_after_the_evaluator_exits(self):
        relay = """
import signal
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print('ready', flush=True)
while True:
    signal.pause()
"""
        evaluator = """
import signal, subprocess, sys
relay = subprocess.Popen([sys.executable, '-c', sys.argv[1]], stdout=subprocess.PIPE)
assert relay.stdout.readline().strip() == b'ready'
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
print(relay.pid, flush=True)
signal.pause()
"""
        with subprocess.Popen([sys.executable, '-c', evaluator, relay], stdout=subprocess.PIPE,
                              start_new_session=True) as process:
            try:
                with selectors.DefaultSelector() as selector:
                    selector.register(process.stdout, selectors.EVENT_READ)
                    self.assertTrue(selector.select(timeout=3))
                    relay_pid = int(process.stdout.readline())
                self.assertIn(relay_pid, live_group_members(process.pid))
                self.assertEqual(wait_for_evaluator(process, timeout=0.01,
                                                   parent_grace=1, cleanup_grace=0.1), 124)
                self.assertEqual(process.returncode, 0)
                self.assertEqual(live_group_members(process.pid), [])
            finally:
                try:
                    os.killpg(process.pid, 9)
                except ProcessLookupError:
                    pass

    def test_timeout_preserves_checkpoint_before_relay_termination(self):
        with tempfile.TemporaryDirectory() as root:
            checkpoint = Path(root) / 'checkpoint'
            relay_result = Path(root) / 'relay-result'
            relay = """
import signal, sys
from pathlib import Path
checkpoint, result = map(Path, sys.argv[1:])
def stop(*args):
    result.write_text('checkpoint-present' if checkpoint.exists() else 'checkpoint-missing')
    sys.exit(0)
signal.signal(signal.SIGTERM, stop)
print('relay-ready', flush=True)
signal.pause()
"""
            evaluator = r"""
import signal, subprocess, sys
from pathlib import Path
relay_source, checkpoint, result = sys.argv[1:]
relay = subprocess.Popen([sys.executable, '-c', relay_source, checkpoint, result], stdout=subprocess.PIPE)
assert relay.stdout.readline() == b'relay-ready\n'
def stop(*args):
    assert relay.poll() is None
    Path(checkpoint).write_text('stage-before-cleanup')
    relay.terminate()
    assert relay.wait(timeout=1) == 0
    sys.exit(0)
signal.signal(signal.SIGTERM, stop)
print('ready', flush=True)
signal.pause()
"""
            with subprocess.Popen([sys.executable, '-c', evaluator, relay, str(checkpoint), str(relay_result)],
                                  stdout=subprocess.PIPE, start_new_session=True) as process:
                try:
                    with selectors.DefaultSelector() as selector:
                        selector.register(process.stdout, selectors.EVENT_READ)
                        self.assertTrue(selector.select(timeout=3))
                        self.assertEqual(process.stdout.readline(), b'ready\n')
                    self.assertEqual(wait_for_evaluator(process, timeout=0.01, parent_grace=1, cleanup_grace=1), 124)
                    self.assertEqual(process.returncode, 0)
                    self.assertEqual(checkpoint.read_text(), 'stage-before-cleanup')
                    self.assertEqual(relay_result.read_text(), 'checkpoint-present')
                finally:
                    if process.poll() is None:
                        os.killpg(process.pid, 9)


if __name__ == '__main__':
    unittest.main()

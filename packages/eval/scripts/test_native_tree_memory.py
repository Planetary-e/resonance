import os
import signal
import subprocess
import sys
import time
import unittest
from native_tree_memory import TreeMemory, family


class TreeMemoryTest(unittest.TestCase):
    def test_group_and_detached_descendants_but_not_siblings_or_reused_pids(self):
        table = {10:(1,10,100,1), 11:(10,10,101,2), 12:(11,12,102,3),
                 13:(12,12,103,4), 14:(1,14,104,5), 15:(1,15,105,6), 16:(1,10,106,7)}
        self.assertEqual(family(table,10,{(14,104),(15,99)}), {10,11,12,13,14,16})

    @unittest.skipUnless(sys.platform == 'linux', 'Linux procfs fixture')
    def test_real_child_and_grandchild_before_ipc_readiness(self):
        # Both processes have resident, touched allocations and never announce IPC readiness.
        slab = "b=bytearray(32*1024*1024); b[::4096]=b'x'*(len(b)//4096)"
        child = "import time; " + slab + "; time.sleep(10)"
        leader = "import subprocess,sys,time; " + slab + "; subprocess.Popen([sys.executable,'-c',sys.argv[1]]); time.sleep(10)"
        process = subprocess.Popen([sys.executable,'-c',leader,child],start_new_session=True)
        monitor = TreeMemory(process,.025)
        monitor.start()
        try:
            until = time.monotonic() + 4
            while monitor.peak < 64*1024**2 and time.monotonic() < until:
                time.sleep(.025)
            result = monitor.finish()
            self.assertEqual(result['samplingErrors'],0)
            self.assertEqual(result['membersAtPeak'],2)
            self.assertEqual(result['finalLiveMembers'],2)
            self.assertGreaterEqual(result['peakBytes'],64*1024**2)
            self.assertGreaterEqual(result['samples'],2)
            peak = result['attribution']['aggregateHighWater']
            self.assertEqual(peak['totalBytes'],result['peakBytes'])
            self.assertEqual(sum(peak['byRoleBytes'].values()),result['peakBytes'])
            self.assertGreaterEqual(peak['byRoleBytes']['parent'],32*1024**2)
            self.assertGreaterEqual(peak['byRoleBytes']['unknown'],32*1024**2)
            self.assertEqual(peak['phase'],'unknown')
            self.assertFalse(result['attribution']['parentPidReuseObserved'])
            self.assertIsNone(result['attribution']['unobservedBetweenSamplesBytes'])
        finally:
            os.killpg(process.pid,signal.SIGKILL)
            process.wait()


if __name__ == '__main__':
    unittest.main()

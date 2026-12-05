import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from native_memory_attribution import Attribution, command_role, phase_at, phases
from native_tree_memory import TreeMemory


def stat(pid, parent, group, born, pages):
    fields = ['S', str(parent), str(group)] + ['0'] * 19
    fields[19] = str(born)
    fields[21] = str(pages)
    return f'{pid} (name with ) spaces) ' + ' '.join(fields)


def process_file(root, pid, parent, group, born, pages, command):
    path = root / str(pid)
    path.mkdir(exist_ok=True)
    (path / 'stat').write_text(stat(pid, parent, group, born, pages))
    (path / 'cmdline').write_bytes(command)


class AttributionTest(unittest.TestCase):
    def test_strict_commands_no_argument_or_environment_export(self):
        self.assertEqual(command_role(b'/bin/node\0--import\0tsx\0/private/client-held-resource-desktop-process.ts\0'), 'desktop')
        self.assertEqual(command_role(b'node\0--max-old-space-size=64\0/x/client-held-integrated-relay.js\0'), 'relay')
        self.assertEqual(command_role(b'node\0--jitless\0--max-old-space-size=64\0/x/client-held-integrated-relay.js\0'), 'relay')
        self.assertEqual(command_role(b'node\0--jitless\0/x/client-held-resource-desktop-process.js\0'), 'desktop')
        self.assertEqual(command_role(b'node\0--jitless=anything\0/x/client-held-integrated-relay.js\0'), 'unknown')
        self.assertEqual(command_role(b'/x/esbuild\0--service=0.25\0'), 'loader-helper')
        self.assertEqual(command_role(b'node\0-e\0code\0/x/client-held-integrated-relay.js\0'), 'unknown')
        self.assertEqual(command_role(b'python\0/x/client-held-integrated-relay.js\0'), 'unknown')
        self.assertEqual(command_role(b'x' * 65537), 'unknown')

    def test_peak_parent_is_actual_not_idle_or_made_up_and_unknown_exit_stays_charged(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            process_file(root, 10, 1, 10, 100, 8, b'node\0actual-evaluator.js\0')
            process_file(root, 11, 10, 10, 101, 12, b'node\0/client-held-resource-desktop-process.js\0')
            monitor = TreeMemory(SimpleNamespace(pid=10, poll=lambda: None))
            monitor.root = root
            monitor.page = 4096
            monitor._sample()
            self.assertEqual(monitor.peak, 20 * 4096)
            # Later idle/root-only sample cannot replace the original aggregate high-water.
            (root/'11/stat').unlink(); (root/'11/cmdline').unlink(); (root/'11').rmdir()
            process_file(root, 10, 1, 10, 100, 1, b'node\0actual-evaluator.js\0')
            monitor._sample()
            receipt = monitor.attribution.finish()
            peak = receipt['aggregateHighWater']
            self.assertEqual(peak['byRoleBytes']['parent'], 8 * 4096)
            self.assertEqual(peak['byRoleBytes']['desktop'], 12 * 4096)
            self.assertEqual(peak['totalBytes'], monitor.peak)
            self.assertEqual(peak['phase'], 'unknown')
            self.assertNotIn('actual-evaluator', json.dumps(receipt))
            # An independently observed short-lived process that exits before cmdline read is unknown, never discarded.
            table = {10:(1,10,100,1),12:(10,10,102,40)}
            point = monitor.attribution.observe(root, table, {10,12}, 4096, 1000, 41*4096, True)
            point['endMicros'] = 1001
            self.assertEqual(monitor.attribution.finish()['aggregateHighWater']['byRoleBytes']['unknown'], 40*4096)

    def test_reused_pid_and_exec_role_never_relabel_old_rows(self):
        with TemporaryDirectory() as directory:
            root=Path(directory); p=SimpleNamespace(pid=10,poll=lambda: None); a=Attribution(p)
            process_file(root,10,1,10,100,1,b'node\0parent.js\0')
            process_file(root,11,10,10,101,2,b'node\0/client-held-integrated-relay.js\0')
            table={10:(1,10,100,1),11:(10,10,101,2)}
            first=a.observe(root,table,set(table),4096,1,12288,True); first['endMicros']=2
            process_file(root,11,10,10,101,2,b'node\0-e\0other\0')
            second=a.observe(root,table,set(table),4096,3,12288,False); second['endMicros']=4
            self.assertEqual(a.finish()['aggregateHighWater']['byRoleBytes']['relay'],8192)
            self.assertEqual(second['points'][4],4) # role code unknown after exec; no retrospective promotion.
            table[10]=(1,10,999,1)
            third=a.observe(root,table,set(table),4096,5,12288,False); third['endMicros']=6
            self.assertTrue(a.finish()['parentPidReuseObserved'])
            self.assertEqual(third['points'][1],4)

    def test_caps_preserve_aggregate_and_high_water_after_timeline_overflow(self):
        a=Attribution(SimpleNamespace(pid=10,poll=lambda: None),max_samples=1,max_members=1,max_identities=1)
        table={10:(1,10,100,2),11:(10,10,101,7)}
        one=a.observe(Path('/nonexistent'),table,set(table),4096,1,9*4096,True); one['endMicros']=2
        table[11]=(10,10,101,70)
        two=a.observe(Path('/nonexistent'),table,set(table),4096,3,72*4096,True); two['endMicros']=4
        result=a.finish()
        self.assertTrue(result['overflow']);self.assertEqual(len(result['samples']),1)
        self.assertEqual(result['aggregateHighWater']['totalBytes'],72*4096)
        self.assertEqual(result['aggregateHighWater']['unallocatedBytes'],70*4096)
        self.assertIsNone(result['unobservedBetweenSamplesBytes'])

    def test_phase_boundaries_missing_truncated_wrong_parent_and_mixed(self):
        events=[{'atMicros':100,'phase':'setup'},{'atMicros':200,'phase':'mixed'},{'atMicros':300,'phase':'content'},{'atMicros':400,'phase':'shutdown'},{'atMicros':500,'phase':'post-shutdown'}]
        self.assertEqual(phase_at(events,110,190),'setup')
        self.assertEqual(phase_at(events,190,210),'mixed')
        self.assertEqual(phase_at(events,210,220),'mixed')
        self.assertEqual(phase_at(events,10,90),'unknown')
        with TemporaryDirectory() as directory:
            path=Path(directory)/'journal'
            value={'schemaVersion':1,'clock':'linux-monotonic-microseconds','parentPid':10,'complete':True,'overflow':False,'events':events}
            path.write_text(json.dumps(value));self.assertEqual(phases(path,10),events)
            self.assertIsNone(phases(path,11))
            value['overflow']=True;path.write_text(json.dumps(value));self.assertIsNone(phases(path,10))
            path.write_text('{');self.assertIsNone(phases(path,10))
            path.write_bytes(b' ' * 262145);self.assertIsNone(phases(path,10))


if __name__ == '__main__': unittest.main()

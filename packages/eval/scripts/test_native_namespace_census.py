import copy
import json
import os
import subprocess
import sys
import threading
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from native_namespace_census import closed_preflight_roots, capture_namespace_census, valid_namespace_census
import native_namespace_census as module


def stat(pid,born):
    fields=['S']+['0']*21;fields[19]=str(born)
    return f'{pid} (test ) task) ' + ' '.join(fields)


def make_process(proc,pid,born,tids):
    path=proc/str(pid);path.mkdir();(path/'stat').write_text(stat(pid,born));(path/'cgroup').write_text('0::/\n')
    for tid in tids:
        task=path/'task'/str(tid);task.mkdir(parents=True)
        (task/'cgroup').write_text('0::/\n');(task/'stat').write_text(stat(tid,born if tid==pid else born+tid));(task/'status').write_text(f'Tgid:\t{pid}\n')


def model_census():
    processes=[{'pid':pid,'birthTicks':pid*100,'state':'S','dedicatedV2Root':True,'threads':[{'tid':pid,'birthTicks':pid*100,'state':'S','dedicatedV2Root':True}]} for pid in (1,8)]
    return {'schemaVersion':2,'kind':'stable-pid-thread-census-v1','supervisorPid':1,'capturePid':8,'livePids':[1,8],'complete':True,
            'dedicatedV2Root':True,'kernelTasks':2,'collectorStateAfterCounter':'S',
            'threadCensus':{'before':{'beforeMicros':1,'afterMicros':2,'livePids':[1,8],'processes':copy.deepcopy(processes)},
                            'counter':{'beforeMicros':3,'afterMicros':4,'tasks':2},
                            'after':{'beforeMicros':5,'afterMicros':6,'livePids':[1,8],'processes':copy.deepcopy(processes)}}}


class NamespaceCensusTest(unittest.TestCase):
    def test_namespace_processes_and_threads_are_distinct_and_exact(self):
        with TemporaryDirectory() as directory:
            proc=Path(directory); make_process(proc,1,100,[1,7]);make_process(proc,8,200,[8])
            (proc/'pids.current').write_text('3')
            result=capture_namespace_census(1,8,proc,proc)
            self.assertTrue(result['complete']);self.assertEqual(result['livePids'],[1,8])
            self.assertEqual(result['kernelTasks'],3)
            self.assertEqual([t['tid'] for p in result['threadCensus']['before']['processes'] for t in p['threads']],[1,7,8])
            (proc/'pids.current').write_text('4');self.assertFalse(capture_namespace_census(1,8,proc,proc)['complete'])
            (proc/'pids.current').write_text('3');make_process(proc,70,300,[70])
            self.assertFalse(capture_namespace_census(1,8,proc,proc)['complete'])
            (proc/'70/stat').unlink();self.assertEqual(capture_namespace_census(1,8,proc,proc)['error'],'FileNotFoundError')

    def test_mutated_thread_pid_birth_membership_or_counter_never_validates(self):
        for mode in ('thread-birth','pid-birth','missing-thread','extra-thread','duplicate-thread','zombie','counter','clock','wrong-group','boolean-pid','legacy'):
            with self.subTest(mode=mode):
                row=model_census();after=row['threadCensus']['after'];process=after['processes'][1]
                if mode=='thread-birth':process['threads'][0]['birthTicks']+=1
                elif mode=='pid-birth':process['birthTicks']+=1
                elif mode=='missing-thread':process['threads']=[]
                elif mode=='extra-thread':process['threads'].append({'tid':9,'birthTicks':99,'state':'S'})
                elif mode=='duplicate-thread':process['threads']*=2
                elif mode=='zombie':process['threads'][0]['state']='Z'
                elif mode=='counter':row['kernelTasks']=3
                elif mode=='clock':after['beforeMicros']=1
                elif mode=='wrong-group':process['dedicatedV2Root']=False
                elif mode=='boolean-pid':row['livePids'][0]=True
                else:row.pop('threadCensus')
                self.assertFalse(valid_namespace_census(row))

    def test_nonlive_observation_does_not_forgive_kernel_count(self):
        with TemporaryDirectory() as directory:
            proc=Path(directory); make_process(proc,1,100,[1]);make_process(proc,8,200,[8]);make_process(proc,70,300,[70])
            for path in (proc/'70/stat',proc/'70/task/70/stat'):
                path.write_text(path.read_text().replace(' S ', ' Z ', 1))
            (proc/'pids.current').write_text('3')
            result=capture_namespace_census(1,8,proc,proc)
            self.assertFalse(result['complete']);self.assertEqual(result['livePids'],[1,8])
            for side in ('before','after'):
                row=result['threadCensus'][side]['nonliveProcesses'][0]
                self.assertEqual((row['pid'],row['birthTicks'],row['state']),(70,300,'Z'))
                self.assertEqual(row['threads'][0]['tid'],70)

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


@unittest.skipUnless(sys.platform=='linux' and os.getpid()==1, 'Requires dedicated Linux PID1/cgroup namespace')
class RealNamespaceCensusTest(unittest.TestCase):
    def test_real_threaded_supervisor_and_hidden_process_or_thread_churn(self):
        stop=threading.Event(); thread=threading.Thread(target=stop.wait);thread.start()
        collector=subprocess.Popen([sys.executable,'-c','import time; time.sleep(30)'])
        extra=None;churn_stop=threading.Event();churn=None;proofs={}
        try:
            row=capture_namespace_census(1,collector.pid);proofs['stableThreadedPair']=row
            self.assertTrue(row['complete'],row)
            self.assertEqual(len(row['livePids']),2)
            self.assertGreater(row['kernelTasks'],len(row['livePids']))
            self.assertEqual(row['kernelTasks'],sum(len(p['threads']) for p in row['threadCensus']['before']['processes']))
            extra=subprocess.Popen([sys.executable,'-c','import time; time.sleep(30)'])
            proofs['extraProcess']=capture_namespace_census(1,collector.pid)
            self.assertFalse(proofs['extraProcess']['complete'])
            original=module._snapshot
            def hidden(*args):
                result=original(*args);result['livePids']=[1,collector.pid];return result
            with patch.object(module,'_snapshot',hidden):
                proofs['hiddenProcess']=capture_namespace_census(1,collector.pid)
                self.assertFalse(proofs['hiddenProcess']['complete'])
            extra.terminate();extra.wait();extra=None
            calls=0
            def changed(*args):
                nonlocal calls,churn
                calls+=1
                if calls==2:
                    churn=threading.Thread(target=churn_stop.wait);churn.start()
                return original(*args)
            with patch.object(module,'_snapshot',changed):
                proofs['threadChurn']=capture_namespace_census(1,collector.pid)
                self.assertFalse(proofs['threadChurn']['complete'])
            if os.environ.get('DEC026_NAMESPACE_CONTROL_OUTPUT'):
                with open(os.environ['DEC026_NAMESPACE_CONTROL_OUTPUT'],'x') as file:json.dump(proofs,file,indent=2)
        finally:
            churn_stop.set()
            if churn:churn.join()
            if extra:extra.terminate();extra.wait()
            collector.terminate();collector.wait();stop.set();thread.join()

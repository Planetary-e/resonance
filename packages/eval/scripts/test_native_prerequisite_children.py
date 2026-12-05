import concurrent.futures,importlib.util,json,subprocess,sys,unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from native_prerequisite_children import adoptable,claim_execution
path=Path(__file__).resolve().parents[3]/'scripts/dec026-docker-start-once.py'
spec=importlib.util.spec_from_file_location('start_once',path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
CID='a'*64
ZERO='0001-01-01T00:00:00Z'
def state(status='created'):
 return {'Status':status,'Pid':0 if status!='running' else 12,'StartedAt':ZERO if status=='created' else '2026-12-05T00:00:00Z','FinishedAt':ZERO if status!='exited' else '2026-12-05T00:00:01Z'}
class FakeDocker:
 def __init__(self,states):self.states=iter(states);self.starts=0
 def __call__(self,args,**kwargs):
  if args[1]=='start':self.starts+=1;raise subprocess.TimeoutExpired(args,5)
  return subprocess.CompletedProcess(args,0,json.dumps([{'Id':CID,'State':next(self.states)}]),'')
class Controls(unittest.TestCase):
 def test_exact_owned_joined_zombie_only(self):
  expected={'pid':7,'birthTicks':99};row=dict(expected,ppid=1,state='Z')
  self.assertTrue(adoptable(row,expected,1,True))
  for changed in ({'pid':8},{'birthTicks':100},{'ppid':2},{'state':'S'}):self.assertFalse(adoptable(dict(row,**changed),expected,1,True))
  self.assertFalse(adoptable(row,expected,1,False))
 def test_atomic_claim_one_winner_and_no_reuse_after_failure(self):
  with TemporaryDirectory()as root:
   def claim(_):
    try:claim_execution(root);return True
    except FileExistsError:return False
   with concurrent.futures.ThreadPoolExecutor(max_workers=8)as pool:self.assertEqual(sum(pool.map(claim,range(16))),1)
   self.assertFalse(claim(None));self.assertTrue((Path(root)/'.execution-claimed').is_file())
 def test_pristine_timeout_can_retry_same_id_only(self):
  fake=FakeDocker([state(),state(),state('running')]);result=module.start_once(CID,fake);self.assertEqual(result['startsRequested'],2)
 def test_running_or_exited_after_timeout_never_restarts(self):
  for status in ('running','exited'):
   fake=FakeDocker([state(),state(status)]);module.start_once(CID,fake);self.assertEqual(fake.starts,1)
 def test_previously_activated_or_ambiguous_never_retries(self):
  for initial in (state('running'),state('exited'),dict(state(),StartedAt='2026-12-05T00:00:00Z')):
   fake=FakeDocker([initial]);self.assertRaises(RuntimeError,module.start_once,CID,fake);self.assertEqual(fake.starts,0)
  fake=FakeDocker([state(),dict(state(),StartedAt='2026-12-05T00:00:00Z')]);self.assertRaises(RuntimeError,module.start_once,CID,fake);self.assertEqual(fake.starts,1)
 def test_start_race_second_process_cannot_activate_same_claim(self):
  with TemporaryDirectory()as root:
   activations=[]
   def invoke():
    try:claim_execution(root)
    except FileExistsError:return
    activations.append('evaluator')
   invoke();invoke();self.assertEqual(activations,['evaluator'])
if __name__=='__main__':unittest.main()

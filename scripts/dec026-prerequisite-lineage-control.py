"""Explicit isolated Linux PID1 control; exact image prerequisites, no evaluator launch."""
import contextlib,hashlib,io,json,os,signal,subprocess,sys,threading,time
from pathlib import Path
ROOT=Path('/app');sys.path.insert(0,str(ROOT/'packages/eval/scripts'))
import run_native_preflight as runner
from native_edge_capture import TcpdumpCapture
from native_namespace_census import capture_namespace_census
assert os.getpid()==1 and sys.platform=='linux'
OUTPUT=Path('/out');assert not (OUTPUT/'result.json').exists()

def processes():
 rows=[]
 for path in Path('/proc').iterdir():
  if not path.name.isdigit():continue
  try:
   raw=(path/'stat').read_bytes();f=raw[raw.rindex(b')')+2:].split();name=raw[raw.index(b'(')+1:raw.rindex(b')')].decode(errors='replace')
   rows.append({'pid':int(path.name),'ppid':int(f[1]),'state':f[0].decode(),'birthTicks':int(f[19]),'role':name if name in ('python3','node','esbuild','tcpdump','cc','cc1','collect2','ld','git') else 'other'})
  except (FileNotFoundError,ProcessLookupError):continue
 return rows

def snap():
 return {'monotonicMicros':time.monotonic_ns()//1000,'processes':processes(),'kernelTasks':int(Path('/sys/fs/cgroup/pids.current').read_text())}
seen={};stop=threading.Event();roots=[]
OriginalPopen=subprocess.Popen
class TrackedPopen(OriginalPopen):
 def __init__(self,*args,**kwargs):
  super().__init__(*args,**kwargs);roots.append(self)
def observe():
 while not stop.is_set():
  for row in processes():seen[(row['pid'],row['birthTicks'],row['ppid'],row['state'])]=row
  if len(seen)>4096:raise RuntimeError('lineage capacity')
  stop.wait(.001)
before=snap();subprocess.Popen=TrackedPopen
thread=threading.Thread(target=observe);thread.start()
try:
 runner.restore_candidate_identity();sys.argv=['run_native_preflight.py','--bundled-native','--output','/tmp/prerequisites-only']
 text=io.StringIO()
 with contextlib.redirect_stdout(text):runner.main()
 proof=json.loads(text.getvalue())
finally:
 stop.set();thread.join();subprocess.Popen=OriginalPopen
assert proof['workloadStarted'] is False
joined={p.pid:p.returncode for p in roots};assert all(code is not None for code in joined.values())
after_prerequisites=snap();capture=TcpdumpCapture(Path('/tmp/boot-only.pcap'))
try:
 before_reap=snap();census_before=capture_namespace_census(1,capture.process.pid)
 candidates=[]
 for row in before_reap['processes']:
  if row['state']!='Z' or row['ppid']!=1:continue
  parents=[old['ppid'] for old in seen.values() if old['pid']==row['pid'] and old['birthTicks']==row['birthTicks'] and old['ppid'] in joined]
  if parents:candidates.append(dict(row,joinedOriginalParentPids=sorted(set(parents))))
 assert candidates,'No independently observed adopted child lineage; no reaping authorized'
 def eligible(expected,current):
  return current is not None and current['pid']==expected['pid'] and current['birthTicks']==expected['birthTicks'] and current['state']=='Z' and current['ppid']==1 and all(p in joined for p in expected['joinedOriginalParentPids'])
 checks=[];reaped=[]
 for expected in candidates:
  current=next((x for x in processes()if x['pid']==expected['pid']),None)
  assert eligible(expected,current);assert not eligible(dict(expected,birthTicks=expected['birthTicks']+1),current)
  assert not eligible(expected,dict(current,state='S'));checks+=['PID birth mismatch rejected','live child rejected']
  pid,status=os.waitpid(expected['pid'],os.WNOHANG);assert pid==expected['pid'];reaped.append({'pid':pid,'birthTicks':expected['birthTicks'],'waitStatus':status})
 after_reap=snap();census_after=capture_namespace_census(1,capture.process.pid)
 assert census_before['complete'] is False and census_after['complete'] is True
 checks.append('only observed adopted terminated prerequisite children reaped; exact census restored')
 unknown=os.fork()
 if unknown==0:os._exit(23)
 os.waitid(os.P_PID,unknown,os.WEXITED|os.WNOWAIT)
 unknown_row=next(x for x in processes()if x['pid']==unknown)
 assert all(not eligible(candidate,unknown_row)for candidate in candidates)
 unknown_census=capture_namespace_census(1,capture.process.pid);assert unknown_census['complete'] is False
 checks.append('unrelated deliberately created zombie is not authorized by prerequisite lineage and keeps census red')
 os.waitpid(unknown,0) # Known direct negative-control child, never arbitrary namespace cleanup.
 assert capture_namespace_census(1,capture.process.pid)['complete'] is True
finally:
 capture.process.send_signal(signal.SIGINT);_,stats=capture.process.communicate(timeout=3)
 assert capture.process.returncode==0
 # Zero packets is expected; do not call production finish(), which requires workload packets.
 Path('/tmp/boot-only.pcap').unlink(missing_ok=True)
result={'kind':'exact-image-prerequisite-adopted-child-control','candidate':proof['prerequisites']['candidate'],'workloadStarted':False,
 'before':before,'afterPrerequisites':after_prerequisites,'beforeReap':before_reap,'afterReap':after_reap,'censusBefore':census_before,'censusAfter':census_after,
 'knownJoinedRootPids':sorted(joined),'observedTransitions':list(seen.values()),'candidates':candidates,'reaped':reaped,'checks':checks,'unknownZombieNegative':{'pid':unknown,'state':unknown_row['state'],'censusComplete':unknown_census['complete']},
 'sourceSha256':{str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest()for p in (ROOT/'packages/eval/scripts/run_native_preflight.py',ROOT/'packages/eval/scripts/native_namespace_census.py')},
 'limit':'Real isolated reproduction in exact image, not identification of historical0791 omitted PID. No generic waitpid(-1), no kill, no extra task acceptance.'}
(OUTPUT/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({'candidate':result['candidate'],'checks':checks,'reaped':reaped}))

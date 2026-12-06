import contextlib,hashlib,io,json,os,signal,sys
from pathlib import Path
sys.path.insert(0,'/app/packages/eval/scripts')
import run_native_preflight as runner
from native_edge_capture import TcpdumpCapture
from native_namespace_census import capture_namespace_census
from native_prerequisite_children import claim_execution
assert os.getpid()==1
sys.argv=['run_native_preflight.py','--bundled-native','--output','/out/prerequisites']
text=io.StringIO()
with contextlib.redirect_stdout(text):runner.main()
proof=json.loads(text.getvalue());assert proof['workloadStarted'] is False
cleanup=proof['prerequisites']['prerequisiteChildren'];assert cleanup['reaped'] and not cleanup['errors'] and cleanup['rootJoined']
capture=TcpdumpCapture(Path('/tmp/no-evaluator.pcap'))
try:
 positive=capture_namespace_census(1,capture.process.pid);assert positive['complete'] is True
 unknown=os.fork()
 if unknown==0:os._exit(23)
 os.waitid(os.P_PID,unknown,os.WEXITED|os.WNOWAIT)
 negative=capture_namespace_census(1,capture.process.pid);assert negative['complete'] is False
 os.waitpid(unknown,0)
 restored=capture_namespace_census(1,capture.process.pid);assert restored['complete'] is True
finally:
 capture.process.send_signal(signal.SIGINT);capture.process.communicate(timeout=3);assert capture.process.returncode==0
 Path('/tmp/no-evaluator.pcap').unlink(missing_ok=True)
claim_dir=Path('/out/claim');claim_dir.mkdir();claim_execution(claim_dir)
try:claim_execution(claim_dir);raise AssertionError('duplicate reservation accepted')
except FileExistsError:pass
result={'kind':'normal-prerequisite-cleanup-no-evaluator','baseImageCandidate':proof['prerequisites']['candidate'],'overlayOnly':True,'workloadStarted':False,
 'prerequisiteCleanup':cleanup,'positiveNamespace':positive,'unrelatedZombieNegative':negative,'restoredNamespace':restored,
 'atomicDuplicateClaimRejected':True,'checks':['actual normal launcher prerequisite function used','known adopted descendants reaped after original parent joined','two actual tasks match atomic counter after tcpdump startup','unknown zombie remains red','explicit test child reap restores original predicate','duplicate execution claim cannot activate evaluator'],
 'overlayHashes':{name:hashlib.sha256(Path('/app/packages/eval/scripts',name).read_bytes()).hexdigest()for name in ['run_native_preflight.py','native_prerequisite_children.py']}}
Path('/out/result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({'checks':result['checks'],'reaped':cleanup['reaped']}))

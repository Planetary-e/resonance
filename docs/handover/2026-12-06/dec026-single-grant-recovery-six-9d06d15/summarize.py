"""Whitelisted offline interrupted-control receipt. Argument: private retained run."""
import hashlib,json,sys
from pathlib import Path
p=Path(sys.argv[1])
names={'result':'result.json','edges':'edges.json','failure':'artifacts/client-held-session-preflight-failure-smoke-nominal-run-1.json','checkpoint':'artifacts/client-held-session-preflight-single-grant-recovery-six-interruption-nominal-run-1.json'}
raw={k:(p/v).read_bytes() for k,v in names.items()};d={k:json.loads(v) for k,v in raw.items()}
r,f,c=d['result'],d['failure'],d['checkpoint']
assert r['prerequisites']['candidate']==f['candidate']['head']=='9d06d157a6cd3f0bce7ae64de9af008e3c9127a4'
assert f['failureClass']=='run_incomplete' and c['status']=='partial-interrupted'
assert c['capturedBeforeAbort'] and c['capturedBeforeCleanup'] and not c['complete'] and not c['pass']
def pick(row,keys):return {k:row[k] for k in keys if k in row}
def nums(row,keys):
 out=pick(row,keys);assert all(type(v) in (int,float) and v>=0 for v in out.values());return out
plans=[]
for v in c['publicationVectorAttempts']:
 assert v['stage']=='warmup' and v['phase']=='responded' and v['role'] in ('need','offer')
 s=v['status'];assert all(type(s[k]) is bool for k in ('armed','claimed','closed','complete'))
 plans.append({**pick(v,('stage','pair','worker','role','phase')),
  'sourceUnits':[nums(q,('source','units')) for q in v['sourceUnits']],
  'status':{**pick(s,('armed','claimed','closed','complete')),**nums(s,('requested','begun','completed','unknown','unused'))}})
b=c['boundedResults'];assert b['contentAttempts']==[] and b['exactReplayPass'] is None and b['invalidAdmissionPass'] is None
out={'candidate':f['candidate']['head'],'qualificationEligible':False,'originalExit':r['evaluatorExit'],
 'sourceHashes':{k:hashlib.sha256(v).hexdigest() for k,v in raw.items()},
 'failureClass':'run_incomplete','status':'partial-interrupted','capturedBeforeAbort':True,'capturedBeforeCleanup':True,
 'checkpoint':{**pick(c,('stage','substage')),**nums(c,('phaseElapsedMs',))},
 'primaryCounters':nums(c['operations'],('started','completed','failed','good')),
 'warmups':[pick(v,('pair','worker','role','waitMs','elapsedMs','httpStatus','selected','exactCommits','ready')) for v in c['warmups']],
 'partialSemantic':{'valid':d['edges']['partialSemantic']['valid'], 'completeObservers':d['edges']['partialSemantic']['completeObservers'], 'local':[pick(v,('valid','physicalBytes','semanticBytes','residualBytes','byteCoverage')) for v in d['edges']['partialSemantic']['local']]},
 'publicationPlans':plans,'recovery':{'contentAttemptsObserved':0,'ownerRecoveryGetsObserved':0,'outcome':'not_exercised'},
 'exactReplayPass':None,'invalidAdmissionPass':None,
 'physical':pick(r,('originalStrict','nativeReconciled','captureDirections','consumedDirections','mappedWorkloadIpBytes','artificialProxyBackIpBytes','localHttpIpBytes','allObservedIpBytes')),
 'memory':nums(r['processTreeMemory'],('peakBytes','membersAtPeak','samples','samplingErrors','finalLiveMembers'))}
print(json.dumps(out,indent=2))

"""Offline fixed-field summary. Arguments: retained current and aa67805 run dirs."""
import collections, hashlib, json, sys
from pathlib import Path
p, old = map(Path, sys.argv[1:])
a=p/'artifacts/client-held-session-preflight-publication-vector-six-nominal-run-1.json'
b=old/'artifacts/client-held-session-preflight-bundled-six-nominal-run-1.json'
x=json.loads(a.read_bytes()); y=json.loads(b.read_bytes()); r=json.loads((p/'result.json').read_bytes())
assert x['candidate']['head']==r['prerequisites']['candidate']=='65dbe0b9e72a6fbf6c89441a3e43251119acfda7'
assert y['candidate']['head'].startswith('aa67805')
def pick(row, keys):return {k:row[k] for k in keys if k in row}
def wallet(w):
 return {**pick(w,('available','reserved','total')), 'allocator':{
  **pick(w['allocator'],('presentations','unconfigured','otherErrors')),
  'empty':{k:v for k,v in w['allocator']['empty'].items() if k in ('mailbox-fetch','mailbox-deposit','search','publication-write','mailbox-acknowledge')}}}
plans=[]
for v in x['processTree']['publicationVectorAttempts']:
 plans.append({**pick(v,('stage','pair','worker','role','sequence','phase')),
  'sourceUnits':[pick(s,('source','units')) for s in v['sourceUnits']],
  'status':pick(v['status'],('armed','claimed','closed','requested','begun','completed','unknown','unused','complete'))})
assert len(plans)==6 and all(v['status']['completed']==15 and v['status']['complete'] for v in plans)
content=[]
for v in x['content']['attempts']:
 g=v.get('grantHttp')
 if g is not None:assert g['status']==409 and g['disposition']=='counterparty_offline'
 content.append({'attempt':v['iteration']+1,**pick(v,('good','latencyMs','offeredWaitMs')),
  'grantHttp':None if g is None else pick(g,('status','disposition')),
  'ownerBefore':wallet(v['walletBefore']['owner']), 'ownerAfter':wallet(v['walletAfter']['owner']),
  'ownerGrantStatesAtFailure':dict(collections.Counter(q['state'] for q in v.get('owner',{}).get('grants',[])))})
assert len(content)==4 and not any(v['good'] for v in content)
now, before=x['achieved']['elapsedMs'],y['achieved']['elapsedMs']
summary={'candidate':x['candidate']['head'],'qualificationEligible':False,'originalExit':r['evaluatorExit'],
 'sourceHashes':{'currentArtifact':hashlib.sha256(a.read_bytes()).hexdigest(),'previousArtifact':hashlib.sha256(b.read_bytes()).hexdigest(),'nativeResult':hashlib.sha256((p/'result.json').read_bytes()).hexdigest()},
 'originalEvaluation':x['evaluation'],'designControls':x['designControls'],'plans':plans,
 'warmups':[pick(v,('pair','worker','role','waitMs','elapsedMs','httpStatus','selected','exactCommits','ready')) for v in x['processTree']['warmups']],
 'primary':[pick(v,('sequence','kind','outcome','latencyMs','offeredWaitMs')) for v in x['operationRecords'] if v['outcome']!='retry'],
 'content':{'good':x['content']['good'],'submitted':x['content']['submitted'],'setup':x['content']['setup']['status'],'attempts':content},
 'replay':{'attempts':x['achieved']['intentionalExactRetries'],'failures':x['achieved']['exactRetryFailures'],'walletUnchanged':x['achieved']['evidence']['walletUnchanged'],'latePromoted':x['achieved']['lateExactRetryPromotedToGood']},
 'invalidAdmissionRejected':x['achieved']['failedAdmissionEvidence']['rejected'],
 'loadComparison':{'previousCandidate':y['candidate']['head'],'previousElapsedMs':before,'currentElapsedMs':now,'differenceMs':now-before,'reductionFraction':1-now/before,'scope':'One run each; measured load elapsed including offered waits, not total process lifetime or causal benchmark.'},
 'physical':pick(r,('originalStrict','nativeReconciled','captureDirections','consumedDirections','mappedWorkloadIpBytes','artificialProxyBackIpBytes','localHttpIpBytes','allObservedIpBytes')),
 'memory':pick(r['processTreeMemory'],('peakBytes','membersAtPeak','samples','samplingErrors','finalLiveMembers'))}
print(json.dumps(summary,indent=2))

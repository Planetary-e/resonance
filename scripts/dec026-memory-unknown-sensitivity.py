"""One separately labeled role-membership sensitivity; never rewrite raw attribution."""
import collections,hashlib,json,sys
from pathlib import Path
root=Path(sys.argv[1])
raw={name:(root/name).read_bytes() for name in ('result.json','edges.json','capture-ownership-bounds.json')}
r,e,b=[json.loads(raw[name]) for name in raw]
m=r['processTreeMemory'];a=m['attribution'];peak=a['aggregateHighWater']
assert r['prerequisites']['candidate']==e['candidate']['head']==b['binding']['candidate']
assert hashlib.sha256(raw['edges.json']).hexdigest()==b['binding']['edgesSha256']
assert not a['overflow'] and not a['parentPidReuseObserved'] and m['samplingErrors']==0
identities=a['identities'];by_pid=collections.defaultdict(set)
for i in identities:by_pid[i['pid']].add(i['birthTicks'])
assert all(len(values)==1 for values in by_pid.values()),'Observed PID reuse: sensitivity forbidden'
assert len(e['locals'])==4 and len(e['relays'])==8
assert all(x['registeredAtCreation'] is True and x['stopped'] is True for x in e['locals'])
assert all(x['stopped'] is True for x in e['relays'])
assert e['cleanup']['joinedBeforeExport'] is True
members={x['pid']:'desktop' for x in e['locals']}
for x in e['relays']:
 assert x['pid'] not in members;members[x['pid']]='relay'
assert set(members)|{a['parentPid']}==set(by_pid)
life={}
for sample in a['samples']:
 assert sample['unallocatedBytes']==0
 total=0
 for j in range(0,len(sample['points']),3):
  idx,role,rss=sample['points'][j:j+3];ident=identities[idx];total+=rss
  row=life.setdefault(idx,dict(ident,firstObservedMicros=sample['startMicros'],lastObservedMicros=sample['endMicros'],maximumObservedRssBytes=0))
  row['lastObservedMicros']=sample['endMicros'];row['maximumObservedRssBytes']=max(row['maximumObservedRssBytes'],rss)
 assert total==sample['totalBytes']
assert max(s['totalBytes'] for s in a['samples'])==m['peakBytes']==peak['totalBytes']
assert len(peak['members'])==13
joined=collections.Counter();join_rows=[]
for row in peak['members']:
 assert row['birthTicks'] in by_pid[row['pid']]
 role='parent' if row['pid']==a['parentPid'] else members[row['pid']]
 joined[role]+=row['rssBytes'];join_rows.append(dict(row,separateCreationMembership=role))
assert sum(joined.values())==peak['totalBytes']
conditional=joined['parent']+joined['relay']+4*joined['desktop']
namespace={}
for name,row in b['namespace'].items():
 proof=row['threadCensus']
 namespace[name]={'complete':row['complete'],'kernelTasks':row['kernelTasks'],'snapshots':{}}
 for side in ('before','after'):
  ps=proof[side]['processes'];namespace[name]['snapshots'][side]={'processes':ps,'listedThreadCount':sum(len(p['threads']) for p in ps),'listedTids':[t['tid']for p in ps for t in p['threads']]}
result={'candidate':r['prerequisites']['candidate'],'inputSha256':{k:hashlib.sha256(v).hexdigest()for k,v in raw.items()},
 'aggregate':{k:v for k,v in m.items()if k!='attribution'},'rawHighWater':peak,'rawPhaseHighWaters':a['observedPhaseHighWaters'],
 'rawParentMaximaByPhase':{phase:values['parent']for phase,values in a['observedRoleHighWatersByPhase'].items()},
 'pidBirthLifetimeMaximaNotSummable':list(life.values()),
 'oneHighWaterCreationMembershipSensitivity':{'originalClassificationUnchanged':True,'assumption':'Creation-time group PID membership is continuous to this sample; exactly one birth per PID was observed. No independently retained cmdline is available; unobserved between-scan reuse/exec is not excluded.',
  'members':join_rows,'byCreationMembershipBytes':dict(joined),'conditional24WithConcurrentActualParentBytes':conditional,'marginBelow2GiB':2**31-conditional,
  'limit':'One original aggregate-HWM sample only, not maximum24-role projection, not measured16-desktop process tree or burst/load/deadline pass.'},
 'namespace':namespace,'namespaceConclusion':'Only two actual listed TIDs at all four snapshots versus kernelTasks3. Historical nonlive processes were discarded, so no hidden thread or zombie identity can be inferred. Completeness stays false.',
 'qualification':False}
print(json.dumps(result,indent=2))

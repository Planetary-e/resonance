"""Offline exact-row validation and explicitly conditional 24-role replication."""
import collections, hashlib, json, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'packages/eval/scripts'))
from native_memory_attribution import phase_at
p=Path(sys.argv[1]);raw=(p/'result.json').read_bytes();r=json.loads(raw);m=r['processTreeMemory'];a=m['attribution']
events=json.loads((p/'memory-phases.json').read_bytes())['events']
assert not a['overflow'] and not a['parentPidReuseObserved'] and a['phaseJournalAccepted']
assert m['samplingErrors']==0 and len(a['samples'])==m['samples']
counts=collections.Counter();best={};ties=0;partial=0
for s in a['samples']:
    roles={k:0 for k in a['roles']}; numbers=collections.Counter();points=s['points'];assert len(points)%3==0
    for i in range(0,len(points),3):
        identity=a['identities'][points[i]];role=a['roles'][points[i+1]];rss=points[i+2]
        assert type(rss)is int and rss>=0
        if role=='parent':assert identity['pid']==a['parentPid'] and identity['birthTicks']==a['parentBirthTicks']
        roles[role]+=rss;numbers[role]+=1
    roles['unknown']+=s['unallocatedBytes'];assert sum(roles.values())==s['totalBytes']
    phase=phase_at(events,s['startMicros'],s['endMicros']);counts[phase]+=1
    ties+=sum(s['startMicros']==e['atMicros'] for e in events)
    if numbers['desktop']!=4 or numbers['relay']!=8 or numbers['parent']!=1:
        partial+=1;continue
    assert roles['unknown']==roles['loader-helper']==s['unallocatedBytes']==0
    projected=roles['parent']+roles['relay']+roles['desktop']*4
    row={'phase':phase,'startMicros':s['startMicros'],'observedTotal':s['totalBytes'],'byRole':roles,
         'conditional24PlusActualParent':projected,'excessOver2GiB':projected-2**31,
         'desktopAllowanceEach':(2**31-roles['parent']-roles['relay'])/16}
    if phase not in best or projected>best[phase]['conditional24PlusActualParent']:best[phase]=row
peak=a['aggregateHighWater'];assert max(s['totalBytes'] for s in a['samples'])==m['peakBytes']==peak['totalBytes']
assert sum(row['rssBytes'] for row in peak['members'])+peak['unallocatedBytes']==peak['totalBytes']
assert sum(peak['byRoleBytes'].values())==peak['totalBytes']
result={'candidate':r['prerequisites']['candidate'],'sourceResultSha256':hashlib.sha256(raw).hexdigest(),
        'observedPeak':peak,'phaseSampleCounts':dict(counts),'exactStartBoundaryTies':ties,
        'partialRoleSamplesExcludedFromForecast':partial,'conditionalPhaseMaxima':best,'qualification':False,
        'scenario':'Only samples containing four desktops/eight relays/actual parent: repeat desktop units four times, retaining concurrent real parent and relays. No measured16-desktop run, extra load/state or startup pacing claim.'}
print(json.dumps(result,indent=2))

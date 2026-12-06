#!/usr/bin/env python3
"""Offline count/size scenarios; no scheduler, workload, protocol or qualification run."""
import hashlib,json,math
from pathlib import Path

KINDS=('publish','search','mailbox')
REPLICAS=5

def placement(kinds):
    residents=1
    at_status=[]
    for kind in kinds:
        if kind=='publish': residents+=1
        elif kind=='mailbox': at_status.append(residents)
    return {'operations':len(kinds),'publishes':kinds.count('publish'),'mailboxes':len(at_status),
            'residentCountsAtStatus':at_status,'requesterEmptyInboxFetches':5*sum(at_status),
            'extraFetchesOverOneResident':5*sum(n-1 for n in at_status)}

def allocated_profile(workers):
    # Exact burst8 assignment. Nominal uses next-free worker; stride2 is only a scenario.
    pairs=[]
    for worker in range(workers):
        seq=list(range(worker,1002,workers))
        for start in range(0,len(seq),48):
            kinds=[KINDS[i%3] for i in seq[start:start+48]]
            pairs.append({'worker':worker,'pairWithinWorker':start//48,**placement(kinds)})
    return {'workers':workers,'allocation':'exact source burst8 batched worker allocation' if workers==8 else 'equal-speed stride2 nominal scenario; actual nominal next-free allocation unmeasured',
            'pairs':len(pairs),'mailboxOperations':sum(p['mailboxes'] for p in pairs),
            'requesterEmptyInboxFetches':sum(p['requesterEmptyInboxFetches'] for p in pairs),
            'extraFetchesOverOneResident':sum(p['extraFetchesOverOneResident'] for p in pairs),
            'pairRows':pairs}

def main():
    balanced={
      'best-order-conditional-16-of-each':placement(['mailbox']*16+['search']*16+['publish']*16),
      'uniform-permutation-expectation':{'publishes':16,'mailboxes':16,'requesterEmptyInboxFetches':5*16*(1+16/2)},
      'round-robin-publish-before-mailbox':placement(list(KINDS)*16),
      'worst-order-conditional-16-of-each':placement(['publish']*16+['search']*16+['mailbox']*16),
      '48-slot-mix-unconstrained-maximum':placement(['publish']*24+['mailbox']*24),
    }
    assert balanced['best-order-conditional-16-of-each']['requesterEmptyInboxFetches']==80
    assert balanced['worst-order-conditional-16-of-each']['requesterEmptyInboxFetches']==1360
    assert balanced['48-slot-mix-unconstrained-maximum']['requesterEmptyInboxFetches']==3000
    # Verify the expectation by averaging all orders of a small 2P/2M example.
    import itertools
    samples=set(itertools.permutations(('publish','publish','mailbox','mailbox')))
    assert sum(placement(list(k))['requesterEmptyInboxFetches'] for k in samples)/len(samples)==5*2*(1+2/2)
    profiles=[allocated_profile(2),allocated_profile(8)]
    for row in profiles:
        assert row['mailboxOperations']==334
        count=row['requesterEmptyInboxFetches']
        # Existing measured small format is 50026B; v3 actual descriptor adds18B.
        row['sizeScenario']={'formatBytesPerBothHopExchange':50044,
          'dataBytesForRequesterEmptyScansOnly':count*50044,
          'MiBPer997GoodForScansAlone':count*50044/(997*1024**2),
          'extraDataBytesVersusOneResident':row['extraFetchesOverOneResident']*50044,
          'limits':'Existing small-frame format scenario, not packet, socket, admission or observation of these full profiles.'}
        row['partialForegroundSizeScenario']={'publishSearchAndRequesterScansBytes':(334*20+count)*50044,
          'plusObservedRuntimeMailboxCore16RoutesBytes':(334*36+count)*50044,
          'allowed997Good':997*1024**2,'allowed1002IdealGood':1002*1024**2,
          'excluded':'Still excludes cold setup, discovery, large deposits/replies, local API, content, background and failures; this is a source/format scenario, not a certified physical lower bound.'}
        row['freshDiscoveryCharges']={'entryAggregate':3*count,'destinationAggregate':2*count}
        row['discoveryFreeDataOnlyCharges']={'entryAggregate':count,'destinationAggregate':count}
    source=['scripts/dec026-resident-mailbox-forecast.py','packages/node/src/client-held-runtime.ts','packages/app/src/server/api.ts',
      'packages/eval/src/client-held-integrated-resources.ts','packages/eval/src/client-held-integrated-fixtures.ts']
    return {'baseCommit':'a7a11f9','qualificationPass':False,'observedScope':'Separate real-store control verifies5N empty fetches atN=1,5,17; full profiles below were not run.',
      'assumptions':['All publishes succeed and remain live until pair rollover; one requester global status per mailbox; no retries, renewal, expiry, failures or background.',
        'Every pair begins with one requester publication. Each successful foreground publish adds one. Pair rolls after48 operations.',
        'Balanced pair best/expected/worst are conditional combinatorial orders, not measured allocations or proven nominal scheduler schedules.',
        'Typical means explicitly modeled equal-speed stride or uniform-permutation expectation, not an observed distribution.'],
      'balancedPairScenarios':balanced,'profiles':profiles,
      'perRequestNecessaryCount':{'requesterEmptyFetches':'5N','requesterFirstAckStatusTotal':'5N+5','ownerFirstReceive':'5 fetch+1 ACK',
          'runtimeFirstMailboxTotalExcludingAppTargetDiscovery':'5N+16','withOneFiveReplicaAppTargetLookupScenario':'5N+21'},
      'source':[{'path':p,'sha256':hashlib.sha256(Path(p).read_bytes()).hexdigest()} for p in source]}

if __name__=='__main__': print(json.dumps(main(),indent=2))

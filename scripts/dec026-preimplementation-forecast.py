#!/usr/bin/env python3
"""Offline scenario evaluator, never a qualification or a runtime/session prototype.
Run from repo root. Stdlib only; no sockets, timers, workload or mutations.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path

MIB = 1024 ** 2
INPUTS = [
    'scripts/dec026-preimplementation-forecast.py',
    'docs/evals/dec026-envelope-attribution-2026-12-05.json',
    'docs/evals/dec026-wss-setup-control-2026-12-05.json',
    'docs/handover/2026-12-05/destination-attribution.json',
    'packages/node/src/client-held-runtime.ts',
    'packages/eval/src/client-held-integrated-fixtures.ts',
    'packages/eval/src/client-held-integrated-resources.ts',
    'packages/relay/src/rate-limiter.ts',
]

def window_check(events, limit=60):
    """Independent caller/action buckets; exact boundary matches strict > reset.
    event=(milliseconds,bucket,units). No borrowing across callers or windows.
    """
    buckets, refusals = {}, []
    for t, key, units in sorted(events):
        start, used = buckets.get(key, (t, 0))
        if t - start > 60000:
            start, used = t, 0
        if used + units > limit:
            refusals.append({'timeMs': t, 'bucket': key, 'remainingMs': max(0, 60001-(t-start)), 'units': units})
        else:
            used += units
        buckets[key] = (start, used)
    return {'refusals': refusals, 'buckets': {k: {'windowStartMs': v[0], 'acceptedUnits': v[1]} for k,v in buckets.items()}}

def demand(kinds, mailbox_routes, cached, shared_destination_ip=True):
    # Balanced deterministic scenario, NOT observed route selections. Each logical
    # operation uses all five destinations equally, as these counts permit.
    events=[]
    n=0
    for kind in kinds:
        count={'publish':15,'search':5,'mailbox':mailbox_routes}[kind]
        for j in range(count):
            entry=n%3
            # Destination caller is transport IP. Shared deployment/NAT coalesces entries;
            # separate-IP option is explicitly a topology counterfactual.
            events += [(0,f'entry-{entry}:shared-desktop-ip',1 if cached else 3),
                       (0,f'dest-{j%5}:caller-{0 if shared_destination_ip else entry}',1 if cached else 2)]
            n+=1
    return {'semanticRoutes': n, **window_check(events)}

def forecast(args):
    envelope=json.loads(Path(INPUTS[1]).read_text())
    setup=json.loads(Path(INPUTS[2]).read_text())
    observed=json.loads(Path(INPUTS[3]).read_text())
    small=envelope['rows'][0]
    big=envelope['rows'][2]
    # Measurements are from separate controls. Applying either to a route mix is
    # a SIZE/FORMAT SCENARIO, never a measurement of that mix.
    measured={hop: {key:sum(row[key] for row in setup['rows'] if row['hop']==hop)
                    for key in ['finalEncryptedStreamBytes','matchedDataPayloadBytes','setupBytes','postSetupNonDataBytes']}
              for hop in ['entry','destination']}
    good=math.ceil(1002*.995)
    allowed=good*MIB
    pairs=22 # nominal: 2 workers,501 operations each,48 operations/pair ->22
    rows=[]
    for mailbox in [25,30,35]:
        foreground=334*(15+5+mailbox)
        cold=30*pairs # only two initial publication paths/pair; other startup is reserve
        for mode in ['fresh-search-sized','private-data-only-small','private-data-only-large']:
            perhop=({h:measured[h]['finalEncryptedStreamBytes'] for h in measured} if mode=='fresh-search-sized'
                    else {'entry':(big if mode.endswith('large') else small)['entryDataBytes'],
                          'destination':(big if mode.endswith('large') else small)['destinationDataBytes']})
            route_bytes=sum(perhop.values())
            count=foreground+cold+args.extra_routes
            totals={h:count*b for h,b in perhop.items()}
            reserve=args.reserve_bytes+args.seconds*args.unmodeled_bytes_per_second
            total=sum(totals.values())+reserve
            margin=allowed-total
            rows.append({'mailboxRoutesScenario':mailbox,'mode':mode,
                         'foregroundRoutes':foreground,'coldPublicationRoutes':cold,
                         'failedBackgroundContentExtraRoutes':args.extra_routes,
                         'perHopBytesScenario':totals,'unmodeledReserveBytes':reserve,
                         'totalBytesScenario':total,'MiBPerMinimumGood':total/good/MIB,
                         'marginBytes':margin,'additionalSmallRoutesBeforeBudget':max(0,margin//small['bothHopDataBytes']),
                         'arithmeticFits':margin>=0,'qualificationPass':False})
    # Extract actual ledger rows once per inbound edge; never sum nested layers.
    actual=[]
    for row in observed['evidence']['messageAggregates']:
        if row['frameKind']=='raw' and row['observerRole']=='relay-inbound':
            actual.append({k:row[k] for k in ['role','phase','direction','events','messageBytes']})
    windows=[]
    for mailbox in [25,30,35]:
        for cached in [False,True]:
            for concurrency in [2,8]:
                # All three round-robin starting offsets, same instant, no preexisting
                # work. Background headroom is actual bucket remainder, not global60.
                for offset in range(3):
                    kinds=[['publish','search','mailbox'][(offset+i)%3] for i in range(concurrency)]
                    result=demand(kinds,mailbox,cached)
                    windows.append({'mailboxRoutesScenario':mailbox,'routeDiscoveryOmitted':cached,
                                    'concurrency':concurrency,'kinds':kinds,**result})
    return {'kind':'preimplementation-scenarios-not-qualified-forecast','baseCommit':'9d757e3',
            'inputs':[{'path':p,'sha256':hashlib.sha256(Path(p).read_bytes()).hexdigest()} for p in INPUTS],
            'assumptions':vars(args),'submitted':1002,'minimumGood':good,'allowedBytes':allowed,
            'sourceRouteCounts':{'publish':15,'search':5,'mailboxProvisioningEstimate':30,
              'mailbox25':'one target lookup/deposit/inbox fetch/recipient ACK/sender ACK fetch on each of five destinations; no repetition',
              'mailbox35':'scheduler105 entry-charge envelope divided by3, not measured application count'},
            'nominalPairs':pairs,'burstPairs':24,
            'retainedLifecycleComplete':observed['evidence']['completeness'],
            'retainedRawInbound':actual,'measuredSearchPerHop':measured,
            'scenarios':rows,'fixedWindowScenarios':windows,
            'smallFormatRouteBudget':{'privateDataOnly':allowed//small['bothHopDataBytes'],
              'freshSearchSized':allowed//sum(v['finalEncryptedStreamBytes'] for v in measured.values()),
              'scope':'all1002 submissions/997minimum good; includes cold/background/failures within this same size scenario'},
            'batchRepresentationScenario':{
              'meaning':'not implemented: two independent <=3500B bodies per direction fit <=7000B including batch metadata only if independently verified',
              'twoUnbatchedPrivateDataBytes':2*small['bothHopDataBytes'],
              'oneCombinedPrivateDataBytes':big['bothHopDataBytes'],
              'privateDataSavingsFraction':1-big['bothHopDataBytes']/(2*small['bothHopDataBytes']),
              'eligibility':'only same destination and preexisting privacy/consent scope, independent ready operations; never combine dependent lookup/write/verification waves',
              'eligibleFractionMeasured':None,'qualificationPass':False},
            'deadlineForecast':{'budgetMs':10000,'warmP95Ms':6000,'status':'unknown: no per-stage service distribution under corrected traffic',
              'publicationSerialWaves':3,'onePassMailboxSerialWaves':5,
              'publicationUniformWaveBudgetMs':10000/3,'mailboxUniformWaveBudgetMs':10000/5,
              'warning':'wave divisions are necessary average service budgets only, not latency predictions; waits must remain inside original deadline'},
            'memoryForecast':{'relayLimitBytes':512*MIB,'applicationLimitBytes':2*1024*MIB,
              'status':'unknown: no measured marginal RSS per retained route/poll plus baseline/model process tree',
              'sessionBytesAssumed':None},
            'qualificationPass':False}

def checks():
    assert len(window_check([(0,'a',60),(60000,'a',1)])['refusals'])==1
    assert not window_check([(0,'a',60),(60001,'a',1)])['refusals']
    assert not window_check([(0,'a',60),(0,'b',60)])['refusals']
    assert window_check([(0,'a',61)])['buckets']['a']['acceptedUnits']==0
    assert math.ceil(1002*.995)==997
    # Fresh burst can fail even without background, cached/discovery-free cases
    # still pay every private entry/destination forwarding charge.
    assert demand(['mailbox']*8,30,True)['refusals']
    assert not demand(['publish','search','mailbox']*2+['publish','search'],30,True)['refusals']

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--extra-routes',type=int,default=0,help='failed/background/content exchanges: explicit scenario, zero is not an observation')
    p.add_argument('--reserve-bytes',type=int,default=0,help='local API, setup/discovery residual, issuance, content, transport and startup reserve')
    p.add_argument('--seconds',type=int,default=0,help='hypothetical measured lifecycle duration, never silently excludes idle/waits')
    p.add_argument('--unmodeled-bytes-per-second',type=int,default=0)
    args=p.parse_args()
    if any(v<0 for v in vars(args).values()):p.error('budgets must be nonnegative')
    checks()
    print(json.dumps(forecast(args),indent=2))

"""Offline exact source-window cuts for triggered delivery, not a latency measurement."""
from pathlib import Path
import hashlib,json,runpy
from random import Random
ROOT=Path(__file__).resolve().parents[1]
demand=runpy.run_path(str(ROOT/'scripts/dec026-entry-window-demand.py'))
LIMIT=60;WINDOW=60000

def admit(trace,starts=(0,0,0),used=(0,0,0)):
    starts=list(starts);used=list(used)
    for at,entry,units in trace:
        if at-starts[entry]>WINDOW:starts[entry]=at;used[entry]=0
        if used[entry]+units>LIMIT:return False
        used[entry]+=units
    return True

def probability(n,remaining):
    d=demand['draws'](n);bad=demand['excess'](d,remaining)
    return {'numerator':bad,'denominator':3**n,'probability':bad/3**n}

def staggered_wave():
    """One deterministic counter witness. Stage spacing and service times are assumptions."""
    rng = Random(260612)
    rpc_counts = [20, 5, 30, 20, 5, 30, 20, 5]
    admission = [0, 0, 60001, 0, 0, 120002, 60001, 60001]
    debits = []
    for count, start in zip(rpc_counts, admission):
        for i in range(count):
            entry = rng.randrange(3)
            destination = 3 + i % 5
            stage = start + (i // 5) * 1500
            for offset in (0, 250, 700):
                debits.append((stage + offset, entry))
            for offset in (300, 800):
                debits.append((stage + offset, destination))
    starts = [0] * 8
    used = [1] * 8
    peaks = used.copy()
    for at, relay in sorted(debits):
        if at - starts[relay] > WINDOW:
            starts[relay] = at
            used[relay] = 0
        used[relay] += 1
        assert used[relay] <= LIMIT
        peaks[relay] = max(peaks[relay], used[relay])
    finish_ms = max(admission) + 9000
    return {'seed':260612, 'rpcCounts':rpc_counts, 'admissionMs':admission,
            'queuedOfferMilliseconds':sum(admission), 'finishMs':finish_ms,
            'offersPerElapsedSecond':len(admission)*1000/finish_ms, 'peakDebitsBySource':peaks,
            'assumptions':'One prior unit per source; five parallel calls/stage; fixed 1500 ms stage spacing, response within 1000 ms, completion after 9000 ms, no additional concurrent work. No latency or throughput qualification.'}

def main():
    rows=[]
    for name,n in [('search',5),('singletonFetchACKAndFiveSenderFollows',7),('pendingSingletonAfterFiveRegistrations',12),('recipientFiveFetchFiveACK',10),('recipientPlusFiveSenderFollows',15),
      ('publicationPlusIncomingRegistration',20),('mailboxWithoutTargetOrReceiptRegistration',20),
      ('mailboxPlusTarget',25),('mailboxPlusTargetAndExactReceiptRegistration',30),
      ('mailboxWithAllFrontCapRenewalAndCatchup',40),('oneMaturePairReconnect',90),('eightMaturePairsReconnect',720)]:
        rows.append({'name':name,'coldRPCs':n,'entryUnits':3*n,'destinationUnitsPerFront':([6,2,2,2,2] if n==7 else [8,4,4,4,4] if n==12 else 2*n/5),
          'worstSingleEntryUnits':3*n,'fitsEmptySingleWindowAggregate':n<=60,
          'fitsEveryFrozenEntryDrawInEmptySingleWindow':n<=20,
          'fitsTenSecondsAggregateEvenAcrossFavorableReset':n<=120,
          'favorableElapsedServiceFloorMs':max(0,(3*n+179)//180-2)*60001,
          **({'freshWindowRouteRefusal':probability(n,[60]*3),'halfUsedWindowRouteRefusal':probability(n,[30]*3)} if n<=40 else {})})
    batches=[]
    for offset in range(3):
        kinds=[(offset+i)%3 for i in range(8)]
        for mailbox in [20,25,30,40]:
            rpc=sum(20 if k==0 else 5 if k==1 else mailbox for k in kinds)
            batches.append({'firstKind':offset,'publishes':kinds.count(0),'searches':kinds.count(1),'mailboxes':kinds.count(2),
              'mailboxRPCs':mailbox,'coldRPCs':rpc,'entryUnits':3*rpc,
              'destinationDiscoveryUnitsPerFront':2*rpc/5,
              'optimisticPublicationContactReuseEntryUnits':3*rpc-20*kinds.count(0),
              'optimisticScopedExcessOverTenSecondCapacity':max(0,3*rpc-20*kinds.count(0)-360),
              'excessOverOneFreshAggregateWindow':max(0,3*rpc-180),
              'excessOverAnyTenSecondAggregateTwoWindowCapacity':max(0,3*rpc-360)})
    # A symbolic stage schedule checks the exact >60000 reset, not time spent in WSS/crypto.
    balanced=[(1000+i*100,i%3,3) for i in range(30)]
    concentrated=[(1000+i*100,0,3) for i in range(30)]
    boundary=[(58000+i*100,0,3) for i in range(20)]+[(60001+i*100,0,3) for i in range(10)]
    assert admit(balanced) and not admit(concentrated) and admit(boundary)
    assert not admit([(60000,0,3)],used=(60,0,0))
    assert admit([(60001,0,3)],used=(60,0,0))
    # Guarantee any one 15-RPC follow-up route concentration at each entry.
    required_background=(45,45,45)
    residual=sum(60-r for r in required_background)
    assert residual==45<60 # publication+registration requires60 aggregate.
    out={'qualified':False,'windowMs':WINDOW,'perEntryLimit':LIMIT,'entries':3,'destinations':5,
      'activeDeadlineMs':10000,'sourceGateModel':'every cold original RPC charges E3+D2; existing held-channel wake pushes do not add fresh discovery calls',
      'scenarios':rows,'eightOfferBatchCuts':batches,
      'symbolicWitnesses':{'balanced30CallsAccepted':True,'concentrated30CallsRefusedWithoutReset':True,
        'sameConcentratedFrozenRouteAcceptedAcrossKnownReset':True,'boundaryElapsedMs':boundary[-1][0]-boundary[0][0],
        'windowResetAt60000Rejected':True,'windowResetAt60001Accepted':True,
        'measuredNetworkLatency':False,'routeSelectionChanged':False},
      'staggeredEightOfferWitness':staggered_wave(),
      'unscheduledOverlapCut':{'futureFollowupColdRPCs':15,'worstCaseReservePerEntry':45,
        'totalResidualAfterReservingEveryPossibleConcentration':45,'publicationPlusRegistrationUnits':60,
        'conclusion':'Cannot admit20-call publication while guaranteeing this arbitrary future15-call draw in the same windows; actual bounded route vectors or another window are required.'},
      'registrationBoundaries':{'publication':15,'newMailboxRegistrations':5,'outgoingExactReceiptRegistrations':5,
        'receiptScopesKnownBeforeRequestExists':False,'singleMatureRequesterRegistrationRPCs':85,
        'singleMatureOwnerRegistrationRPCs':5,'initialEightPairsRPCs':8*2*20,
        'tokenRefillChargedAsDiscoveryRPCs':0,'refillReason':'Local authenticated HTTP/issuer work remains physical/elapsed cost, but no invented E3+D2 charge is assigned without actual private transport.'},
      'limits':['Not a proof of outcome probability: multinomial results describe frozen IID route demand only; no retry/reroll or deadline reset.',
        'A ten-second interval spans at most two windows per caller/relay. Capacity360 is an optimistic aggregate bound even if phases differ and prior usage is nonzero.',
        'Simultaneous batch cuts assume all operations share the same10-second active interval. Source offer pacing can defer admission before that interval and must charge whole elapsed time.',
        'Recipient ACKs still pay cold transport/discovery although no admission token. No all-publication inbox scan is present.',
        'All-front six-emission cap recovery adds five renewal and five catchup RPCs when due; independent unsolicited events and further failures remain additional demand.',
        'Prospective registration uses the same E3+D2 reference. A new accepted frame/gate definition requires independent verification; policy-query extras are not included.',
        'Current source receiver fetch/recipient ACK do not add an extra search limiter check in handleClientHeld; sender ACK fetch and publication search do; exact lookup does not. Existing per-destination gates must still pass.',
        'No network/runtime implementation, guarantee of sufficient WSS/crypto time, privacy change or qualifying schedule is claimed.'],
      'sourceHashes':{p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in ['scripts/dec026-entry-window-demand.py','packages/relay/src/rate-limiter.ts','packages/relay/src/server.ts','packages/eval/src/client-held-integrated-resources.ts','scripts/dec026-operation-contact-collapse.ts']}}
    print(json.dumps(out,indent=2))
if __name__=='__main__':main()

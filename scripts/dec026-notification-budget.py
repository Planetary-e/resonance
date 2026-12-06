"""Notification lifecycle sensitivity and ten-second-registration falsifier; no live traffic."""
import hashlib,json,math,runpy
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
BUDGET=997*1572864
PLACEMENT='scripts/dec026-resident-mailbox-forecast.py'
STATIC='docs/evals/dec026-static-metadata/control.json'
FORECAST='docs/handover/2026-12-06/dec026-joint-preflight/forecast.json'
WAKE='docs/handover/2026-12-06/dec026-triggered-delivery/signed-wss-hints.json'
HEARTBEAT='docs/handover/2026-12-06/dec026-triggered-delivery/heartbeat.json'
WIRE='docs/handover/2026-12-06/dec026-joint-preflight/nested-wire.json'

def service_ms(entry_units):
    # Favorable shared-source three-entry windows, both boundary windows free.
    return max(0,math.ceil(entry_units/180)-2)*60001

def renewal_lower_bound(kinds,publication_entry_units):
    units=[publication_entry_units if k==0 else 15 for k in kinds]
    # Initial publication is present before all offers; a new publication starts
    # after its own successful offer. Every suffix omits owner/receipt/background.
    suffix=[sum(units)]+[sum(units[i+1:]) for i,k in enumerate(kinds) if k==0]
    spans=[service_ms(n) for n in suffix]
    # Count only strictly interior renewals; initial registration charged elsewhere.
    rounds=[max(0,math.ceil(span/10000)-1) for span in spans]
    return {'registrationLifetimeMs':10000,'entryUnitsPerPublication':publication_entry_units,
            'initialMailboxMinimumSpanMs':spans[0],
            'requesterAdditionalRegistrationUnits':5*sum(rounds),
            'ownerAdditionalRegistrationUnits':5*rounds[0]}

def geometry():
    model=runpy.run_path(str(ROOT/PLACEMENT))
    pairs=model['allocated_profile'](8)['pairRows']
    rows=[]
    for p in pairs:
        seq=list(range(p['worker'],1002,8))[p['pairWithinWorker']*48:(p['pairWithinWorker']+1)*48]
        rows.append({**p,'kinds':[s%3 for s in seq]})
    assert len(rows)==24 and sum(p['publishes'] for p in rows)==334 and sum(p['mailboxes'] for p in rows)==334
    return rows

def scope_seconds(duration):
    # Explicit uniform126-batch scenario; publication registers at batch END,
    # owner/requester initial scopes at batch START. No setup/post-load duration.
    resident=[1]*8;integral=0;peak=0
    for batch in range(126):
        if batch%48==0:resident=[1]*8
        # All last-generation pairs remain until overall load completes.
        scopes=5*sum(n+1 for n in resident)
        integral+=scopes*duration/126;peak=max(peak,scopes)
        for worker in range(8):
            seq=batch*8+worker
            if seq<1002 and seq%3==0:resident[worker]+=1
        peak=max(peak,5*sum(n+1 for n in resident))
    return {'publicationFrontScopeSeconds':integral,'peakPublicationFrontScopes':peak,
            'twoHopTLSLegSeconds':2*integral,'peakTwoHopTLSLegs':2*peak}

def pulse_bounds(duration,period):
    spans=[]
    for p in geometry():
        start=p['pairWithinWorker']*48;end=min(start+48,126)
        births=[start,start]+[start+i+1 for i,k in enumerate(p['kinds']) if k==0]
        spans.extend((end-b)*duration/126 for b in births)
    assert math.isclose(5*sum(spans),scope_seconds(duration)['publicationFrontScopeSeconds'])
    return {'lowerCycles':5*sum(max(0,math.ceil(t/period)-1) for t in spans),
            'upperCycles':5*sum(math.ceil(t/period) for t in spans)}

def main():
    rows=geometry();static=json.loads((ROOT/STATIC).read_text());forecast=json.loads((ROOT/FORECAST).read_text())
    wake=json.loads((ROOT/WAKE).read_text());wire=json.loads((ROOT/WIRE).read_text())
    heartbeat=json.loads((ROOT/HEARTBEAT).read_text());assert len(heartbeat['rounds'])==8 and all(r['bytes']==104 for r in heartbeat['rounds'])
    assert wake['scope']['registrationLifetimeMs']==10000 and wake['scope']['oneUsePerListener']
    assert wake['wakeWire']['serverPushPayloadBytes']==2808 and wake['wakeWire']['serverPushFrames']==8
    delta=max(p['dictionaryMarginalStream']['total'] for p in static['pairs'])
    setup=max(p['referenceResidual']['total'] for p in static['pairs'])
    reference=next(r for r in static['rows'] if r['success'] and r['mode']=='data-reference')
    extra=max(0,reference['data']['total']-forecast['methodPrices']['publication-lookup']['data'])
    prices={name:value['data']+extra+max(value['chargedResidual'],setup)+delta for name,value in forecast['methodPrices'].items()}
    reply=next(r for r in wire['wireRows'] if r['format']=='compact' and r['request']==1150 and r['response']==338)['frames'][-1]
    wake_data=reply*2 # reference original private reply on both hops; no new wake envelope measured.
    cases=[]
    for deliveries in [1,5]:
      for rearms in [0,1,5]:
        for target in [False,True]:
          inventory=[]
          for p in rows:
            pub,mail=p['publishes'],p['mailboxes'];search=p['operations']-pub-mail
            requester=15+15*pub+5*search+5*mail+5*(1+pub)+10*mail+(5*mail if target else 0)
            owner=15+5+mail*(deliveries+rearms)
            inventory.append({'worker':p['worker'],'lifetime':p['pairWithinWorker'],'offers':p['operations'],'requester':requester,'owner':owner})
          counts={'publication-lookup':10*(334+48),'publication-submit':5*(334+48),'search':5*334,
            'offline-deposit':5*334,'nonempty-fetch':deliveries*334,'offline-ack':deliveries*334,
            'offline-ack-fetch':5*334,'offline-target':5*334 if target else 0,
            'empty-fetch':5*(334+48)+5*334+rearms*334}
          subtotal=sum(prices[k]*n for k,n in counts.items())
          # Five possible receipt wake producers; target fetches are independently charged.
          wakes=(deliveries+5)*334
          wake_bytes=wakes*wake_data
          import_floor=472*sum(max(256,p['requester'])+max(128,p['owner']) for p in inventory)
          total=subtotal+wake_bytes+import_floor;remaining=BUDGET-total
          cases.append({'targetLookups':target,'recipientFetchesAndAcksPerArrival':deliveries,'recipientRearmsPerArrival':rearms,
            'rpcReferenceCounts':counts,'referenceAllColdServiceMs':service_ms(3*sum(counts.values())),
            'publicationContactReuseServiceMs':service_ms(3*sum(counts.values())-20*382),'referenceShapedRpcBytes':subtotal,'wakeCount':wakes,'wakeDataReferenceBytes':wake_bytes,
            'localTokenBodyFloor':import_floor,'subtotal':total,'remainingBeforeIdleAndOtherCosts':remaining,
            'inventory':inventory,'requesterWithin1024':all(p['requester']<=1024 for p in inventory),
            'ownerWithin128':all(p['owner']<=128 for p in inventory),
            'keepaliveFrontier4point5Hours':[{'periodSeconds':period,**pulse_bounds(16200,period),'reference104ByteUpper':104*pulse_bounds(16200,period)['upperCycles'],'approximateCycles':scope_seconds(16200)['publicationFrontScopeSeconds']/period,
              'maxBothHopBytesPerCycleBeforeAllOtherCosts':remaining/(scope_seconds(16200)['publicationFrontScopeSeconds']/period),
              'reference104ByteCycles':104*scope_seconds(16200)['publicationFrontScopeSeconds']/period,
              'padded31405ByteCycles':31405*scope_seconds(16200)['publicationFrontScopeSeconds']/period,
              'minimumPaddedCyclePeriodSeconds':31405*scope_seconds(16200)['publicationFrontScopeSeconds']/remaining} for period in [10,30,60]]})
    renew=[]
    for publication_units in [45,25]:
      cohort=[]
      for p in rows:
        if p['operations']!=48:continue
        bound=renewal_lower_bound(p['kinds'],publication_units)
        cohort.append({'worker':p['worker'],'lifetime':p['pairWithinWorker'],**bound,
          'requesterMinimumSubsetWithRenewal':660+bound['requesterAdditionalRegistrationUnits'],
          'ownerMinimumSubsetWithRenewal':15+5+16+bound['ownerAdditionalRegistrationUnits']})
      renew.append({'publicationEntryUnits':publication_units,'fullLifetimes':cohort})
    output={'qualified':False,'sourceBase':'86f3898','budgetBytes':BUDGET,'goodDenominator':997,
      'geometry':{'pairs':24,'publications':382,'initialMailboxFrontRegistrations':1910,'receiptFrontRegistrations':1670,
        'healthyPeakReceiptScopes':40,'retained16RequestsPerPairPeakReceiptScopes':640,
        'fourPointFiveHourUniformScenario':scope_seconds(16200)},
      'measuredTwoLegHeartbeatBytes':104,'heartbeatSourceCommit':'be69d4b',
      'allFiveIndependentFetchQuotaFrontier':[{'emissionsPerGrant':q,'grantsPerFront':math.ceil(16/q),
        'wakeCoupons':5*math.ceil(16/q),'capClosePaidCatchups':5*(math.ceil(16/q)-1),
        'paidEventFetches':80,'unpricedTokenButChargedNetworkACKs':80,
        'ownerTotalUnits':90+10*math.ceil(16/q),'ownerRemainingUnits':128-(90+10*math.ceil(16/q)),
        'wholeBurstCapRecoveryRPCs':sum(10*(math.ceil(p['mailboxes']/q)-1) for p in rows),
        'wholeBurstReferenceBytes':next(c['subtotal'] for c in cases if c['targetLookups'] and c['recipientFetchesAndAcksPerArrival']==5 and c['recipientRearmsPerArrival']==0)+sum(10*(math.ceil(p['mailboxes']/q)-1) for p in rows)*prices['empty-fetch']} for q in range(1,17)],
      'sixEmissionGrantSensitivity':[{'recipientFetchesPerArrival':f,'initialAndRenewalWakeCoupons':5*math.ceil(16/6),
        'capTriggeredCatchups':5*(math.ceil(16/6)-1),
        'wholeBurstAdditionalCouponsAndCatchups':sum(10*(math.ceil(p['mailboxes']/6)-1) for p in rows),
        'wholeBurstReferenceBytesIncludingCapRecovery':next(c['subtotal'] for c in cases if c['targetLookups'] and c['recipientFetchesAndAcksPerArrival']==f and c['recipientRearmsPerArrival']==0)+sum(10*(math.ceil(p['mailboxes']/6)-1) for p in rows)*prices['empty-fetch'],
        'ownerUnits':15+5*math.ceil(16/6)+16*f+5*(math.ceil(16/6)-1),
        'condition':'16 healthy distinct emissions/front; one coupon/grant and one paid catchup at each cap close; no per-event rearm or duplicate emission budget usage. New standalone authority, not current10s listener.'} for f in [1,5]],
      'measuredSingleHopWakePayloadMean':2808/8,'privateTwoHopWakeDataReference':wake_data,
      'referenceRpcPrices':prices,'cases':cases,'tenSecondRegistrationNecessarySensitivity':renew,
      'limits':['Registration wire and sender receipt notifications are not implemented by the frozen control; empty-fetch and reply frames are explicit reference prices, not measured notification prices.',
        'Generation-long standing scope needs new authority. Current10-second one-use registration is not that authority.',
        'Uniform4.5-hour dwell is a scenario, not an observed campaign duration. Initial startup, final quiet/content, receipt-channel dwell, reconnect and failed work are excluded and remain charged.',
        '104 encrypted TCP bytes/pulse measured independently across8 rounds on two WSS legs (be69d4b); not NAT cadence, packet or privacy cover traffic. Source fixture not rerun here.',
        'Reuse publication contact sensitivity gives25 entry units/publication rather than45; all ordinary nonpublication requests retain3. No new capability reuse or route reroll.',
        'Renewal bound counts only suffix original foreground work with at most180 entry units/window and two favorable boundary windows. It is conditional on the current shared-source gate and no scope lapse allowed.',
        'Rearm and duplicate-fetch cases are alternatives, not added together twice. Registration pending check is already included in its paid reference RPC. Recipient ACKs cost bytes but no owner token.',
        'No resource/privacy/availability qualification; socket memory, extended metadata frequency, expiry-repair, unsolicited traffic, failures, content and full local API/issuer costs remain unmeasured.'],
      'multiplexingSensitivities':{
        'publicationScopeStateUnchanged':720,
        'unmultiplexedPeakTLSLegs':1440,
        'perDesktopEntryPeakFirstHopLegs':16*3,
        'perDesktopEntryWithIsolatedDownstreamPeakTLSLegs':16*3+720,
        'entryGlobalDestinationPeakDownstreamLegs':3*5,
        'entryGlobalDownstreamWithIndependentFirstHopPeakTLSLegs':720+3*5,
        'bothPoolsPeakTLSLegs':16*3+3*5,
        'globalDownstreamCoverAtOneSecond8515ByteFrames':15*16200*8515,
        'globalDownstreamCoverAtFiveSeconds8515ByteFrames':15*16200*8515/5,
        'globalDownstream8515ByteFrameBreakEvenPeriodSecondsForOneFetchFiveRearmTargetCase':15*16200*8515/next(c['remainingBeforeIdleAndOtherCosts'] for c in cases if c['targetLookups'] and c['recipientFetchesAndAcksPerArrival']==1 and c['recipientRearmsPerArrival']==5),
        'caveat':'First-hop per-desktop pooling adds origin grouping under shared NAT. Entry-global downstream scheduling must not create shared owner handles; logical independently authorized scopes remain720. Neither topology is implemented or privacy-approved.',
      },
      'sourceHashes':{p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in [PLACEMENT,STATIC,FORECAST,WAKE,WIRE,HEARTBEAT,'scripts/dec026-deposit-trigger-control.ts','scripts/dec026-wake-wire-fixture.ts','packages/eval/src/client-held-integrated-resources.ts','packages/relay/src/rate-limiter.ts']}}
    assert output['geometry']['fourPointFiveHourUniformScenario']['peakPublicationFrontScopes']==720
    assert all(p['requesterMinimumSubsetWithRenewal']>1024 for arm in renew for p in arm['fullLifetimes'])
    print(json.dumps(output,indent=2))
if __name__=='__main__':main()

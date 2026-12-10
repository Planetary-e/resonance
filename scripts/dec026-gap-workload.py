"""Join the two-hop read sample and both public archive hops to the existing DEC-026 workload."""
import hashlib
import json
from pathlib import Path
from runpy import run_path

ROOT = Path(__file__).resolve().parents[1]
CURRENT = ROOT / 'docs/handover/2026-12-07'
CASE = CURRENT / 'dec026-gap-preflight'
PREVIOUS = ROOT / 'docs/handover/2026-12-06'
BASE = PREVIOUS / 'dec026-early-receipt/workload.json'
PROFILE = PREVIOUS / 'dec026-feed-budget/signed-result.json'
PRICES = CASE / 'compact-paid-price.json'
SCHEDULER = ROOT / 'scripts/dec026-feed-budget.py'


def read(path):
    return json.loads(path.read_bytes())


def compose(publication_bytes, reconnect_bytes, transport_path, tail_bytes, bridge_bytes, healed_extra, failed_extra):
    base = read(BASE)
    profile = next(row for row in read(PROFILE)['cases'] if row['workers'] == 8
                   and row['slotsPerDestination'] == 2 and row['senderAckFetchesPerMailbox'] == 1)
    price_receipt = read(PRICES)
    assert price_receipt['exactProofReopened'] and price_receipt['carrier'] == 'RSC1'
    assert all(price_receipt['restored'][p] == 4 for p in ('empty', 'nonempty', 'ackWrite', 'ackRead', 'deposit'))
    price = {row['phase']: row['encryptedTcpBytes'] for row in price_receipt['phases']}
    prior = base['modeledMatureGapBreakEven']
    assert prior['originalCatchupCalls'] == 720 and base['goodOperations'] == 997
    elapsed_ms = run_path(str(SCHEDULER))['service_ms']
    steady = profile['bytesPerFeedTick']
    traffic_cap = base['budgetBytes']
    healthy = int(base['remainingHealthyBytes'])
    idle_token_floor = prior['tokenBodyFloorKept']
    assert publication_bytes > 0 and reconnect_bytes > 0
    archive = publication_bytes + reconnect_bytes

    def additional_feed(calls):
        seconds = (elapsed_ms(profile['totalRPCs'] + calls) + 999) // 1000
        return (seconds - base['favorableServiceFloorSeconds']) * steady

    def scenario(label, empty, nonempty=0, ack_write=0, ack_read=0, recovery_overhead=0):
        actions = {'empty': empty, 'nonempty': nonempty, 'ackWrite': ack_write, 'ackRead': ack_read}
        calls = sum(actions.values())
        data = sum(n * price[p] for p, n in actions.items())
        # Keep the original 680 requester-body provision even when very few scopes match.
        # If more than 680 funded reads need new bodies, price each additional body.
        body = max(idle_token_floor, (empty + nonempty + ack_read) * 472)
        dwell = additional_feed(calls)
        remaining = healthy - archive - body - dwell - data - recovery_overhead
        return {'name': label, 'calls': actions, 'totalExtraRpcs': calls, 'extraRpcBytes': data,
                'extraWireBeyondSealedArchive': recovery_overhead, 'tokenBodyProvision': body, 'extraDwellBytes': dwell, 'remainingBytes': remaining,
                'projectedMiBPerGood': (traffic_cap - remaining) / base['goodOperations'] / (2 ** 20)}

    # For no pre-existing local sender proof, one fresh nonempty owner read, one durable ACK
    # and one fresh sender proof query are charged even if ordinary traffic already included them.
    rows = [scenario('verified-empty', 0), scenario('fifth-front-only', 0, 1, 1, 1)]
    for gaps in range(1, 6):
        # One of the affected publication scopes returns the actual live delivery.
        rows.append(scenario(f'{gaps}-origins-with-unusable-pages', 144 * gaps - 1, 1, 1, 1))
    # Additional retained request-specific rights enlarge the fallback population. This is
    # a read-only price floor before any genuinely pending work (using ACK price for receipts).
    rows.append(scenario('one-origin-also-has-128-unresolved-sender-watches', 144, ack_read=128))
    no_hits = max((n for n in range(721) if scenario('empty', n)['remainingBytes'] >= 0), default=None)
    with_hit = max((n for n in range(721) if scenario('hit', n, 1, 1, 1)['remainingBytes'] >= 0), default=None)
    # All rows in this arm pay for an authenticated live tail, origin cut records and a
    # fresh origin head for one synchronized cohort. A single genuine delivery also pays
    # for the original nonempty fetch, ACK write and confirming sender receipt read.
    arbitrary = tail_bytes + bridge_bytes
    late_cases = [scenario('verified-empty', 0, recovery_overhead=arbitrary),
                  scenario('fifth-front-only', 0, 1, 1, 1, arbitrary),
                  scenario('fifth-front-only-with-one-healed-cache-reader', 0, 1, 1, 1, arbitrary+healed_extra)]
    for gaps in range(1, 6):
        late_cases.append(scenario(f'{gaps}-origins-unusable', 144*gaps-1, 1, 1, 1, arbitrary))
    late_cases.append(scenario('both-caches-fail-for-one-reader-and-one-origin-needs-paid-baseline',
                               143,1,1,1,arbitrary+failed_extra))
    late_cases.append(scenario('one-origin-also-has-128-unresolved-sender-watches',144,ack_read=128,
                               recovery_overhead=arbitrary))
    threshold = max((n for n in range(721) if scenario('hit', n,1,1,1,arbitrary)['remainingBytes'] >= 0),default=None)
    bundle_path = CURRENT / 'dec026-deposit-watch-bundle/result.json'
    bundle = read(bundle_path)
    assert not bundle['atomic'] and bundle['marginalRequestBytes']['entry'] == bundle['marginalRequestBytes']['destination'] == 0
    target = bundle['modeledRegistrationTarget']
    sender_count, publication_count = target['separateSenderRegistrations'], target['publicationRegistrationsUnmeasured']
    assert (sender_count,publication_count,target['removedAuthorizationUnits']) == (1670,1910,0)
    hypothetical_credit = sender_count * prior['referencePricePerCall']
    repriced_publication = publication_count * (price['empty'] - prior['referencePricePerCall'])
    proxy_sensitivity = []
    for case in late_cases:
        after = case['remainingBytes'] + hypothetical_credit - repriced_publication
        proxy_sensitivity.append({'name':case['name'],'remainingBeforeUnknownActivationAndRetryCosts':after,
             'meanRemainingBytesPerBundledGrantForAllUnpricedWork':after / sender_count})
    inputs = [bundle_path, BASE, PROFILE, PRICES, SCHEDULER, transport_path, CASE / 'tail-bridge.json']
    registrations = profile['rpcCounts']['empty-fetch']
    assert registrations == 3580
    available = healthy - archive - idle_token_floor
    return {
        'qualified': False,
        'sources': {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs},
        'budgetBytes': traffic_cap, 'goodOperations': base['goodOperations'], 'healthyRemainingBytes': healthy,
        'publicationWireBytes': publication_bytes, 'reconnectWireBytes': reconnect_bytes,
        'maxAdditionalEmptyReadsWithNoTrueHit': no_hits,
        'maxAdditionalEmptyReadsWithOneTrueHitAndTwoProofCalls': with_hit,
        'measuredCompactRpcBytes': price, 'originalReferenceEmptyBytes': prior['referencePricePerCall'],
        'cases': rows, 'arbitraryPhaseCases':late_cases, 'arbitraryPhase':{
            'measuredLiveTailTcpBytes':tail_bytes,'measuredCutCursorAndHeadTcpBytes':bridge_bytes,
            'extraOneReaderAfterHealedCacheBeyondBudgetedPrimary':healed_extra,
            'extraOneReaderAfterTwoIncompleteReplicasBeyondBudgetedPrimary':failed_extra,
            'maxAdditionalEmptyReadsWithOneTrueHitAndTwoProofCalls':threshold,
            'firstOriginPublicationFallbackExtraCalls':146,
            'freshRouteEntryDiscoveryUnitsFor146':146*3,
            'threeEmptyEntriesTwo60UnitWindowsMax':3*2*60,
            'favorableAlignmentOnly': False,
            'cohort': 'One synchronized late-phase cohort. The fresh-head signer and ordinary live subscription were already reachable. Durable joined source/emitted frontier and post-transfer head continuity are required and unqualified.',
        },
        'senderBundleSensitivity':{
            'requestOnlyControl': True, 'removedAuthorizationUnits': 0,
            'conditionalAvoidedHistoricalStandaloneWire':hypothetical_credit,
            'conditionalExtraFor1910OtherRegistrationsAtColdReadProxy':repriced_publication,
            'elapsedServiceSecondsCredited':0,
            'cases':proxy_sensitivity,
            'condition':'A single funded transaction would have to prove current activation to its sender and replace every separate receipt-watch RPC. All standalone registration traffic is retained in the primary cases. The response/activation/retry costs, 1910 publication prices and padding-class variability are unmeasured.',
        },
        'authorizationLifetimes':{
            'ownerCeiling':128,'requesterCeiling':1024,
            'peakHealthyOwnerAtLeaseLongGrant':base['peakHealthyOwnerAuthorizations'],
            'peakHealthyRequesterAtLeaseLongGrant':base['peakHealthyRequesterAuthorizations'],
            'ownerPeakUnderDemonstrated120SecondRenewals':max(
                max(row['ownerWithRenewalRange']) for row in profile['continuous120SecondGrantSensitivity']),
            'limits':'A single funded watch retains its original expiry, emission cap and withdrawal authority. Keeping the healthy owner within its ceiling requires a genuinely lease-long or adequately prepaid grant across the workload.',
        },
        'healthyRegistrationSensitivity': {
            'stillUnmeasuredColdGrantInstallations': registrations,
            'historicalProjectedPriceEach': prior['referencePricePerCall'],
            'maxMeanExtraPerRegistrationAfterArchiveAndTokenBeforeReconciliation': available / registrations,
            'remainingIfAllPricedAsMeasuredColdEmptyRpcBeforeReconciliation':
                available - registrations * (price['empty'] - prior['referencePricePerCall']),
        },
        'elapsedSensitivity': {
            'floorSeconds': base['favorableServiceFloorSeconds'], 'fullGeometryFeedBytesPerSecond': steady,
            'sixHoursOfAdditionalIdleOriginToEntryPayloadLowerBound': 21600 * 15 * (128 + 80),
            'remainingAtSixHourFullFeedBeforeReconciliation': available - (21600-base['favorableServiceFloorSeconds'])*steady,
        },
        'limits': [
            'The shared snapshot covers six hours of logical history. Its O(36) archive transfer is priced in full; wall-clock six-hour availability and idle resources were not measured.',
            'Measured origin dissemination is a 36-page history burst on fifteen fresh streams. Long-run periodic publishing either adds setups or consumes held carrier, idle and churn resources. The observed traffic is not an upper bound.',
            'Cold prices are observations on one route and input size; ACK write had a strict-close failure. Source dwell is a favorable floor. Original elapsed time, memory, operator funding and native packet bounds are unqualified.',
            'Missing or invalid signed coverage is different from an unreachable service. A paid fallback can only finish on a reachable authorized front before its original deadline. An expired operation stays incomplete.',
            'The 720-scope model concerns publications. Retained receipt watches are extra; coverage or inventory for one direction never proves the other. Dense nonempty responses can span multiple paid fetches.',
            'The registration sensitivity is conditional. Existing wake grant installation is modeled at an empty-read reference price; it has not been measured on the production route.',
        ],
    }


def with_confirmed_bundle(cases, receipt, existing):
    # This is serialization in the mounted HPKE padding classes. End-to-end removal
    # of one standalone protected transaction per deposit remains conditional.
    req = receipt['marginalRequestBytes']
    resp = receipt['responseEvidence']
    assert resp['durableGrantReopened'] and not resp['deliveryAcknowledged']
    assert resp['sameCiphertextForwardedAcrossBothHops'] and not receipt['atomic']
    count = receipt['modeledRegistrationTarget']['separateSenderRegistrations']
    spread = req['entry'] + req['destination'] + resp['marginal']['destinationToEntry'] + resp['marginal']['entryToClient']
    savings = (existing['conditionalAvoidedHistoricalStandaloneWire']
               - existing['conditionalExtraFor1910OtherRegistrationsAtColdReadProxy']
               - count * spread)
    return {
        'wireEnvelopeDeltaPerExample':spread,'standaloneRegistrationsAssumedRemoved':count,
        'netConditionalWireCreditWithOtherInstallsAtColdReadProxy':savings,
        'elapsedServiceSecondsCredited':0,'authorizationUnitsRemoved':0,
        'cases':[{'name':row['name'],'remainingBeforeUnknownCosts':row['remainingBytes']+savings}
                 for row in cases],
        'limits':'Sampled legitimate request and signed activation reply use existing padding buckets. Applying that delta to all 1670 deposits and removing every separate transaction requires routed verification, activation crash recovery, opted-in peers and other payload classes. 1910 publication installations are still priced by proxy.',
    }


def main():
    wire = CURRENT / 'dec026-shared-page-transfer/result.json'
    receipt = read(wire)
    geom = receipt['geometry']
    assert (geom['logicalHistoryMs'], geom['intervalMs'], geom['fronts'], geom['caches'], geom['clients']) == (
        21600000, 600000, 5, 3, 16)
    publication = receipt['publication']['totals']
    reconnect = receipt['reconnect']['totals']
    if not receipt['componentTransferComplete'] or None in (publication['totalTcpBytes'], reconnect['totalTcpBytes']):
        return {'qualified': False, 'transferComplete': False, 'forecastAvailable': False}
    assert (publication['connections'], reconnect['connections']) == (15, 16)
    assert (publication['acceptedBodyBytes'], reconnect['acceptedBodyBytes']) == (552960, 2949120)
    late = receipt['liveTailReplay']
    assert late['ticks'] == 719 and late['clients'] == 16 and late['totals']['complete']
    bridge = read(CASE / 'tail-bridge.json')
    assert bridge['localHitsByFront'] == [0,0,0,0,1] and bridge['logicalOfflineMs'] == 21600000
    bridge_parts = bridge['wire']
    assert (bridge_parts['publication']['connections'],bridge_parts['reconnect']['connections']) == (15,16)
    bridge_bytes = sum(bridge_parts[part]['tcpBytes'] for part in ('publication','reconnect'))
    healed, failed = receipt['replicaRecovery']['cases']
    assert healed['frontierComplete'] and not failed['frontierComplete']
    # Preserve the already charged sixteen successful primary downloads. Charge every
    # failure from the alternate arm in full, even if a failed primary saw very few rows.
    # A healthy alternate replaces the healthy primary. Add any positive wire difference.
    healthy_reader = min(row['encryptedTcpBytes'] for row in receipt['reconnect']['rows'])
    healed_extra = healed['primary']['encryptedTcpBytes'] + max(0, healed['alternate']['encryptedTcpBytes'] - healthy_reader)
    failed_extra = sum(failed[part]['encryptedTcpBytes'] for part in ('primary','alternate'))
    out = compose(publication['totalTcpBytes'], reconnect['totalTcpBytes'], wire,
                      late['totals']['totalTcpBytes'],bridge_bytes,healed_extra,failed_extra)
    periodic_path = CASE / 'periodic-publication.json'
    periodic = read(periodic_path)
    assert periodic['modeledIntervals'] == 36
    for part,size in [('interval',22320),('head',3840)]:
        assert periodic[part]['acceptedBodyBytes'] == size and periodic[part]['connections'] == 15
    source_price = 36 * periodic['interval']['tcpBytes'] + periodic['head']['tcpBytes']
    source_delta = source_price - publication['totalTcpBytes'] - bridge_parts['publication']['tcpBytes']
    assert source_delta > 0
    out['sources'][str(periodic_path.relative_to(ROOT))] = hashlib.sha256(periodic_path.read_bytes()).hexdigest()
    periodic_cases = []
    for case in out['arbitraryPhaseCases']:
        remaining = case['remainingBytes'] - source_delta
        periodic_cases.append({'name':case['name'],'remainingBytes':remaining,
            'projectedMiBPerGood': (out['budgetBytes']-remaining)/out['goodOperations']/2**20})
    out['periodicPublication'] = {'observedOneSealTcpBytes':periodic['interval']['tcpBytes'],
        'observedOneHeadRoundTcpBytes':periodic['head']['tcpBytes'],'assumedIdenticalSealRounds':36,
        'modeledSourceTrafficBytes':source_price,'extraVsBurstSourceTraffic':source_delta,'cases':periodic_cases}
    catchup_path = CURRENT / 'dec026-live-catchup/result.json'
    catchup = read(catchup_path)
    assert catchup['complete'] and catchup['allMeasuredStreamsStrictClosed']
    assert len(catchup['results']) == 16 and all(row['complete'] for row in catchup['results'])
    assert all(catchup['phases'][name]['connections'] == 16 for name in ('replay','subscription','headAcquisition'))
    cost = sum(phase['totalTcpBytes'] for phase in catchup['phases'].values())
    delta = cost - late['totals']['totalTcpBytes']
    assert delta >= 0
    timed_cases = [{'name':case['name'],'remainingBytes':case['remainingBytes']-delta,
        'projectedMiBPerGood':(out['budgetBytes']-case['remainingBytes']+delta)/out['goodOperations']/2**20}
        for case in periodic_cases]
    original_miss = next(q for q in timed_cases if q['name']=='1-origins-unusable')['remainingBytes']
    # Preserve the measured subscription and finish-head checks, and all prior source
    # charges. Only replaying the old 719 ticks can be replaced in this sensitivity.
    out['liveClockPeriodicPublication'] = {'observedReplaySubscriptionAndHeadTcpBytes':cost,
        'extraVsTailOnly':delta,'cases':timed_cases,'improvementNeededForOneUnavailableOrigin':max(0,-original_miss),
        'maxTotalPriceReplacingOnly719TickReplayForOneUnavailableOrigin':catchup['phases']['replay']['totalTcpBytes']+original_miss,
        'limits':'Client-facing signed head was issued from five fixture keys in one endpoint. A distributed backend, durable source-emission frontier, fresh authority and original paid reactions remain additional. No charge is removed for the earlier cut/cursor/head bundle.'}
    out['sources'][str(catchup_path.relative_to(ROOT))] = hashlib.sha256(catchup_path.read_bytes()).hexdigest()
    stopped_path = CURRENT / 'dec026-live-catchup/finalize-run.json'
    stopped = read(stopped_path)
    failures = [r for r in stopped['results'] if not r['complete']]
    assert stopped['allMeasuredStreamsStrictClosed'] and len(stopped['results']) == 16
    assert all(not r['cursorAdvancedBeyondReplay'] for r in failures)
    out['strictCursorExperiment'] = {'completedClients':16-len(failures),'offeredClients':16,
        'totalObservedTcpBytes':sum(q['totalTcpBytes'] for q in stopped['phases'].values()),
        'scope':'Failed public catch-ups retain their original cursor. These bytes cannot establish a full successful cohort or a replacement for the mixed-workload denominator.'}
    out['sources'][str(stopped_path.relative_to(ROOT))] = hashlib.sha256(stopped_path.read_bytes()).hexdigest()
    activation_path = CURRENT / 'dec026-watch-activation-reply/bound-grant-result.json'
    out['confirmedBundleSensitivity'] = with_confirmed_bundle(
        timed_cases, read(activation_path), out['senderBundleSensitivity'])
    out['sources'][str(activation_path.relative_to(ROOT))] = hashlib.sha256(activation_path.read_bytes()).hexdigest()
    handoff_path = CURRENT / 'dec026-live-catchup/handoff-run.json'
    handoff = read(handoff_path)
    assert len(handoff['results']) == 16 and handoff['geometry']['forcedRaceClientOrdinal'] == 0
    known_prices = [phase['totalTcpBytes'] for phase in handoff['phases'].values()]
    measured = None if any(price is None for price in known_prices) else sum(known_prices)
    verdict = {'offered':16,'completed':sum(row['complete'] for row in handoff['results']),
              'observedClientFacingTcpBytes':measured,'allStreamsStrictClosed':handoff['allMeasuredStreamsStrictClosed']}
    if handoff['complete'] and handoff['allMeasuredStreamsStrictClosed'] and measured is not None:
        assert all(row['handoffReopenVerified'] and row['activeMs'] < 10000 for row in handoff['results'])
        owner = handoff['results'][0]
        assert owner['retainedPendingLiveTicks'] == 1 and owner['resumedTicketConsumptions'] == 1
        extra = max(cost,measured) - cost
        updated = [{'name':case['name'],'remainingBytes':case['remainingBytes']-extra,
            'projectedMiBPerGood':(out['budgetBytes']-case['remainingBytes']+extra)/out['goodOperations']/2**20}
            for case in timed_cases]
        one_miss = next(row for row in updated if row['name'] == '1-origins-unusable')['remainingBytes']
        verdict.update({'cases':updated,'extraOverEarlierCompleteLiveArm':extra,
            'maximumCostReplacingOnlyReplayForOneUnavailableOrigin':handoff['phases']['replay']['totalTcpBytes']+one_miss,
            'confirmedBundleSensitivity':with_confirmed_bundle(updated,read(activation_path),out['senderBundleSensitivity'])})
    out['durableLiveHandoff'] = verdict
    out['sources'][str(handoff_path.relative_to(ROOT))] = hashlib.sha256(handoff_path.read_bytes()).hexdigest()
    out['strictArchiveStreamsClosed'] = receipt['strictAllStreamsClosed']
    out['transferComplete'] = True
    return out


if __name__ == '__main__':
    print(json.dumps(main(), indent=2))

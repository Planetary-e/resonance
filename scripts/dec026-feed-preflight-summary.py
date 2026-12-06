"""Join measured signed-feed waves to the original source quotas and the signed workload forecast."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'docs/handover/2026-12-06'
GEOMETRY = BASE / 'dec026-shared-feed-preflight/wave-runs.json'
WIRE = BASE / 'dec026-feed-wire/result.json'
BUDGET = BASE / 'dec026-feed-budget/signed-result.json'
REPLAY = BASE / 'dec026-public-replay/result.json'
PACED = BASE / 'dec026-paced-feed-path/eight.json'
CODEC = BASE / 'dec026-paid-rsc1'
CODEC_FILES = [(CODEC / raw, CODEC / packed) for raw, packed in
               [('raw-one.json', 'rsc1-one.json'), ('raw-two.json', 'rsc1-two.json'),
                ('ordinary/raw-two.json', 'ordinary/rsc1-two.json')]]
PRICES = BASE / 'dec026-notification-budget/result.json'


def read(path):
    return json.loads(path.read_text())


def measured_pairs(arms):
    observed = []
    for arm in arms:
        private_bytes = 0
        incomplete = 0
        for stream in arm['stream']:
            if stream['category'] not in ('receiver-entry', 'destination-all-rpcs'):
                continue
            for row in stream['records']:
                if row['phase'] not in ('feed-and-delivery', 'private-receiver-operations'):
                    continue
                private_bytes += row['up'] + row['down']
                incomplete += int(not row['naturalClosePass'])
        assert private_bytes > 0 and arm['recipients'] == 8
        observed.append({'width': arm['slotsPerDestination'], 'bytes': private_bytes,
                         'perFetchAndAck': private_bytes / 8, 'failedStrictStreamClosures': incomplete})
    return observed


def complete_mailbox_sample(run):
    offers = run['offers']
    pairs = len(offers)
    assert pairs == run['pairs'] and all(row['ok'] for row in offers)
    assert run['failure'] is None and len(run['rpcRows']) == pairs * 16
    assert len(run['reopened']) == pairs and all(row['exactSenderAck'] for row in run['reopened'])
    assert all(row['deposits'] == row['recipientReceives'] == row['relayAcks'] == 5
               for row in run['postCommitCounts'])
    streams = [row for proxy in run['rpcStreams'] for row in proxy['records']]
    offered = [row for row in streams if row['phase'] == 'offered-and-recovery']
    total = sum(row['up'] + row['down'] for row in offered)
    assert offered and all(row['independentlyClosed'] for row in streams)
    return {
        'pairs': pairs, 'completeChainRpcCount': len(run['rpcRows']),
        'offeredRpcBytes': total, 'meanRpcBytesPerMailbox': total / pairs,
        'failedStrictStreamClosuresAllPhases': sum(not row['naturalClosePass'] for row in streams),
        'maxActiveMs': max(row['activeMs'] for row in run['postCommitCounts']),
        'maxQueuedMs': max(row['admittedMs'] - row['offeredMs'] for row in offers),
        'lastCompleteFromOfferMs': max(row['completedMs'] - row['offeredMs'] for row in offers),
        'completeFromOfferWithin10s': sum(row['completedMs'] - row['offeredMs'] <= 10000 for row in offers),
    }


def sender_confirmation_tail(driver):
    rows = []
    for offer in driver['offers']:
        calls = [row for row in driver['rpcRows'] if row['pair'] == offer['pair']]
        last_owner_reply = max(row['finishedMs'] for row in calls if row['method'] == 'recipient-ack')
        rows.append({'allFiveAckRepliesFromAdmissionMs': last_owner_reply - offer['admittedMs'],
                     'remainingToOperationCompleteMs': offer['completedMs'] - last_owner_reply})
    return rows


def paid_codec_samples():
    samples = []
    for raw_path, packed_path in CODEC_FILES:
        raw, packed = read(raw_path), read(packed_path)
        pairs = raw['pairs']
        comparison = packed['comparison']
        assert pairs == packed['pairs'] and comparison['bothOriginalServicesVerified']
        assert comparison['baselineSha256'] == hashlib.sha256(raw_path.read_bytes()).hexdigest()
        assert raw['originalServiceVerified'] and packed['originalServiceVerified']
        assert packed['transport']['restored'] == packed['transport']['receives'] == 64 * pairs
        assert comparison['exactCodecReductionWithinThisArm'] == 64 * pairs * 2722
        a, b = [row['rpcStream']['offered'] for row in (raw, packed)]
        assert a['independentlyClosed'] and b['independentlyClosed']
        samples.append({
            'pairs': pairs, 'ordinaryTiming': raw_path.parent.name == 'ordinary',
            'activeMsRawPacked': [[r['activeMs'] for r in arm['driver']['postCommitCounts']] for arm in (raw, packed)],
            'lastAckToCompletionRawPacked': [sender_confirmation_tail(arm['driver']) for arm in (raw, packed)],
            'feedTicksRawPacked': [arm['driver']['feed']['ticks'] for arm in (raw, packed)],
            'rawMeanBytesPerMailbox': a['encryptedTcpPayloadBytes'] / pairs,
            'packedMeanBytesPerMailbox': b['encryptedTcpPayloadBytes'] / pairs,
            'observedSavingPerMailbox': comparison['offeredRpcDifferencePerMailbox'],
            'exactDataSavingPerMailbox': comparison['exactCodecReductionWithinThisArm'] // pairs,
            'strictCloseFailuresRawPacked': [a['strictNaturalCloseFailures'], b['strictNaturalCloseFailures']],
        })
    return samples


def public_replay_sample(run):
    assert run['capacityTicks'] == 120 and run['realCadenceWait'] is False
    assert len(run['healthy']) == run['clients'] == 16
    assert all(r['acceptedTicks'] == 120 and r['acceptedOriginRecords'] == 600
               and not r['rejected'] and r['naturalClose'] for r in run['healthy'])
    assert len(run['negative']) == 6 and all(r['rejected'] and r['naturalClose'] for r in run['negative'])
    totals = run['healthyTotals']
    assert totals['encryptedTcpBytes'] == sum(r['encryptedTcpBytes'] for r in run['healthy'])
    return {'reconnects': run['clients'], 'logicalSeconds': 120,
            'cacheBytesPerEntry': run['snapshotBytesPerEntry'], 'healthyTcpBytes': totals['encryptedTcpBytes'],
            'interpretation': 'One retained, contiguous interval of public records only. Adds all replay connection bytes to the otherwise continuously connected modeled feed. Targeted reconciles, additional dwell, authenticated heads and unretained intervals have separate costs.'}


def compose():
    waves = read(GEOMETRY)
    budget = read(BUDGET)
    prices = read(PRICES)['referenceRpcPrices']
    observed = measured_pairs(read(WIRE)['rows'])
    complete = complete_mailbox_sample(read(PACED))
    reference_chain = (5 * sum(prices[key] for key in ('offline-deposit', 'nonempty-fetch', 'offline-ack'))
                       + prices['offline-ack-fetch'])
    replay = public_replay_sample(read(REPLAY))
    codec_samples = paid_codec_samples()
    packed_price = max(row['packedMeanBytesPerMailbox'] for row in codec_samples)
    chain_premium = complete['meanRpcBytesPerMailbox'] - reference_chain
    reference_pair = prices['nonempty-fetch'] + prices['offline-ack']
    difference = max(row['perFetchAndAck'] for row in observed) - reference_pair
    summaries = []
    for name in ('sealed2', 'sealed4', 'tickets'):
        runs = [r for r in waves['runs'] if r['arm'] == name]
        assert len(runs) == 2 and sorted(r['repeat'] for r in runs) == [1, 2]
        arms = [r['receipt'] for r in runs]
        width = 4 if name == 'sealed4' else 2
        expected = 32726 if width == 4 else 20566
        for run in arms:
            assert run['width'] == width and run['feedOnly']['endToEndSignedOrigins']
            assert run['feedOnly']['observedBytesPerTick'] == expected and run['feedOnly']['connections'] == 31
            assert run['exactRelayAcksAfterReopen'] == 40 and run['localInboxRows'] == 8
            assert run['chargedSenderAckFetches'] == 8 and run['matchedSignals'] == 80
            assert len(run['byPair']) == 8 and len(run['rows']) == run['ticks']
        latencies = [p['completeMs'] for a in arms for p in a['byPair']]
        summaries.append({'arm': name, 'observedSignedFeedBytesPerTick': expected,
                          'offered': len(latencies), 'within6000ms': sum(t <= 6000 for t in latencies),
                          'within10000ms': sum(t <= 10000 for t in latencies),
                          'completeMsRange': [min(latencies), max(latencies)],
                          'perRepeatMaxMs': [max(p['completeMs'] for p in a['byPair']) for a in arms],
                          'rssAfterInstallDelta': [a['rssBytes']['afterTicketIndex'] - a['rssBytes']['afterFunding'] for a in arms],
                          'ticketInitMs': [a['ticketSetupMs'] for a in arms]})
    cases = []
    for case in budget['cases']:
        if case['workers'] != 8:
            continue
        dwell = (case['allColdServiceFloorMs'] + 999) // 1000
        headroom = budget['budgetBytes'] - case['baseBeforeFeed'] - dwell * case['bytesPerFeedTick']
        owner_reads = case['rpcCounts']['nonempty-fetch']
        mailbox_offers, remainder = divmod(case['rpcCounts']['offline-deposit'], 5)
        assert owner_reads == 1670 and mailbox_offers == 334 and remainder == 0
        packed_adjustment = (packed_price - reference_chain) * mailbox_offers
        recovery = next(row for row in case['recoveryCases'] if not row['replacementCoupons'])
        cases.append({'width': case['slotsPerDestination'], 'senderReadsPerOffer': case['senderAckFetchesPerMailbox'],
                      'serviceFloorSecondsRoundedUp': dwell, 'referenceRemainingBytes': headroom,
                      'remainingUsingMeasuredPackedMailboxChains': headroom - packed_adjustment,
                      'remainingAfterOneRetainedPublicReplayWithPackedMailboxChains': (
                          headroom - packed_adjustment - replay['healthyTcpBytes']
                          if case['slotsPerDestination'] == 2 else None),
                      'remainingWithPackedMailboxChainsAndModeledMatureGap': recovery['remainingAtThatFloor'] - packed_adjustment,
                      'breakEvenMeanRpcBytesPerMailbox': reference_chain + headroom / mailbox_offers,
                      'remainingIfCompleteMailboxChainReplacesCompactReference': headroom - chain_premium * mailbox_offers,
                      'remainingIfMeasuredFetchAckPairReplacesCompactReference': headroom - difference * owner_reads})
    cold_rpcs = 8 * (5 + 5 + 5 + 1)
    inputs = [GEOMETRY, WIRE, BUDGET, PRICES, PACED, REPLAY]
    for raw, packed in CODEC_FILES:
        inputs.extend((raw, packed))
    return {
        'qualified': False, 'signedGeometry': summaries, 'receiverPrivateWire': observed, 'pacedEightPairWire': complete,
        'retainedPublicReplay': replay,
        'paidFixedPrefix': {'samples': codec_samples, 'meanPriceUsedInProjection': packed_price,
                            'pricingRule': 'Highest offered-phase mean across the measured one- and two-pair comparisons including the ordinary timing sample, excluding feed and setup. The gap case retains its additional reads, wallet bytes and longer modeled dwell. No physical upper bound.'},
        'completeChainSensitivity': {'referenceBytes': reference_chain, 'samplePremiumPerMailbox': chain_premium,
            'interpretation': 'Replace five deposits, five paid recipient fetches, five signed ACK writes and one paid sender receipt read in each of 334 offers. Extra sender receipts stay at reference price. Excludes setup and feed from the measured substitution. Assumes the same average mailbox bytes and keeps the remaining compact workload costs and favorable modeled dwell. Distinct from the receiver-only substitution.'},
        'byteSensitivity': {'referencePair': reference_pair, 'measuredPremiumPerPair': difference, 'cases': cases,
                            'interpretation': 'One uncompressed one-front loopback measured pair is substituted 1,670 times in the otherwise compact reference. Descriptive sensitivity, not a physical bound or measured full workload.'},
        'eightSimultaneousAllFive': {'coldRPCs': cold_rpcs, 'entryUnits': 3 * cold_rpcs,
                                   'entryCapacityAcrossFavorableReset': 3 * 60 * 2, 'excess': 3 * cold_rpcs - 360,
                                   'limits': 'Existing shared source buckets and fresh private routing for all operations. Even favorable resets cannot serve this particular active wave in ten seconds. Original mixed offers and admission pacing are separate.'},
        'inputs': {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs}}


if __name__ == '__main__':
    print(json.dumps(compose(), indent=2))

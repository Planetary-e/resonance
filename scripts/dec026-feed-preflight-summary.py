"""Join measured signed-feed waves to the original source quotas and the signed workload forecast."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'docs/handover/2026-12-06'
GEOMETRY = BASE / 'dec026-shared-feed-preflight/wave-runs.json'
WIRE = BASE / 'dec026-feed-wire/result.json'
BUDGET = BASE / 'dec026-feed-budget/signed-result.json'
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


def compose():
    waves = read(GEOMETRY)
    budget = read(BUDGET)
    prices = read(PRICES)['referenceRpcPrices']
    observed = measured_pairs(read(WIRE)['rows'])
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
        assert owner_reads == 1670
        cases.append({'width': case['slotsPerDestination'], 'senderReadsPerOffer': case['senderAckFetchesPerMailbox'],
                      'serviceFloorSecondsRoundedUp': dwell, 'referenceRemainingBytes': headroom,
                      'remainingIfMeasuredFetchAckPairReplacesCompactReference': headroom - difference * owner_reads})
    cold_rpcs = 8 * (5 + 5 + 5 + 1)
    return {
        'qualified': False, 'signedGeometry': summaries, 'receiverPrivateWire': observed,
        'byteSensitivity': {'referencePair': reference_pair, 'measuredPremiumPerPair': difference, 'cases': cases,
                            'interpretation': 'One uncompressed one-front loopback measured pair is substituted 1,670 times in the otherwise compact reference. Descriptive sensitivity, not a physical bound or measured full workload.'},
        'eightSimultaneousAllFive': {'coldRPCs': cold_rpcs, 'entryUnits': 3 * cold_rpcs,
                                   'entryCapacityAcrossFavorableReset': 3 * 60 * 2, 'excess': 3 * cold_rpcs - 360,
                                   'limits': 'Existing shared source buckets and fresh private routing for all operations. Even favorable resets cannot serve this particular active wave in ten seconds. Original mixed offers and admission pacing are separate.'},
        'inputs': {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in (GEOMETRY, WIRE, BUDGET, PRICES)}}


if __name__ == '__main__':
    print(json.dumps(compose(), indent=2))

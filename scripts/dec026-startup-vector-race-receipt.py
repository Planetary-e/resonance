"""Frozen, bounded, offline startup audit; no raw identifiers/HMACs/errors exported.
Usage: python3 scripts/dec026-startup-vector-race-receipt.py PRIVATE_RUN SAFE_JSON [--self-test]
"""
import argparse
import collections
import copy
import hashlib
import json
from pathlib import Path

HEAD = '9d06d157a6cd3f0bce7ae64de9af008e3c9127a4'
MAX_BYTES = 16 * 1024 * 1024


def require(value):
    if not value:
        raise ValueError('Frozen numeric audit precondition failed')


def one(rows):
    require(len(rows) == 1)
    return rows[0]


def load(run):
    names = ['edges.json', 'result.json',
             'artifacts/client-held-session-preflight-single-grant-recovery-six-interruption-nominal-run-1.json',
             'artifacts/client-held-session-preflight-failure-smoke-nominal-run-1.json']
    inputs, hashes = [], {}
    for label, name in zip(('edges', 'supervisor', 'interruption', 'failure'), names):
        path = run / name
        require(0 < path.stat().st_size <= MAX_BYTES)
        raw = path.read_bytes()
        inputs.append(json.loads(raw))
        hashes[label] = hashlib.sha256(raw).hexdigest()
    return inputs, hashes


def audit(edge, physical, interruption, failure):
    require(edge['candidate']['head'] == failure['candidate']['head'] == HEAD)
    require(physical['prerequisites']['candidate'] == HEAD)
    require(physical['nativeReconciled'] is True and physical['captureOwnershipBounds'] == 'complete')
    require(physical['captureDirections'] == physical['consumedDirections'] == 850)
    require(physical['originalStrict']['nativeReconciled'] is False
            and physical['physicalProof'] == 'native-brackets-fin-ack-reset-v1')
    sem = edge['partialSemantic']
    require(sem['completeObservers'] is True and sem['valid'] is True and sem['relay']['valid'] is True)
    require(len(edge['locals']) == len(sem['local']) == 4 and len(edge['relays']) == 8)
    require(all(row['valid'] is True and row['byteCoverage'] is True for row in sem['local']))
    require(all(row['semanticEvidence']['observerOverflow'] is False
                and not row['semanticEvidence']['observerErrors'] for row in edge['locals']))
    require(all(row['semanticEvidence']['overflow'] is False
                and not row['semanticEvidence']['observerErrors'] for row in edge['relays']))
    require(failure['pass'] is False and failure['complete'] is False)
    require(interruption['operations']['started'] == 2 and interruption['operations']['completed'] == 0
            and interruption['operations']['good'] == 0 and not interruption['boundedResults']['contentAttempts'])
    plans, warmups = interruption['publicationVectorAttempts'], interruption['warmups']
    require(len(plans) == len(warmups) == 2)
    require([(r['stage'], r['pair'], r['worker'], r['role']) for r in plans]
            == [('warmup', 0, 0, 'need'), ('warmup', 0, 0, 'offer')])
    require([r['status']['completed'] for r in plans] == [15, 13]
            and [r['status']['unknown'] for r in plans] == [0, 2])
    require(all(r['status']['requested'] == r['status']['begun'] == 15
                and r['status']['unused'] == 0 and r['status']['closed'] is True for r in plans))
    require([r['ready'] for r in warmups] == [True, False])
    require(all(r['httpStatus'] == 200 and r['selected'] == r['exactCommits'] == 5
                and 0 < r['elapsedMs'] < 10000 for r in warmups))
    # The failure includes private snapshots. Extract only fixed statuses, never
    # their keys, text, errors, signed operations, endpoints or identities.
    raw_error = failure['error']
    require(raw_error.startswith('Desktop pair warm-up failed: '))
    snapshots = json.loads(raw_error[len('Desktop pair warm-up failed: '):])
    require(snapshots['sourceWarmup']['response']['body']['status'] == 'published'
            and snapshots['sourceWarmup']['state']['publication']['state'] == 'ready')
    require(snapshots['targetWarmup']['response']['body']['status'] == 'pending'
            and snapshots['targetWarmup']['state']['publication']['state'] == 'waiting')

    origin = min(r['timestamp'] for source in edge['relays'] for r in source['rateLimits'])
    cut = interruption['schedulers']['discovery']['cachedKnownUpdatedAt']
    require(isinstance(cut, int))
    by_frame = collections.defaultdict(list)
    publish_start = {}
    for ordinal, local in enumerate(edge['locals']):
        events = local['semanticEvidence']['events']
        starts = [e['observedAtMicros'] for e in events if e['frameKind'] == 'raw'
                  and e['observerRole'] == 'desktop-local-api' and e['operationKind'] == 'publish'
                  and e['direction'] == 'local_request']
        require(len(starts) == (1 if ordinal < 2 else 0))
        publish_start[ordinal] = starts[0] if starts else float('inf')
        for event in events:
            if event['frameKind'] == 'raw' and event['observerRole'] == 'desktop-client' and event['direction'] == 'client_to_relay':
                by_frame[(event['frameDigest'], event['exchangeDigest'])].append((ordinal, event))
    require(cut * 1000 < publish_start[1])
    source_summaries, entry_counts, entry_detail = [], {}, {}
    snapshot_total = 0
    for source, relay in enumerate(edge['relays']):
        rates = relay['rateLimits']
        require(all(r['action'] in ('discovery', 'publish') and r['count'] == 1
                    and isinstance(r['accepted'], bool) for r in rates))
        discovery = [r for r in rates if r['action'] == 'discovery']
        accepted = sum(r['count'] for r in discovery if r['accepted'])
        refused = sum(r['count'] for r in discovery if not r['accepted'])
        known = sum(r['count'] for r in discovery if r['accepted'] and r['timestamp'] <= cut)
        snapshot_total += known
        source_summaries.append({'source': source, 'role': 'destination' if source < 5 else 'entry',
                                 'discoveryAccepted': accepted, 'discoveryRefused': refused,
                                 'publishAccepted': sum(r['count'] for r in rates if r['action'] == 'publish' and r['accepted']),
                                 'knownDiscoveryAtOfferSnapshot': known})
        if source < 5:
            require(refused == 0 and source_summaries[-1]['publishAccepted'] == 2)
            continue
        counts = collections.Counter()
        detailed = []
        for event in relay['semanticEvidence']['events']:
            if event['frameKind'] != 'raw' or event['observerRole'] != 'relay-inbound' or event['direction'] != 'client_to_relay':
                continue
            require(event['phase'] in ('contact-discovery', 'indirect-discovery', 'private-entry-request'))
            ordinal, local = one(by_frame[(event['frameDigest'], event['exchangeDigest'])])
            require(local['frameBytes'] == event['frameBytes'])
            require(local['observedAtMicros'] <= event['observedAtMicros'])
            stage = ('background' if local['trafficClass'] == 'background' else
                     'pre_publication' if local['observedAtMicros'] < publish_start[ordinal] else
                     'first_foreground' if ordinal == 0 else 'second_foreground')
            require(stage != 'background' or ordinal == 0)
            counts[stage] += 1
            detailed.append((event['observedAtMicros'], stage, event['phase']))
        require(sum(counts.values()) == len(discovery))
        # Every allowed inbound request has one unchanged discovery gate at this
        # entry. Independently ordered gate records corroborate the observed
        # raw message order; the close reason alone is never called a rate limit.
        detailed.sort()
        ordered_rates = sorted(discovery, key=lambda r: r['timestamp'])
        require(all(abs(event[0] / 1000 - rate['timestamp']) < 2
                    for event, rate in zip(detailed, ordered_rates)))
        ceilings = [one([r for r in plan['sourceUnits'] if r['source'] == source])['units'] for plan in plans]
        require(counts['first_foreground'] <= ceilings[0] and counts['second_foreground'] <= ceilings[1])
        entry_counts[source], entry_detail[source] = counts, detailed
    require(snapshot_total == interruption['schedulers']['discovery']['cachedKnownAttempts'] == 123)
    require(sum(v['pre_publication'] for v in entry_counts.values()) == 40)
    saturated = 7
    counts = entry_counts[saturated]
    require(dict(counts) == {'pre_publication': 26, 'first_foreground': 18, 'second_foreground': 9, 'background': 9})
    source = source_summaries[saturated]
    require(source['knownDiscoveryAtOfferSnapshot'] == 44 and source['discoveryAccepted'] == 60 and source['discoveryRefused'] == 2)
    planned = one([r for r in plans[1]['sourceUnits'] if r['source'] == saturated])['units']
    require(planned == 12 and 44 + planned <= 60)
    denied = [r for r in edge['relays'][saturated]['rateLimits'] if not r['accepted']]
    background = [t for t, stage, _ in entry_detail[saturated] if stage == 'background']
    require(cut * 1000 < min(background) < max(background) < denied[0]['timestamp'] * 1000)
    require(all(r['windowExpiresAt'] > r['timestamp'] for r in denied))
    require([phase for _, _, phase in entry_detail[saturated][-2:]] == ['indirect-discovery', 'private-entry-request'])
    return {
        'schemaVersion': 1, 'frozenHead': HEAD, 'scope': 'offline startup foreground/background numeric audit',
        'qualificationEligible': False, 'originalResultUnchanged': True,
        'evidence': {'nativeReconciled': True, 'nativeProof': 'native-brackets-fin-ack-reset-v1',
                     'originalStrictNativeReconciled': False, 'captureOwnershipBoundsComplete': True,
                     'captureDirections': 850, 'consumedDirections': 850,
                     'partialSemanticValid': True, 'allFourLocalByteLedgersValid': True,
                     'uniquePrivateFrameJoins': True, 'rawPrivateValuesExported': False},
        'outcomes': {'warmups': [{'role': r['role'], 'completedSteps': p['status']['completed'], 'unknownSteps': p['status']['unknown'],
                                 'httpStatus': r['httpStatus'], 'elapsedMs': r['elapsedMs'], 'exactCommits': r['exactCommits'], 'ready': r['ready']}
                                for r, p in zip(warmups, plans)],
                     'secondPublicationStatus': 'pending', 'secondRuntimeState': 'waiting',
                     'primaryOperationsCompleted': 0, 'contentAttempts': 0, 'recoveryGets': 0},
        'sources': source_summaries,
        'entryDemand': [{'source': source, **dict(counts)} for source, counts in sorted(entry_counts.items())],
        'saturatedEntry': {'source': saturated, 'limit': 60, 'knownAtOffer': 44, 'foregroundReservedCeiling': planned,
                           'knownPlusForegroundCeiling': 56, 'snapshotSeconds': (cut - origin) / 1000,
                           'secondPublishHttpStartedSeconds': round((publish_start[1] / 1000 - origin) / 1000, 6),
                           'backgroundRequestsAfterSnapshot': len(background),
                           'backgroundIntervalSeconds': [round((min(background) / 1000 - origin) / 1000, 6), round((max(background) / 1000 - origin) / 1000, 6)],
                           'foregroundActualIncludingRefused': counts['second_foreground'],
                           'totalObservedRequests': sum(counts.values()),
                           'refusalSeconds': [(r['timestamp'] - origin) / 1000 for r in denied],
                           'windowExpiresSeconds': [(r['windowExpiresAt'] - origin) / 1000 for r in denied],
                           'lastObservedRequestPhases': ['indirect-discovery', 'private-entry-request']},
        'interpretation': {'foregroundVectorUnderestimate': False, 'backgroundAfterOfferCapacityRaceObserved': True,
                           'ownerDepletionOrContentFailureEstablished': False,
                           'alternateScheduleWouldPass': 'unknown', 'twoUnknownStepsMatchRateRefusalSequence': True}}


def self_test(inputs):
    audit(*inputs)
    changes = [
        lambda a: a[0]['locals'][0]['semanticEvidence'].__setitem__('observerOverflow', True),
        lambda a: a[1].__setitem__('nativeReconciled', False),
        lambda a: a[1].__setitem__('captureOwnershipBounds', 'incomplete'),
        lambda a: a[0]['relays'][7]['rateLimits'][-1].__setitem__('accepted', True),
        lambda a: a[2]['publicationVectorAttempts'][1]['status'].__setitem__('completed', 15),
        lambda a: a[2]['schedulers']['discovery'].__setitem__('cachedKnownUpdatedAt', 0),
    ]
    for mutate in changes:
        altered = copy.deepcopy(inputs)
        mutate(altered)
        try:
            audit(*altered)
        except (ValueError, KeyError, TypeError, IndexError):
            continue
        raise AssertionError('Negative control was accepted')
    # Repeated/corrupted private frame evidence must never acquire a unique join.
    for duplicate in (True, False):
        altered = copy.deepcopy(inputs)
        events = altered[0]['locals'][0]['semanticEvidence']['events']
        event = one([e for e in events if e['frameKind'] == 'raw' and e['observerRole'] == 'desktop-client'
                     and e['direction'] == 'client_to_relay'][:1])
        if duplicate:
            events.append(copy.deepcopy(event))
        else:
            event['frameDigest'] = 'synthetic-invalid-value'
        try:
            audit(*altered)
        except (ValueError, KeyError, TypeError, IndexError):
            continue
        raise AssertionError('Ambiguous frame evidence was accepted')
    return {'positive': 1, 'negative': 8, 'passed': True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('private_run', type=Path)
    parser.add_argument('safe_output', type=Path)
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    inputs, hashes = load(args.private_run)
    result = audit(*inputs)
    result['privateInputSha256'] = hashes
    if args.self_test:
        result['offlineControls'] = self_test(inputs)
    encoded = json.dumps(result, indent=2) + '\n'
    require(not any(marker in encoded for marker in ('did:key:', 'hmac-sha512:', 'pub_', 'mbx_', 'requestId', 'grantId', 'channelId', 'observerId', 'frameDigest', 'exchangeDigest')))
    args.safe_output.write_text(encoded)


if __name__ == '__main__':
    main()

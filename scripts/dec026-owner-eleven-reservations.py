"""Bounded offline reduction; private values remain in memory, never in output.
python3 scripts/dec026-owner-eleven-reservations.py PRIVATE_RUN SAFE_JSON [--self-test]
"""
import argparse
import collections
import copy
import hashlib
import json
from pathlib import Path

HEAD = 'f10d9fe18c3d5c5dc78fafb63ed58228668d85ea'
MAX_BYTES = 128 * 1024 * 1024


def require(value):
    if not value:
        raise ValueError('Frozen inventory evidence precondition failed')


def one(rows):
    require(len(rows) == 1)
    return rows[0]


def load(run):
    names = [('edges', 'edges.json'), ('supervisor', 'result.json'), ('application',
        'artifacts/client-held-session-preflight-single-grant-recovery-six-nominal-run-1.json')]
    values, hashes = {}, {}
    for key, name in names:
        path = run / name
        require(0 < path.stat().st_size <= MAX_BYTES)
        raw = path.read_bytes()
        values[key], hashes[key] = json.loads(raw), hashlib.sha256(raw).hexdigest()
    edge, physical, app = (values[k] for k in ('edges', 'supervisor', 'application'))
    require(edge['candidate']['head'] == app['candidate']['head'] == physical['prerequisites']['candidate'] == HEAD)
    require(app['evaluation']['semanticReconciliationPass'] is True)
    require(physical['nativeReconciled'] is True and physical['captureOwnershipBounds'] == 'complete')
    require(len(edge['locals']) == 4 and len(edge['relays']) == 8)
    require(all(not row['semanticEvidence']['observerOverflow'] and not row['semanticEvidence']['observerErrors'] for row in edge['locals']))
    require(all(not row['semanticEvidence']['overflow'] and not row['semanticEvidence']['observerErrors'] for row in edge['relays']))
    attempts = app['content']['attempts']
    require(len(attempts) == 4 and attempts[0]['good'] is True and all(t['good'] is False for t in attempts[1:]))
    # Retain only the bounded stages needed for defensive controls. The self-tests
    # copy this small view, not the full private run or protocol-event archive.
    locals_view = []
    for row in edge['locals'][:2]:
        locals_view.append([x for x in row['semanticEvidence']['events'] if x['operationKind'] in ('content', 'mailbox')
            and (x['frameKind'] == 'inner' or x['observerRole'] == 'desktop-local-api')])
    first_id = attempts[0]['requestId']
    first_grant = one([g for g in attempts[1]['owner']['grants'] if g['requestId'] == first_id])
    origin = first_grant['createdAt'] * 1000
    exchanges = {x['exchangeDigest'] for x in locals_view[1] if x['frameKind'] == 'inner'
                  and -2 < (x['observedAtMicros'] - origin) / 1e6 < 80}
    relay = [x for row in edge['relays'] for x in row['semanticEvidence']['events']
             if x['observerRole'] == 'relay-inbound' and x['exchangeDigest'] in exchanges and x['frameKind'] in ('raw', 'inner')]
    return {'attempts': attempts, 'local': locals_view, 'relay': relay,
            'rateRefusals': [(source, x['timestamp']) for source, row in enumerate(edge['relays'])
                             for x in row['rateLimits'] if not x['accepted']],
            'originalStrictNative': physical['originalStrict']['nativeReconciled'],
            'nativeProof': physical['physicalProof'], 'overallPass': app['pass']}, hashes


def audit(view):
    attempts, local, relay = view['attempts'], view['local'], view['relay']
    first, second = attempts[:2]
    require(first['grantHttp'] == {'status': 409, 'disposition': 'counterparty_offline'})
    require(first['ownerRecovery'] == {'considered': 1, 'getAttempts': 1, 'disposition': 'attempted', 'httpStatus': 200})
    require(0 < first['latencyMs'] < 10000)
    first_id = first['requestId']
    g0 = one([g for g in second['owner']['grants'] if g['requestId'] == first_id])
    q0 = one([q for q in second['requester']['requests'] if q['requestId'] == first_id])
    require(g0['state'] == 'used' and q0['state'] == 'completed' and q0['responseReceived'] is True
            and q0['channelId'] == g0['channelId'])
    origin = g0['createdAt'] * 1000
    relative = lambda event: round((event['observedAtMicros'] - origin) / 1e6, 6)
    g1 = one([g for g in second['owner']['grants'] if g['requestId'] != first_id])
    q1 = one([q for q in second['owner']['requests'] if q['requestId'] == g1['requestId']])
    outbound1 = one([q for q in second['requester']['requests'] if q['requestId'] == g1['requestId']])
    require(q1['direction'] == 'inbound' and outbound1['direction'] == 'outbound'
            and q1['channelId'] == outbound1['channelId'] == g1['channelId'] == g0['channelId'])
    require(all(q1[field] == outbound1[field] for field in ('requestId', 'channelId', 'publicationId', 'generationId',
                'requesterPublicationId', 'requesterRelationshipId', 'createdAt', 'expiresAt')))
    require(all(q1[field] == g1[field] for field in ('requestId', 'channelId', 'publicationId', 'generationId', 'requesterPublicationId')))
    require(g1['state'] == 'outcome-unknown' and second['grantHttp'] == {'status': 409, 'disposition': 'empty_wallet'})
    require(second['ownerRecovery'] == {'considered': 0, 'getAttempts': 0, 'disposition': 'not_considered'})
    require(all(t['ownerRecovery']['considered'] == t['ownerRecovery']['getAttempts'] == 0 for t in attempts[1:]))
    pending = one(second['owner']['pendingOperations'])
    require(pending['kind'] == 'response' and pending['requestId'] == g1['requestId'] and pending['grantId'] == g1['grantId'])
    require(all(t['owner']['runtimeChannels'][0]['consentActive'] is True
                and t['owner']['channels'][0]['active'] is True for t in attempts[1:]))
    wb, wa, next_before = (first['walletBefore']['owner'], first['walletAfter']['owner'], second['walletBefore']['owner'])
    require([(r['available'], r['reserved'], r['total']) for r in (wb, wa, next_before)] == [(14, 50, 64), (11, 53, 64), (0, 64, 64)])
    for row in (wb, wa, next_before):
        allocator = row['allocator']
        require(allocator['unconfigured'] == allocator['otherErrors'] == 0 and not allocator['empty'])
    require([r['allocator']['presentations'] for r in (wb, wa, next_before)] == [0, 4, 15])
    paid = [x for x in local[1] if x['frameKind'] == 'inner' and x['observerRole'] == 'desktop-client'
            and x['phase'] == 'application-request' and x['costs']['admissionCapabilityBytes'] > 0]
    # The first four presentations do NOT mean four new reservations: the wallet
    # delta is three. The interval after them has eleven of EACH, separately.
    early = [x for x in paid if -1 < relative(x) < 2]
    require(len(early) == 4)
    draining = sorted([x for x in paid if 2 < relative(x) < (g1['createdAt'] - g0['createdAt']) / 1000], key=lambda x: x['observedAtMicros'])
    require(len(draining) == 11 and len({x['exchangeDigest'] for x in draining}) == 11)
    mailbox = [x for x in draining if x['operationKind'] == 'mailbox' and x['trafficClass'] == 'background'
               and x['costs']['signedApplicationRequestBytes'] == 1353]
    polls = [x for x in draining if x['operationKind'] == 'content'
             and x['trafficClass'] in ('background', 'retry') and x['costs']['signedApplicationRequestBytes'] == 1217]
    require(len(mailbox) == 5 and len(polls) == 6 and len(mailbox) + len(polls) == len(draining))

    def destination(presentation):
        rows = [x for x in relay if x['frameKind'] == 'inner' and x['exchangeDigest'] == presentation['exchangeDigest']]
        start = one([x for x in rows if x['phase'] == 'application-request'])
        end = one([x for x in rows if x['phase'] == 'application-response'])
        require(start['observerId'] == end['observerId'] and start['observedAtMicros'] < end['observedAtMicros'])
        return start, end

    last = max(polls, key=lambda x: x['observedAtMicros'])
    arrival, delivery = destination(last)
    require(last['observedAtMicros'] < arrival['observedAtMicros'] < delivery['observedAtMicros'] < g1['createdAt'] * 1000)
    require(delivery['costs']['signedApplicationResponseBytes'] == 2162)
    responses = sorted([x for x in early if x['costs']['signedApplicationRequestBytes'] == 4520], key=lambda x: x['observedAtMicros'])
    require(len(responses) == 2)
    r0, r1 = [destination(p) for p in responses]
    require(r0[1]['costs']['signedApplicationResponseBytes'] == 327 and r1[1]['costs']['signedApplicationResponseBytes'] == 320)
    replay_frames = [x for x in relay if x['frameKind'] == 'raw' and x['exchangeDigest'] == responses[1]['exchangeDigest']]
    require(len(replay_frames) == 4 and len({x['observerId'] for x in replay_frames}) == 2)
    require(sum(x['frameBytes'] for x in replay_frames) == 50048)
    owner_gets = sorted([x for x in local[1] if x['frameKind'] == 'raw' and x['observerRole'] == 'desktop-local-api'
                        and x['direction'] == 'local_request' and x['frameBytes'] == 0], key=lambda x: x['observedAtMicros'])
    recovery_get = one([x for x in owner_gets if 0 < relative(x) < 2])
    get_end = one([x for x in local[1] if x['frameKind'] == 'raw' and x['direction'] == 'local_response'
                   and x['exchangeDigest'] == recovery_get['exchangeDigest']])
    require(recovery_get['observedAtMicros'] < responses[1]['observedAtMicros'] < r1[1]['observedAtMicros'] < get_end['observedAtMicros'])
    request_posts = sorted([x for x in local[0] if x['frameKind'] == 'raw' and x['observerRole'] == 'desktop-local-api'
                           and x['direction'] == 'local_request' and x['frameBytes'] == 63], key=lambda x: x['observedAtMicros'])
    require(len(request_posts) == 4)
    require(not any(q['observedAtMicros'] <= timestamp * 1000 < q['observedAtMicros'] + 10000000
                    for q in request_posts for _, timestamp in view['rateRefusals']))
    return {'schemaVersion': 1, 'frozenHead': HEAD, 'scope': 'offline owner eleven-reservation depletion and funded poll delivery',
            'qualificationEligible': False, 'overallApplicationPass': view['overallPass'],
            'evidence': {'fullSemanticPass': True, 'nativeReconciled': True, 'nativeProof': view['nativeProof'],
                         'originalStrictNativeReconciled': view['originalStrictNative'], 'captureBoundsComplete': True,
                         'privateValuesExported': False},
            'wallet': {'total': 64, 'firstAttemptBefore': {'available': 14, 'reserved': 50},
                       'firstAttemptAfter': {'available': 11, 'reserved': 53}, 'nextAttemptBefore': {'available': 0, 'reserved': 64},
                       'firstAttemptPresentations': 4, 'firstAttemptNewReservedSlots': 3,
                       'interAttemptPresentations': 11, 'interAttemptNewReservedSlots': 11,
                       'interAttemptAllocatorEmptyOrOtherErrors': 0},
            'drain': {'backgroundMailboxFetchPresentations': 5, 'contentPollPresentations': 6,
                      'mailboxPresentationSeconds': [relative(x) for x in mailbox], 'pollPresentationSeconds': [relative(x) for x in polls]},
            'secondRequest': {'lastFundedPollEmittedSeconds': relative(last), 'destinationArrivedSeconds': relative(arrival),
                              'destinationDeliveredSeconds': relative(delivery), 'signedDeliveryResponseBytes': 2162,
                              'secondGrantCreatedSeconds': (g1['createdAt'] - g0['createdAt']) / 1000,
                              'exactRequestPresentOnBothSides': True, 'consentActive': True,
                              'grantHttpStatus': 409, 'grantDisposition': 'empty_wallet', 'pendingResponse': True,
                              'recoveryConsidered': False},
            'firstAttempt': {'good': True, 'elapsedMs': first['latencyMs'], 'originalGrantHttpStatus': 409,
                             'originalGrantDisposition': 'counterparty_offline', 'recoveryGetAttempts': 1, 'recoveryGetHttpStatus': 200,
                             'recoveryGetStartedSeconds': relative(recovery_get), 'recoveryGetCompletedSeconds': relative(get_end),
                             'responseRetryEmittedSeconds': relative(responses[1]), 'responseRetryArrivedSeconds': relative(r1[0]),
                             'responseRetryAcknowledgedSeconds': relative(r1[1]), 'retryBothHopDataBytes': 50048,
                             'sameOriginalRequestCompletedAndGrantUsed': True, 'soleRecoveryGetCausality': 'unknown'},
            'observedPostStartTenSecondWindowsWithActualSourceGateRefusals': 0,
            'limits': {'presentationIsNotGenerallyDistinctReservation': True,
                       'elevenEqualityUsesSeparatelyRecordedWalletAndAllocatorDeltas': True,
                       'rawRetryOperationByteEqualityIndependentlyRetained': False,
                       'retryDataExcludesHttpUpgradesTlsAndControl': True,
                       'maintenanceRingDoesNotCoverFirstAttempt': True}}


def self_test(view):
    audit(view)
    mutations = [lambda v: v['attempts'][1]['walletBefore']['owner'].__setitem__('reserved', 63),
                 lambda v: v['attempts'][1]['walletBefore']['owner']['allocator'].__setitem__('presentations', 14),
                 lambda v: v['attempts'][1]['ownerRecovery'].__setitem__('getAttempts', 1),
                 lambda v: v['attempts'][1]['grantHttp'].__setitem__('disposition', 'counterparty_offline'),
                 lambda v: v['attempts'][1]['owner']['runtimeChannels'][0].__setitem__('consentActive', False),
                 lambda v: one([q for q in v['attempts'][1]['owner']['requests'] if q['requestId'] != v['attempts'][0]['requestId']]).__setitem__('generationId', 'synthetic-mismatch'),
                 lambda v: v['relay'].append(copy.deepcopy(max([e for e in v['relay'] if e['frameKind'] == 'inner' and e['phase'] == 'application-request' and e['costs']['signedApplicationRequestBytes'] == 1217], key=lambda e: e['observedAtMicros'])))]
    for mutate in mutations:
        altered = copy.deepcopy(view)
        mutate(altered)
        try:
            audit(altered)
        except (ValueError, KeyError, TypeError, IndexError):
            continue
        raise AssertionError('Changed evidence was accepted')
    altered = copy.deepcopy(view)
    frame = one([x for x in altered['local'][1] if x['frameKind'] == 'inner' and x['phase'] == 'application-request'
                 and x['costs']['signedApplicationRequestBytes'] == 1217][-1:])
    altered['local'][1].remove(frame)
    try:
        audit(altered)
    except (ValueError, KeyError, TypeError, IndexError):
        return {'positive': 1, 'negative': 8, 'passed': True}
    raise AssertionError('Missing poll evidence was accepted')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('private_run', type=Path)
    parser.add_argument('safe_output', type=Path)
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    view, hashes = load(args.private_run)
    result = audit(view)
    result['privateInputSha256'] = hashes
    if args.self_test:
        result['offlineControls'] = self_test(view)
    encoded = json.dumps(result, indent=2) + '\n'
    require(not any(marker in encoded for marker in ('did:key:', 'hmac-sha512:', 'pub_', 'mbx_', 'requestId', 'grantId', 'channelId', 'observerId', 'frameDigest', 'exchangeDigest')))
    args.safe_output.write_text(encoded)


if __name__ == '__main__':
    main()

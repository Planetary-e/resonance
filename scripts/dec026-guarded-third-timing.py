"""Frozen read-only timing reduction. No private identity/HMAC/operation is exported.
python3 scripts/dec026-guarded-third-timing.py PRIVATE_RUN SAFE_JSON [--self-test]
"""
import argparse
import copy
import hashlib
import json
from pathlib import Path
HEAD = 'e5ef01d31a489f0dd9137eb3af16596d4e684c13'
MAX_BYTES = 128 * 1024 * 1024


def require(value):
    if not value:
        raise ValueError('Frozen timing evidence precondition failed')


def one(rows):
    require(len(rows) == 1)
    return rows[0]


def load(root):
    values, hashes = {}, {}
    for key, name in [('application', 'artifacts/client-held-session-preflight-revised-budget-guarded-six-nominal-run-1.json'),
                      ('edges', 'edges.json'), ('supervisor', 'result.json')]:
        path = root / name
        require(0 < path.stat().st_size <= MAX_BYTES)
        raw = path.read_bytes()
        values[key], hashes[key] = json.loads(raw), hashlib.sha256(raw).hexdigest()
    app, edge, physical = (values[k] for k in ('application', 'edges', 'supervisor'))
    require(app['candidate']['head'] == edge['candidate']['head'] == physical['prerequisites']['candidate'] == HEAD)
    require(app['evaluation']['semanticReconciliationPass'] is True and app['evaluation']['sixGoodOffersPass'] is True)
    require(physical['nativeReconciled'] is True and physical['captureOwnershipBounds'] == 'complete')
    require(physical['captureDirections'] == physical['consumedDirections'] == 6694)
    require(len(edge['locals']) == 4 and len(edge['relays']) == 8)
    require(all(not row['semanticEvidence']['observerOverflow'] and not row['semanticEvidence']['observerErrors'] for row in edge['locals']))
    require(all(not row['semanticEvidence']['overflow'] and not row['semanticEvidence']['observerErrors'] for row in edge['relays']))
    locals_view = [[e for e in row['semanticEvidence']['events'] if e['operationKind'] == 'content'] for row in edge['locals'][:2]]
    exchanges = {e['exchangeDigest'] for events in locals_view for e in events if e['frameKind'] == 'inner'}
    return {'attempts': app['content']['attempts'], 'local': locals_view,
            'relay': [e for row in edge['relays'] for e in row['semanticEvidence']['events'] if e['frameKind'] == 'inner'
                      and e['observerRole'] == 'relay-inbound' and e['exchangeDigest'] in exchanges],
            'refusals': [r['timestamp'] for row in edge['relays'] for r in row['rateLimits'] if not r['accepted']],
            'originalStrict': physical['originalStrict']['nativeReconciled'], 'overallPass': app['pass']}, hashes


def audit(view):
    attempts, local, relay = view['attempts'], view['local'], view['relay']
    require(len(attempts) == 4 and [t['good'] for t in attempts] == [True, True, False, True])
    third = attempts[2]
    require(10000 <= third['latencyMs'] < 10100)
    require(third['grantHttp'] == {'status': 409, 'disposition': 'counterparty_offline'})
    require(third['ownerRecovery'] == {'considered': 1, 'getAttempts': 1, 'disposition': 'attempted', 'httpStatus': 200})
    prior = {t['requestId'] for t in attempts[:2]}
    grant = one([g for g in third['owner']['grants'] if g['requestId'] not in prior])
    require(grant['state'] == 'outcome-unknown' and grant['responsePrepared'] is True)
    require(all(g['state'] == 'used' for g in third['owner']['grants'] if g['requestId'] in prior))
    pending = one(third['owner']['pendingOperations'])
    require(pending['grantId'] == grant['grantId'] and pending['requestId'] == grant['requestId'] and pending['kind'] == 'response')
    request = one([q for q in third['requester']['requests'] if q['requestId'] == grant['requestId']])
    require(request['state'] == 'held' and request['responseReceived'] is False)
    require(request['channelId'] == grant['channelId'])
    require(attempts[3]['requestId'] != grant['requestId'])
    origin = grant['createdAt'] * 1000
    rel = lambda e: round((e['observedAtMicros'] - origin) / 1e6, 6)

    def exchange(ordinal, size, low, high):
        emitted = one([e for e in local[ordinal] if e['frameKind'] == 'inner' and e['observerRole'] == 'desktop-client'
                       and e['phase'] == 'application-request' and e['costs']['signedApplicationRequestBytes'] == size
                       and e['costs']['admissionCapabilityBytes'] > 0 and low < rel(e) < high])
        selected = [e for e in relay if e['exchangeDigest'] == emitted['exchangeDigest']]
        start = one([e for e in selected if e['phase'] == 'application-request'])
        end = one([e for e in selected if e['phase'] == 'application-response'])
        require(start['observerId'] == end['observerId'] and emitted['observedAtMicros'] <= start['observedAtMicros'] <= end['observedAtMicros'])
        terminal = one([e for e in local[ordinal] if e.get('terminal') is True and e['observerRole'] == 'desktop-client'
                        and e['exchangeDigest'] == emitted['exchangeDigest']])
        return {'clientEmittedSeconds': rel(emitted), 'destinationArrivedSeconds': rel(start),
                'destinationRespondedSeconds': rel(end), 'signedResponseBytes': end['costs']['signedApplicationResponseBytes'],
                'clientTerminalSeconds': rel(terminal), 'clientTerminalOutcome': terminal['outcome']}

    def http(ordinal, request_bytes, low, high, has_response=True):
        start = one([e for e in local[ordinal] if e['frameKind'] == 'raw' and e['observerRole'] == 'desktop-local-api'
                     and e['direction'] == 'local_request' and e['frameBytes'] == request_bytes and low < rel(e) < high])
        ends = [e for e in local[ordinal] if e['frameKind'] == 'raw' and e['observerRole'] == 'desktop-local-api'
                and e['direction'] == 'local_response' and e['exchangeDigest'] == start['exchangeDigest']]
        if has_response:
            end = one(ends)
            return {'startedSeconds': rel(start), 'returnedSeconds': rel(end), 'responseBodyBytes': end['frameBytes']}
        require(not ends)
        return {'startedSeconds': rel(start), 'responseBodyRetained': False}

    initial_request = http(0, 63, -2.2, -2)
    deadline_ceiling = round(initial_request['startedSeconds'] + 10, 6)
    owner_get = http(1, 0, .6, .7)
    requester_request_recovery = http(0, 0, -1.6, -1.5)
    requester_grant_read = http(0, 0, 0, .1)
    requester_next_read = http(0, 0, .7, .8, False)
    m1 = exchange(0, 2624, -1.7, -1.5)
    owner_poll = exchange(1, 1217, -1.7, -1.5)
    m1_retry = exchange(0, 2624, -.1, 0)
    original = exchange(1, 4520, .5, .6)
    retry = exchange(1, 4520, 1, 1.2)
    poll = exchange(0, 1217, 1.5, 1.6)
    late_poll = exchange(0, 1217, 10.7, 10.9)
    late = exchange(1, 4520, 12.4, 12.6)
    require(m1['destinationRespondedSeconds'] < owner_poll['destinationArrivedSeconds'] < m1_retry['destinationArrivedSeconds'])
    require(m1['clientTerminalOutcome'] == 'rejected' and m1_retry['clientTerminalOutcome'] == 'accepted'
            and owner_poll['signedResponseBytes'] == 2162)
    require(requester_request_recovery['returnedSeconds'] < m1_retry['clientEmittedSeconds'])
    require(requester_grant_read['returnedSeconds'] < poll['clientEmittedSeconds'])
    require(owner_get['startedSeconds'] < retry['clientEmittedSeconds'] < retry['clientTerminalSeconds'] < owner_get['returnedSeconds'])
    require(original['clientTerminalOutcome'] == retry['clientTerminalOutcome'] == 'rejected')
    require(original['signedResponseBytes'] == retry['signedResponseBytes'] == 327)
    require(retry['destinationRespondedSeconds'] < poll['destinationArrivedSeconds'] < deadline_ceiling < poll['destinationRespondedSeconds'])
    require(late_poll['destinationArrivedSeconds'] < late['destinationArrivedSeconds'] < late_poll['destinationRespondedSeconds'])
    require(late['signedResponseBytes'] == 320 and late['clientTerminalOutcome'] == 'accepted')
    require(late['destinationArrivedSeconds'] > deadline_ceiling and late['clientTerminalSeconds'] > deadline_ceiling)
    require(not any(initial_request['startedSeconds'] <= (t * 1000 - origin) / 1e6 <= deadline_ceiling for t in view['refusals']))
    before, after = third['walletBefore']['owner'], third['walletAfter']['owner']
    require((before['available'], after['available'], before['total'], after['total']) == (75, 72, 128, 128))
    require(all(t[k]['owner']['replyCapacity']['refused'] == 0 and t[k]['owner']['replyCapacity']['invalidated'] is False
                and not t[k]['owner']['allocator']['empty'] for t in attempts for k in ('walletBefore', 'walletAfter')))
    require(before['replyCapacity']['funded'] == 2 and after['replyCapacity']['funded'] == 3
            and attempts[3]['walletAfter']['owner']['replyCapacity']['funded'] == 4)
    return {'schemaVersion': 1, 'frozenHead': HEAD, 'scope': 'offline guarded third content exchange timing',
            'qualificationEligible': False, 'overallApplicationPass': view['overallPass'],
            'evidence': {'fullSemanticPass': True, 'nativeReconciled': True, 'captureBoundsComplete': True,
                         'directionsConsumed': 6694, 'originalStrictNativeReconciled': view['originalStrict'],
                         'privateValuesExported': False},
            'outcomes': {'primaryGood': 6, 'contentGood': 3, 'contentSubmitted': 4, 'thirdElapsedMs': third['latencyMs'],
                         'originalGrantHttpStatus': 409, 'originalGrantDisposition': 'counterparty_offline',
                         'recoveryGetAttempts': 1, 'recoveryGetHttpStatus': 200, 'snapshotEligibilityRefused': False},
            'wallet': {'ownerTotal': 128, 'thirdBeforeAvailable': 75, 'thirdAfterAvailable': 72,
                       'thirdFundedHoldsBefore': 2, 'thirdFundedHoldsAfter': 3, 'lastFundedHolds': 4,
                       'observedProtectionRefusals': 0, 'observedEmptyWalletFailures': 0, 'policyInvalidated': False},
            'originalDeadlineNoLaterThanSeconds': deadline_ceiling,
            'requesterOriginalPost': initial_request, 'requesterEarlyRecoveryGet': requester_request_recovery,
            'requesterGrantReadGet': requester_grant_read, 'requesterFollowingGet': requester_next_read,
            'initialM1': m1, 'ownerM1Poll': owner_poll, 'M1Retry': m1_retry,
            'originalResponse': original, 'ownerRecoveryGet': owner_get, 'singleImmediateResponseRetry': retry,
            'requesterResponsePoll': poll, 'lateRequesterPoll': late_poll, 'lateOwnerResponse': late,
            'responseRetryArrivedBeforePollMilliseconds': round(1000 * (poll['destinationArrivedSeconds'] - retry['destinationArrivedSeconds']), 3),
            'preDeadlineActualSourceGateRefusals': 0,
            'proofLimits': {'atTimeoutExactThirdRequestResponseReceived': False, 'atTimeoutExactThirdGrantUsed': False,
                            'laterSignedAckAndAcceptedTerminalObserved': True, 'postTimeoutGrantUsedSnapshotRetained': False,
                            'rawRetryOperationByteEqualityRetained': False, 'lateResponseAssignedByUniquePendingOutboxAndFrozenSource': True,
                            'exactRunFlightBranchObserved': False, 'get200ProvesNewPollDispatchOrRemoteRegistration': False,
                            'eventualAckCanQualifyOriginalDeadline': False}}


def self_test(view):
    mutations = [lambda v: v['attempts'][2]['ownerRecovery'].__setitem__('getAttempts', 0),
                 lambda v: v['attempts'][2]['ownerRecovery'].__setitem__('httpStatus', 503),
                 lambda v: v['attempts'][2]['walletBefore']['owner'].__setitem__('available', 0),
                 lambda v: v['attempts'][2]['walletAfter']['owner']['replyCapacity'].__setitem__('refused', 1),
                 lambda v: one([q for q in v['attempts'][2]['requester']['requests'] if q['requestId'] not in {t['requestId'] for t in v['attempts'][:2]}]).__setitem__('responseReceived', True)]
    # Corrupt late validated ACK, manufacture a duplicate destination response,
    # or move every relevant response-poll arrival out of its observed interval.
    late_terms = [e for e in view['local'][1] if e.get('terminal') and e['outcome'] == 'accepted']
    third_grant = one([g for g in view['attempts'][2]['owner']['grants'] if g['requestId'] not in {t['requestId'] for t in view['attempts'][:2]}])
    origin = third_grant['createdAt'] * 1000
    late_term = one([e for e in late_terms if 13 < (e['observedAtMicros'] - origin) / 1e6 < 14])
    mutations.append(lambda v: one([e for e in v['local'][1] if e.get('terminal') and e['exchangeDigest'] == late_term['exchangeDigest']]).__setitem__('outcome', 'rejected'))
    selected = one([e for e in view['relay'] if e['phase'] == 'application-response' and 1.17 < (e['observedAtMicros'] - origin) / 1e6 < 1.18])
    mutations.append(lambda v: v['relay'].append(copy.deepcopy(selected)))
    mutations.append(lambda v: one([e for e in v['relay'] if e['phase'] == 'application-request' and 1.60 < (e['observedAtMicros'] - origin) / 1e6 < 1.61]).__setitem__('observedAtMicros', origin))
    for mutate in mutations:
        altered = copy.deepcopy(view)
        mutate(altered)
        try:
            audit(altered)
        except (ValueError, KeyError, TypeError, IndexError):
            continue
        raise AssertionError('Changed evidence was accepted')
    return {'positive': 1, 'negative': 8, 'passed': True}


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
    require(not any(s in encoded for s in ('did:key:', 'hmac-sha512:', 'pub_', 'mbx_', 'requestId', 'grantId', 'channelId', 'observerId', 'frameDigest', 'exchangeDigest')))
    args.safe_output.write_text(encoded)


if __name__ == '__main__':
    main()

"""Bounded private-input reduction; exports only fixed labels, counts and relative times.

python3 scripts/dec026-first-grant-receipt.py PRIVATE_RUN SAFE_OUTPUT.json
The original trace/result is never modified. No keys, identifiers, private HMAC
values, operation bytes, raw errors or absolute timestamps leave this reduction.
"""
import argparse
import collections
import hashlib
import json
from pathlib import Path

FROZEN_HEAD = 'aa67805c2dba3beddcac663195183b1b2ff1d071'
MAX_INPUT_BYTES = 128 * 1024 * 1024


def require(value):
    if not value:
        raise ValueError('Historical evidence precondition failed')


def one(rows):
    require(len(rows) == 1)
    return rows[0]


def read(path):
    require(0 < path.stat().st_size <= MAX_INPUT_BYTES)
    raw = path.read_bytes()
    return json.loads(raw), hashlib.sha256(raw).hexdigest()


def reduce(run):
    artifact, artifact_hash = read(run / 'artifacts/client-held-session-preflight-bundled-six-nominal-run-1.json')
    edge, edge_hash = read(run / 'edges.json')
    require(artifact['candidate']['head'] == FROZEN_HEAD == edge['candidate']['head'])
    attempts = artifact['content']['attempts']
    require(len(attempts) == 4 and attempts[0]['good'] is False)
    first = attempts[0]
    grant = one(first['owner']['grants'])
    request = one(first['requester']['requests'])
    pending = one(first['owner']['pendingOperations'])
    require(grant['state'] == 'outcome-unknown' and grant['responsePrepared'] is True)
    require(request['responseReceived'] is False)
    require(pending['kind'] == 'response' and pending['grantId'] == grant['grantId']
            and pending['requestId'] == grant['requestId'] == request['requestId']
            and pending['channelId'] == grant['channelId'] == request['channelId']
            and isinstance(pending['operationBytes'], str) and 0 < len(pending['operationBytes']) <= 32768)
    origin = grant['createdAt'] * 1000

    def relative(event):
        return round((event['observedAtMicros'] - origin) / 1e6, 6)

    # Frozen fixture order is requester0, owner0, requester1, owner1. This is not
    # inferred from overlapping times or payload lengths.
    require(len(edge['locals']) == 4)
    local = [row['semanticEvidence']['events'] for row in edge['locals']]
    require(all(row['semanticEvidence']['observerOverflow'] is False
                and not row['semanticEvidence']['observerErrors'] for row in edge['locals']))

    def occurrences(ordinal):
        groups = collections.defaultdict(list)
        for event in local[ordinal]:
            if event['observerRole'] == 'desktop-local-api' and event['operationKind'] == 'content':
                groups[event['exchangeDigest']].append(event)
        output = []
        for rows in groups.values():
            starts = [e for e in rows if e['frameKind'] == 'raw' and e['direction'] == 'local_request']
            ends = [e for e in rows if e['frameKind'] == 'raw' and e['direction'] == 'local_response']
            terminals = [e for e in rows if e.get('terminal') is True and e['direction'] == 'local_response']
            if len(starts) == len(ends) == len(terminals) == 1:
                require(starts[0]['observedAtMicros'] <= ends[0]['observedAtMicros'] <= terminals[0]['observedAtMicros'])
                output.append((starts[0], ends[0], terminals[0]))
        return output

    owner_refusal = one([row for row in occurrences(1) if row[0]['frameBytes'] == 2
                         and 0 < relative(row[0]) < 0.1 and row[1]['frameBytes'] == 98
                         and row[2]['outcome'] == 'rejected'])
    known = attempts[1]['requested']
    require(known['status'] == 503 and 'counterparty_offline' in known['body']['error'])
    known_refusal = one([row for row in occurrences(0) if row[0]['frameBytes'] == 63
                         and 9 < relative(row[0]) < 10 and row[1]['frameBytes'] == 98
                         and row[2]['outcome'] == 'rejected'])
    require(len(json.dumps(known['body'], separators=(',', ':'), ensure_ascii=False).encode()) == 98)
    require(owner_refusal[1]['frameDigest'] == known_refusal[1]['frameDigest'])
    # Equality of the private run-scoped HMAC connects the two observed bodies.
    # The retained known body + uniquely selected HTTP occurrence anchors the
    # classification. Numeric owner HTTP409 comes from the frozen grant route;
    # no HTTP status-line bytes were retained by this observer.

    relay_events = [e for relay in edge['relays'] for e in relay['semanticEvidence']['events']]

    def destination_exchange(ordinal, request_bytes, low, high):
        emitted = one([e for e in local[ordinal] if e['observerRole'] == 'desktop-client'
                       and e['frameKind'] == 'inner' and e['phase'] == 'application-request'
                       and e['costs']['admissionCapabilityBytes'] > 0
                       and e['costs']['signedApplicationRequestBytes'] == request_bytes
                       and low < relative(e) < high])
        paired = [e for e in relay_events if e['observerRole'] == 'relay-inbound'
                  and e['frameKind'] == 'inner' and e['exchangeDigest'] == emitted['exchangeDigest']]
        received = one([e for e in paired if e['phase'] == 'application-request'])
        replied = one([e for e in paired if e['phase'] == 'application-response'])
        require(received['observerId'] == replied['observerId'])
        require(emitted['observedAtMicros'] <= received['observedAtMicros'] <= replied['observedAtMicros'])
        return {'clientEmittedSeconds': relative(emitted), 'destinationReceivedSeconds': relative(received),
                'destinationRespondedSeconds': relative(replied),
                'signedResponseBytes': replied['costs']['signedApplicationResponseBytes']}

    response = destination_exchange(1, 4520, 0, 1)
    poll = destination_exchange(0, 1217, 0, 1)
    retry = destination_exchange(1, 4520, 9, 10)
    next_poll = destination_exchange(0, 1217, 8, 9)
    require(response['destinationRespondedSeconds'] < poll['destinationReceivedSeconds'])
    require(next_poll['destinationReceivedSeconds'] < retry['destinationReceivedSeconds'] < next_poll['destinationRespondedSeconds'])
    original_post = one([row for row in occurrences(0) if row[0]['frameBytes'] == 63 and -1 < relative(row[0]) < 0])
    deadline_ceiling = round(relative(original_post[0]) + 10, 6)
    require(retry['destinationReceivedSeconds'] > deadline_ceiling)
    later_request = one([row for row in attempts[2]['requester']['requests'] if row['requestId'] == request['requestId']])
    later_grant = one([row for row in attempts[2]['owner']['grants'] if row['grantId'] == grant['grantId']])
    require(later_request['state'] == 'completed' and later_request['responseReceived'] is True)
    require(later_grant['state'] == 'used' and later_grant['requestId'] == request['requestId']
            and later_grant['channelId'] == request['channelId'])
    require(attempts[1]['good'] is True and attempts[1]['requestId'] != request['requestId'])
    return {'schemaVersion': 1, 'scope': 'frozen first-grant refusal and late exact identity reduction',
            'qualificationEligible': False, 'originalResultUnchanged': True, 'frozenHead': FROZEN_HEAD,
            'privateInputSha256': {'applicationArtifact': artifact_hash, 'edges': edge_hash},
            'privacy': {'rawIdentifiersExported': False, 'privateHmacValuesExported': False,
                        'operationBytesExported': False, 'timesRelativeToFirstGrant': True},
            'refusal': {'bodyBytes': 98, 'uniqueObservedKnownErrorBodyMatch': True,
                        'knownErrorDisposition': 'counterparty_offline', 'ownerStatusDirectlyRetained': False,
                        'ownerStatusFromFrozenRoute': 409, 'ownerLocalReturnedSeconds': relative(owner_refusal[1])},
            'firstResponse': response, 'firstRequesterPoll': poll,
            'laterResponsePresentation': retry, 'laterRequesterPoll': next_poll,
            'originalDeadlineNoLaterThanSeconds': deadline_ceiling,
            'lateExactIdentity': {'sameOriginalRequestCompleted': True, 'sameOriginalGrantUsed': True,
                                  'differentFromCountedGoodRequest': True, 'provenByLaterFailureSnapshot': True,
                                  'operationByteEqualityForLaterPresentationProven': False},
            'singleAdditionalOwnerGetWouldSucceed': 'unknown',
            'globalSemanticCoverageQualified': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('private_run', type=Path)
    parser.add_argument('safe_output', type=Path)
    args = parser.parse_args()
    result = reduce(args.private_run)
    encoded = json.dumps(result, indent=2) + '\n'
    require(not any(marker in encoded for marker in ('did:key:', 'hmac-sha512:', 'pub_', 'mbx_', 'operationBytes":', 'requestId', 'grantId', 'channelId')))
    args.safe_output.write_text(encoded)


if __name__ == '__main__':
    main()

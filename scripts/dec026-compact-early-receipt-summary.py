"""Prespecified ABBA reduction. Anonymous counters only; failures never become fast successes."""
import argparse
import collections
import hashlib
import json
import statistics
from pathlib import Path

FILES = [('01-A.json', 'A', 'late'), ('02-B.json', 'B', 'early'),
         ('03-B.json', 'B', 'early'), ('04-A.json', 'A', 'late')]
DIRECTIONS = {'entry-request', 'destination-forward', 'destination-response', 'entry-response'}


def compose(directory):
    directory = Path(directory)
    prespec = json.loads((directory / 'prespec.json').read_text())
    assert prespec['order'] == ['A', 'B', 'B', 'A'] and prespec['pairsPerRun'] == 2
    assert prespec['usefulEffectThresholdMs'] == 1000 and prespec['plannedOffers'] == 8
    rows, sources, all_active = [], [], {'A': [], 'B': []}
    complete = True
    for name, arm, receipt_mode in FILES:
        path = directory / name
        if not path.exists():
            rows.append({'receipt': name, 'arm': arm, 'present': False, 'originalOutcomesVerified': False})
            complete = False
            continue
        assert path.stat().st_size <= 8 * 1024 * 1024
        raw = path.read_bytes()
        r = json.loads(raw)
        assert r['kind'] == 'fixture-only-paced-paid-RSC1-comparison'
        assert r['mode'] == 'rsc1' and r['pairs'] == 2 and r['timing'] == 'ordinary'
        assert r['receiptWait'] == receipt_mode and r['qualified'] is False
        d, t = r.get('driver') or {}, r['transport']
        sources.append((r['driverSourceSha256'], r['wrapperSourceSha256'], r['codecSourceSha256'],
                        json.dumps(r['ws'], sort_keys=True)))
        methods = collections.Counter(x['method'] for x in d.get('rpcRows', []))
        methods_exact = methods == {'deposit': 10, 'recipient-fetch': 10, 'recipient-ack': 10,
                                    'sender-ack-fetch': 2}
        all_rpc = methods_exact and all(x['ok'] for x in d.get('rpcRows', []))
        for pair in range(2):
            for method in ('deposit', 'recipient-fetch', 'recipient-ack'):
                selected = [x for x in d.get('rpcRows', []) if x['pair'] == pair and x['method'] == method]
                all_rpc = all_rpc and len(selected) == 5 and {x['front'] for x in selected} == set(range(5))
            selected = [x for x in d.get('rpcRows', []) if x['pair'] == pair and x['method'] == 'sender-ack-fetch']
            all_rpc = all_rpc and len(selected) == 1 and selected[0]['front'] in range(5)
        all_rpc = all_rpc and all(x['entry'] == x['front'] % 3 for x in d.get('rpcRows', []))
        reopened = d.get('reopened', [])
        durable = len(reopened) == 2 and all(x['inboxRows'] == 1 and x['pendingAcks'] == 0
                                            and x['exactSenderAck'] for x in reopened)
        commits = d.get('postCommitCounts', [])
        exact_five = len(commits) == 2 and all(x['deposits'] == x['recipientReceives'] == x['relayAcks'] == 5
                                              and x['senderAck'] > 0 for x in commits)
        active = [x.get('activeMs') for x in commits]
        active_known = len(active) == 2 and all(isinstance(x, (int, float)) and 0 <= x < 10000 for x in active)
        data_exact = (t['transmissions'] == t['receives'] == t['restored'] == 128
                      and t['ineligible'] == t['ledgerOutstanding'] == 0
                      and t['exactSavedDataBytes'] == 348416
                      and set(t['byDirection']) == DIRECTIONS
                      and all(x['sent'] == x['received'] == x['restored'] == x['eligible'] == 32
                              for x in t['byDirection'].values()))
        admission = collections.Counter()
        for front in d.get('admissions', []):
            admission.update(front)
        paid_exact = (admission == {'mailbox-deposit:accepted': 10, 'mailbox-fetch:accepted': 12}
                      and len(d.get('admissions', [])) == 5
                      and all(x.get('mailbox-deposit:accepted') == 2 and x.get('mailbox-fetch:accepted', 0) >= 2
                              for x in d.get('admissions', [])))
        rate = collections.Counter()
        rate_rows = d.get('rateRows', [])
        for item in rate_rows:
            if item['phase'] == 'offered':
                rate[('entry-' if item['role'] < 3 else 'destination-') + item['action']] += item['units']
        rate_exact = (rate == {'entry-discovery': 96, 'destination-discovery': 64, 'destination-search': 2}
                      and all(x['accepted'] for x in rate_rows))
        early = d.get('earlyAck')
        wait_evidence = d.get('receiptWait') == receipt_mode
        if receipt_mode == 'early':
            wait_evidence = wait_evidence and bool(early) and early['enabled'] and not early['externalLifecycleHook']
            if early:
                resource = early['resources']
                wait_evidence = wait_evidence and resource['permits'] == resource['pending'] == resource['observerErrors'] == 0
                adapter = early['serverAdapter']
                wait_evidence = wait_evidence and adapter['changedSemanticSites'] == 2 and adapter['originalModuleIdentityMatched'] and adapter['originalAdmissionAndSearchPreserved'] and not adapter['productFileWritten']
                for pair in range(2):
                    confirmed = [x for x in early['events'] if x['kind'] == 'first-confirmed-deposit' and x['pair'] == pair]
                    dispatch = [x for x in early['events'] if x['kind'] == 'early-dispatch' and x['pair'] == pair]
                    wait_evidence = wait_evidence and len(confirmed) == len(dispatch) == 1
                    if confirmed and dispatch:
                        wait_evidence = wait_evidence and confirmed[0]['front'] == dispatch[0]['front'] and confirmed[0]['atMs'] <= dispatch[0]['atMs']
        offered = r['rpcStream']['offered']
        routes_exact = offered['connections'] == 160
        verified = (r['originalServiceVerified'] and r['exceptionClass'] is None and d.get('failure') is None
                    and all_rpc and durable and exact_five and active_known and data_exact and paid_exact
                    and rate_exact and routes_exact and wait_evidence)
        offers = d.get('offers', [])
        verified = verified and len(offers) == 2 and all(x['ok'] and 0 <= x['completedMs'] - x['admittedMs'] < 10000 for x in offers)
        complete = complete and verified
        if verified:
            all_active[arm].extend(active)
        timeline = []
        for pair, commit in enumerate(commits):
            offer = next((x for x in offers if x.get('pair') == pair), offers[pair] if pair < len(offers) else {})
            admitted = offer.get('admittedMs')
            replies = [x.get('finishedMs') for x in d.get('rpcRows', []) if x['pair'] == pair and x['method'] == 'recipient-ack']
            replies_known = len(replies) == 5 and all(isinstance(x, (int, float)) for x in replies)
            proof = commit.get('senderAck')
            last_durable = commit.get('lastRelayAckCommitMs')
            timeline.append({'pair': pair, 'senderExactDurableProofFromAdmissionMs': proof - admitted if isinstance(proof, (int, float)) and proof > 0 and admitted is not None else None,
                             'allFiveRecipientACKRepliesFromAdmissionMs': max(replies) - admitted if replies_known and admitted is not None else None,
                             'allFiveRelayACKDurableFromAdmissionMs': last_durable - admitted if isinstance(last_durable, (int, float)) and last_durable > 0 and admitted is not None else None,
                             'fullCompletionActiveMs': commit.get('activeMs')})
        feed = d.get('feed') or {}
        all_stream = r['rpcStream']['all']
        row = {'receipt': name, 'arm': arm, 'present': True, 'sha256': hashlib.sha256(raw).hexdigest(),
               'originalOutcomesVerified': verified, 'exceptionClass': r['exceptionClass'],
               'driverFailure': d.get('failure'), 'activeMs': active, 'perPairTimeline': timeline,
               'offers': d.get('offers', []), 'within6000ms': sum(isinstance(x, (int, float)) and 0 <= x <= 6000 for x in active),
               'within10000ms': sum(isinstance(x, (int, float)) and 0 <= x <= 10000 for x in active),
               'completeOriginalRPCs': sum(bool(x['ok']) for x in d.get('rpcRows', [])),
               'methodCounts': dict(methods), 'paidAdmissions': dict(admission),
               'actualOfferedRateDebits': dict(rate), 'allPaidAndRouteCountsExact': paid_exact and rate_exact and routes_exact,
               'allFiveExactRecipientACKs': exact_five, 'exactSenderProofsReopened': durable,
               'restoredDATA': t['restored'], 'exactDATABytesSaved': t['exactSavedDataBytes'],
               'offeredRPC': offered, 'allRPC': all_stream, 'feed': feed,
               'allRpcPlusFeedBytes': all_stream['encryptedTcpPayloadBytes'] + feed.get('encryptedTcpBytes', 0),
               'earlyReceiptEvidence': early, 'receiptSemanticsEvidenceVerified': wait_evidence}
        rows.append(row)
    if sources:
        assert len(set(sources)) == 1, 'primary arms changed driver/wrapper/codec/WS sources'
    medians = ({arm: statistics.median(values) for arm, values in all_active.items()}
               if complete and all(len(all_active[a]) == 4 for a in ('A', 'B')) else None)
    reduction = medians['A'] - medians['B'] if medians else None
    return {'qualified': False, 'kind': 'prespecified-compact-ordinary-ABBA-summary',
            'prespecSha256': hashlib.sha256((directory / 'prespec.json').read_bytes()).hexdigest(),
            'order': ['A', 'B', 'B', 'A'], 'plannedOffers': 8, 'presentRuns': len(sources),
            'allEightOriginalOutcomesVerified': complete and len(sources) == 4,
            'medianActiveMs': medians, 'medianReductionMs': reduction, 'usefulEffectThresholdMs': 1000,
            'usefulEffectEstablished': bool(medians and reduction >= 1000),
            'strictPairedWireComplete': len(sources) == 4 and all(x.get('allRPC', {}).get('strictNaturalCloseFailures', 1) == 0 for x in rows),
            'rows': rows, 'limits': ['All scheduled outcomes retained; no success-only median pass or jitter retry.',
                                     'Sample medians are not a population p95 proof.',
                                     'Original strict-close failures and every other DEC026/privacy/capacity gate remain independent.']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory')
    print(json.dumps(compose(parser.parse_args().directory), indent=2))

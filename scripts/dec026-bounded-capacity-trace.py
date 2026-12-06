"""Reconstruct retained DEC-026 cutoff waits and local allocation/timer evidence offline."""
import argparse
import collections
import json
from pathlib import Path
import re


def read(path):
    return json.loads(path.read_bytes())


def local_paid(events):
    # Count the application request once, not its padded transport frames.
    return [
        (event['observedAtMicros'], event['operationKind'])
        for event in events
        if event['frameKind'] == 'inner' and event['phase'] == 'application-request'
        and event['operationKind'] in ('search', 'publish', 'content', 'mailbox')
        and event['direction'] == 'local_only' and event['costs']['admissionCapabilityBytes'] > 0
    ]


def cutoff_waits(checkpoint, streams):
    end = checkpoint['capturedAtMicros']
    history = [*checkpoint['phaseHistory'], {'substage': checkpoint['substage'], 'elapsedMs': checkpoint['phaseElapsedMs']}]
    waits = []
    for phase in reversed(history):
        start = end - phase['elapsedMs'] * 1000
        if re.fullmatch(r'waiting-for-offered-completion-quiet|setup-capacity|attempt-[1-4]-capacity', phase['substage']):
            waits.append({
                'substage': phase['substage'], 'elapsedMs': phase['elapsedMs'],
                'paidFramesByDesktopOrdinal': [
                    None if events is None else dict(sorted(collections.Counter(
                        kind for at, kind in events if start <= at < end
                    ).items())) for events in streams
                ],
            })
        end = start
    return list(reversed(waits))


def count(value):
    if type(value) is not int or value < 0:
        raise ValueError('invalid diagnostic counter')
    return value


def cleanup(row):
    wallet = row.get('walletAtCleanupEntry')
    if wallet is not None:
        allocator = wallet['allocator']
        actions = {'mailbox-fetch', 'mailbox-deposit', 'mailbox-acknowledge', 'search', 'publication-write'}
        if set(allocator['empty']) - actions:
            raise ValueError('unrecognized wallet action')
        wallet = {
            **({key: count(wallet[key]) for key in ('available', 'reserved', 'total')}
               if not wallet.get('balanceUnavailable') else {'balanceUnavailable': True}),
            'allocator': {**{key: count(allocator[key]) for key in ('presentations', 'unconfigured', 'otherErrors')},
                          'empty': {key: count(n) for key, n in allocator['empty'].items()}}
        }
    timers = row.get('maintenance')
    if timers is not None:
        kinds = {'sender-ack', 'inbox', 'content-send', 'offline-request', 'publication', 'other'}
        if set(timers['pendingAtFire']) - kinds:
            raise ValueError('unrecognized retry class')
        timers = {
            'fires': count(timers['fires']), 'withoutRetries': count(timers['withoutRetries']),
            'pendingAtFire': {key: count(n) for key, n in timers['pendingAtFire'].items()},
        }
    return {'timerEvidence': timers, 'walletAtCleanupEntry': wallet}


def analyze(root):
    checkpoints = list((root / 'artifacts').glob('*interruption-nominal-run-1.json'))
    completed = [path for variant in ('bundled-six', 'publication-vector-six', 'single-grant-recovery-six', 'revised-budget-six', 'revised-budget-guarded-six')
                 if (path := root / 'artifacts' / f'client-held-session-preflight-{variant}-nominal-run-1.json').is_file()]
    edges = read(root / 'edges.json')
    result = read(root / 'result.json')
    revision = result['prerequisites']['candidate']
    if not re.fullmatch(r'[0-9a-f]{40}', revision) or revision != edges['candidate']['head']:
        raise ValueError('input source mismatch')
    desktop_rows = edges['locals']
    streams = []
    after_http = []
    for row in desktop_rows:
        evidence = row.get('semanticEvidence')
        if evidence is None or row['evidenceFailed']:
            streams.append(None)
            after_http.append(None)
            continue
        events = evidence['events']
        stream = local_paid(events)
        streams.append(stream)
        responses = [event['observedAtMicros'] for event in events
                     if event['phase'] == 'desktop-local-api' and event['direction'] == 'local_response']
        last = max(responses) if responses else None
        after_http.append(None if last is None else dict(sorted(collections.Counter(
            kind for at, kind in stream if at > last).items())))
    analysis = {'candidate': revision, 'qualificationEligible': False,
                'desktopCleanup': [cleanup(row) for row in desktop_rows],
                'paidAfterLastLocalHttpResponse': after_http}
    if len(checkpoints) == 1 and not completed:
        check = read(checkpoints[0])
        if check['qualificationEligible'] is not False or check['capturedBeforeAbort'] is not True:
            raise ValueError('missing pre-abort boundary')
        analysis.update(boundary='retained pre-abort checkpoint', waits=cutoff_waits(check, streams))
    elif len(completed) == 1 and not checkpoints:
        report = read(completed[0])
        if (report['candidate']['head'] != revision or report['authorization_id'] != 'DEC-026'
                or report['qualification'] != 'development-smoke-not-qualification'
                or report['configuration']['requestedLogicalOperations'] != 6):
            raise ValueError('completed report source or scope mismatch')
        analysis.update(boundary='complete bounded evaluator artifact')
    else:
        raise ValueError('expected one bounded nominal completion or interruption')
    return analysis


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('private_run', type=Path)
    print(json.dumps(analyze(parser.parse_args().private_run), indent=2))

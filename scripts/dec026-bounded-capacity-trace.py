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
    if len(checkpoints) != 1:
        raise ValueError('one bounded nominal interruption checkpoint required')
    check = read(checkpoints[0])
    edges = read(root / 'edges.json')
    result = read(root / 'result.json')
    revision = result['prerequisites']['candidate']
    if (not re.fullmatch(r'[0-9a-f]{40}', revision) or revision != edges['candidate']['head']
            or check['qualificationEligible'] is not False or check['capturedBeforeAbort'] is not True):
        raise ValueError('input source or pre-abort boundary mismatch')
    desktop_rows = edges['locals']
    streams = [local_paid(row['semanticEvidence']['events'])
               if row.get('semanticEvidence') is not None and not row['evidenceFailed'] else None
               for row in desktop_rows]
    return {
        'candidate': revision, 'qualificationEligible': False, 'boundary': 'retained pre-abort checkpoint',
        'waits': cutoff_waits(check, streams), 'desktopCleanup': [cleanup(row) for row in desktop_rows],
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('private_run', type=Path)
    print(json.dumps(analyze(parser.parse_args().private_run), indent=2))

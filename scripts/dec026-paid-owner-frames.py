#!/usr/bin/env python3
"""Offline fixed-field reduction; never export run equality values or identifiers."""
import argparse
import collections
import hashlib
import json
from pathlib import Path


def reduce_paid_owner(edges_path, artifact_path, ordinal=1):
    paths = [Path(edges_path), Path(artifact_path)]
    if any(p.stat().st_size > 64 * 1024 * 1024 for p in paths):
        raise ValueError('bounded input limit')
    edges, artifact = [json.loads(p.read_bytes()) for p in paths]
    locals_ = edges['locals']
    desktops = artifact['processTree']['desktops']
    if len(locals_) != 4 or len(desktops) != 4 or ordinal not in (1, 3):
        raise ValueError('requires frozen two-pair fixture owner ordinal')
    if [v['pid'] for v in locals_] != [v['pid'] for v in desktops]:
        raise ValueError('ambiguous desktop projection')
    evidence = locals_[ordinal]['semanticEvidence']
    events = evidence['events']
    if len(events) > 20_000:
        raise ValueError('bounded event limit')
    rows = [e for e in events if e.get('frameKind') == 'inner'
            and e.get('observerRole') == 'desktop-client'
            and e.get('phase') == 'application-request'
            and e.get('costs', {}).get('admissionCapabilityBytes', 0) > 0]
    rows.sort(key=lambda e: e['observedAtMicros'])
    if not rows or any(not r.get('exchangeDigest') or not r.get('frameDigest') for r in rows):
        raise ValueError('missing paid occurrence evidence')
    allowed = {'publish', 'search', 'mailbox', 'content', 'other'}
    def kind(r):
        return r['operationKind'] if r['operationKind'] in allowed else 'other'
    first = rows[0]['observedAtMicros']
    return {
        'schemaVersion': 1, 'qualificationEligible': False, 'historicalWalletStateRetained': False,
        'fixtureDesktopOrdinal': ordinal, 'roleFromFrozenFixtureOrdering': 'owner',
        'privateInputSha256': {label: hashlib.sha256(path.read_bytes()).hexdigest()
                               for label, path in zip(('edges', 'artifact'), paths)},
        'observedPaidApplicationFrames': len(rows),
        'uniqueRunLocalExchangeValues': len({r['exchangeDigest'] for r in rows}),
        'uniqueRunLocalFrameValues': len({r['frameDigest'] for r in rows}),
        'operationKinds': dict(sorted(collections.Counter(kind(r) for r in rows).items())),
        'observerErrors': len(evidence['observerErrors']), 'observerOverflow': evidence['observerOverflow'],
        'group26Through41': [{'ordinal': i, 'operationKind': kind(r),
                              'secondsAfterFirstPaidFrame': round((r['observedAtMicros'] - first) / 1e6, 6),
                              'admissionCapabilityBytes': r['costs']['admissionCapabilityBytes']}
                             for i, r in enumerate(rows[25:41], 26)],
        'limits': ['Paid frames are not independently verified accepted spends or retained wallet balances.',
                   'Mailbox subtype and initiating local API are not inferred from temporal overlap.',
                   'Original strict semantic and capture-ownership verdicts remain unchanged.'],
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('edges'); parser.add_argument('artifact'); parser.add_argument('output')
    parser.add_argument('--ordinal', type=int, default=1)
    args = parser.parse_args()
    result = reduce_paid_owner(args.edges, args.artifact, args.ordinal)
    Path(args.output).write_text(json.dumps(result, indent=2) + '\n')

"""Export only relative window starts for the two previously recorded native comparators."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RECEIPTS = ROOT / 'docs/handover/2026-12-06/dec026-revised-budget'


DEADLINE = 10_000
LIMIT = 60


def ten_second_capacity(events):
    # The state is sampled immediately after recorded events at integer t.
    # A reset at the deadline cannot help an earlier completion.
    start = max(rows[0][0] for rows in events)
    stop = min(rows[-1][0] for rows in events) - DEADLINE + 1
    assert start < stop
    boundaries = {start, stop}
    for rows in events:
        for timestamp, expires, _ in rows:
            boundaries.update(t for t in (timestamp, expires, expires - DEADLINE + 1) if start < t < stop)
    boundaries = sorted(boundaries)
    positions = [0] * len(events)
    states = [(0, 0)] * len(events)
    histogram = Counter()
    for t, following in zip(boundaries, boundaries[1:]):
        capacity = 0
        for e, rows in enumerate(events):
            pos = positions[e]
            expires, used = states[e]
            while pos < len(rows) and rows[pos][0] <= t:
                _, observed_expiry, debit = rows[pos]
                used = (used if expires == observed_expiry else 0) + debit
                expires = observed_expiry
                pos += 1
            positions[e] = pos
            states[e] = (expires, used)
            assert 0 <= used <= LIMIT
            units = LIMIT if expires <= t else LIMIT - used + LIMIT * (expires < t + DEADLINE)
            capacity += units // 3
        histogram[capacity] += following - t
    assert sum(histogram.values()) == stop - start
    return {'eligibleStartMilliseconds': stop - start, 'maximumColdRPCs': max(histogram),
            'millisecondsByMaximumColdRPCs': dict(sorted(histogram.items()))}


def export(run_dir, mode):
    path, = (run_dir / 'artifacts').glob('*revised-budget*six-nominal-run-1.json')
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    assert digest == json.loads((RECEIPTS / mode / 'result.json').read_bytes())['privateInputHashes']['artifact']
    run = json.loads(raw)
    edges = [e for e in run['network']['relayEdges'] if 5 <= e['relayIndex'] <= 7]
    assert [e['relayIndex'] for e in edges] == [5, 6, 7]
    starts = []
    charges = []
    for edge in edges:
        events = [r for r in edge['rateLimits'] if r['did'] == 'transport:127.0.0.1']
        windows = sorted({r['windowExpiresAt'] - 60_001 for r in events})
        assert windows and all(b - a >= 60_001 for a, b in zip(windows, windows[1:]))
        starts.append(windows)
        records = [(r['timestamp'], r['windowExpiresAt'], r['count']
                    if r['accepted'] and r['action'] == 'discovery' else 0) for r in events]
        assert all(t >= expiry - 60_001 for t, expiry, _ in records)
        assert all(t <= u and a <= b for (t, a, _), (u, b, _) in zip(records, records[1:]))
        charges.append(records)
    origin = min(x[0] for x in starts)
    assert len({len(s) for s in starts}) == 1
    # Compare corresponding numbered windows only. The first is initial capacity.
    spreads = [max(group) - min(group) for group in list(zip(*starts))[1:]]
    return {'historicalRun': mode, 'artifactSha256': digest,
            'windowStartsSinceFirstEntryMs': [[t - origin for t in s] for s in starts],
            'subsequentWindowStartSpreadsMs': spreads,
            'maximumSubsequentSpreadMs': max(spreads), 'capacityFromObservedPrefix': ten_second_capacity(charges)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('baseline', type=Path)
    parser.add_argument('guarded', type=Path)
    args = parser.parse_args()
    print(json.dumps([export(args.baseline, 'baseline'), export(args.guarded, 'guarded')], indent=2))

"""Cross-check new admission geometry against every original compact ordinary ABBA arm."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ABBA = ROOT / 'docs/handover/2026-12-06/dec026-paid-rsc1/early'


def peak(intervals):
    assert intervals and all(start <= stop for start, stop in intervals)
    return max(sum(start <= t <= stop for start, stop in intervals) for t, _ in intervals)


def observe(path):
    raw = path.read_bytes()
    receipt = json.loads(raw)
    assert receipt['originalServiceVerified'] and receipt['mode'] == 'rsc1'
    driver = receipt['driver']
    assert len(driver['rpcRows']) == 32
    assert all(r['front'] % 3 == r['entry'] for r in driver['rpcRows'])
    entries = []
    for entry in range(3):
        calls = [(r['startedMs'], r['finishedMs']) for r in driver['rpcRows'] if r['entry'] == entry]
        lanes = {'clientEntry': [], 'entryDestination': []}
        for proxy in driver['rpcStreams']:
            role = proxy['role']
            if (role if role < 3 else (role - 3) % 3) != entry:
                continue
            edge = 'clientEntry' if role < 3 else 'entryDestination'
            lanes[edge].extend((r['acceptedAtMonotonicMs'], r['closedAtMonotonicMs'])
                               for r in proxy['records'] if r['phase'] == 'offered-and-recovery')
        entries.append({'entry': entry, 'sdkCallsPeak': peak(calls),
                        **{side + 'OpenSocketsPeak': peak(intervals) for side, intervals in lanes.items()}})
    return {'receipt': path.name, 'sha256': hashlib.sha256(raw).hexdigest(), 'receiptWait': receipt['receiptWait'],
            'entries': entries}


if __name__ == '__main__':
    arms = [observe(ABBA / name) for name in ('01-A.json', '02-B.json', '03-B.json', '04-A.json')]
    print(json.dumps({'qualified': False, 'arms': arms, 'limits': [
        'Inclusive intervals avoid manufacturing capacity from millisecond timestamp ties. Each edge includes ordinary discovery and DATA sockets; the stock records do not label them per exchange.',
        'An SDK call spans scheduling, discovery and application work. Downstream sockets exclude queued reservations and neither metric measures the new scheduler. A new cap changes timing and admission.',
        'These are the two-pair ordinary samples only. Larger cohorts, dispatching unknown traffic, non-cooperative teardown and application failures are not bounded by this cross-check.',
    ]}, indent=2))

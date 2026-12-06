"""Validate the bounded control and scale measured role units, never qualification."""
import json
import sys

receipt = json.load(open(sys.argv[1]))
assert receipt['qualification'] is False
assert receipt['platform'] == 'linux'
assert [r['mode'] for r in receipt['results']] == ['tsx', 'compiled', 'compiled', 'tsx']
assert len(receipt['candidate']['baseCommit']) == 40
counts = {'entry': 3, 'destination': 5, 'owner': 8, 'requester': 8}
checkpoints = ['desktops-ready', 'requester-unlocked-configured', 'after-real-private-search', 'after-lock-reunlock', 'quiesced']
rows = []
for result in receipt['results']:
    assert result['samplingErrors'] == 0
    assert result['requesterTokenCount'] == 256 and result['ownerTokenCount'] == 64
    assert all(result['controls'].values())
    assert result['independentDesktops'] == result['independentRelays'] == 2
    for name in checkpoints:
        checkpoint = next(c for c in result['checkpoints'] if c['name'] == name)
        units = {u['role']: u for u in checkpoint['units']}
        assert set(units) == set(counts)
        assert checkpoint['totalBytes'] == checkpoint['parentBytes'] + sum(u['rootBytes'] + u['helperBytes'] for u in units.values())
        if result['mode'] == 'compiled':
            assert all(u['helperBytes'] == u['helpers'] == 0 for u in units.values())
        scaled = sum(counts[role] * (u['rootBytes'] + u['helperBytes']) for role, u in units.items())
        rows.append({'mode': result['mode'], 'arm': result['arm'], 'checkpoint': name,
                     'conditional24ProcessBytesExcludingController': scaled,
                     'excessOver2GiBExcludingController': scaled - 2**31,
                     'controlControllerBytesNotExtrapolated': checkpoint['parentBytes']})
print(json.dumps({'qualification': False, 'model': 'Independent linear role replication of each measured checkpoint; no actual 24-process run or guaranteed future bound',
                  'counts': counts, 'excluded': ['actual integrated evaluator parent', 'loaded resident publications and relay stores', 'full workload and transient overlap', 'real embedding model', 'unobserved between-sample peaks'],
                  'rows': rows}, indent=2))

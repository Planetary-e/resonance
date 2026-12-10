"""Validate paired actual import-graph configured launch evidence; conditional scaling is not qualification."""
import json
import sys
r = json.load(open(sys.argv[1]))
assert r['qualification'] is False and r['platform'] == 'linux'
assert len(r['results']) == 2
counts = {'entry': 3, 'destination': 5, 'owner': 8, 'requester': 8}
rows = []
for i, arm in enumerate(r['results']):
    assert arm['completed'] and all(arm['controls'].values())
    assert arm['mode'] == ['bundled-size64', 'bundled-graph64'][i] and arm['kdfBackend'] == 'native' and arm['initMode'] == 'concurrent'
    assert arm['ownerTokenCount'] == 64 and arm['requesterTokenCount'] == 256
    assert arm['samplingErrors'] == 0
    for p in arm['processes']:
        assert p['nativeStoreRequested']
        assert p['nativeKdfRequested'] and not p['oomObserved'] and not p['rootPidReuseObserved']
    for c in arm['checkpoints']:
        if c['name'] not in ['desktops-ready', 'both-unlocked-configured', 'after-real-private-search', 'after-lock-reunlock', 'quiesced']:
            continue
        units = {u['role']: u for u in c['units']}
        assert set(units) == set(counts)
        assert all(u['helperBytes'] == u['helpers'] == 0 for u in units.values())
        assert c['totalBytes'] == c['parentBytes'] + sum(u['rootBytes'] for u in units.values())
        scaled = sum(counts[role] * u['rootBytes'] for role, u in units.items())
        rows.append({'profile': 'graph-bundle' if i else 'workspace-bundle', 'phase': c['name'], 'roleRssBytes': {k: v['rootBytes'] for k, v in units.items()},
                     'conditional24ProcessBytesExcludingParent': scaled, 'remaining2GiBForActualParentAndOmissions': 2**31 - scaled,
                     'controlParentBytesNotExtrapolated': c['parentBytes']})
print(json.dumps({'qualification': False, 'model': 'Linear replication of observed checkpoints, not actual 24-process load or a hard bound',
                  'counts': counts, 'excluded': ['actual integrated parent', 'full workload and retained stores', 'real embedding model', 'transient overlap and missed peaks'], 'rows': rows}, indent=2))

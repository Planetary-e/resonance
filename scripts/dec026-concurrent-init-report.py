"""Validate numeric KDF/memory evidence without turning a reduced control into qualification."""
import json
import sys

receipt = json.load(open(sys.argv[1]))
assert receipt['qualification'] is False
rows = []
for arm in receipt['results']:
    assert arm['completed'] and all(arm['controls'].values()) and arm['samplingErrors'] == 0
    assert arm['kdfBackend'] == 'native'
    points = []
    for process in arm['processes']:
        assert not process['oomObserved'] and not process['rootPidReuseObserved']
        grouped = {}
        for event in process['kdfEvents']:
            assert event['kind'] in ['start', 'end'] and isinstance(event['atMicros'], int)
            grouped.setdefault(event['id'], []).append(event)
        assert len(grouped) == {'owner': 2, 'requester': 3, 'entry': 0, 'destination': 0}[process['role']]
        for events in grouped.values():
            assert len(events) == 2 and [event['kind'] for event in events] == ['start', 'end']
            assert events[1]['atMicros'] >= events[0]['atMicros']
            points.extend([(events[0]['atMicros'], 1), (events[1]['atMicros'], -1)])
    active = maximum = 0
    for _, delta in sorted(points):
        active += delta
        assert active >= 0
        maximum = max(maximum, active)
    assert active == 0
    if arm['initMode'] == 'queued':
        assert maximum == 1
    phases = []
    for checkpoint in arm['checkpoints']:
        for role in ['owner', 'requester']:
            if checkpoint['name'] not in [f'{role}-after-init', f'{role}-after-unlock', f'{role}-after-policy', 'both-unlocked-configured', 'after-real-private-search', 'after-lock-reunlock']:
                continue
            memory = next(value for value in checkpoint['reported'] if value['role'] == role)['memory']
            maps = next(value for value in checkpoint['memoryMaps'] if value['role'] == role)
            assert maps['complete']
            assert maps['fileMappingRssBytes'] + maps['anonymousMappingRssBytes'] + maps['specialMappingRssBytes'] == maps['rssBytes']
            phases.append({'role': role, 'phase': checkpoint['name'], 'processMemory': memory, 'mappingMemory': maps})
    rows.append({'arm': arm['arm'], 'initMode': arm['initMode'], 'actualKdfMaximumOverlap': maximum,
                 'concurrentArmDiscriminates': maximum >= 2 if arm['initMode'] == 'concurrent' else None,
                 'chargedTiming': arm['chargedTiming'], 'reducedObservedPeakIncludingController': arm['simultaneousObservedPeakBytes'],
                 'phases': phases})
print(json.dumps({'qualification': False, 'boundary': 'Two desktops and two relays, actual native KDF call intervals; RSS/PSS/anonymous/private categories overlap and must not be added', 'rows': rows}, indent=2))

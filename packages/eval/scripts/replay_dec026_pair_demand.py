"""Measure backend pair working sets in retained relay observations. No network I/O."""
import argparse
import hashlib
import json
from collections import Counter, defaultdict, deque
from pathlib import Path


def extract(path):
    source = path.read_bytes()
    candidate = json.loads(source)
    grouped = defaultdict(list)
    discoveries = []
    private_requests = []
    for observer in candidate['semantic']['observerDiagnostics']:
        for event in observer.get('events', []):
            if event['observerRole'] != 'relay-inbound' or event['frameKind'] != 'raw':
                continue
            relay = observer['relayIndex']
            direction = event['direction']
            when = event['observedAtMicros']
            if event['operationKind'] == 'discovery':
                if direction == 'client_to_relay':
                    discoveries.append([when, relay, event['phase']])
                continue
            if direction == 'client_to_relay':
                private_requests.append([when, relay])
            assert event['exchangeDigest'], 'Private frame lacks exchange key'
            grouped[event['exchangeDigest']].append((relay, event['phase'], direction, when))
    paired = []
    incomplete = []
    for records in grouped.values():
        entries = [r for r in records if r[1:3] == ('private-entry-request', 'client_to_relay')]
        forwards = [r for r in records if r[1:3] == ('destination-forward', 'client_to_relay')]
        if len(entries) != 1:
            raise ValueError('Missing or duplicate entry')
        entry, _, _, start = entries[0]
        if len(records) == 1:
            incomplete.append([start, entry])
            continue
        if len(records) != 4 or len(forwards) != 1:
            raise ValueError('Unrecognized partial or duplicate exchange')
        dest, _, _, dest_start = forwards[0]
        replies = [r for r in records if r[1:3] == ('application-response', 'relay_to_client')]
        if entry == dest or sorted(r[0] for r in replies) != sorted([entry, dest]):
            raise ValueError('Reply endpoints disagree')
        ends = {r[0]:r[3] for r in replies}
        if ends[entry] < start or ends[dest] < dest_start:
            raise ValueError('Regressing same-relay interval')
        paired.append([start, ends[entry], entry, dest])
    origin = min(row[0] for row in paired + incomplete + discoveries) // 1000 * 1000
    for row in paired:
        row[1] -= origin
    for row in paired + incomplete + discoveries + private_requests:
        row[0] -= origin
    return {'schema':2, 'sourceSha256':hashlib.sha256(source).hexdigest(),
            'pairColumns':['entryReceivedUs','entryRepliedUs','entrySlot','destinationSlot'],
            'unjoinedColumns':['entryReceivedUs','entrySlot'], 'privateRequests':sorted(private_requests),
            'privateRequestColumns':['relayReceivedUs','relaySlot'],
            'discoveryColumns':['relayReceivedUs','relaySlot','phase'],
            'pairs':sorted(paired), 'unjoined':sorted(incomplete), 'discovery':sorted(discoveries)}


def peak_by_relay(events):
    # Upper bound over all possible fixed-window starting phases at this relay.
    # The stock limiter resets only after strictly more than 60,000 integer ms.
    queues = defaultdict(deque)
    peaks = Counter()
    for when, relay in sorted(events):
        now = when // 1000
        q = queues[relay]
        while q and now - q[0] > 60000:
            q.popleft()
        q.append(now)
        peaks[relay] = max(peaks[relay], len(q))
    return dict(sorted(peaks.items()))


def replay(pairs, capacity, parallelism, idle_us, lifetime_us, queue=False):
    pools = defaultdict(dict)
    counts = Counter()
    opens = []
    dispatched = defaultdict(int)
    waits = []
    for arrived, completed, entry, dest in sorted(pairs):
        pool = pools[entry]
        start = max(arrived, dispatched[entry])
        while True:
            for key, session in list(pool.items()):
                session['ends'] = [t for t in session['ends'] if t > start]
                expired = start >= session['opened'] + lifetime_us or start >= session['last'] + idle_us
                if expired and not session['ends']:
                    del pool[key]
            if dest in pool:
                session = pool[dest]
                if start < session['opened'] + lifetime_us and len(session['ends']) < parallelism:
                    counts['reused'] += 1
                    break
                reason = 'refusedBusyOrDraining'
                available = max(session['ends']) if start >= session['opened'] + lifetime_us else min(session['ends'])
            else:
                idle = [(s['last'], key) for key, s in pool.items() if not s['ends']]
                if len(pool) < capacity or idle:
                    if len(pool) == capacity:
                        del pool[min(idle)[1]]
                    session = {'opened':start, 'last':start, 'ends':[]}
                    pool[dest] = session
                    opens.append((start, dest))
                    break
                reason = 'refusedAllPinned'
                available = min(max(s['ends']) for s in pool.values())
            if not queue:
                counts[reason] += 1
                session = None
                break
            assert available > start
            start = available
        if session is not None:
            dispatched[entry] = start
            end = start + completed - arrived
            waits.append(start - arrived)
            session['last'] = max(session['last'], end)
            session['ends'].append(end)
    assert len(opens) + sum(counts.values()) == len(pairs)
    return {'capacityPerEntry':capacity, 'maxInFlightPerPair':parallelism, 'idleSeconds':idle_us / 1e6,
            'maximumAgeSeconds':lifetime_us / 1e6, 'queue':queue, 'delayed':sum(w > 0 for w in waits),
            'p95QueueUs':sorted(waits)[(95*len(waits)+99)//100-1] if waits else None,
            'maximumQueueUs':max(waits, default=None), 'opened':len(opens), 'reused':counts['reused'],
            'refusedBusyOrDraining':counts['refusedBusyOrDraining'], 'refusedAllPinned':counts['refusedAllPinned'],
            'peakOpensPerDestinationIn60s':peak_by_relay(opens)}


def summarize(data):
    pairs = data['pairs']
    scenarios = [replay(pairs, cap, parallel, idle*1000000, age*1000000, queue)
                 for cap in (1, 2, 3, 4, 5) for parallel in (1, 2, 4)
                 for idle,age in ((1,10),(5,30),(10,60),(30,60)) for queue in (False,True)]
    return {'sourceSha256':data['sourceSha256'], 'joinedExchanges':len(pairs), 'entryOnly':len(data['unjoined']),
            'distinctBackendPairs':len({tuple(row[2:]) for row in pairs}),
            'observedDiscoveryRequests':len(data['discovery']),
            'observedPeakDiscoveryRequestsIn60s':peak_by_relay((row[0], row[1]) for row in data['discovery']),
            'observedPrivateRequestFrames':len(data['privateRequests']),
            'observedPeakPrivateRequestsIn60s':peak_by_relay(data['privateRequests']),
            'observedPeakPrivateAndDiscoveryRequestsIn60s':peak_by_relay(data['privateRequests'] + [row[:2] for row in data['discovery']]),
            'scenarios':scenarios}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--extract', type=Path, help='Original private evaluator JSON; outputs sanitized timing rows')
    source.add_argument('--replay', type=Path, help='Sanitized timing rows')
    args = parser.parse_args()
    result = extract(args.extract) if args.extract else summarize(json.loads(args.replay.read_bytes()))
    print(json.dumps(result, separators=(',',':'), sort_keys=True))

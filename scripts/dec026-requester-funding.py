"""Price fresh, healthy requester operations per identity using the frozen DEC-026 placement."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import runpy

ROOT = Path(__file__).resolve().parents[1]
PLACEMENT = 'scripts/dec026-resident-mailbox-forecast.py'
KIND = ('publish', 'search', 'mailbox')
REPLICAS = 5


def transition(kind, residents, include_sender_ack):
    if kind == 'publish':
        return 15, residents + 1
    if kind == 'search':
        return REPLICAS, residents
    if kind == 'mailbox':
        return REPLICAS * (1 + residents + int(include_sender_ack)), residents
    raise ValueError(f'Unknown operation kind {kind!r}')


def budget_frontier(kinds, funding, include_sender_ack):
    # A hypothetical failed offer pays nothing and creates no residency. This
    # deliberately favors success. Real failures can consume tokens and leave state.
    if funding < 15:
        return None
    states = {(1, 0): 15}
    for kind in kinds:
        following = {}
        for (residents, misses), paid in states.items():
            cost, next_residents = transition(kind, residents, include_sender_ack)
            for key, demand in [((next_residents, misses), paid + cost),
                                ((residents, misses + 1), paid)]:
                if demand <= funding:
                    following[key] = min(demand, following.get(key, funding + 1))
        states = following
    return min((misses for _, misses in states), default=None)


def profiles():
    placement = runpy.run_path(str(ROOT / PLACEMENT))
    rows = []
    for workers in [8, 2]:
        placement_rows = placement['allocated_profile'](workers)
        pairs = []
        for source in placement_rows['pairRows']:
            start = source['pairWithinWorker'] * 48
            positions = range(source['worker'], 1002, workers)[start:start + 48]
            kinds = [KIND[position % len(KIND)] for position in positions]
            counts = Counter(kinds)
            residents = 1
            base = 15
            for kind in kinds:
                demand, residents = transition(kind, residents, False)
                base += demand
            reads = source['requesterEmptyInboxFetches']
            setup_and_work = 15 + counts['publish'] * 15 + counts['search'] * 5 + counts['mailbox'] * 5
            assert base == setup_and_work + reads
            sender_ack = counts['mailbox'] * REPLICAS
            # At 1,002 offers both profiles initialize each pair for 48
            # operations, including the final short pair. No rolling refill.
            funding = 1024
            pair = {
                'worker': source['worker'], 'lifetime': source['pairWithinWorker'], 'offers': len(kinds),
                'issued': funding, 'setupPublishSearchDeposits': setup_and_work, 'residentReads': reads,
                'oneSenderAckPassPerMailbox': sender_ack, 'totalBeforeSenderAck': base,
                'totalIncludingSenderAck': base + sender_ack,
                'remainingIncludingSenderAck': funding - base - sender_ack,
                'bestCaseMissesBeforeSenderAck': budget_frontier(kinds, funding, False),
                'bestCaseMissesIncludingSenderAck': budget_frontier(kinds, funding, True),
            }
            pairs.append(pair)
        rows.append({
            'placement': placement_rows['allocation'], 'workers': workers, 'pairs': pairs,
            'affectedLifetimesBeforeSenderAck': sum(row['totalBeforeSenderAck'] > row['issued'] for row in pairs),
            # Same-operation transport still charges three discovery frames per entry per original cold RPC.
            # With no window reset, 3 entries x 60 units provide at most 180 for a single source.
            'freshRequesterStatusExceedingOneEmptyAggregateEntryWindow': sum(
                3 * REPLICAS * residents > 180 for pair in placement_rows['pairRows']
                for residents in pair['residentCountsAtStatus']),
            'freshRequesterStatusWithAckExceedingOneEmptyAggregateEntryWindow': sum(
                3 * REPLICAS * (residents + 1) > 180 for pair in placement_rows['pairRows']
                for residents in pair['residentCountsAtStatus']),
            'issued': sum(row['issued'] for row in pairs),
            'totalIncludingSenderAck': sum(row['totalIncludingSenderAck'] for row in pairs),
            'sumOfPerIdentityDeficitsBeforeSenderAck': sum(max(0, row['totalBeforeSenderAck'] - row['issued']) for row in pairs),
            'sumOfPerIdentityDeficitsIncludingSenderAck': sum(max(0, -row['remainingIncludingSenderAck']) for row in pairs),
            'optimisticZeroCostMissesBeforeSenderAck': sum(row['bestCaseMissesBeforeSenderAck'] for row in pairs),
            'optimisticZeroCostMissesIncludingSenderAck': sum(row['bestCaseMissesIncludingSenderAck'] for row in pairs),
        })
    return rows


if __name__ == '__main__':
    source = [PLACEMENT, 'scripts/dec026-requester-funding.py', 'packages/eval/src/client-held-integrated-fixtures.ts',
              'packages/eval/src/client-held-integrated-resources.ts', 'packages/node/src/client-held-runtime.ts',
              'packages/node/src/blind-admission-wallet.ts', 'packages/node/src/private-relay-client.ts',
              'packages/core/src/client-held-rpc-v1.ts', 'packages/app/src/server/api.ts', 'packages/relay/src/rate-limiter.ts',
              'docs/handover/2026-12-05/resident-mailbox-growth/control.json']
    print(json.dumps({
        'kind': 'conditional fresh five-front funding forecast', 'qualificationPass': False, 'profiles': profiles(),
        'assumptions': ['Warmups succeed. Completed publications stay live. Each good offer does the healthy work.',
                        'A mailbox status makes one fresh all-resident scan. Separate optional column adds one five-front sender ACK pass.',
                        'No target search, extra status, repair, content or other background spending. Failed offers optimistically cost zero.',
                        'A partial API success can spend less. This is a feasibility test for healthy work, not a bound on the evaluator good counter.'],
        'inputs': {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in source},
    }, indent=2))

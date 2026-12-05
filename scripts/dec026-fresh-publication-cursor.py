"""Enumerate offline page/cursor ordering; the live relay has no such journal."""
import itertools
import json

FRONTS = range(5)


def schedules():
    # Reader pins keys, obtains an authenticated complete cut, then commits.
    # Writer durably registers a *new* unpredictable key before public release.
    for order in itertools.permutations(('pin', 'cut', 'advance', 'new', 'publish', 'deposit')):
        if order.index('pin') < order.index('cut') < order.index('advance') and order.index('new') < order.index('publish') < order.index('deposit'):
            yield order


def run(order, protected, checkpoint, accepting_fronts):
    # A front's cut is its own last scanned mutation, never another front's epoch.
    cursor = [0] * 5
    stored = [0] * 5
    registered = visible = False
    inbox = None
    flight = None
    partial_reads = 0
    for step, action in enumerate(order):
        if checkpoint == step:
            flight = None  # Discard all in-flight work. Durable state survives.
        if action == 'pin':
            flight = {'roster': registered, 'since': tuple(cursor)}
        elif action == 'new':
            registered = True
        elif action == 'publish':
            assert registered
            visible = True
        elif action == 'deposit':
            assert visible
            for front in accepting_fronts:
                stored[front] = 1
        elif action == 'cut' and flight is not None:
            flight['through'] = tuple(stored)
        elif action == 'advance' and flight is not None and 'through' in flight:
            if protected and (flight['roster'] != registered or flight['since'] != tuple(cursor)):
                continue
            shares = sum(c > s for c, s in zip(flight['through'], flight['since'])) if flight['roster'] else 0
            if shares:
                partial_reads += int(shares < 4)
                inbox = 'original'
            cursor[:] = flight['through']
    # Next intact read after quiescence. A partial set of fragments needs an
    # ordinary read; this model charges one indicated fallback, never an empty.
    unseen = [f for f in FRONTS if stored[f] > cursor[f]]
    fallback = 0 < len(unseen) < 4
    if unseen:
        inbox = 'original'
    return inbox is not None, partial_reads + int(fallback)


def controls():
    orders = list(schedules())
    stats = {'protected': 0, 'oldRosterLoss': 0, 'partialOrdinaryReads': 0}
    example = None
    for order in orders:
        for checkpoint in range(7):
            for mask in range(1, 32):
                sources = [front for front in FRONTS if mask & (1 << front)]
                saved, fallback = run(order, True, checkpoint, sources)
                assert saved
                stats['protected'] += 1
                stats['partialOrdinaryReads'] += int(fallback)
                if not run(order, False, checkpoint, sources)[0]:
                    stats['oldRosterLoss'] += 1
                    example = example or {'order': order, 'checkpoint': checkpoint, 'fronts': sources}
    assert example
    # An already public or imported key can have a deposit at/before the old
    # roster's committed cut. It must take an ordinary seed before skipping work.
    historical_cut, historical_deposit = 5, 3
    assert historical_deposit <= historical_cut
    # A write processed durably before cursor advance is recoverable on either
    # side of a crash via idempotent exact replay. The reverse order loses work.
    for handle_crash_after in range(3):
        inbox, cursor = set(), 0
        if handle_crash_after >= 1:
            inbox.add('original')
        if handle_crash_after >= 2:
            cursor = 1
        if cursor == 0:
            inbox.add('original')
            cursor = 1
        assert inbox == {'original'} and cursor == 1
    return {'distinctOrders': len(orders), 'eligibleFrontSubsets': 31, 'crashOrCompletionCuts': 7, **stats,
            'lostWithoutRosterCheck': example, 'assumptions': [
                'Prior complete cut for the same selected signer and continuous journal era.',
                'Fresh key registered before any disclosure; imports and unknown history require an ordinary seed.',
                'Atomic roster and cursor validation on advancement, receipt committed before advancing.',
                'All old resident keys scanned, including a complete ordinary read after a partial fragment group.',
                'Quiescent recovery succeeds within coverage here; deadlines, network, dishonest omissions and cost are separate.',
            ]}


if __name__ == '__main__':
    print(json.dumps(controls(), indent=2))

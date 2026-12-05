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
    # A cursor denotes one named front, one journal era, and one pinned roster.
    def advance(current, pinned, through):
        if current == pinned and through >= current[2]:
            return (*current[:2], through, current[3])
        return current

    initial = ('front-A', 'era-1', 5, 'roster-A')
    newer_reader = advance(initial, initial, 9)
    # A slower overlapping reader still holds cut 5. Replaying its older page
    # after cut 9 must neither regress the cursor nor replace its durable state.
    assert advance(newer_reader, initial, 7) == newer_reader
    assert advance(initial, initial, 4) == initial
    for changed in [('front-B', 'era-1', 5, 'roster-A'), ('front-A', 'era-2', 5, 'roster-A'),
                    ('front-A', 'era-1', 5, 'roster-B')]:
        assert advance(changed, initial, 8) == changed

    def needs_seed(origin, previous, registered_before_release):
        return origin != 'fresh' or previous is None or not registered_before_release

    # A historical deposit already behind the previous roster's cut is invisible
    # on an incremental read. The full baseline must still recover it.
    history = [(3, 'imported')]
    incremental = [key for position, key in history if position > initial[2]]
    assert incremental == [] and [key for _, key in history] == ['imported']
    assert needs_seed('imported', initial, True)
    assert needs_seed('restored', initial, True)
    assert needs_seed('fresh', None, True)
    # Disclosure before durable registration allows a remote deposit followed by
    # a crash. A recovered key cannot be promoted to freshly generated.
    assert needs_seed('fresh', initial, False)
    assert not needs_seed('fresh', initial, True)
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

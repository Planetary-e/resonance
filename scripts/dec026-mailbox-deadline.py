"""Price independent first-route choices against the mailbox operation's original deadline."""
import hashlib
import json
import runpy
from collections import Counter
from functools import lru_cache
from math import fsum
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEMAND = 'scripts/dec026-entry-window-demand.py'
PLACEMENT = 'scripts/dec026-resident-mailbox-forecast.py'
draws = runpy.run_path(str(ROOT / DEMAND))['draws']
allocated_profile = runpy.run_path(str(ROOT / PLACEMENT))['allocated_profile']


@lru_cache(maxsize=None)
def overflow(rpcs, capacity):
    """Exact counts of original draw vectors and excess RPCs (including multiplicity)."""
    vectors = draws(rpcs, cold_units=1)
    total = 3 ** rpcs
    assert sum(vectors.values()) == total
    affected = excess = 0
    for loads, weight in vectors.items():
        moves = sum(max(0, load - capacity) for load in loads)
        if moves:
            affected += weight
            excess += weight * moves
    return affected, excess, total


def tail_after_five(probabilities):
    # Distribution of 0..5 over-capacity offers. Everything above 5 stays above 5.
    mass = [1.0] + [0.0] * 5
    for p in probabilities:
        mass = [v * (1 - p) + (mass[i-1] * p if i else 0) for i, v in enumerate(mass)]
    return min(1.0, max(0.0, 1 - fsum(mass)))


def required_resets(rpcs):
    # Three entries begin with at most 180 discovery units in total. Each
    # distinct entry can grant at most 60 more inside the same 10 seconds.
    return max(0, (3 * rpcs - 180 + 59) // 60)


def evaluate(counts, fixed_rpcs, capacity):
    probabilities, moves = [], []
    for residents, offers in sorted(counts.items()):
        affected, excess, total = overflow(5 * residents + fixed_rpcs, capacity)
        probabilities.extend([affected / total] * offers)
        moves.append(offers * excess / total)
    return {
        'expectedOffersExceedingFirstRouteCapacity': round(fsum(probabilities), 9),
        'probabilityMoreThanFiveFirstRouteOverflows': round(tail_after_five(probabilities), 9),
        'expectedExcessWholeRPCsAtSaturatedEntries': round(fsum(moves), 9),
    }


def main():
    profiles = []
    for workers in (8, 2):
        allocation = allocated_profile(workers)
        counts = Counter(n for row in allocation['pairRows'] for n in row['residentCountsAtStatus'])
        assert sum(counts.values()) == 334
        scenarios = []
        # 5 deposits, 5 owner receives, 1 recipient ACK, 5 sender ACK reads.
        for searches in (0, 5):
            fixed = 16 + searches
            scenarios.append({'targetSearchRPCsPerMailbox': searches,
                              'offersNeedingAtLeastThisManyEntryResets': {
                                  str(k): sum(n for residents, n in counts.items()
                                              if required_resets(5 * residents + fixed) >= k)
                                  for k in (1, 2, 3)},
                              'oneEmptyWindowPerEntry': evaluate(counts, fixed, 20),
                              'twoEmptyWindowsPerEntry': evaluate(counts, fixed, 40)})
        profiles.append({'placement': allocation['allocation'], 'residentHistogram': dict(sorted(counts.items())),
                         'scenarios': scenarios})
    paths = [DEMAND, PLACEMENT, 'scripts/dec026-mailbox-deadline.py', 'packages/node/src/private-relay-client.ts',
             'packages/relay/src/rate-limiter.ts', 'packages/eval/src/client-held-integrated-resources.ts',
             'docs/evals/dec026-static-metadata/control.json', 'scripts/dec026-mailbox-window-control.ts',
             'docs/handover/2026-12-06/dec026-mailbox-deadline/limiter.json']
    return {'qualified': False, 'deadlineMs': 10000, 'threeEntries': True, 'entryUnitsPerColdRPC': 3,
            'limitPerWindow': 60, 'minimumWindowStartSpacingMs': 60001, 'profiles': profiles,
            'boundary': 'Independent uniform first choices, fixed healthy placement and fresh all-cold RPCs. '
                        'First-choice capacity pressure only. Rerouting, retries, carry-in work, background, '
                        'socket latency and actual good operations are unmeasured.',
            'inputs': {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in paths}}


if __name__ == '__main__':
    print(json.dumps(main(), indent=2))

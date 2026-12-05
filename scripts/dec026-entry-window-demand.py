"""Exact scoped relay discovery demand under three independent uniform entry choices."""
from collections import Counter
from functools import lru_cache
from itertools import product
from math import comb
import json


@lru_cache(maxsize=None)
def draws(n, cold_units=3):
    """Integer multiplicities for n independent draws costing cold_units each."""
    return {(a * cold_units, b * cold_units, (n - a - b) * cold_units): comb(n, a) * comb(n-a, b)
            for a in range(n + 1) for b in range(n - a + 1)}


def combine(a, b):
    result = Counter()
    for x, count in a.items():
        for y, ways in b.items():
            result[tuple(v + w for v, w in zip(x, y))] += count * ways
    return result


def publication():
    # One publication-scoped client per destination. A validated reply promotes that
    # specific entry's public contact. Every application RPC still pays the entry gate.
    single = Counter()
    for choices in product(range(3), repeat=3):
        single[tuple(choices.count(i) + 2 * int(i in choices) for i in range(3))] += 1
    distribution = {(0, 0, 0): 1}
    for _ in range(5):
        distribution = combine(distribution, single)
    assert sum(distribution.values()) == 3 ** 15
    assert max(max(k) for k in distribution) == 25
    return distribution


def excess(distribution, remaining):
    return sum(count for charges, count in distribution.items()
               if any(charge > spare for charge, spare in zip(charges, remaining)))


def scenario(distribution):
    weights = sum(distribution.values())
    def ppm(remaining):
        return round(1_000_000 * excess(distribution, remaining) / weights, 3)
    ceiling = max(max(row) for row in distribution)
    quantile = next(cap for cap in range(ceiling + 1) if 200 * excess(distribution, [cap]*3) <= weights)
    return {'distinctChargeVectors': len(distribution), 'equalEntryHeadroomForAtMostHalfPercentAnyRefusal': quantile,
            'maximumSingleEntryUnits': ceiling,
            'anyRefusalPerMillion': {key: ppm(values) for key, values in {
                'fresh60_60_60': [60]*3, 'partiallyUsed45_45_45': [45]*3, 'oneBusy30_60_60': [30,60,60]
            }.items()}}


def main():
    pub = publication()
    # Independent enumerations distinguish charging a cached contact again, or failing
    # to charge the application itself. For one replica there are 3^3 entry sequences.
    exhaustive = Counter(tuple(path.count(i) * 3 for i in range(3)) for path in product(range(3), repeat=5))
    assert exhaustive == draws(5)
    assert excess(draws(20), [60]*3) == 0
    assert 0 < 200 * excess(draws(35), [60]*3) < 3**35
    assert 200 * excess(draws(40), [60]*3) > 3**40
    assert excess(draws(35), [30,60,60]) > excess(draws(35), [60]*3)
    cases = {'unlockFiveTwoContactUnits': draws(5,2), 'searchFiveCold': draws(5),
             'publicationFifteenCold': draws(15), 'publicationHealthyScoped': pub,
             'twoSearches': draws(10), 'twoScopedPublications': combine(pub,pub),
             'scopedPublicationAndSearch': combine(pub,draws(5))}
    for n in (25,30,35):
        cases[f'mailbox{n}Cold'] = draws(n)
        cases[f'mailbox{n}AndSearchCold'] = draws(n+5)
        cases[f'twoMailboxes{n}Cold'] = draws(2*n)
    print(json.dumps({'entryLimit':60,'entries':3,'windowMs':60000,
        'scope':'one shared source, same current window at each relay, healthy successful route costs, no reset, retries, or other activity',
        'metric':'probability that demand exceeds at least one entry budget; operation outcome and denominator remain unmeasured',
        'scenarios':{name:scenario(dist) for name,dist in cases.items()}},indent=2))


if __name__ == '__main__':
    main()

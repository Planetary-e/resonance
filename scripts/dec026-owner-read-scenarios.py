#!/usr/bin/env python3
"""Offline source bounds, not a workload forecast or a proposed live validator."""
import argparse
import json
from math import ceil, comb
from pathlib import Path

ALLOWANCE = 64
WARMUP = 15
FRONTS = 5
MEASURED_OPERATIONS = 1002
MAILBOX_OFFERS = 334


def cost(mailboxes, probes, *, other_paid=0, full_refreshes=0, extra_probes=0):
    if min(mailboxes, probes, other_paid, full_refreshes, extra_probes) < 0 or probes > FRONTS:
        raise ValueError('invalid bounded source scenario')
    spent = WARMUP + mailboxes * probes + other_paid + full_refreshes * FRONTS + extra_probes
    margin = ALLOWANCE - spent
    return {'mailboxes': mailboxes, 'probesPerMailbox': probes, 'otherPaid': other_paid,
            'extraFullRefreshes': full_refreshes, 'extraProbes': extra_probes,
            'ownerTokensRequired': spent, 'margin': margin, 'funded': margin >= 0,
            'additionalFourProbeMissesAllowed': max(0, margin // 4) if margin >= 0 else None,
            'additionalFiveProbeRefreshesAllowed': max(0, margin // 5) if margin >= 0 else None}


def first_positive_distribution(stored):
    # Random front order, distinct fronts, truthful available stores. No timing model.
    if stored not in range(1, FRONTS + 1): raise ValueError('invalid stored front count')
    ways = comb(FRONTS, stored)
    probabilities = {probes: comb(FRONTS - probes, stored - 1) / ways
                     for probes in range(1, FRONTS - stored + 2)}
    return {'storedFronts': stored, 'maxProbes': FRONTS - stored + 1,
            'expectedProbes': sum(k * v for k, v in probabilities.items()),
            'probabilityByProbeCount': probabilities}


def report():
    remaining = ALLOWANCE - WARMUP
    scenarios = [cost(m, p, other_paid=other) for m in (14, 16) for p in (1, 3, 5) for other in (0, 12)]
    profiles = []
    for name, pair_upper in [('nominal-adaptive-two-workers', 22), ('burst-eight-workers', 24)]:
        healthy = remaining // FRONTS
        partial = ceil(remaining / FRONTS)
        profiles.append({'profile': name, 'pairCountUpperBound': pair_upper,
                         'someOwnerMailboxMinimum': ceil(MAILBOX_OFFERS / pair_upper),
                         'healthyFullSweepsPerOwnerMaximum': healthy,
                         'positiveSweepsIncludingLastPartialPerOwnerMaximum': partial,
                         'allFiveReachablePositiveOutcomesUpperBound': partial * pair_upper,
                         'allFiveReachableMailboxFailuresLowerBound': max(0, MAILBOX_OFFERS - partial * pair_upper),
                         'minimumPairsForNineFullyFundedMailboxes': ceil(MAILBOX_OFFERS / healthy),
                         'extraWarmupRpcLowerBoundIfPairCountIncreased': (ceil(MAILBOX_OFFERS / healthy) - pair_upper) * 30})
    return {'schemaVersion': 1, 'offlineOnly': True, 'qualificationEligible': False,
            'originalAllowancePerOwner': ALLOWANCE, 'oneOwnerWarmupPaidRpc': WARMUP,
            'healthyFrontsPerFreshSweep': FRONTS, 'offlineAckPaidTokens': 0,
            'measuredOperations': MEASURED_OPERATIONS, 'mailboxOffers': MAILBOX_OFFERS,
            'profiles': profiles, 'scenarios': scenarios,
            'firstPositiveTruthfulStoreControls': [first_positive_distribution(n) for n in (1, 3, 5)],
            'negativeControls': {
                'sixteenAllEmptyOrInvalidSweeps': cost(16, 5),
                'sixteenHealthyPositiveFirstPlusEightMisses': cost(16, 1, extra_probes=32),
                'sixteenHealthyPositiveFirstPlusNineMisses': cost(16, 1, extra_probes=36),
                'sixteenPositiveFirstWithTwelveOtherPaidPlusFiveMisses': cost(16, 1, other_paid=12, extra_probes=20),
                'sixteenPositiveFirstWithTwelveOtherPaidPlusSixMisses': cost(16, 1, other_paid=12, extra_probes=24)},
            'scope': ['Healthy full-sweep bounds assume every selected front reaches fresh capability preparation.',
                      'Early pre-capability route failure can lower token consumption while coverage remains partial.',
                      'Positive-first is an unimplemented contract; one valid delivery does not prove absence at other fronts.',
                      'All costs retain original signed parsing, admission and durable receipt before ACK.',
                      'No timings, observer equivalence, physical bytes or qualification pass are inferred.']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('output'); args = parser.parse_args()
    Path(args.output).write_text(json.dumps(report(), indent=2) + '\n')

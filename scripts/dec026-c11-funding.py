"""Offline conditional C11 funding frontier. No authorization or protocol implementation."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def minimum_successes(savings, required):
    if required <= 0:
        return 0
    total = 0
    for count, value in enumerate(sorted(savings, reverse=True), 1):
        total += value
        if total >= required:
            return count
    return None

def frontier(residents, ack=True):
    base = 415 + (80 if ack else 0)
    ordinary = 5 * sum(residents)
    attempted = 5 * len(residents)
    deficit = base + ordinary + attempted - 1024
    return {
        'residents': residents, 'fixedPaidSubset': base, 'ordinaryInboxUnits': ordinary,
        'allAttemptedPageUnits': attempted, 'allFallbackDemand': base + ordinary + attempted,
        'allEligiblePageDemand': base + attempted, 'fallbackAllowanceUnits': 1024-base-attempted,
        'minimumEligibleWholeFiveFrontRounds': minimum_successes([5*n for n in residents], deficit),
        'minimumEligibleIndividualFrontPages': minimum_successes([n for n in residents for _ in range(5)], deficit),
        'idealKnownBeforeAttemptMinimumWholeRounds': minimum_successes([5*(n-1) for n in residents], base+ordinary-1024),
    }

def main():
    path = 'docs/handover/2026-12-05/dec026-native-six-73f433a/coded-deposit-page-reviewed.json'
    coded = json.loads((ROOT/path).read_text())
    size = next(row for row in coded['sizes'] if row['capacity']==11)
    result = {
        'kind':'conditional C11 page funding frontier; no current authorized page operation',
        'qualificationPass':False, 'walletUnits':1024, 'revised997GoodByteBudget':997*1572864,
        'withSenderAck':[frontier(list(range(1,17))),frontier(list(range(2,18)))],
        'withoutSenderAck':[frontier(list(range(1,17)),False),frontier(list(range(2,18)),False)],
        'C11FrozenRepresentation':size,
        'pageDataFor16Statuses':16*size['compactFiveRelayBothHopData'],
        'assumptions':[
            'One independently paid page at each destination is hypothetical issuer-authorized scope, not an existing mailbox-fetch entitlement.',
            '415 units cover setup, 16 publications, 16 searches, and 16 five-front deposits; optional 80 adds one sender ACK pass per mailbox.',
            'All 16 statuses attempt five pages; an ineligible page additionally pays its ordinary independent mailbox reads.',
            'Individual-page frontier assumes complete honest per-front coverage; it is not sufficient for four-source reconstruction of every record.',
            'Whole-round minima favor late/high-residency successes. Arbitrary success percentages cannot guarantee feasibility.',
            'No target lookups, retries, content, background, seeding or journal catchup charged. Remaining units are not measured headroom.',
            'Frozen compact C11 bytes are an older representation control, not the new joint codec or physical measurement; do not add them to a subtotal retaining the removed scans.',
        ],
        'sourceHashes':{p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in [path,'scripts/dec026-coded-deposit-page.ts','packages/core/src/client-held-rpc-v1.ts','packages/relay/src/server.ts']},
    }
    assert [r['minimumEligibleWholeFiveFrontRounds'] for r in result['withSenderAck']]==[4,5]
    assert [r['minimumEligibleIndividualFrontPages'] for r in result['withSenderAck']]==[16,21]
    assert [r['idealKnownBeforeAttemptMinimumWholeRounds'] for r in result['withSenderAck']]==[3,4]
    assert [r['minimumEligibleWholeFiveFrontRounds'] for r in result['withoutSenderAck']]==[2,3]
    assert all(r['allEligiblePageDemand']==575 for r in result['withSenderAck'])
    # Distinguish favorable placement from guaranteed success at arbitrary statuses.
    assert sum(sorted([5*n for n in range(1,17)],reverse=True)[:3]) < 231
    assert sum(sorted([5*n for n in range(2,18)],reverse=True)[:4]) < 311
    print(json.dumps(result,indent=2))

if __name__=='__main__':main()

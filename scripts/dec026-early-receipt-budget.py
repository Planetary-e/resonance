"""Reprice the two-slot workload using the two preregistered healthy early-read arms."""
import hashlib
import json
from pathlib import Path
from runpy import run_path
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs/handover/2026-12-06'
REFERENCE = DOCS / 'dec026-feed-budget/signed-result.json'
PRIOR = DOCS / 'dec026-shared-feed-preflight/result.json'
PRICES = DOCS / 'dec026-notification-budget/result.json'
SERVICE = ROOT / 'scripts/dec026-feed-budget.py'


def read(path):
    return json.loads(path.read_bytes())


def offered_edge_durations(driver):
    sides = {'clientEntry': [], 'entryDestination': []}
    for proxy in driver['rpcStreams']:
        side = 'clientEntry' if proxy['role'] < 3 else 'entryDestination'
        sides[side].extend(row['connectionDurationMs'] for row in proxy['records']
                           if row['phase'] == 'offered-and-recovery')
    return sides


def compose():
    abba = DOCS / 'dec026-paid-rsc1/early'
    baseline_paths = [abba / '01-A.json', abba / '04-A.json']
    paths = [abba / '02-B.json', abba / '03-B.json']
    reference = read(REFERENCE)
    prior = read(PRIOR)
    case = next(row for row in reference['cases'] if row['workers'] == 8
                and row['slotsPerDestination'] == 2 and row['senderAckFetchesPerMailbox'] == 1)
    previous = next(row for row in prior['byteSensitivity']['cases']
                    if row['width'] == 2 and row['senderReadsPerOffer'] == 1)
    inputs = [REFERENCE, PRIOR, PRICES, SERVICE, *baseline_paths, *paths]
    summary = {
        'qualified': False,
        'inputs': {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs},
        'budgetBytes': reference['budgetBytes'],
        'goodOperations': reference['goodDenominator'],
    }
    baselines = [read(path) for path in baseline_paths]
    assert all(arm['receiptWait'] == 'late' for arm in baselines)
    early_edges = []
    per_offer = []
    for path in paths:
        arm = read(path)
        assert arm['mode'] == 'rsc1' and arm['pairs'] == 2 and arm['timing'] == 'ordinary'
        assert arm['receiptWait'] == 'early'
        if not arm['originalServiceVerified']:
            return {**summary, 'healthyProjectionAvailable': False, 'reason': 'Incomplete preregistered arm'}
        driver = arm['driver']
        assert not driver['failure'] and len(driver['rpcRows']) == 32
        assert all(row['ok'] for row in driver['rpcRows'])
        assert len(driver['reopened']) == 2 and all(row['exactSenderAck'] for row in driver['reopened'])
        early_edges.append(offered_edge_durations(driver))
        per_offer.append(arm['rpcStream']['offered']['encryptedTcpPayloadBytes'] / 2)

    if all(arm['originalServiceVerified'] for arm in baselines):
        stages = {}
        for label, receipts in [('late', baselines), ('early', [read(path) for path in paths])]:
            samples = []
            for receipt in receipts:
                driver = receipt['driver']
                for offer in driver['offers']:
                    commit = next(row for row in driver['postCommitCounts'] if row['pair'] == offer['pair'])
                    last_reply = commit['lastRecipientAckRpcReplyMs'] - offer['admittedMs']
                    samples.append((last_reply, commit['activeMs'] - last_reply))
            stages[label] = {'medianLastOfFiveAckRepliesFromAdmissionMs': median(row[0] for row in samples),
                             'medianRemainingTimeAfterLastReplyMs': median(row[1] for row in samples)}
        summary['stageMedians'] = stages
        baseline_edges = [offered_edge_durations(arm['driver']) for arm in baselines]
        summary['edgeConnectionDurations'] = {}
        for side in ('clientEntry', 'entryDestination'):
            late = [t for run in baseline_edges for t in run[side]]
            early = [t for run in early_edges for t in run[side]]
            summary['edgeConnectionDurations'][side] = {
                'lateCount': len(late), 'earlyCount': len(early),
                'lateMaxMs': max(late), 'earlyMaxMs': max(early),
                'earlyAboveLateMaximum': sum(duration > max(late) for duration in early),
            }
    mailbox_offers = case['rpcCounts']['offline-ack-fetch']
    sample_price = max(per_offer)
    reference_price = prior['completeChainSensitivity']['referenceBytes']
    healthy_remaining = previous['referenceRemainingBytes'] - mailbox_offers * (sample_price - reference_price)
    five_reads = next(row for row in reference['cases'] if row['workers'] == 8
                      and row['slotsPerDestination'] == 2 and row['senderAckFetchesPerMailbox'] == 5)
    twice_funded = []
    for one, five in zip(case['inventory'], five_reads['inventory'], strict=True):
        assert one['offers'] == five['offers'] and one['owner'] == five['owner']
        mailbox_count, remainder = divmod(five['requester'] - one['requester'], 4)
        assert not remainder and mailbox_count >= 0
        twice_funded.append(one['requester'] + mailbox_count)
    reads = case['totalRPCs']
    service_ms = run_path(str(SERVICE))['service_ms']
    base_seconds = (service_ms(reads) + 999) // 1000
    extra_seconds = (service_ms(reads + mailbox_offers) + 999) // 1000 - base_seconds
    fallback_rpc = read(PRICES)['referenceRpcPrices']['offline-ack-fetch']
    extra_dwell = extra_seconds * case['bytesPerFeedTick']
    token_bodies = 472 * mailbox_offers
    fallback_allowance = (healthy_remaining - extra_dwell - token_bodies) / mailbox_offers
    mature_gap = next(row for row in case['recoveryCases'] if not row['replacementCoupons'])
    return {**summary, 'healthyProjectionAvailable': True,
            'observedMeanRpcBytesPerMailbox': per_offer, 'meanUsedForPricing': sample_price,
            'assumedMailboxOffers': mailbox_offers, 'favorableServiceFloorSeconds': base_seconds,
            'remainingHealthyBytes': healthy_remaining,
            'peakHealthyRequesterAuthorizations': max(row['requester'] for row in case['inventory']),
            'peakHealthyOwnerAuthorizations': max(row['owner'] for row in case['inventory']),
            'remainingAfterModeledMatureGap': mature_gap['remainingAtThatFloor'] - mailbox_offers * (sample_price - reference_price),
            'oneAdditionalReadOnEveryMailbox': {
                'peakRequesterAuthorizations': max(twice_funded),
                'peakOwnerAuthorizations': max(row['owner'] for row in case['inventory']),
                'additionalServiceSeconds': extra_seconds, 'additionalFeedBytes': extra_dwell,
                'additionalTokenBodyBytes': token_bodies, 'referencePricePerExtraRead': fallback_rpc,
                'remainingAtReferencePrice': healthy_remaining - extra_dwell - token_bodies - mailbox_offers * fallback_rpc,
                'breakEvenNetExtraRpcBytesPerMailbox': fallback_allowance,
            },
            'limits': [
                'These are projections at the original favorable service floor. Absolute dwell, remote feature opt-in, physical overhead, idle resources and unpriced work are not measured here.',
                'The fallback sensitivity adds a complete reference-price read to each otherwise healthy chain plus incremental feed dwell and one token body. Actual failed first attempts can have a different size and duration.',
            ]}


if __name__ == '__main__':
    print(json.dumps(compose(), indent=2))

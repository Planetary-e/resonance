"""Offline observer/call-geometry model; no transport, protocol or cryptography."""
from dataclasses import dataclass
from itertools import product


@dataclass(frozen=True)
class Observation:
    ordinal: int
    entry: int
    destination: int
    origin: int  # Hidden origin assignment, not a wire field.


def connection_labels(events, mode):
    """Normalize connection identities by first appearance for observer comparison."""
    labels, result = {}, []
    for event in events:
        if mode == 'independent':
            key = (event.ordinal,)
        elif mode == 'entry-global':
            key = (event.entry, event.destination)
        elif mode == 'origin-partitioned':
            key = (event.entry, event.destination, event.origin)
        else:
            raise ValueError('Unknown model')
        if key not in labels:
            labels[key] = len(labels)
        result.append(labels[key])
    return tuple(result)


def origin_noninterference(mode, n=4):
    """Hold public entry/destination/order fixed; vary ONLY private origin partition."""
    views = {connection_labels([Observation(i, 0, 0, origin) for i, origin in enumerate(origins)], mode)
             for origins in product(range(2), repeat=n)}
    return len(views) == 1, len(views)


def missing_fresh_query_witness(publications, replicas, queried):
    """An honest singleton delivery at an unqueried pair defeats complete fresh empty.

    This is the existing independent-store contract, not a proof of honest relay
    storage or an assertion that a quorum is required. No hints/write barriers or
    cross-publication response protocol are assumed.
    """
    required = {(p, r) for p in range(publications) for r in range(replicas)}
    queried = set(queried)
    if not queried <= required:
        raise ValueError('Unexpected publication/front')
    missing = required - queried
    return min(missing) if missing else None


def requester_paid_subset(empty_fetches):
    # One live requester +16 foreground publications,16 searches,16 deposits.
    # Does not yet count outgoing ACK fetches, content, retry or other maintenance.
    return 15 + 16 * 15 + 16 * 5 + 16 * 5 + empty_fetches


def forecast(data_bytes, rpc_count, cold_bundles, metadata_data, budget):
    """Give ALL downstream/non-first-hop overhead free, retaining fresh body bytes."""
    fixed = data_bytes + cold_bundles * metadata_data
    remaining = budget - fixed
    return {'privateDataBytes': data_bytes, 'freshMetadataDataBytes': cold_bundles * metadata_data,
            'fixedBodyBytes': fixed, 'budgetBytes': budget,
            'remainingForEveryOtherCost': remaining,
            'maximumAffordableFirstHopResidualPerRPC': remaining / rpc_count,
            'condition': 'One fresh first-hop connection per RPC; all downstream overhead and every other cost zero.'}


def reset_affected_ordinals(events, mode, failed_ordinal):
    labels = connection_labels(events, mode)
    selected = next(i for i, event in enumerate(events) if event.ordinal == failed_ordinal)
    return tuple(event.ordinal for i, event in enumerate(events) if labels[i] == labels[selected])


def frozen_burst_lifetimes():
    """The retained1002-offer/8-worker/48-offer-pair schedule, without efficacy loss."""
    rows = []
    for worker in range(8):
        sequence = list(range(worker, 1002, 8))
        for start in range(0, len(sequence), 48):
            part = sequence[start:start+48]
            resident, fetches = 1, 0
            for ordinal in part:
                if ordinal % 3 == 0:
                    resident += 1
                elif ordinal % 3 == 2:
                    fetches += resident * 5
            rows.append({'offers': len(part), 'emptyRequesterFetches': fetches})
    return rows

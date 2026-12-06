"""Bound the service time in the existing shared-source fixture. No campaign or live traffic."""
import hashlib
import json
import runpy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FORECAST = 'docs/handover/2026-12-06/dec026-joint-preflight/forecast.json'
ROSTER = 'docs/handover/2026-12-06/dec026-public-roster-control/result-tls-stream.json'
STATIC = 'docs/evals/dec026-static-metadata/control.json'
REPEAT = 'docs/handover/2026-12-06/dec026-roster-service-time/extended-repeat.json'
STRICT = 'docs/handover/2026-12-06/dec026-fixed-prefix-measured/forecast-strict-three.json'
MIN_WINDOW_START_SPACING_MS = 60_001
LIMIT = 60


def ceil_div(n, d):
    return (n + d - 1) // d


def service_ms(rpcs, units_per_rpc, relays):
    # Favorable phases: allow one partially elapsed window on entry AND one
    # final window even if the last accepted charge is placed at its beginning.
    windows = ceil_div(rpcs * units_per_rpc, LIMIT * relays)
    return max(0, windows - 2) * MIN_WINDOW_START_SPACING_MS


def periodic_completions(span_ms, period_ms):
    if period_ms <= 0:
        raise ValueError('Positive refresh period required')
    # Ignore both endpoints. Even with optimal phase, covering a span of more
    # than k periods needs k fresh completions strictly inside it.
    return max(0, ceil_div(span_ms, period_ms) - 1)


def burst_spans(target_lookup):
    residents = [1] * 8
    interior = [0] * 3
    boundary = [0] * 3
    for sequence in range(1002):
        batch, worker = divmod(sequence, 8)
        lifetime, within_lifetime = divmod(batch, 48)
        if within_lifetime == 0:
            residents[worker] = 1
        kind = sequence % 3
        if kind == 0:
            rpcs = 15
            residents[worker] += 1
        elif kind == 1:
            rpcs = 5
        else:
            rpcs = 16 + 5 * residents[worker] + (5 if target_lookup else 0)
        # Exclude the whole startup/rollover batch: these desktops need not be
        # simultaneously alive until every worker has completed that batch.
        (interior if within_lifetime else boundary)[lifetime] += rpcs
    return interior, boundary


def main():
    forecast = json.loads((ROOT / FORECAST).read_bytes())
    roster = json.loads((ROOT / ROSTER).read_bytes())
    download_bytes = roster['tlsStream']['streamBytes']
    assert download_bytes == 14161 and roster['maximumLocalCandidateAgeMs'] == 30000
    static = json.loads((ROOT / STATIC).read_bytes())
    strict = json.loads((ROOT / STRICT).read_bytes())
    assert static['staticSchemaDictionary'] and static['publicSnapshotRows'] == 0
    joint_cost = runpy.run_path(str(ROOT / 'scripts/dec026-joint-preflight.py'))['joint_cost']
    static_delta, static_setup = joint_cost(static, metadata_ce=4800, metadata_ed=1344)
    repeat = json.loads((ROOT / REPEAT).read_bytes())
    assert repeat['extendedSchema'] and repeat['assertions'] >= 655
    standard_repeat = {**repeat, 'rows': [r for r in repeat['rows'] if r['success'] and not r['wideRoster']]}
    repeat_delta, repeat_setup = joint_cost(standard_repeat, metadata_ce=4800, metadata_ed=1344)
    static_delta = max(static_delta, repeat_delta)
    static_setup = max(static_setup, repeat_setup)
    reference = next(row for row in static['rows'] if row['success'] and row['mode'] == 'data-reference')
    prices = forecast['methodPrices']
    descriptor_extra = max(0, reference['data']['total'] - prices['publication-lookup']['data'])
    output = []
    for case in forecast['healthyPlacementProjections']:
        rpcs = case['rpcs']
        lower = service_ms(rpcs, 3, 3)
        destination_lower = service_ms(rpcs, 2, 5)
        burst = case['placement'] == 'burst8'
        desktop_spans = []
        if burst:
            interior, boundary = burst_spans(case['extraFiveFrontTargetSearchPerMailbox'])
            assert sum(interior) + sum(boundary) + 24 * 30 == rpcs
            desktop_spans = [service_ms(count, 3, 3) for count in interior]
        placement = runpy.run_path(str(ROOT / 'scripts/dec026-resident-mailbox-forecast.py'))['allocated_profile'](8 if burst else 2)
        pair_counts = []
        minimum_imported = 0
        for pair in placement['pairRows']:
            pub, mail = pair['publishes'], pair['mailboxes']
            searches = pair['operations'] - pub - mail
            paid = (30 + 15 * pub + 5 * searches + mail * (16 + 5 * int(case['extraFiveFrontTargetSearchPerMailbox']))
                    + pair['requesterEmptyInboxFetches'])
            pair_counts.append(paid)
            # One uncharged recipient ACK per mailbox. All remaining RPCs
            # require a distinct original admission in this healthy schedule.
            owner_admissions = 15 + 5 * mail
            requester_admissions = paid - mail - owner_admissions
            minimum_imported += max(128, owner_admissions) + max(256, requester_admissions)
        assert sum(pair_counts) == rpcs
        pair_spans = [service_ms(count, 3, 3) for count in pair_counts]
        subtotal = case['allColdSameOperationDictionary']['subtotal']
        counts = ({name: row['calls'] for name, row in strict['methodTemplates'].items()} if burst
                  else dict(strict['nominal22PairScenario']['counts']))
        if case['extraFiveFrontTargetSearchPerMailbox']:
            counts['offline-target'] = 5 * 334
        assert sum(counts.values()) == rpcs
        static_data = case['data'] + rpcs * descriptor_extra
        static_residual = sum(n * max(prices[k]['chargedResidual'], static_setup) for k, n in counts.items())
        static_total = static_data + static_residual + rpcs * static_delta
        # The managed wallet accepts exactly 472 base64url characters/token.
        # Its HTTP import is a separate socket from both measured relay edges.
        # Exclude JSON framing, unused later imports and all other local API work.
        import_body_floor = 472 * minimum_imported

        def downloads(period_ms):
            # The two desktops of each pair are initialized before their warmups
            # and stop together. Their per-pair lower bound applies even when
            # the nominal workers roll asynchronously. Burst barriers give a
            # second bound on the same desktop charges: take the max, never sum.
            individual = 2 * sum(periodic_completions(span, period_ms) for span in pair_spans)
            concurrent = 16 * sum(periodic_completions(span, period_ms) for span in desktop_spans)
            return 8 * periodic_completions(lower, period_ms) + max(individual, concurrent)

        samples = []
        for seconds in (30, 60, 120, 300):
            count = downloads(seconds * 1000)
            samples.append({'periodSeconds': seconds, 'minimumDownloads': count,
                            'downloadBytesAtObservedPrice': count * download_bytes,
                            'subtotalAtMinimumCount': subtotal + count * download_bytes,
                            'remainingAtMinimumCount': forecast['budget'] - subtotal - count * download_bytes})
        affordable = next(p for p in range(1, 3601) if subtotal + downloads(p * 1000) * download_bytes <= forecast['budget'])
        output.append({'placement': case['placement'], 'allTargetSearchesMiss': case['extraFiveFrontTargetSearchPerMailbox'],
                       'healthyRPCs': rpcs, 'pairRPCs': pair_counts, 'entryUnits': 3 * rpcs, 'destinationUnits': 2 * rpcs,
                       'entryMinimumSpanMs': lower, 'destinationMinimumSpanMs': destination_lower,
                       'interiorBurstRPCs': interior if burst else [], 'interiorAllDesktopSpansMs': desktop_spans,
                       'smallestIntegerPeriodNotRuledOutByCountSeconds': affordable, 'cadence': samples,
                       'staticSchema': {'rosterDownloads': 0,
                                        'minimumImportedTokensForHealthyWork': minimum_imported,
                                        'localHTTPTokenCharacters': import_body_floor,
                                        'corePlusTokenCharactersMiBPerGood': (static_total + import_body_floor) / (997 * 2**20),
                                        'remainingAfterTokenCharacters': forecast['budget'] - static_total - import_body_floor,
                                        'data': static_data, 'transportResidual': static_residual,
                                        'discoveryStream': rpcs * static_delta, 'subtotal': static_total,
                                        'MiBPerGood': static_total / (997 * 2**20), 'remaining': forecast['budget'] - static_total}})
    paths = [FORECAST, ROSTER, STATIC, REPEAT, STRICT, 'scripts/dec026-joint-preflight.py', 'packages/eval/src/client-held-integrated-network.ts',
             'packages/eval/src/client-held-integrated-resources.ts', 'packages/relay/src/rate-limiter.ts',
             'packages/relay/src/server.ts', 'packages/node/src/blind-admission-wallet.ts',
             'packages/eval/src/client-held-integrated-fixtures.ts', 'scripts/dec026-resident-mailbox-forecast.py', 'scripts/dec026-roster-service-time.py']
    return {'qualified': False, 'cases': output, 'downloadTemplateBytes': download_bytes,
            'assumptions': ['All-cold original paid RPC workload, one source address per backend entry, unchanged three entry and two destination charges.',
                            'Uniform periodic full-roster refresh by each active process, regardless of demand; no bootstrap or extra fetch counted.',
                            'Wall clock advances normally. Counts exclude startup and final partial intervals where simultaneous residency is unproven.',
                            'Duration and download counts are conditional lower bounds. TCP byte prices are measured templates. This does not predict actual campaign duration.'],
            'inputs': {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in paths}}


if __name__ == '__main__':
    print(json.dumps(main(), indent=2))

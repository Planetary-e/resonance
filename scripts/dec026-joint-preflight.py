"""Reprice existing physical captures and healthy source placements from public receipts."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/handover/2026-12-06/dec026-joint-preflight'
STRICT = OUT.parent / 'dec026-fixed-prefix-measured/forecast-strict-three.json'
SHAPES = ROOT / 'docs/handover/2026-12-05/dec026-offline-envelope-representation/frozen-mailbox-inputs.json'
SPECTRUM = OUT / 'native-spectrum.json'
WIRE = OUT / 'nested-wire.json'
GOOD = 997
TARGET = 3 * 2**19
# Two retained runs used 22 more canonical signed-forward descriptor bytes
# than the isolated descriptor. The class-preserving forward codec subtracts
# 4703 from the old serialized length, carrying this variation through intact.
FORWARD_DESCRIPTOR_DELTA = 22
ROLES = ('entry-request', 'destination-request', 'destination-response', 'entry-response')


def load(path):
    return json.loads(path.read_bytes())


def tables(rows):
    by_shape = {}
    deltas = [{} for _ in ROLES]
    for row in rows:
        if row.get('signedApplication'):
            continue
        shape = row['request'], row['response']
        formats = by_shape.setdefault(shape, {})
        assert row['format'] not in formats
        assert sum(row['frames']) == row['data'] and row['data'] + row['residual'] == row['stream']
        formats[row['format']] = row
    for formats in by_shape.values():
        for i, (old, compact) in enumerate(zip(formats['original']['frames'], formats['compact']['frames'], strict=True)):
            delta = old - compact
            if i == 1:
                assert delta == 4703
                old += FORWARD_DESCRIPTOR_DELTA
            assert deltas[i].setdefault(old, delta) == delta
    return by_shape, deltas


def capture_projection(receipt, frequency, deltas):
    assert receipt['inputs']['edgesSha256'] == frequency['edgesSha256']
    savings, matched = 0, 0
    for role, prices in zip(ROLES, deltas):
        sizes = frequency['eligibleReceivedFrameLengths'][role]
        assert sum(sizes.values()) == receipt['eligibleCompleteReceivedFrameCounts'][role]
        for length, count in sizes.items():
            if int(length) in prices:
                savings += count * prices[int(length)]
                matched += count
    original = receipt['actualUnmodifiedPhysicalBytes']
    return {'candidate': receipt['candidate'], 'good': receipt['primaryGood'],
            'chargedOriginalBytes': original, 'matchedReceivedFrames': matched, 'conditionalSavings': savings,
            'conditionalTotal': original - savings, 'conditionalMiBPerGood': (original - savings) / receipt['primaryGood'] / 2**20}


def check_closed_stream(hop, stream_bytes):
    assert hop['connections'] == 1 and hop['errors'] == 0 and not hop['forcedCleanup']
    front, back = hop['frontend'], hop['backend']
    for side in (front, back):
        assert side['endObserved'] and side['closed'] and not side['closeHadError']
        assert side['readableResidue'] == side['writableResidue'] == 0
        assert side['apiRead'] == side['dataBytes'] > 0
    assert front['apiRead'] == back['apiWritten'] and back['apiRead'] == front['apiWritten']
    assert front['apiRead'] + back['apiRead'] == stream_bytes


def joint_cost(paid, metadata_ce=2048, metadata_ed=1024):
    assert paid['dataRepresentation'] == 'nested-canonical' and paid['successfulArmsNaturalCloseAttested']
    completed = [row for row in paid['rows'] if row['success']]
    assert len(completed) == 15
    for row in completed:
        assert row['connections'] == {'CE': 1, 'ED': 1} and row['applicationAccepted']
        for name in ('CE', 'ED'):
            check_closed_stream(row['closedHops'][name], row['stream'][name])
        assert row['stream']['CE'] + row['stream']['ED'] == row['stream']['total']
    marginal, residual = [], []
    for target in range(5):
        group = [r for r in completed if r['targetOrdinal'] == target]
        assert len(group) == 3 and len({r['entryOrdinal'] for r in group}) == 1
        ref, = (r for r in group if r['mode'] == 'data-reference')
        full, = (r for r in group if r['mode'] == 'same-operation-full')
        compact, = (r for r in group if r['mode'] == 'same-operation-dictionary')
        for row in [compact, full]:
            assert row['gateUnits'] == {'entry': 3, 'destination': 2, 'application': 1}
            assert row['data']['total'] - row['metadataData']['total'] == ref['data']['total']
        assert compact['metadataData'] == {'CE': metadata_ce, 'ED': metadata_ed, 'total': metadata_ce + metadata_ed}
        marginal.append(compact['stream']['total'] - ref['stream']['total'])
        residual.append(ref['stream']['total'] - ref['data']['total'])
    return max(marginal), max(residual)


def main():
    wire = load(WIRE)
    strict = load(STRICT)
    by_shape, deltas = tables(wire['wireRows'])
    shapes = load(SHAPES)['methods']
    prices = {}
    for method in set(strict['methodTemplates']) | {'offline-target'}:
        direct = [by_shape[row['request'], row['response']]['compact'] for row in shapes if row['label'] == method]
        # The older WSS setup is also an observed fixture. Keep the larger
        # residual per method as a conservative sensitivity across the fixtures.
        compare = strict['methodTemplates'].get(method, strict['methodTemplates']['search'])
        prices[method] = {'data': max(row['data'] for row in direct) + FORWARD_DESCRIPTOR_DELTA,
                          'observedNestedResidualMax': max(row['residual'] for row in direct),
                          'chargedResidual': max(compare['measuredStreamResidualMax'], max(row['residual'] for row in direct))}
    native = []
    for frequency in load(SPECTRUM):
        receipt, = (r for r in strict['boundedCaptures'] if r['candidate'] == frequency['candidate'])
        native.append(capture_projection(receipt, frequency, deltas))
    profiles = []
    for name, counts, cold in [
        ('burst8', {k: v['calls'] for k, v in strict['methodTemplates'].items()}, strict['coldRouteBundles']['publicationOnlyCacheBest']),
        ('nominal equal-speed scenario', strict['nominal22PairScenario']['counts'], strict['nominal22PairScenario']['publicationOnlyCacheBestColdBundles'])]:
        for extra in [False, True]:
            calls = dict(counts)
            if extra:
                calls['offline-target'] = 5 * 334
            rpcs = sum(calls.values())
            bundles = cold + (5 * 334 if extra else 0)
            data = sum(prices[k]['data'] * n for k, n in calls.items())
            sockets = sum(prices[k]['chargedResidual'] * n for k, n in calls.items())
            margin = GOOD * TARGET - data - sockets
            current = data + sockets + bundles * strict['coldRouteBundleMeasuredMin']
            profiles.append({'placement': name, 'extraFiveFrontTargetSearchPerMailbox': extra, 'rpcs': rpcs,
                             'minPublicationScopedColdBundles': bundles, 'data': data, 'sampledSetupAndResidual': sockets,
                             'remainingBeforeDiscovery': margin, 'maxMeanExtraBytesPerColdBundleWithNoOtherCosts': margin / bundles,
                             'currentColdDiscoveryTotal': current, 'currentColdDiscoveryMiBPerGood': current / GOOD / 2**20,
                             'marginWithCurrentDiscovery': GOOD * TARGET - current})
    combined_path = OUT / 'combined-wire.json'
    combined = load(combined_path)
    assert combined['dataRepresentation'] == 'nested-canonical' and not combined['qualified']
    delta, joint_setup = joint_cost(combined)
    roster_path = OUT.parent / 'dec026-public-roster-control/result-tls-stream.json'
    roster = load(roster_path)
    tls = roster['tlsStream']
    assert tls['connections'] == 1 and not tls['forcedCleanup'] and not tls['tlsSessionReused'] and tls['errors'] == 0
    check_closed_stream(tls, tls['streamBytes'])
    assert roster['maximumLocalCandidateAgeMs'] == 30000
    for row in profiles:
        counts = ({k: v['calls'] for k, v in strict['methodTemplates'].items()} if row['placement'] == 'burst8'
                  else dict(strict['nominal22PairScenario']['counts']))
        if row['extraFiveFrontTargetSearchPerMailbox']:
            counts['offline-target'] = 5 * 334
        # The joint lookup has its own freshly created signed-forward descriptor.
        # Charge any descriptor excess over the canonical control at every RPC.
        reference = next(r for r in combined['rows'] if r['mode'] == 'data-reference' and r['success'])
        extra_descriptor = max(0, reference['data']['total'] - prices['publication-lookup']['data'])
        data = row['data'] + row['rpcs'] * extra_descriptor
        setup = sum(max(prices[k]['chargedResidual'], joint_setup) * n for k, n in counts.items())
        subtotal = data + setup + row['rpcs'] * delta
        row['allColdSameOperationDictionary'] = {'paidMetadataExchanges': row['rpcs'],
            'dataBytes': data, 'sampledTransportResidual': setup, 'metadataStreamDeltaPerRPC': delta,
            'subtotal': subtotal, 'MiBPerGood': subtotal / GOOD / 2**20, 'remaining': GOOD * TARGET - subtotal}
        # Illustrative cadence: full, independent refreshes by every relay and
        # active desktop. Charge cold startup also for every new desktop pair.
        burst = row['placement'] == 'burst8'
        active = 24 if burst else 12
        startups = 8 + 2 * (24 if burst else 22)
        durations = []
        for seconds in (1800, 16200):
            downloads = startups + active * (seconds // 30)
            total = subtotal + downloads * tls['streamBytes']
            durations.append({'seconds': seconds, 'downloads': downloads, 'TLSBytes': downloads * tls['streamBytes'],
                              'subtotalIncludingRoster': total, 'remaining': GOOD * TARGET - total})
        row['allColdSameOperationDictionary']['fullRosterCadenceSensitivities'] = durations
    return {'kind': 'conditional revised-budget compact-envelope forecast', 'qualificationPass': False, 'budget': TARGET * GOOD,
            'actualWssArms': len(wire['wireRows']), 'methodPrices': dict(sorted(prices.items())),
            'physicalCaptureProjections': native, 'healthyPlacementProjections': profiles,
            'boundaries': ['No native captured payload was reencoded. Only matched completed received frame lengths are repriced, once per physical direction.',
                           'Fresh target search is conditional on a cache miss. The two rows bracket zero and one such search per mailbox.',
                           'New wire format requires both hops and compatible peers. Sampled stream residuals are templates. No combined trace, privacy pass, resource or campaign verdict.'],
            'inputs': {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in (WIRE, SPECTRUM, STRICT, SHAPES, combined_path, roster_path)}}


if __name__ == '__main__':
    print(json.dumps(main(), indent=2))

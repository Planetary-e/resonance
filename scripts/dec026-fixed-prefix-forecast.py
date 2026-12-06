"""Read-only arithmetic/retained-evidence projection. Never reconstructs captured payloads."""
import argparse, collections, hashlib, json
from pathlib import Path
from dec026_fixed_prefix_observations import metadata_connection_index, match_metadata_connection
if not __debug__:
    raise SystemExit('Optimized Python cannot run the forecast validation')
ROOT = Path(__file__).resolve().parents[1]
# Load only numeric inputs; no original packet payload is reconstructed.
a = argparse.ArgumentParser()
a.add_argument('--control', required=True)
a.add_argument('--capture', action='append', default=[])
options = a.parse_args()
control = json.loads(Path(options.control).read_bytes())
assert control['kind'] == 'isolated-two-hop-WSS-codec-only'
SAVING = 2722
frozen_path = ROOT / 'docs/handover/2026-12-05/dec026-offline-envelope-representation/frozen-mailbox-inputs.json'
mix_path = ROOT / 'docs/handover/2026-12-05/dec026-native-six-73f433a/mailbox-mix-cost.json'
frozen = json.loads(frozen_path.read_bytes())
mix = json.loads(mix_path.read_bytes())
burst = next((p for p in mix['profiles'] if p['pairs'] == 24))
counts = burst['counts']
assert sum(counts.values()) == 26974
rows = [z for z in control['rows'] if z['compact']]
measured = {z['label']: z for z in rows}
methods = {}
for label, n in counts.items():
    shapes = [m for m in frozen['methods'] if m['label'] == label]
    samples = [measured['frozen-size-' + str(m['request']) + '/' + str(m['response'])] for m in shapes]
    old = mix['cases'][label]['sizes']['fixedPrefix']['bothHopData']
    methods[label] = {
        'calls': n,
        'conservativeDataBytesPerRPC': max([old] + [z['dataBytes'] for z in samples]),
        'measuredStreamResidualMax': max((z['remainingStreamBytes'] for z in samples)),
        'measuredStreamResidualMin': min((z['remainingStreamBytes'] for z in samples)),
    }
full_data = sum((z['calls'] * z['conservativeDataBytesPerRPC'] for z in methods.values()))
full_residual = sum((z['calls'] * z['measuredStreamResidualMax'] for z in methods.values()))
stream_projection = full_data + full_residual
budgets = {
    'original997Good': 997 * 2 ** 20,
    'revised997Good': 997 * 3 * 2 ** 19,
}
captures = []
metadata_samples = collections.defaultdict(list)
# Retained receipt projection and independently observed metadata lifetimes.
for name in options.capture:
    root = Path(name)
    artifact_paths = list((root / 'artifacts').glob('*nominal-run-1.json'))
    assert len(artifact_paths) == 1
    x = json.loads(artifact_paths[0].read_bytes())
    e = json.loads((root / 'edges.json').read_bytes())
    assert x['evaluation']['semanticReconciliationPass'] is True
    assert len(e['edges']) == 8, 'Metadata roles require the frozen five-destination/three-entry topology'
    index = metadata_connection_index(e['edges'])
    eligible = collections.Counter()
    payload = 0
    join_failures = collections.Counter()
    stats = collections.defaultdict(list)

    for src in e['locals']:
        events = src['semanticEvidence']['events']
        seen = set()
        for z in events:
            if z['observerRole'] != 'desktop-client':
                continue
            if z['frameKind'] == 'raw' and z['phase'] in ['contact-discovery', 'indirect-discovery'] and (z['observerId'] not in seen):
                seen.add(z['observerId'])
                term = [t for t in events if t['observerId'] == z['observerId'] and t['frameKind'] == 'terminal']
                if len(term) == 1 and term[0]['outcome'] == 'accepted':
                    match = match_metadata_connection(index, z, 'entry')
                    key = 'client-' + z['phase']
                    if match:
                        stats[key].append(match[1]['authoritativeBytes'])
                    else:
                        join_failures[key] += 1
            if z['frameKind'] == 'raw' and z['phase'] == 'private-entry-request' and (z['direction'] == 'relay_to_client') and (z['costs']['base64ExpansionBytes'] >= 2730):
                eligible['entry-response'] += 1
                payload += z['frameBytes']
    for rr in e['relays']:
        events = rr['semanticEvidence']['events']
        seen = set()
        for z in events:
            if 5 <= rr['relayIndex'] < 8 and z['observerRole'] == 'relay-outbound' and z['frameKind'] == 'raw' and (z['phase'] == 'contact-discovery') and (z['observerId'] not in seen):
                seen.add(z['observerId'])
                raw = [t for t in events if t['observerId'] == z['observerId'] and t['frameKind'] == 'raw' and (t['phase'] == 'contact-discovery')]
                if len(raw) == 2 and len({t['direction'] for t in raw}) == 2:
                    match = match_metadata_connection(index, z, 'destination')
                    key = 'destination-contact-discovery'
                    if match:
                        stats[key].append(match[1]['authoritativeBytes'])
                    else:
                        join_failures[key] += 1
            if z['frameKind'] != 'raw' or z['costs']['base64ExpansionBytes'] < 2730:
                continue
            kind = None
            if rr['relayIndex'] >= 5 and z['observerRole'] == 'relay-inbound' and (z['phase'] == 'private-entry-request') and (z['direction'] == 'client_to_relay'):
                kind = 'entry-request'
            if rr['relayIndex'] < 5 and z['observerRole'] == 'relay-inbound' and (z['phase'] == 'destination-forward') and (z['direction'] == 'client_to_relay'):
                kind = 'destination-request'
            if rr['relayIndex'] >= 5 and z['observerRole'] == 'relay-outbound' and (z['phase'] == 'application-response') and (z['direction'] == 'relay_to_client'):
                kind = 'destination-response'
            if kind:
                eligible[kind] += 1
                payload += z['frameBytes']
    for key, values in stats.items():
        metadata_samples[key].extend(values)
    total = x['network']['totalPhysicalBytes']
    reduction = sum(eligible.values()) * SAVING
    captures.append({
        'candidate': x['candidate']['head'],
        'primaryGood': x['operations']['good'],
        'contentGood': x['content']['good'],
        'actualUnmodifiedPhysicalBytes': total,
        'eligibleCompleteReceivedFrameCounts': dict(eligible),
        'eligibleOriginalRawDataBytes': payload,
        'allOtherMeasuredBytesRetained': total - payload,
        'conditionalCompactedEligibleDataBytes': payload - reduction,
        'conditionalCompactionReduction': reduction,
        'conditionalTotalKeepingAllOtherMeasuredBytes': total - reduction,
        'actuallyReencodedCapturedFrames': 0,
        'budgetsAtActualPrimaryGood': {
            'original': x['operations']['good'] * 2 ** 20,
            'revised': x['operations']['good'] * 3 * 2 ** 19,
        },
        'metadataConnectionSamples': {k: {'count': len(v), 'min': min(v), 'max': max(v)} for k, v in stats.items()},
        'metadataTupleLifetimeJoinFailures': dict(join_failures),
        'inputs': {
            'artifactSha256': hashlib.sha256(artifact_paths[0].read_bytes()).hexdigest(),
            'edgesSha256': hashlib.sha256((root / 'edges.json').read_bytes()).hexdigest(),
        },
    })
metadata = {k: {
    'count': len(v),
    'min': min(v),
    'max': max(v),
} for k, v in metadata_samples.items()}
bundle_min = sum((z['min'] for z in metadata.values()))
bundle_max = sum((z['max'] for z in metadata.values()))
assert set(metadata) == {'client-contact-discovery', 'client-indirect-discovery', 'destination-contact-discovery'}
# Preserve publication-only contact scope; no wider cache or socket reuse.
publications = 334 + 2 * 24
publication_rpcs = 15 * publications
other_rpcs = sum(counts.values()) - publication_rpcs
cold_min = other_rpcs + 5 * publications
cold_max = other_rpcs + 15 * publications
# Optimistic affordability ceiling; all other omitted full costs are zero here only.
discovery_break_even = {}
for budget_name, budget in budgets.items():
    headroom = budget - stream_projection
    discovery_break_even[budget_name] = {
        'atMeasuredMinBundleCost': max(0, headroom // bundle_min),
        'atMeasuredMaxBundleCost': max(0, headroom // bundle_max),
        'headroomBeforeBundles': headroom,
    }

def placement_scenario(profile):
    scenario_counts = profile['counts']
    total_calls = sum(scenario_counts.values())
    data = sum(scenario_counts[label] * methods[label]['conservativeDataBytesPerRPC'] for label in scenario_counts)
    residual = sum(scenario_counts[label] * methods[label]['measuredStreamResidualMax'] for label in scenario_counts)
    data_sockets = data + residual
    fresh_publications = 334 + 2 * profile['pairs']
    non_publication_calls = total_calls - 15 * fresh_publications
    bundles = non_publication_calls + 5 * fresh_publications
    return {
        'scenarioOnly': True,
        'actualNominalOrderingUnmeasured': True,
        'allocation': profile['allocation'],
        'pairs': profile['pairs'],
        'counts': scenario_counts,
        'completedRPCs': total_calls,
        'dataBytes': data,
        'sampledDataSocketResidualsCharged': residual,
        'dataAndSampledSockets': data_sockets,
        'publicationOnlyCacheBestColdBundles': bundles,
        'withMinimumObservedMetadataTemplate': data_sockets + bundles * bundle_min,
        'marginsAfterMinimumObservedMetadataTemplate': {
            name: budget - data_sockets - bundles * bundle_min for name, budget in budgets.items()
        },
    }


# Keep measured transport, conditional projections and unknown costs separate.
result = {
    'kind': 'fixed-prefix-conditional-measured-template-forecast',
    'qualified': False,
    'targetChangeAppliedToProduct': False,
    'metadataJoinBoundary': 'both normalized endpoint addresses and ports, reversed proxy orientation, expected receiver/source role, unique closed overlapping lifetime',
    'dataSocketResidualBoundary': 'sampled encrypted stream after WebSocket close plus two event-loop turns; no proxy TCP drain attestation or closed upper bound; possible later bytes remain additive',
    'capturedPayloadsReencoded': 0,
    'measuredCodecAssertions': control['assertions'],
    'methodTemplates': methods,
    'completedRPCs': sum(counts.values()),
    'conservativeFullDataBytes': full_data,
    'allMeasuredFreshDataSocketResidualsCharged': full_residual,
    'fullDataAndFreshSocketProjection': stream_projection,
    'metadataTemplates': metadata,
    'coldRouteBundleMeasuredMin': bundle_min,
    'coldRouteBundleMeasuredMax': bundle_max,
    'coldRouteBundles': {
        'publicationOnlyCacheBest': cold_min,
        'healthyAllCold': cold_max,
    },
    'fullProjectionIncludingMetadataTemplateBest': stream_projection + cold_min * bundle_min,
    'fullProjectionIncludingMetadataTemplateWorst': stream_projection + cold_max * bundle_max,
    'budgets': budgets,
    'discoveryBreakEvenAssumingZeroOtherOverhead': discovery_break_even,
    'discoveryBreakEvenInterpretation': 'Only the measured compact DATA plus fresh DATA-socket costs are paid first. Every other full-workload byte is zero in this optimistic affordability ceiling; it is not permission to omit those costs.',
    'marginsAfterMeasuredDataSocketsOnly': {k: v - stream_projection for k, v in budgets.items()},
    'marginsAfterBestMeasuredMetadataTemplate': {k: v - stream_projection - cold_min * bundle_min for k, v in budgets.items()},
    'boundedCaptures': captures,
    'nominal22PairScenario': placement_scenario(next(profile for profile in mix['profiles'] if profile['pairs'] == 22)),
    'limits': [
        'WSS codec-only traffic is measured; full call counts and retained-capture compaction are projections, not captured compact wire.',
        'Actual captured ciphertext/JSON was unavailable; no payload reconstruction or per-frame cryptographic re-encoding is claimed.',
        'All old bounded overhead remains charged. Full templates charge sampled WSS residuals and current cold metadata; unsampled TLS shutdown bytes and additional full background, policy, content, local HTTP, failures and IP/TCP packet costs remain unpriced/additive.',
        'Metadata minima/maxima are observed current-fixture templates, not a universal bound or joint timing/privacy proof.',
        'No session/socket pooling, widened metadata cache, current authorization change, admission-credit transfer or production default.',
    ],
    'inputs': {
        'codecResultSha256': hashlib.sha256(Path(options.control).read_bytes()).hexdigest(),
        'frozenInputsSha256': hashlib.sha256(frozen_path.read_bytes()).hexdigest(),
        'mixSha256': hashlib.sha256(mix_path.read_bytes()).hexdigest(),
    },
}
print(json.dumps(result, indent=2))

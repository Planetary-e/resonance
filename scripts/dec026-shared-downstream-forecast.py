"""Offline conditional frontier. No runtime, sockets, crypto, protocol or payload export."""
import argparse
import hashlib
import json
from pathlib import Path
from dec026_shared_downstream_model import origin_noninterference, requester_paid_subset, forecast, frozen_burst_lifetimes
from dec026_shared_downstream_observations import observe

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--capture', action='append', required=True, type=Path)
args = parser.parse_args()
source = ROOT / 'docs/handover/2026-12-06/dec026-fixed-prefix-measured/forecast-strict-three.json'
pinned = json.loads(source.read_bytes())
count, cold = pinned['completedRPCs'], pinned['coldRouteBundles']['publicationOnlyCacheBest']
assert count == 26974 and cold == 23154
captures = []
for ordinal, root in enumerate(args.capture):
    raw = (root / 'edges.json').read_bytes()
    edges = json.loads(raw)
    native_raw = (root / 'result.json').read_bytes()
    native = json.loads(native_raw)
    artifacts = list((root / 'artifacts').glob('*nominal-run-1.json'))
    if len(artifacts) != 1:
        raise ValueError('Expected one completed retained artifact')
    artifact_raw = artifacts[0].read_bytes()
    artifact = json.loads(artifact_raw)
    if not (native['nativeReconciled'] is True and artifact['evaluation']['semanticReconciliationPass'] is True
            and native['prerequisites']['candidate'] == edges['candidate']['head'] == artifact['candidate']['head']):
        raise ValueError('Unreconciled or mismatched observation source')
    captures.append({'captureOrdinal': ordinal, 'source': edges['candidate']['head'],
                     'inputSha256': hashlib.sha256(raw).hexdigest(),
                     'nativeResultSha256': hashlib.sha256(native_raw).hexdigest(),
                     'artifactSha256': hashlib.sha256(artifact_raw).hexdigest(),
                     'nativeReconciled': True, 'semanticReconciliationPass': True, **observe(edges)})
classes = ('first-hop-contact-discovery', 'first-hop-indirect-discovery', 'downstream-contact-discovery')
minima = {key: min(row['categories'][key]['dataMin'] for row in captures) for key in classes}
metadata_data = sum(minima.values())
current_first_hop = min(row['categories']['first-hop-private-entry-request']['streamResidualMin'] for row in captures)
frontiers = {}
for name, budget in pinned['budgets'].items():
    f = forecast(pinned['conservativeFullDataBytes'], count, cold, metadata_data, budget)
    f['comparisonUsingObservedOriginalFirstHopResidualMin'] = {
        'residualPerRPC': current_first_hop,
        'projectedTotal': f['fixedBodyBytes'] + current_first_hop * count,
        'margin': budget - f['fixedBodyBytes'] - current_first_hop * count,
        'status': 'Sensitivity only: original JSON transport residual is not measured compact transport or a universal lower bound.'}
    frontiers[name] = f
original_mix_path = ROOT / 'docs/handover/2026-12-05/dec026-native-six-73f433a/mailbox-mix-cost.json'
original_mix = json.loads(original_mix_path.read_bytes())
original_burst = next(p for p in original_mix['profiles'] if p['pairs'] == 24)
original_data = next(c['countedDataBytes'] for c in original_burst['costs'] if c['format'] == 'existing')
original_fixed = original_data + cold * metadata_data
full_lives = [row for row in frozen_burst_lifetimes() if row['offers'] == 48]
result = {'kind': 'entry-global-sharing-conditional-frontier', 'qualificationEligible': False,
          'networkConnectionsOpened': 0, 'protocolOrRuntimeImplemented': False,
          'fullRPCs': count, 'minimumColdBundlesConditionalOnSourceScope': cold,
          'metadataDataClassMinima': minima, 'currentMetadataDataTemplateMin': metadata_data,
          'frontiers': frontiers,
          'originalJsonWithEveryConnectionCostFree': {'privateDataBytes': original_data,
              'freshMetadataDataBytes': cold * metadata_data, 'total': original_fixed,
              'marginAtRevised997Good': pinned['budgets']['revised997Good'] - original_fixed,
              'condition': 'Frozen healthy body/count templates and current metadata template; not an arbitrary format lower bound.'},
          'fullRequesterLifetimes': {'count': len(full_lives), 'with680InboxFetches': sum(row['emptyRequesterFetches']==680 for row in full_lives),
              'with760InboxFetches': sum(row['emptyRequesterFetches']==760 for row in full_lives),
              'totalExcessOverIndividual1024FromSubsetOnly': sum(requester_paid_subset(row['emptyRequesterFetches'])-1024 for row in full_lives)},
          'originPartitionModel': {mode: {'invariantUnderAll16OriginAssignments': origin_noninterference(mode)[0],
                                        'distinctViews': origin_noninterference(mode)[1]}
                                   for mode in ('independent', 'entry-global', 'origin-partitioned')},
          'requesterFundingSubset': [{'inboxFetches': n, 'paidUnits': requester_paid_subset(n),
                                     'excessOver1024': requester_paid_subset(n)-1024} for n in (680,760)],
          'captures': captures,
          'sourceSha256': {name: hashlib.sha256((ROOT / 'scripts' / name).read_bytes()).hexdigest() for name in ('dec026_shared_downstream_model.py', 'dec026_shared_downstream_observations.py', 'dec026-shared-downstream-forecast.py', 'test_dec026_shared_downstream.py', 'dec026_fixed_prefix_observations.py')},
          'inputs': {'fixedPrefixForecastSha256': hashlib.sha256(source.read_bytes()).hexdigest(), 'originalMixSha256': hashlib.sha256(original_mix_path.read_bytes()).hexdigest()},
          'limits': ['Grouping model tests a fixed public transcript, not packet timing, anonymity or K6.',
                     'Independent fresh authorization, signed challenges and active key possession remain mandatory; no metadata cached away.',
                     'Entry-global reuse needs a new reviewed transport lifecycle; current one-shot product state machines are unchanged.',
                     'All downstream transport and all other costs are set to zero solely to derive the affordability ceiling.',
                     'Every fresh global status retains every resident publication/front query and its independent paid capability.',
                     'Shared connection reset correlates formerly independent operations; no automatic replay or successful response is inferred.']}
print(json.dumps(result, indent=2))

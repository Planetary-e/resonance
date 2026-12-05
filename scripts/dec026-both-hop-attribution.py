#!/usr/bin/env python3
"""Read-only retained-traffic attribution; preserves failed evidence gates."""
import hashlib
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
MIB = 1048576

def read(relative):
    raw = (ROOT / relative).read_bytes()
    return json.loads(raw), {'path': relative, 'sha256': hashlib.sha256(raw).hexdigest()}

reports, sources = [], []
for name in ['dec026-peer-run', 'dec026-desktop-finalization']:
    data, identity = read(f'docs/handover/2026-12-04/{name}/result.json')
    sources.append(identity)
    evidence = data['forecast_evidence']
    evidence = evidence[0] if isinstance(evidence, list) else evidence
    network = evidence['network']
    phases = evidence['semantic_totals']['byPhase']
    local = network['desktopLocalApiBytes']
    relay = network['relayEdgeBytes']
    assert relay + local == network['totalPhysicalBytes']
    matched = sum(phases.values())
    entry_request = phases['private-entry-request']
    entry_discovery = phases['indirect-discovery']
    destination_request = phases['destination-forward']
    discovery_unsplit = phases['contact-discovery']
    responses_unsplit = phases['application-response']
    retained_non_discovery = entry_request + destination_request + responses_unsplit
    unattributed = relay - matched
    assert unattributed >= 0
    assert entry_request + entry_discovery + destination_request + discovery_unsplit + responses_unsplit == matched
    denominators = []
    for good in [4, 6]:
        budget = good * MIB
        denominators.append({'good': good, 'budget': budget,
            'necessaryTotalReductionBytes': network['totalPhysicalBytes'] - budget,
            'necessaryTotalReductionFraction': 1 - budget / network['totalPhysicalBytes'],
            'conditionalZeroDiscoveryAndUnallocatedRelayRemainingBytes': retained_non_discovery + local,
            'conditionalZeroDiscoveryAndUnallocatedRelayMiBPerGood': (retained_non_discovery + local) / budget,
            'conditionalRetainedNonDiscoveryDataReductionFractionWithCountsBodiesLocalFixed': 1 - (budget - local) / retained_non_discovery,
            'unchangedCountsBodiesLocalCounterfactualCanMeetBudget': retained_non_discovery + local <= budget})
    reports.append({'run': name, 'semanticValid': evidence['semantic_valid'],
        'semanticFailureCounts': evidence['semantic_failure_counts'],
        'actualGood': sum(op['outcome'] == 'good' for op in evidence['operations']),
        'relayStreamBytes': relay, 'localApiStreamBytes': local,
        'pairedDataBytes': matched, 'pairedDataFractionOfRelayStream': matched / relay,
        'unattributedRelayStreamBytes': unattributed,
        'knownHopData': {'entryPrivateRequest': entry_request, 'entryIndirectDiscovery': entry_discovery,
                        'destinationForwardRequest': destination_request},
        'matchedButHopUnsplitData': {'contactDiscovery': discovery_unsplit, 'response': responses_unsplit},
        'retainedMatchedEntryDataBytes': entry_request + entry_discovery,
        'retainedMatchedDestinationDataBytes': destination_request,
        'hopPhysicalDenominators': None,
        'retainedMatchedNonDiscoveryDataBytes': retained_non_discovery,
        'counterfactualBytesAssignedZeroCostDiscoveryAndUnattributed': relay - retained_non_discovery,
        'demonstratedOneTimeSetupBytes': None,
        'unchangedCounterfactualAssumptions': ['Retain matched non-discovery DATA counts and bodies, including setup, maintenance, retries and failures.', 'Retain local API bytes unchanged.', 'Assign zero cost to discovery and all unmatched stream bytes.', 'Treat partial matched attribution as given; do not certify its physical completeness.'],
        'fullLifecycleContains': ['initialization', 'offered operations', 'retries', 'failed work', 'background maintenance'],
        'physicalOutcomeAndTrafficClassPartitions': None,
        'denominators': denominators})
assert all(not row['semanticValid'] for row in reports)
assert all(not d['unchangedCountsBodiesLocalCounterfactualCanMeetBudget'] for row in reports for d in row['denominators'])
print(json.dumps({'sources': sources, 'boundary': 'Historical proxy TCP stream and matched DATA, not packet/IP totals.',
  'status': 'partial diagnostic attribution, not an accepted forecast', 'runs': reports,
  'limits': ['Matched DATA totals are not full independent coverage; failed gates remain failed.',
             'Unknown stream bytes are not asserted to be connection setup.',
             'Inner cost fields are nested and are not added to raw DATA.',
             'No per-hop physical denominators or per-outcome DATA partitions survive in these summaries.',
             'This unchanged-count/body/local counterfactual does not establish a recurring or inevitable workload cost.',
             'Source-format control is a separate measurement, not a rescaling of these historical runs.']}, indent=2))

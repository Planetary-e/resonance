#!/usr/bin/env python3
"""Frozen-source arithmetic only. No crypto, sockets, codec or workload execution."""
import hashlib
import json
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
PATH = 'docs/handover/2026-12-05/dec026-offline-envelope-representation/result.json'
OLD = 'docs/handover/2026-12-05/dec026-native-six-73f433a/mailbox-mix-cost.json'
INPUT = 'docs/handover/2026-12-05/dec026-offline-envelope-representation/frozen-mailbox-inputs.json'
x = json.loads((ROOT / PATH).read_text())
inputs = json.loads((ROOT / INPUT).read_text())
burst = next(p for p in x['mailboxMix'] if p['pairs'] == 24)
pairs = []
for worker in range(8):
    sequence = list(range(worker, 1002, 8))
    for start in range(0, len(sequence), 48):
        residents, statuses = 1, []
        for ordinal in sequence[start:start + 48]:
            if ordinal % 3 == 0: residents += 1
            if ordinal % 3 == 2: statuses.append(residents)
        pairs.append(statuses)
empty = 5 * sum(sum(statuses) for statuses in pairs)
counts = {'publication-lookup': 10 * (334 + 2 * len(pairs)),
          'publication-submit': 5 * (334 + 2 * len(pairs)), 'search': 1670,
          'offline-deposit': 1670, 'nonempty-fetch': 1670, 'offline-ack': 334,
          'offline-ack-fetch': 1670, 'empty-fetch': empty}
assert len(pairs) == 24 and sum(map(len, pairs)) == 334 and empty == 14230
assert counts == burst['counts'] and sum(counts.values()) == 26974
b64 = lambda n: 4 * ((n + 2) // 3)
inner = b64(8192 + 16)
entry = b64(inner + 16)  # Relax away every byte of inner metadata.
minimum = entry + 3 * inner
assert minimum == 47448
n = sum(counts.values())
def totals(total):
    return {'bytes': total, 'MiBPer1002Good': total / (1002 * 2**20),
            'MiBPer997Good': total / (997 * 2**20), 'marginAt997Good': 997 * 2**20 - total}
formats = {c['format']: c['countedDataBytes'] for c in burst['costs']}
old = next(p for p in json.loads((ROOT / OLD).read_text())['profiles'] if p['pairs'] == 24)
fixed = next(c['countedDataBytes'] for c in old['costs'] if c['format'] == 'fixedPrefix')
assert fixed == formats['original'] - n * 4 * 2722 == 1219876092
# Remove only Base64 of the four wire ciphertexts and the nested destination
# ciphertext. Keep every legacy metadata byte (including signatures), signed
# application bytes, original padding buckets and tags. Assume zero new framing.
# This is arithmetic, NOT a valid size-equivalence-preserving codec.
raw_costs, crypto_only = {}, {}
for label in counts:
    m = next(m for m in inputs['methods'] if m['label'] == label)
    row = next(r for r in x['rows'] if r['plaintextRequestBytes'] == m['request']
               and r['plaintextResponseBytes'] == m['response'])
    p = row['original']['partition']
    raw_costs[label] = (2 * p['innerCiphertextBytes'] + p['entryPlaintext']
        - p['innerCiphertextBase64Bytes'] + 16 + p['entryLegacyMetadata']
        + p['forwardLegacyMetadata'] + 2 * (p['responseCiphertext'] + p['responseLegacyMetadata']))
    # Separate information-only relaxation: retain all padded bodies, five KEM
    # encapsulations/tags and two forward/descriptor signatures. Everything else
    # (IDs, expiries, endpoints, metadata encoding, framing) is charged ZERO.
    crypto_only[label] = (2 * p['destinationPaddedPlaintext']
        + 2 * p['responsePaddedPlaintext'] + 5 * 65 + 5 * 16 + 2 * 64)
assert raw_costs['empty-fetch'] == 35283 and crypto_only['empty-fetch'] == 33301
result = {'kind': 'conditional-frozen-burst8-DATA-arithmetic', 'qualified': False,
    'networkConnections': 0, 'pairs': len(pairs), 'requesterResidentSumAtStatuses': empty // 5,
    'counts': counts, 'completedRPCs': n, 'gateBytesPerGood': 2**20,
    'budgets': {'997Good': 997 * 2**20, '1002Good': 1002 * 2**20},
    'currentFourCiphertextFieldFloor': {'entryField': entry, 'otherThreeFieldsEach': inner,
        'perRPC': minimum, **totals(n * minimum)},
    'fiveFailedOffersSensitivity': {'maximumForgivenRPCs': 5 * 101,
        'condition': 'Remaining good operations still complete all mandatory fresh-front calls; failures cost zero; no expiry/layout change.',
        **totals((n - 5 * 101) * minimum)},
    'publishedOriginalMix': totals(formats['original']),
    'publishedFixedPrefixMix': totals(fixed),
    'publishedNestedEightKiBBuckets': totals(formats['nested']),
    'unimplementedFullCiphertextBinarySensitivity': {'methodBytes': raw_costs,
        **totals(sum(counts[k] * raw_costs[k] for k in counts))},
    'metadataFreeCryptoOnlyRelaxationNotAFormat': {'methodBytes': crypto_only,
        **totals(sum(counts[k] * crypto_only[k] for k in counts))},
    'inputSha256': {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in [PATH, OLD, INPUT]}}
print(json.dumps(result, indent=2))

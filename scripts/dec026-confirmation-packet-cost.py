"""Price explicit segmentation scenarios against headers from the existing two-hop WSS control."""
import gzip
import hashlib
import ipaddress
import json
import struct
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[1] / 'docs/handover/2026-12-05'
control = root / 'dec026-native-six-73f433a/two-hop-wss-control.json.gz'
proof = root / 'dec026-route-confirmation-offline/result.json'
review = root / 'dec026-route-confirmation-baseline-review/conditional-envelopes.json'
capture = json.loads(gzip.decompress(control.read_bytes()))
transcript = json.loads(proof.read_bytes())
budget = json.loads(review.read_bytes())
assert capture['testExit'] == 0 and capture['capture']['kernelDrops'] == 0 and capture['reconciled']['nativeReconciled']
front = set()
for relay in capture['export']['edges']:
    for conn in relay:
        addresses = conn['clientTuple']
        front.add(frozenset((addresses[side+'Address'], addresses[side+'Port']) for side in ('local','remote')))
counts = Counter()
for packet in capture['packetMetadata']['records']:
    header = bytes.fromhex(packet['headersHex'])[14:]
    version = header[0] >> 4
    if version == 4:
        start = (header[0] & 15) * 4
        src, dst = header[12:16], header[16:20]
        size = int.from_bytes(header[2:4], 'big')
        assert header[9] == 6
    else:
        assert version == 6 and header[6] == 6
        start = 40
        src, dst = header[8:24], header[24:40]
        size = 40 + int.from_bytes(header[4:6], 'big')
    assert len(header) == start + (header[start+12] >> 4) * 4 and len(header) <= size
    srcport, dstport = struct.unpack_from('!HH', header, start)
    if frozenset(((str(ipaddress.ip_address(src)),srcport), (str(ipaddress.ip_address(dst)),dstport))) not in front:
        continue
    kind = 'data' if size > len(header) else 'ack' if header[start+13] == 16 else 'control'
    counts[version, kind, len(header)] += 1
assert set(k for k in counts if k[1] != 'control') == {(4,'data',52),(4,'ack',52),(6,'data',72),(6,'ack',72)}
assert [row['websocketBytes'] for row in transcript['proofRows']] == [268,302,293,268,302,605]
rpc_count = transcript['budget']['rpcs']
cold_retry = budget['retrySplice']['sum']
cases = []
for additional_acks in (False, True):
    # Four client/entry and two entry/destination proof frames in separate records.
    record_overhead = len(transcript['proofRows']) * 22
    headers = 4*52 + 2*72
    extra = record_overhead + headers + (headers if additional_acks else 0)
    for scenario in budget['scopeAndRetryEnvelope']:
        if scenario['hypotheticalAdditionalTransportBytesEachRpc'] != 0:
            continue
        remaining = scenario['remainingForPreApplicationMismatchRetry'] - rpc_count * extra
        cases.append({'oneNewAckPerProofRecord': additional_acks, 'epochs':scenario['ownerClientAgeEpochs'],
                      'transportBytesPerRpc':extra, 'allRpcTransportBytes':rpc_count*extra,
                      'remainingBytes':remaining, 'scopeFitsBeforeRecovery':remaining>=0, 'maximumRecoverySplicesBeforeOtherCosts':max(0,remaining//cold_retry)})
print(json.dumps({'scope':'offline marginal cost scenarios, no protocol implementation or measured proof-wire bytes',
    'inputSha256':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (control,proof,review)},
    'workloadFrontPackets':[{'ipVersion':v, 'kind':k, 'headerBytes':h, 'count':n} for (v,k,h),n in sorted(counts.items())],
    'assumptions':['Six unpadded TLS 1.3 records with a 16-byte AEAD tag, each fits one TCP segment. No retransmission.',
                   'The 85 carrier bytes and up to 12 existing WebSocket header growth bytes fit in existing application records and segments.',
                   'No extra cold exchange, policy update, witness, cover, failure or idle traffic beyond the named base scenario.',
                   'Recovery capacity divides the residual by the existing unqualified cold splice cost. Extra recovery transport lowers that capacity.'],
    'rpcCount':rpc_count, 'cases':cases},indent=2))

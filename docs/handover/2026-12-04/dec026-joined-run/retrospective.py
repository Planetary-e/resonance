"""Offline retained-tail audit; run with Python 3. No capture/workload or qualification."""
import copy
import hashlib
import json
from pathlib import Path
FIN, RST, ACK = 1, 4, 16


def late_reset(row):
    c = row['counters']
    local, peer = row['tail_local_then_remote']
    gap = c['measured_read'] - c['expected_read']
    if row['edge'] != 'back' or gap <= 0 or c['measured_written'] != c['expected_written']:
        return False
    return any(
        f['flags'] & FIN and f['flags'] & ACK and f['payload'] == 0
        and f['ack_relative'] == c['expected_read'] and f['seq_relative'] == c['expected_written']
        and f['us_before_proxy_close'] >= 0
        and d['flags'] & ACK and not d['flags'] & (FIN | RST)
        and d['payload'] == gap and d['seq_relative'] == c['expected_read']
        and d['ack_relative'] == f['seq_relative'] + 1 and d['us_before_proxy_close'] < 0
        and r['flags'] & RST and r['payload'] == 0 and r['seq_relative'] == d['ack_relative']
        and r['us_before_proxy_close'] < d['us_before_proxy_close']
        for f in local for d in peer for r in local)


def audit(path):
    raw = path.read_bytes()
    run = json.loads(raw)
    p = run['packet_result']
    back = [r for r in p['unexplained'] if r['edge'] == 'back']
    front = [r for r in p['unexplained'] if r['edge'] == 'front']
    assert len(back) == 147 and len(front) == 15
    assert all(late_reset(r) for r in back) and not any(late_reset(r) for r in front)
    # Mutate each independent FIN/data/RST predicate on every retained positive row.
    mutations = [(0, 'flags', 0), (0, 'ack_relative', -1), (0, 'seq_relative', -1),
                 (0, 'us_before_proxy_close', -999999999),
                 (1, 'seq_relative', -1), (1, 'ack_relative', -1), (1, 'payload', 0),
                 (1, 'flags', 0), (1, 'us_before_proxy_close', 999999999)]
    for side, field, value in mutations:
        for original in back:
            row = copy.deepcopy(original)
            for packet in row['tail_local_then_remote'][side]:
                packet[field] = value
            assert not late_reset(row), (side, field)
    for original in back:
        for field in ('edge', 'expected_written'):
            row = copy.deepcopy(original)
            if field == 'edge': row[field] = 'front'
            else: row['counters'][field] = -1
            assert not late_reset(row)
    assert all(r['counters']['measured_read'] == r['counters']['expected_read']
               and r['counters']['measured_written'] < r['counters']['expected_written']
               and any(t['flags'] & RST for t in r['tail_local_then_remote'][1]) for r in front)
    back_gap = sum(r['counters']['measured_read'] - r['counters']['expected_read'] for r in back)
    front_gap = sum(r['counters']['expected_written'] - r['counters']['measured_written'] for r in front)
    existing = sum(r['unread_payload_bytes'] for r in p['classified_shutdown'])
    totals = p['total']
    assert back_gap + existing == totals['back']['measured_read'] - totals['back']['expected_read']
    assert front_gap == totals['front']['expected_written'] - totals['front']['measured_written']
    for t in totals.values():
        assert t['payload'] == t['unique'] + t['repeated_payload'] and t['ip'] == t['payload'] + t['headers']
    assert p['all_observed_ip_bytes'] == sum(t['ip'] for t in totals.values()) + p['local_http_ip_bytes']
    assert p['mapped_workload_ip_bytes'] == totals['front']['ip'] + p['local_http_ip_bytes']
    snapshot = next(a['interruption'] for a in run['artifacts'] if 'interruption' in a)['edges']
    assert len(snapshot) == 8
    for e in snapshot:
        c = e['socketStreamBytes']
        assert e['openConnections'] == 0 and e['connections'] == e['closedConnections']
        assert c['frontRead'] == c['backWritten'] and c['backRead'] == c['frontWritten']
    return {'input_sha256': hashlib.sha256(raw).hexdigest(), 'original_gate': 'NO-GO (unchanged)',
            'backend_signature_edges': len(back), 'backend_signature_bytes': back_gap,
            'previously_classified_edges': len(p['classified_shutdown']), 'previously_classified_bytes': existing,
            'unresolved_front_edges': len(front), 'unresolved_front_bytes': front_gap,
            'front_gap_sizes': sorted(r['counters']['expected_written']-r['counters']['measured_written'] for r in front),
            'mutation_families': len(mutations)+2, 'rejected_mutations': (len(mutations)+2)*len(back),
            'balanced_interruption_exports': len(snapshot),
            'interruption_front_socket_bytes': sum(e['socketStreamBytes']['frontRead']+e['socketStreamBytes']['frontWritten'] for e in snapshot),
            'final_front_socket_bytes': totals['front']['expected_read']+totals['front']['expected_written'],
            'captured_packets': run['captured'], 'kernel_drops': run['kernel_drops'],
            'mapped_directions': run['packet_mapping_summary'][0],
            'wire_conservation': {edge: {k:t[k] for k in ('ip','headers','unique','repeated_payload')} for edge,t in totals.items()},
            'full_capture_reparsed': False}


if __name__ == '__main__':
    print(json.dumps(audit(Path(__file__).with_name('result.json')), indent=2))

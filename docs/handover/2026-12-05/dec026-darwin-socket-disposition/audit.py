"""Read-only audit/negative controls over archived synthetic kernel and packet evidence."""
import copy
import importlib.util
import json
import sys
sys.dont_write_bytecode = True
from pathlib import Path

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('fixture', HERE/'linux.py')
fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)


def summarize(events):
    syn = [p for p in events if p['flags'] & 2]
    assert len(syn) == 1
    initial = (syn[0]['seq']+1) % 2**32
    end = 0
    for start, count in sorted(((p['seq']-initial) % 2**32,p['payload']) for p in events if p['payload']):
        assert start <= end, 'Missing captured sequence range'
        end = max(end,start+count)
    payload = sum(p['payload'] for p in events)
    return {'packets':len(events),'unique':end,'payload':payload,'repeat':payload-end,
            'reset_packets':sum(bool(p['flags'] & 4) for p in events),'events':events}


def verify(row):
    for direction in ('send','receive'):
        assert summarize(row['packet'][direction]['events']) == row['packet'][direction]
    return fixture.verify(row)


def rejects(row):
    try: verify(row)
    except AssertionError: return True
    return False


def main():
    report = json.loads((HERE/'linux-result.json').read_text())
    rows = report['controls']; checks = []
    assert {r['name'] for r in rows} == {'drained-24','drained-44','pending-drain','pending-reset','pending-reset-other-size','emitted-awaiting-ack','reset-before-write','reset-after-emission'}
    for row in rows:
        assert verify(row) == row['verified']
        changed = copy.deepcopy(row)
        changed['before_disposition']['tcp_notsent_bytes'] += 1
        assert rejects(changed); checks.append('inconsistent-native-unsent')
        if row['accepted']:
            changed = copy.deepcopy(row)
            changed['writes'].append(next(w for w in changed['writes'] if w['accepted']))
            assert rejects(changed); checks.append('duplicated-accepted-write')
            changed = copy.deepcopy(row)
            events = changed['packet']['send']['events']
            position = max((i for i,p in enumerate(events) if p['payload']),key=lambda i:events[i]['seq_relative']+events[i]['payload'])
            del events[position]
            try:
                changed['packet']['send'] = summarize(events)
                assert rejects(changed)
            except AssertionError as error:
                if str(error) != 'Missing captured sequence range': raise
            checks.append('omitted-captured-data-packet')
    # The observed Darwin bulk setup does not guarantee pending data. Report it,
    # and require native counter consistency without promoting it to unsent proof.
    darwin = [json.loads(line) for line in (HERE/'darwin-result.jsonl').read_text().splitlines()]
    names = {r['control'] for r in darwin}
    for row in darwin:
        if 'info_errno' in row:
            assert row['info_errno'] == row['queue_errno'] == 0
            assert row['so_nwrite'] == row['snd_sbbytes']
    for name in names:
        records = [r for r in darwin if r['control'] == name]
        final = next(r for r in records if r['phase'] == 'result')
        assert final['accepted'] == sum(max(0,r['accepted']) for r in records if r['phase']=='send')
        if name in ('drained-24','drained-44','pending-drain','reset-after-emission'):
            assert final['accepted'] == final['application_read']
            sender = next(r for r in records if r['phase'] == 'drained')
            receiver = next(r for r in records if r['phase'] == 'receiver_drained')
            assert sender['txbytes'] - sender['retransbytes'] == receiver['rxbytes'] == final['accepted']
            assert sender['so_nwrite'] == 0
        if name == 'reset-before-write': assert final['accepted'] == 0 and final['last_send_errno'] != 0
    print(json.dumps({'linux_controls':len(rows),'negative_controls_rejected':len(checks),
                      'negative_families':sorted(set(checks)),'darwin_controls':len(names),
                      'historical_380_bytes':'unresolved','qualification':'not established'},indent=2))


if __name__ == '__main__': main()

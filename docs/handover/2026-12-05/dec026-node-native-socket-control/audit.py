"""Offline audit; reads synthetic retained counters and packet metadata only."""
import copy,json
from pathlib import Path
HERE=Path(__file__).parent


def summarize(events):
    syn=[p for p in events if p['flags']&2];assert len(syn)==1
    initial=(syn[0]['seq']+1)%2**32;end=0
    for start,length in sorted(((p['seq']-initial)%2**32,p['payload']) for p in events if p['payload']):
        assert start<=end,'Capture sequence gap';end=max(end,start+length)
    payload=sum(p['payload'] for p in events)
    return {'packets':len(events),'unique':end,'payload':payload,'repeat':payload-end,
            'reset_packets':sum(bool(p['flags']&4) for p in events),'events':events}


def check(row):
    records={r['phase']:r for r in row['records']}
    initial,pending,closed=(records[p] for p in ('initial','pending','closed'))
    assert initial['node']=='v24.19.0' and initial['bytesWritten']==0
    assert pending['bytesWritten']==pending['requested']==1048576
    assert pending['writeReturned'] is False and pending['callbackState']=='pending'
    assert pending['writableLength']==pending['requested']
    base=initial['native'];native=pending['native']
    assert native['state']==1 and native['outq']>=native['unsent']>0
    assert native['unsent']==native['tcp_notsent_bytes']
    acked=native['bytes_acked']-base['bytes_acked']
    sent=native['bytes_sent']-base['bytes_sent']
    repeated=native['bytes_retrans']-base['bytes_retrans']
    unique=sent-repeated
    kernel_admitted=acked+native['outq']
    assert kernel_admitted==unique+native['unsent']<pending['bytesWritten']
    assert row['receiver_before']['tcp_bytes_received']==unique
    for direction in ('send','receive'):
        assert summarize(row['packet'][direction]['events'])==row['packet'][direction]
    packet=row['packet']['send']
    assert closed['bytesWritten']==pending['bytesWritten'] and closed['writableLength']==0
    if row['mode']=='reset':
        assert packet['unique']==unique and packet['payload']==sent and packet['repeat']==repeated
        assert row['packet']['receive']['reset_packets']>=1
        assert row['application_received']==0 and closed['callbackState']=='error'
        assert 'ECONNRESET' in closed['errors']
    else:
        drained=records['drained'];after=drained['native']
        assert drained['callbackState']==closed['callbackState']=='completed'
        assert drained['writableLength']==after['outq']==after['unsent']==0
        assert row['application_received']==pending['requested']==packet['unique']
        assert packet['payload']==after['bytes_sent']-base['bytes_sent']
        assert packet['repeat']==after['bytes_retrans']-base['bytes_retrans']
    return {'node_count':pending['bytesWritten'],'kernel_admitted_at_stall':kernel_admitted,
            'kernel_unsent_at_stall':native['unsent'],'emitted_at_stall':unique,
            'not_yet_kernel_admitted_at_stall':pending['bytesWritten']-kernel_admitted,
            'final_captured_unique':packet['unique'],'node_minus_final_capture':closed['bytesWritten']-packet['unique']}


def main():
    report=json.loads((HERE/'result.json').read_text());rows=report['controls']
    assert {r['mode'] for r in rows}=={'reset','drain'}
    stats=report['capture_stats']
    assert stats['kernel_drops']==0 and stats['received']==stats['kernel_packets']==sum(row['packet'][direction]['packets'] for row in rows for direction in ('send','receive'))
    results=[];negative=0
    for original in rows:
        results.append({'mode':original['mode'],**check(original)})
        for mutation in ('node-count','native-unsent','native-outq','missing-packet'):
            row=copy.deepcopy(original);pending=next(r for r in row['records'] if r['phase']=='pending')
            if mutation=='node-count':pending['bytesWritten']+=1
            elif mutation=='native-unsent':pending['native']['tcp_notsent_bytes']+=1
            elif mutation=='native-outq':pending['native']['outq']+=1
            else:
                events=row['packet']['send']['events']
                index=max((i for i,p in enumerate(events) if p['payload']),key=lambda i:events[i]['seq_relative']+events[i]['payload'])
                del events[index]
                try: row['packet']['send']=summarize(events)
                except AssertionError:negative+=1;continue
            try:check(row)
            except AssertionError:negative+=1;continue
            raise AssertionError('Negative control passed: '+mutation)
    print(json.dumps({'controls':results,'captured':stats['received'],'kernel_drops':0,
                      'rejected_negative_controls':negative,'historical_380_bytes':'unresolved'},indent=2))


if __name__=='__main__':main()

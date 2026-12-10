"""Read-only all-edge differential diagnosis; never accepts a residual allocation.

Usage: python3 .../audit_native_smoke.py /path/to/receipt
Outputs sanitized numeric diagnostics only; never edits the input receipt.
"""
if not __debug__:
    raise RuntimeError('Physical audit requires Python assertions enabled')
import argparse,copy,gzip,hashlib,ipaddress,json,sys
from pathlib import Path
sys.dont_write_bytecode=True
from native_edge_capture import read_packet_metadata
from native_edge_reconciliation import reconcile_connection,reconcile_direction
from run_native_preflight import ExportedLifetimes,take_connection,endpoints,reconcile_export


def receipt_bytes(path):
    if path.is_file():return path.read_bytes()
    return gzip.decompress(path.with_name(path.name+'.gz').read_bytes())


def receipt_json(path):return json.loads(receipt_bytes(path))


def digest(path):return hashlib.sha256(receipt_bytes(path)).hexdigest()


def audit(export,metadata,stats,expected_edges=None):
    report={'schemaVersion':1,'strictReconciled':False,'headerOnly':False,'rows':[],'errors':[],
            'policy':'diagnostic only; no byte tolerance or residual allocation'}
    try:
        count,packets,tracker=read_packet_metadata(metadata)
        report['headerOnly']=True
        assert all(ipaddress.ip_address(endpoint[0]).is_loopback for _,direction in packets for endpoint in direction),'non-loopback header address'
        assert count==stats['records'],'capture record count differs'
        assert stats['kernelDrops']==0,'kernel capture drops'
        if expected_edges is not None:assert len(export['edges'])==expected_edges,'unexpected proxy edge count'
        rows=[]
        for connections in export['edges']:
            for row in connections:
                front=endpoints(row['clientTuple']);back=endpoints(row['relayTuple'])
                rows.extend([(front,front[::-1],row['observedAtMicros'],row['closedAtMicros'],row['complete']),
                             (back,back,row['backendConnectedAtMicros'],row['closedAtMicros'],row['complete'])])
        for desktop in export['locals']:
            for row in desktop['connections']:
                local=endpoints(row['clientTuple']);rows.append((local,local[::-1],row['observedAtMicros'],row['closedAtMicros'],row['complete']))
        mappings=ExportedLifetimes(tracker,rows);consumed=set()
        for edge,connections in enumerate(export['edges']):
            for ordinal,row in enumerate(connections):
                result={'proxy':edge,'connectionOrdinal':ordinal,'sides':{},'errors':[]}
                directions=[]
                for side,key,read,write in (('front','clientTuple','clientBytesRead','clientBytesWritten'),('back','relayTuple','backendBytesRead','backendBytesWritten')):
                    item={'errors':[]};result['sides'][side]=item
                    try:
                        observed=row['observedAtMicros'] if side=='front' else row['backendConnectedAtMicros']
                        local,remote=take_connection(packets,mappings,consumed,endpoints(row[key]),observed,row['closedAtMicros'])
                        directions.append((local,remote))
                        native=row.get('nativeDisposition',{}).get(side,{})
                        terminal=native.get('terminal') or {}
                        item['counters']={
                            'publishedRead':row.get(read),'publishedWritten':row.get(write),
                            'nativeApiRead':native.get('apiReadAtDestroy'),'nativeApiWritten':native.get('apiWrittenAtDestroy'),
                            'nativeSentPayload':terminal.get('sentBytes'),'nativeRepeatedPayload':terminal.get('repeatedBytes'),
                            'nativeReceivedSequence':terminal.get('receivedSequenceBytes'),'nativeUnread':terminal.get('unread'),
                            'nativeOutstanding':terminal.get('outstanding'),'nativeUnsent':terminal.get('unsent'),'nativeState':terminal.get('state'),
                            'captureLocalUnique':local['unique'],'captureLocalTotal':local['payload'],
                            'captureLocalRepeated':local['repeated_payload'],'captureRemoteUnique':remote['unique'],
                            'captureRemoteTotal':remote['payload'],'captureBothIp':local['ip']+remote['ip']}
                        if row.get(read)!=native.get('apiReadAtDestroy') or row.get(write)!=native.get('apiWrittenAtDestroy'):
                            item['errors'].append('published_native_api_mismatch')
                        try:item['strictDisposition']=reconcile_direction(native,local,remote)
                        except (ValueError,KeyError,AssertionError,TypeError) as error:item['errors'].append(type(error).__name__+': '+str(error))
                    except (ValueError,KeyError,AssertionError,TypeError) as error:item['errors'].append('association: '+type(error).__name__+': '+str(error))
                try:
                    assert len(directions)==2,'missing directional association'
                    reconcile_connection(row,*directions)
                except (ValueError,KeyError,AssertionError,TypeError) as error:result['errors'].append(type(error).__name__+': '+str(error))
                report['rows'].append(result)
        for desktop,owner in enumerate(export['locals']):
            for ordinal,row in enumerate(owner['connections']):
                item={'localHttp':desktop,'connectionOrdinal':ordinal,'errors':[]}
                try:
                    sent,received=take_connection(packets,mappings,consumed,endpoints(row['clientTuple']),row['observedAtMicros'],row['closedAtMicros'])
                    item['counters']={'captureSentUnique':sent['unique'],'captureReadUnique':received['unique'],
                                      'publishedWritten':row['clientBytesWritten'],'publishedRead':row['clientBytesRead']}
                    assert (sent['unique'],received['unique'])==(row['clientBytesWritten'],row['clientBytesRead']),'Local API stream mismatch'
                except (ValueError,KeyError,AssertionError,TypeError) as error:item['errors'].append(type(error).__name__+': '+str(error))
                report['rows'].append(item)
        report.update(captureRecords=count,captureDirections=len(packets),consumedDirections=len(consumed),unconsumedDirections=len(set(packets)-consumed))
        if consumed!=set(packets):report['errors'].append('unassociated_capture_direction')
        try:
            strict=reconcile_export(export,metadata,stats,expected_edges)
            report['strictReconciled']=strict['nativeReconciled'];report['strictSummary']={k:v for k,v in strict.items() if k!='connections'}
        except (ValueError,KeyError,AssertionError,TypeError) as error:report['errors'].append('strict: '+type(error).__name__+': '+str(error))
    except (ValueError,KeyError,AssertionError,TypeError) as error:report['errors'].append('capture-or-association: '+type(error).__name__+': '+str(error))
    return report


def negative_controls():
    root=Path(__file__).resolve().parents[3]
    control=json.loads((root/'docs/handover/2026-12-05/dec026-prospective-physical-repair/controls.json').read_text())['wss']
    assert audit(control['export'],control['packetMetadata'],control['capture'],2)['strictReconciled']
    tested=[]
    for field in ('authoritativeBytes','backendBytesRead','clientBytesWritten'):
        changed=copy.deepcopy(control['export']);changed['edges'][0][0][field]+=1
        result=audit(changed,control['packetMetadata'],control['capture'],2)
        assert not result['strictReconciled'] and any(row['errors'] for row in result['rows'])
        tested.append(field+'+1')
    changed=copy.deepcopy(control['export']);changed['edges'][0][0]['nativeDisposition']['back']['terminal']['sentBytes']+=1
    result=audit(changed,control['packetMetadata'],control['capture'],2)
    assert not result['strictReconciled'] and result['rows'][0]['sides']['back']['errors']
    tested.append('native-back-sent+1')
    proxy=json.loads((root/'docs/handover/2026-12-05/dec026-prospective-physical-repair/controls.json').read_text())['proxyControls']
    held=next(row for row in proxy['controls'] if row['mode']=='local-abort-drain')
    try:reconcile_connection(held['after']['proxy']['connections'][0],held['capture']['front'],held['capture']['back'])
    except ValueError as error:assert str(error)=='native_sent_capture_mismatch'
    else:raise AssertionError('held-out post-close emission accepted')
    tested.append('real-held-out-post-close-emission')
    changed=copy.deepcopy(control['packetMetadata']);changed['records'][0]['headersHex']+='ff'
    result=audit(control['export'],changed,control['capture'],2)
    assert not result['headerOnly'] and not result['strictReconciled'];tested.append('payload-byte-injection')
    changed=copy.deepcopy(control['packetMetadata']);changed['records'].pop()
    assert not audit(control['export'],changed,control['capture'],2)['strictReconciled'];tested.append('missing-capture-record')
    return tested


def main():
    parser=argparse.ArgumentParser();parser.add_argument('receipt',nargs='?');parser.add_argument('--self-test',action='store_true');args=parser.parse_args()
    if args.self_test:print(json.dumps({'negativeControlsRejected':negative_controls()},indent=2));return
    assert args.receipt,'receipt path required'
    root=Path(args.receipt)
    export=receipt_json(root/'edges.json');metadata=receipt_json(root/'packet-metadata.json');original=receipt_json(root/'result.json')
    report=audit(export,metadata,original['capture'],8)
    report['inputSha256']={name:digest(root/name) for name in ('edges.json','packet-metadata.json','result.json')}
    report['evaluatorExit']=original.get('evaluatorExit');report['originalReconciliationFailure']=original.get('reconciliationFailure')
    print(json.dumps(report,indent=2))


if __name__=='__main__':main()

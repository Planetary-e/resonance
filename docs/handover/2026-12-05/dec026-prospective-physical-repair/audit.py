"""Read-only replay of native/capture evidence and distinguishing corruptions."""
import copy,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[4]
sys.dont_write_bytecode=True
sys.path.insert(0,str(ROOT/'packages/eval/scripts'))
from native_edge_reconciliation import reconcile_connection,DispositionMismatch
from native_edge_capture import read_packet_metadata
from run_native_preflight import reconcile_export


def main():
    report=json.loads(Path(__file__).with_name('controls.json').read_text())
    proxy=report['proxyControls'];assert proxy['capture']['kernelDrops']==0
    accepted=0
    for row in proxy['controls']:
        connection=row['after']['proxy']['connections'][0]
        try:result=reconcile_connection(connection,row['capture']['front'],row['capture']['back'])
        except DispositionMismatch as error:
            assert row['mode']=='local-abort-drain' and str(error)=='native_sent_capture_mismatch'
        else:
            assert row['mode']!='local-abort-drain';assert result==row['reconciled'];accepted+=1
    assert accepted==3
    wss=report['wss'];result=reconcile_export(wss['export'],wss['packetMetadata'],wss['capture'],expected_edges=2)
    assert result==wss['reconciled'] and result['consumedDirections']==20
    negative=0
    for field in ('authoritativeBytes','backendBytesRead','clientBytesWritten'):
        changed=copy.deepcopy(wss['export']);changed['edges'][0][0][field]+=1
        try:reconcile_export(changed,wss['packetMetadata'],wss['capture'],expected_edges=2)
        except DispositionMismatch:negative+=1
        else:raise AssertionError(field)
    missing=copy.deepcopy(wss['packetMetadata']);missing['records'].pop()
    try:reconcile_export(wss['export'],missing,wss['capture'],expected_edges=2)
    except (AssertionError,ValueError):negative+=1
    else:raise AssertionError('missing packet accepted')
    payload=copy.deepcopy(wss['packetMetadata']);payload['records'][0]['headersHex']+=b'Authorization: Bearer private'.hex()
    try:read_packet_metadata(payload)
    except AssertionError:negative+=1
    else:raise AssertionError('payload retained')
    assert negative==5
    print(json.dumps({'nativeProxyControlsPassed':accepted,'heldOutPostCloseEmission':'rejected',
                      'wssDirections':20,'actualDataCorruptionsRejected':negative,'historical380Bytes':'unresolved'},indent=2))


if __name__=='__main__':main()

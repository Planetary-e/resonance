"""One actual two-hop WSS control; separate from the desktop workload."""
import json,os,subprocess,time
from pathlib import Path
from native_edge_capture import TcpdumpCapture,require_isolated_loopback,packet_metadata
from run_native_preflight import ROOT,reconcile_capture


def main():
    require_isolated_loopback()
    subprocess.run(['ip','link','set','dev','lo','mtu','1500'],check=True)
    subprocess.run(['ethtool','-K','lo','tso','off','gso','off','gro','off'],check=True)
    settings=subprocess.check_output(['ethtool','-k','lo'],text=True)
    assert all(f'{key}: off' in settings for key in ('tcp-segmentation-offload','generic-segmentation-offload','generic-receive-offload'))
    export=Path('/tmp/native-wss-edges.json');capture=TcpdumpCapture('/tmp/native-wss.pcap')
    try:
        result=subprocess.run(['node_modules/.bin/vitest','run','--configLoader','runner','--cache','false','--maxWorkers=1','packages/eval/src/__tests__/native-proxy-wss.integration.test.ts'],
              cwd=ROOT,env={**os.environ,'NODE_EXTRA_CA_CERTS':str(ROOT/'packages/relay/src/__tests__/fixtures/tls/test-ca.crt'),
                  'RESONANCE_EVAL_NATIVE_CONTROL_EXPORT':str(export)},stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=25)
        time.sleep(.25)
    finally:
        try:stats=capture.finish()
        except AssertionError as error:stats={'captureFailure':str(error)}
    report={'testExit':result.returncode,'testLog':result.stdout,'capture':stats}
    if export.exists() and 'captureFailure' not in stats:
        raw=json.loads(export.read_text());report['export']=raw
        report['packetMetadata']=packet_metadata('/tmp/native-wss.pcap')
        try:report['reconciled']=reconcile_capture(raw,report['packetMetadata'],stats,expected_edges=2)
        except (ValueError,KeyError,AssertionError) as error:report['reconciliationFailure']=type(error).__name__+': '+str(error)
    print(json.dumps(report,indent=2))
    assert result.returncode==0 and report.get('reconciled',{}).get('nativeReconciled') is True


if __name__=='__main__':main()

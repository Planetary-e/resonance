"""Frozen bounded live proxy controls. Run inside a no-network Linux fixture container."""
import importlib.util,json,os,select,socket,struct,subprocess,sys,time
from pathlib import Path
from native_edge_capture import TcpdumpCapture, read_tcp_capture
from native_edge_reconciliation import reconcile_connection, DispositionMismatch

ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'docs/handover/2026-12-04/dec026-desktop-packet-smoke'))
from exported_lifetimes import ExportedLifetimes
from tcp_packet_capture import take_connection


def endpoints(row):return ((row['localAddress'],row['localPort']),(row['remoteAddress'],row['remotePort']))
def line(process):
    assert select.select([process.stdout],[],[],6)[0],'Bounded IPC deadline'
    text=process.stdout.readline();assert text,process.stderr.read()
    return json.loads(text)

def run_control(mode):
    listener=socket.socket();listener.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
    listener.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,4096);listener.bind(('127.0.0.1',49190));listener.listen(1);listener.settimeout(3)
    process=subprocess.Popen(['node','--import','tsx',str(ROOT/'packages/eval/scripts/native-proxy-control.ts'),mode],
                             stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1)
    peer=None
    try:
        peer,_=listener.accept();listener.close();peer.settimeout(3)
        before=line(process);assert before['phase']=='pending'
        received=0
        if mode=='drain':
            while received<before['size']:
                value=peer.recv(min(65536,before['size']-received));assert value;received+=len(value)
            process.stdin.write(mode+'\n');process.stdin.flush()
            assert peer.recv(1)==b''
            peer.sendall(b'y'*44);peer.close();peer=None
        elif mode=='reset':
            assert before['before']['unsent']>0
            peer.setsockopt(socket.SOL_SOCKET,socket.SO_LINGER,struct.pack('ii',1,0));peer.close();peer=None
            process.stdin.write(mode+'\n');process.stdin.flush()
        else:
            assert before['before']['unsent']>0
            process.stdin.write(mode+'\n');process.stdin.flush()
            if mode=='local-abort-drain':
                assert line(process)['phase']=='native-closed'
                while True:
                    value=peer.recv(65536)
                    if not value:break
                    received+=len(value)
            else:time.sleep(.15)
            peer.close();peer=None
        after=line(process);_,stderr=process.communicate(timeout=3);assert process.returncode==0,stderr
        assert after['phase']=='closed' and len(after['proxy']['connections'])==1
        return {'mode':mode,'before':before,'after':after,'applicationReceived':received}
    finally:
        if peer is not None:peer.close()
        listener.close()
        if process.poll() is None:process.kill();process.communicate()


def main():
    interfaces=json.loads(subprocess.check_output(['ip','-j','address','show'],text=True))
    assert any(row['ifname']=='lo' for row in interfaces)
    assert all(row['ifname']=='lo' or ('UP' not in row['flags'] and not row.get('addr_info')) for row in interfaces), 'Non-loopback interface is configured/active'
    # Modern Linux creates down, unaddressed tunnel fallback devices even in --network none.
    path='/tmp/native-proxy-controls.pcap';capture=TcpdumpCapture(path)
    try:
        rows=[run_control(mode) for mode in (sys.argv[1:] or ('drain','reset','local-abort'))];time.sleep(.2)
    finally:stats=capture.finish()
    with open(path,'rb') as file: count,packets,tracker=read_tcp_capture(file,strict_mtu=False)
    assert count==stats['records'];exports=[]
    for row in rows:
        connection=row['after']['proxy']['connections'][0]
        if 'nativeDisposition' not in connection:
            print(json.dumps({'diagnostic':rows,'capture':stats},indent=2),flush=True)
            raise AssertionError('Native observation absent from actual proxy export')
        front=endpoints(connection['clientTuple']);back=endpoints(connection['relayTuple'])
        exports.extend([(front,front[::-1],connection['observedAtMicros'],connection['closedAtMicros'],connection['complete']),
                        (back,back,connection['nativeDisposition']['back']['initial']['afterMicros'],connection['closedAtMicros'],connection['complete'])])
    mappings=ExportedLifetimes(tracker,exports);consumed=set()
    for row in rows:
        connection=row['after']['proxy']['connections'][0];directions=[]
        for edge,key in (('front','clientTuple'),('back','relayTuple')):
            opened=connection['observedAtMicros'] if edge=='front' else connection['nativeDisposition']['back']['initial']['afterMicros']
            directions.append(take_connection(packets,mappings,consumed,endpoints(connection[key]),opened,connection['closedAtMicros']))
        try:row['reconciled']=reconcile_connection(connection,*directions)
        except DispositionMismatch as error:row['reconciliationFailure']=str(error)
        row['capture']={edge:[{k:v for k,v in direction.items() if k!='ranges'} for direction in pair] for edge,pair in zip(('front','back'),directions)}
    assert consumed==set(packets)
    for row in rows:
        if row['mode']=='local-abort-drain':
            assert row.get('reconciliationFailure')=='native_sent_capture_mismatch',row
        else:assert 'reconciled' in row,row
    print(json.dumps({'capture':stats,'controls':rows,'boundary':'native/captured TCP sequence payload only; loopback offloads unchanged'},indent=2))


if __name__=='__main__':main()

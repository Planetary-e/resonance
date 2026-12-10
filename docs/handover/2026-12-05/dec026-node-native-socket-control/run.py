"""Two real Node sockets, their inherited-FD kernel observer, and independent capture."""
import importlib.util,json,platform,select,socket,struct,subprocess,threading,time
from pathlib import Path
PORT=49189
spec=importlib.util.spec_from_file_location('earlier','/previous/linux.py')
earlier=importlib.util.module_from_spec(spec);spec.loader.exec_module(earlier)


def line(process):
    assert select.select([process.stdout],[],[],5)[0], 'Bounded IPC wait expired'
    text=process.stdout.readline()
    assert text, 'Node ended before expected record: '+process.stderr.read()
    return json.loads(text)


def control(mode):
    listener=socket.socket();listener.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
    listener.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,4096)
    listener.bind(('127.0.0.1',PORT));listener.listen(1);listener.settimeout(3)
    process=subprocess.Popen(['node','/fixture/client.cjs',mode],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1)
    peer=None
    try:
        peer,_=listener.accept();listener.close();peer.settimeout(3)
        initial=line(process);pending=line(process)
        assert pending['phase']=='pending' and pending['bytesWritten']==pending['requested']==1048576
        assert pending['writeReturned'] is False and pending['callbackState']=='pending'
        native=pending['native'];assert native['outq']>=native['unsent']>0
        before=earlier.snapshot(peer);received=0
        if mode=='reset':
            peer.setsockopt(socket.SOL_SOCKET,socket.SO_LINGER,struct.pack('ii',1,0));peer.close();peer=None
        else:
            deadline=time.monotonic()+3
            while received < pending['requested']:
                assert time.monotonic()<deadline,'Bounded receiver drain expired'
                data=peer.recv(min(65536,pending['requested']-received));assert data
                received+=len(data)
        process.stdin.write(mode+'\n');process.stdin.flush()
        records=[initial,pending]
        if mode=='drain':
            drained=line(process);assert drained['phase']=='drained'
            assert peer.recv(1)==b'';peer.close();peer=None
            records.append(drained)
        records.append(line(process))
        _,stderr=process.communicate(timeout=3)
        assert process.returncode==0,stderr
        return {'mode':mode,'port':pending['port'],'records':records,'receiver_before':before,'application_received':received}
    finally:
        if peer is not None:peer.close()
        listener.close()
        if process.poll() is None:process.kill();process.communicate()


class Capture:
    """Independent AF_PACKET receiver; no setuid/setgid or tracing capability."""
    def __init__(self,path):
        self.socket=socket.socket(socket.AF_PACKET,socket.SOCK_RAW,socket.htons(0x0800))
        self.socket.bind(('lo',0));self.socket.settimeout(.05)
        self.socket.setsockopt(socket.SOL_SOCKET,socket.SO_RCVBUF,1048576)
        self.file=open(path,'wb');self.file.write(struct.pack('<IHHIIII',0xa1b2c3d4,2,4,0,0,128,1))
        self.stop=threading.Event();self.errors=[];self.count=0;self.outgoing=0
        self.thread=threading.Thread(target=self.collect);self.thread.start()
    def collect(self):
        try:
            while not self.stop.is_set():
                try: packet,address=self.socket.recvfrom(65536)
                except TimeoutError:continue
                if address[2]==socket.PACKET_OUTGOING:
                    self.outgoing+=1;continue
                # The namespace contains only this fixture. Fail on any unscoped IP traffic.
                assert packet[12:14]==b'\x08\x00'
                ip=packet[14:];ihl=(ip[0]&15)*4
                assert ip[9]==6 and ip[12:16]==ip[16:20]==socket.inet_aton('127.0.0.1')
                src,dst=struct.unpack_from('!HH',ip,ihl)
                assert PORT in (src,dst)
                stamp=time.time_ns()//1000
                self.file.write(struct.pack('<IIII',stamp//1000000,stamp%1000000,min(len(packet),128),len(packet)))
                self.file.write(packet[:128]);self.count+=1
        except BaseException as error:self.errors.append(str(error))
    def finish(self):
        self.stop.set();self.thread.join(timeout=1);assert not self.thread.is_alive()
        stats=self.socket.getsockopt(263,6,8) # SOL_PACKET / PACKET_STATISTICS
        packets,drops=struct.unpack('II',stats)
        self.socket.close();self.file.close()
        assert not self.errors,self.errors
        assert drops==0 and self.count>0
        return {'received':self.count,'kernel_packets':packets,'kernel_drops':drops,'skipped_outgoing':self.outgoing,
                'scope':'AF_PACKET bound to lo; IPv4 TCP 127.0.0.1:49189 only; fail on unexpected IP traffic'}


def main():
    subprocess.run(['cc','-Wall','-Wextra','-Werror','-O2','/fixture/socket-observer.c','-o','/tmp/socket-observer'],check=True)
    path='/tmp/node.pcap';capture=Capture(path)
    try:
        rows=[control('reset'),control('drain')];time.sleep(.15)
    finally:stats=capture.finish()
    packets=earlier.capture_rows(path);assert set(packets)=={r['port'] for r in rows}
    for row in rows:
        row['packet']=packets[row['port']]
        from audit import check
        check(row)
    assert stats['received']==stats['kernel_packets']==sum(row['packet'][direction]['packets'] for row in rows for direction in ('send','receive'))
    result={'platform':platform.platform(),'capture_stats':stats,'controls':rows}
    print(json.dumps(result,indent=2),flush=True)


if __name__=='__main__':main()

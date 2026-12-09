"""Read the Ethernet/IPv4/IPv6 loopback format used by the desktop runner."""
if not __debug__:
    raise RuntimeError('Physical packet capture requires Python assertions enabled')

import ipaddress
import struct

import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(ROOT/'docs/handover/2026-12-04/dec026-desktop-packet-smoke'))
from tcp_lifetimes import CaptureAmbiguity, TcpLifetimes


def endpoints(row):return ((row['localAddress'],row['localPort']),(row['remoteAddress'],row['remotePort']))


def read_tcp_capture(pcap, strict_mtu=True):
    packets = {}
    count = 0
    lifetimes = TcpLifetimes()
    header = pcap.read(24)
    endian = {'d4c3b2a1':'<','a1b2c3d4':'>','4d3cb2a1':'<','a1b23c4d':'>'}[header[:4].hex()]
    assert struct.unpack_from(endian+'I',header,20)[0] == 1
    while record := pcap.read(16):
        _, _, captured, original = struct.unpack(endian+'IIII',record)
        packet = pcap.read(captured)
        ethertype = packet[12:14]
        ip = packet[14:]
        if ethertype == bytes.fromhex('0800'):
            ihl = (ip[0] & 15)*4
            size = struct.unpack_from('!H',ip,2)[0]
            assert ip[9] == 6 and not struct.unpack_from('!H',ip,6)[0] & 0x3fff
            src, dst = ip[12:16],ip[16:20]
        elif ethertype == bytes.fromhex('86dd'):
            ihl = 40
            size = 40 + struct.unpack_from('!H',ip,4)[0]
            assert ip[6] == 6, 'Unsupported IPv6 extension'
            src, dst = ip[8:24],ip[24:40]
        else:
            raise ValueError(f'Unexpected EtherType {ethertype.hex()}')
        assert len(packet) == captured and original == size + 14 and (not strict_mtu or size <= 1500)
        tcp = ip[ihl:]
        sport,dport,seq = struct.unpack_from('!HHI',tcp)
        thl,flags = (tcp[12] >> 4)*4,tcp[13]
        length = size-ihl-thl
        assert length>=0 and len(tcp)>=thl
        direction = ((str(ipaddress.ip_address(src)),sport),(str(ipaddress.ip_address(dst)),dport))
        seconds, fraction = struct.unpack_from(endian+'II', record)
        if header[:4].hex() not in ('d4c3b2a1','a1b2c3d4'):
            raise CaptureAmbiguity('Expected microsecond timestamps')
        time_us = seconds * 1000000 + fraction
        ack = struct.unpack_from('!I', tcp, 8)[0]
        lifetime = lifetimes.observe(direction, time_us, seq, ack, flags, length)
        item = packets.setdefault((lifetime, direction),
            {'count':0,'ip':0,'headers':0,'ack_only':0,'ack_only_ip':0,'payload':0,'ranges':[],'trace':[]})
        if flags & 2:
            initial = (seq+1)&0xffffffff
            assert item.setdefault('initial',initial)==initial
        if length:
            start = (seq-item['initial'])&0xffffffff
            item['ranges'].append((start,start+length))
        item['trace'].append({'time_us':time_us,
                              'seq':seq,'ack':ack,'flags':flags,'payload':length})
        item['count'] += 1
        item['ip'] += size
        item['headers'] += ihl+thl
        item['payload'] += length
        if flags==16 and length==0:
            item['ack_only'] += 1
            item['ack_only_ip'] += size
        count += 1

    for item in packets.values():
        assert 'initial' in item
        end = 0
        for start, stop in sorted(item.pop('ranges')):
            assert start <= end, 'Gap in TCP sequence coverage'
            end = max(end,stop)
        item['unique'] = end
        item['repeated_payload'] = item['payload']-end
        assert item['ip'] == item['headers']+item['payload']
    return count, packets, lifetimes


def take_connection(packets, lifetimes, consumed, direction, observed_at, closed_at):
    lifetime = lifetimes.match(direction, observed_at, closed_at)
    keys = [(lifetime, direction), (lifetime, direction[::-1])]
    if any(key in consumed or key not in packets for key in keys):
        raise CaptureAmbiguity('Connection already matched or missing directional packets')
    consumed.update(keys)
    return [packets[key] for key in keys]



class TcpdumpCapture:
    """Established libpcap collector used by the integrated Linux runner."""
    def __init__(self,path,maximum_records=1000000):
        import subprocess
        self.maximum_records=maximum_records
        self.command=['tcpdump','-Z','root','--immediate-mode','-p','-U','-B','4096','-i','lo','-s','160',
                      '-c',str(maximum_records),'-w',str(path),'tcp']
        self.process=subprocess.Popen(self.command,stderr=subprocess.PIPE,text=True)
        ready=self.process.stderr.readline()
        assert 'listening on lo' in ready,ready
    def finish(self):
        import re,signal
        if self.process.poll() is None:self.process.send_signal(signal.SIGINT)
        _,stats=self.process.communicate(timeout=3)
        captured=re.search(r'^(\d+) packets captured',stats,re.M)
        dropped=re.search(r'^(\d+) packets dropped by kernel',stats,re.M)
        assert self.process.returncode==0 and captured and dropped,stats
        count=int(captured[1]);drops=int(dropped[1])
        assert 0<count<self.maximum_records and drops==0,(count,drops)
        return {'records':count,'kernelDrops':drops,'timestamps':'libpcap-kernel','bufferKiB':4096,'stats':stats}


def require_isolated_loopback():
    import json,subprocess
    interfaces=json.loads(subprocess.check_output(['ip','-j','address','show'],text=True))
    assert any(row['ifname']=='lo' for row in interfaces)
    assert all(row['ifname']=='lo' or ('UP' not in row['flags'] and not row.get('addr_info')) for row in interfaces), 'Non-loopback interface is configured/active'
    return [row['ifname'] for row in interfaces]


def packet_metadata(path):
    """Retain network headers and lengths only, never TCP payload/auth/API data."""
    with open(path,'rb') as file:
        header=file.read(24);endian={'d4c3b2a1':'<','a1b2c3d4':'>'}[header[:4].hex()]
        records=[]
        while raw:=file.read(16):
            seconds,micros,captured,original=struct.unpack(endian+'IIII',raw)
            packet=file.read(captured);assert len(packet)==captured
            assert packet[12:14] in (b'\x08\x00',b'\x86\xdd')
            ihl=(packet[14]&15)*4 if packet[12:14]==b'\x08\x00' else 40
            tcp=14+ihl;thl=(packet[tcp+12]>>4)*4
            assert len(packet)>=tcp+thl
            records.append({'seconds':seconds,'micros':micros,'originalBytes':original,'headersHex':packet[:tcp+thl].hex()})
    return {'schemaVersion':1,'pcapHeaderHex':header.hex(),'records':records,'boundary':'Ethernet/IP/TCP headers only; no TCP payload bytes'}


def read_packet_metadata(metadata,strict_mtu=True):
    import io
    assert metadata.get('schemaVersion')==1
    header=bytes.fromhex(metadata['pcapHeaderHex']);endian={'d4c3b2a1':'<','a1b2c3d4':'>'}[header[:4].hex()]
    output=io.BytesIO();output.write(header)
    for record in metadata['records']:
        packet=bytes.fromhex(record['headersHex'])
        assert packet[12:14] in (b'\x08\x00',b'\x86\xdd')
        ihl=(packet[14]&15)*4 if packet[12:14]==b'\x08\x00' else 40
        tcp=14+ihl;thl=(packet[tcp+12]>>4)*4
        assert len(packet)==tcp+thl,'Payload found in supposedly header-only evidence'
        output.write(struct.pack(endian+'IIII',record['seconds'],record['micros'],len(packet),record['originalBytes']));output.write(packet)
    output.seek(0);return read_tcp_capture(output,strict_mtu=strict_mtu)

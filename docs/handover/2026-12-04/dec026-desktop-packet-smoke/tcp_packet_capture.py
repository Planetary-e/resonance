"""Read the Ethernet/IPv4/IPv6 loopback format used by the desktop runner."""
import ipaddress
import struct

from tcp_lifetimes import CaptureAmbiguity, TcpLifetimes


def read_tcp_capture(pcap):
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
        assert len(packet) == captured and original == size + 14 and size <= 1500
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

"""Reconcile independently captured packets to the existing two-hop WSS test."""
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import struct
import subprocess
import sys
import time

mode = sys.argv[1]
assert mode in ('baseline', 'one-drop')
subprocess.run(['ip', 'link', 'set', 'dev', 'lo', 'mtu', '1500'], check=True)
subprocess.run(['ethtool', '-K', 'lo', 'tso', 'off', 'gso', 'off', 'gro', 'off'], check=True)
settings = subprocess.check_output(['ethtool', '-k', 'lo'], text=True)
for field in ('tcp-segmentation-offload', 'generic-segmentation-offload', 'generic-receive-offload'):
    assert f'{field}: off' in settings
if mode == 'one-drop':
    subprocess.run(['iptables', '-w', '-A', 'INPUT', '-i', 'lo', '-p', 'tcp', '--tcp-flags',
                    'SYN,FIN,RST', 'NONE', '-m', 'length', '--length', '170:1500',
                    '-m', 'statistic', '--mode', 'nth', '--every', '10000', '--packet', '0',
                    '-j', 'DROP'], check=True)
fixture = Path('packages/eval/src/__tests__/client-held-integrated-resources.test.ts')
source = fixture.read_text()
needle = '      const signed = events.filter(event => event.observerRole'
assert source.count(needle) == 1
fixture.write_text(source.replace(needle, """      const { writeFileSync } = await import('node:fs');
      writeFileSync('/tmp/edges.json', JSON.stringify(proxies.map(proxy => proxy.snapshot().connections)));
""" + needle))
proxy = Path('packages/eval/src/client-held-integrated-network.ts')
proxy_source = proxy.read_text()
counter_point = '    record.clientBytesRead = front.bytesRead;'
assert proxy_source.count(counter_point) == 1
proxy.write_text(proxy_source.replace(counter_point, '''
    Object.assign(record, {
      diagnosticBackBytesRead: back.bytesRead,
      diagnosticBackBytesWritten: back.bytesWritten,
    });
''' + counter_point))
capture = subprocess.Popen(['tcpdump','-Z','root','--immediate-mode','-p','-U','-i','lo','-s','160',
                            '-w','/tmp/wss.pcap','tcp'], stderr=subprocess.PIPE, text=True)
try:
    ready = capture.stderr.readline()
    assert 'listening on lo' in ready, ready
    subprocess.run(['./node_modules/.bin/vitest','run','--maxWorkers=1',str(fixture),
                    '-t','reconciles actual two-hop private WSS'], check=True, timeout=60,
                   env={**os.environ,'NODE_EXTRA_CA_CERTS':'/app/packages/relay/src/__tests__/fixtures/tls/test-ca.crt'})
finally:
    time.sleep(.25)
    capture.send_signal(signal.SIGINT)
    _, stats = capture.communicate(timeout=6)
    print(stats.strip(), flush=True)
assert capture.returncode == 0 and re.search(r'^0 packets dropped by kernel', stats, re.M)

def normalize(address):
    return str(ipaddress.ip_address(address))

def endpoints(tuple_):
    return ((normalize(tuple_['localAddress']), tuple_['localPort']),
            (normalize(tuple_['remoteAddress']), tuple_['remotePort']))

packets = {}
count = 0
with open('/tmp/wss.pcap','rb') as pcap:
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
        item = packets.setdefault(direction,{'count':0,'ip':0,'headers':0,'ack_only':0,'ack_only_ip':0,'payload':0,'ranges':[],'trace':[]})
        if flags & 2:
            initial = (seq+1)&0xffffffff
            assert item.setdefault('initial',initial)==initial
        if length:
            start = (seq-item['initial'])&0xffffffff
            item['ranges'].append((start,start+length))
        seconds, fraction = struct.unpack_from(endian+'II',record)
        assert header[:4].hex() in ('d4c3b2a1','a1b2c3d4'), 'Expected microsecond timestamps'
        ack = struct.unpack_from('!I',tcp,8)[0]
        item['trace'].append({'time_us':seconds*1000000+fraction,
                              'seq':seq,'ack':ack,'flags':flags,'payload':length})
        item['count'] += 1
        item['ip'] += size
        item['headers'] += ihl+thl
        item['payload'] += length
        if flags==16 and length==0:
            item['ack_only'] += 1
            item['ack_only_ip'] += size
        count += 1

assert int(re.search(r'^(\d+) packets captured',stats,re.M)[1]) == count
for item in packets.values():
    assert 'initial' in item
    end = 0
    for start, stop in sorted(item.pop('ranges')):
        assert start <= end, 'Gap in TCP sequence coverage'
        end = max(end,stop)
    item['unique'] = end
    item['repeated_payload'] = item['payload']-end
    assert item['ip'] == item['headers']+item['payload']


def relate_read_tail(local, remote, read_bytes, closed_at):
    # The captured stream has already passed gap-free sequence validation.
    end = remote['unique']
    if end <= read_bytes:
        return None
    local_tail = local['trace']
    remote_tail = remote['trace']
    data = [packet for packet in remote_tail if packet['payload']]
    if not data:
        return None
    final = data[-1]
    first = (final['seq'] - remote['initial']) & 0xffffffff
    if first != read_bytes or first + final['payload'] != end:
        return None
    if final['time_us'] > closed_at:
        return None

    fin_sent = any(packet['flags'] & 1 and packet['time_us'] <= final['time_us']
                   for packet in local_tail)
    reset_after = any(packet['flags'] & 4 and packet['time_us'] >= final['time_us']
                      for packet in local_tail)
    fin_after = any(packet['flags'] & 1 and packet['time_us'] >= final['time_us']
                    for packet in local_tail)
    covered_by_ack = any(
        packet['flags'] & 16 and packet['time_us'] >= final['time_us']
        and ((packet['ack'] - remote['initial']) & 0xffffffff) in (end, end + 1)
        for packet in local_tail
    )
    if fin_sent and reset_after:
        disposition = 'shutdown-reset-with-unread-payload'
    elif fin_after and covered_by_ack:
        disposition = 'shutdown-acknowledged-but-unread-payload'
    else:
        return None
    return {'unread_payload_bytes':end-read_bytes, 'disposition':disposition}


rows = []
mismatches = []
explained = []
consumed = set()
for relay, connections in enumerate(json.loads(Path('/tmp/edges.json').read_text())):
    for row in connections:
        assert row['complete'] and row['backendConnected']
        pairs = {}
        for edge,key in [('front','clientTuple'),('back','relayTuple')]:
            forward = endpoints(row[key])
            reverse = forward[::-1]
            assert forward not in consumed and reverse not in consumed
            consumed.update([forward,reverse])
            directions = list(map(packets.__getitem__,[forward,reverse]))
            pairs[edge] = {field:sum(value[field] for value in directions)
                           for field in directions[0] if field not in ('trace','initial')}
            local_read, local_written = directions[1]['unique'], directions[0]['unique']
            expected_read = row['clientBytesRead'] if edge == 'front' else row['diagnosticBackBytesRead']
            expected_written = row['clientBytesWritten'] if edge == 'front' else row['diagnosticBackBytesWritten']
            pairs[edge].update(measured_read=local_read, measured_written=local_written,
                               expected_read=expected_read,expected_written=expected_written)
            if (local_read,local_written) != (expected_read,expected_written):
                tails = []
                for item,peer in ((directions[0],directions[1]),(directions[1],directions[0])):
                    tails.append([{'us_before_proxy_close':row['closedAtMicros']-packet['time_us'],
                                   'seq_relative':((packet['seq']-item['initial']+2**31)%2**32)-2**31,
                                   'ack_relative':((packet['ack']-peer['initial']+2**31)%2**32)-2**31 if packet['flags']&16 else None,
                                   'flags':packet['flags'],'payload':packet['payload']}
                                  for packet in item['trace'][-6:]])
                difference = {'relay':relay,'connection':row['connectionId'],'edge':edge,
                              'counters':pairs[edge],'tail_local_then_remote':tails}
                closure = None
                if edge == 'back' and local_written == expected_written:
                    closure = relate_read_tail(*directions, expected_read, row['closedAtMicros'])
                if closure:
                    explained.append({**difference, **closure})
                else:
                    mismatches.append(difference)
        assert pairs['front']['expected_read'] == pairs['back']['expected_written']
        assert pairs['back']['expected_read'] == pairs['front']['expected_written']
        rows.append({'relay':relay,'connection':row['connectionId'],'accounted_stream':row['authoritativeBytes'],'front_read':row['clientBytesRead'],'front_written':row['clientBytesWritten'],**pairs})
assert consumed == set(packets), 'Unexpected or missing connections'
drops = 0
if mode == 'one-drop':
    counters = subprocess.check_output(['iptables','-w','-L','INPUT','-v','-n','-x'],text=True)
    rule = re.search(r'^\s*(\d+)\s+(\d+)\s+DROP\b',counters,re.M)
    assert rule is not None
    drops = int(rule[1])
    assert drops == 1
else:
    assert all(row[edge]['repeated_payload'] == 0 for row in rows for edge in ('front','back'))
totals = {edge:{field:sum(row[edge][field] for row in rows) for field in rows[0][edge]} for edge in ('front','back')}
if mode == 'one-drop':
    assert totals['front']['repeated_payload'] + totals['back']['repeated_payload'] > 0
print(json.dumps({'profile':mode,'application_test':'pass','captured_packets':count,'intentional_drops':drops,
                  'all_observed_ip_bytes':sum(edge['ip'] for edge in totals.values()),
                  'total':totals,'connections':rows,'classified_shutdown':explained,'unexplained':mismatches},indent=2))
assert not mismatches, 'Approved packet reconciliation failed'

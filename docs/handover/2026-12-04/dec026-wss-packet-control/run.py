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
        item = packets.setdefault(direction,{'count':0,'ip':0,'headers':0,'ack_only':0,'ack_only_ip':0,'payload':0,'ranges':[]})
        if flags & 2:
            initial = (seq+1)&0xffffffff
            assert item.setdefault('initial',initial)==initial
        if length:
            start = (seq-item['initial'])&0xffffffff
            item['ranges'].append((start,start+length))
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
    del item['initial']

rows = []
mismatches = []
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
            pairs[edge] = {field:sum(value[field] for value in directions) for field in directions[0]}
            pairs[edge]['towards_proxy_or_backend'] = directions[1 if edge == 'front' else 0]['unique']
            pairs[edge]['from_proxy_or_backend'] = directions[0 if edge == 'front' else 1]['unique']
            if pairs[edge]['unique'] != row['authoritativeBytes']:
                mismatches.append({'relay':relay, 'connection':row['connectionId'], 'edge':edge,
                                   'observed':pairs[edge]['unique'], 'socket':row['authoritativeBytes']})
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
                  'total':totals,'connections':rows,'mismatches':mismatches},indent=2))
assert not mismatches, 'Frozen stream reconciliation gate failed'

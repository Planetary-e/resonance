import json, re, signal, struct, subprocess, time

rule = ['iptables', '-w', '-A', 'INPUT', '-i', 'lo', '-p', 'tcp',
        '--dport', '49187', '-m', 'length', '--length', '1040:1200',
        '-m', 'statistic', '--mode', 'nth', '--every', '2', '--packet', '0', '-j', 'DROP']
subprocess.run(rule, check=True)
path = '/tmp/fixture.pcap'
flt = 'ip and tcp and src host 127.0.0.1 and dst host 127.0.0.1 and port 49187'
capture = subprocess.Popen(['tcpdump', '--immediate-mode', '-p', '-U', '-i', 'lo', '-s', '128', '-w', path, flt], stderr=subprocess.PIPE, text=True)
try:
    ready = capture.stderr.readline()
    assert 'listening on lo' in ready, ready
    print(subprocess.check_output(['python3', '/fixture/fixture.py'], text=True, timeout=12).strip())
    time.sleep(0.25)
finally:
    if capture.poll() is None: capture.send_signal(signal.SIGINT)
    _, stats = capture.communicate(timeout=6)
    print(stats.strip())
assert re.search(r'^[1-9][0-9]* packets captured', stats, re.M), stats
assert capture.returncode == 0 and re.search(r'^0 packets dropped by kernel', stats, re.M)

with open(path, 'rb') as pcap:
    header = pcap.read(24)
    endian = {'d4c3b2a1':'<', 'a1b2c3d4':'>', '4d3cb2a1':'<', 'a1b23c4d':'>'}[header[:4].hex()]
    assert struct.unpack_from(endian+'I', header, 20)[0] == 1, 'Expected Ethernet-framed loopback'
    flows = {}
    while record := pcap.read(16):
        _, _, captured, original = struct.unpack(endian+'IIII', record)
        packet = pcap.read(captured)
        assert len(packet) == captured and packet[12:14] == b'\x08\x00'
        ip = packet[14:]
        ihl = (ip[0] & 15) * 4
        size = struct.unpack_from('!H', ip, 2)[0]
        assert original == size + 14 and ip[9] == 6 and not struct.unpack_from('!H', ip, 6)[0] & 0x3fff
        tcp = ip[ihl:]
        src, dst, seq = struct.unpack_from('!HHI', tcp)
        thl, flags = (tcp[12] >> 4) * 4, tcp[13]
        length = size - ihl - thl
        assert length >= 0 and len(tcp) >= thl and 49187 in (src,dst)
        direction = 'server_to_client' if src == 49187 else 'client_to_server'
        out = flows.setdefault(direction,{'packets':0,'ip_bytes':0,'ip_header_bytes':0,'tcp_header_bytes':0,'ack_only_packets':0,'ack_only_ip_bytes':0,'payload_bytes':0,'data_spans':[]})
        out['packets'] += 1
        out['ip_bytes'] += size
        out['ip_header_bytes'] += ihl
        out['tcp_header_bytes'] += thl
        out['payload_bytes'] += length
        if flags == 16 and length == 0:
            out['ack_only_packets'] += 1
            out['ack_only_ip_bytes'] += size
        if flags & 2:
            assert 'initial' not in out
            out['initial'] = (seq + 1) & 0xffffffff
        if length:
            start = (seq-out['initial']) & 0xffffffff
            out['data_spans'].append((start,start+length))

for name, expected in [('client_to_server',1000),('server_to_client',4096)]:
    out=flows[name]
    out.pop('initial')
    end=0
    for start, stop in sorted(out['data_spans']):
        assert start <= end and stop <= expected
        end = max(end,stop)
    assert end == expected
    assert out['ip_bytes'] == out['ip_header_bytes'] + out['tcp_header_bytes'] + out['payload_bytes']
    out['unique_payload_bytes'] = end
    out['repeated_sequence_payload_bytes'] = out['payload_bytes'] - end
print(json.dumps(flows, indent=2))

rule_state = subprocess.check_output(['iptables', '-w', '-L', 'INPUT', '-v', '-n', '-x'], text=True)
print(rule_state)
drop = re.search(r'^\s*1\s+(\d+)\s+DROP\b', rule_state, re.M)
assert drop and 1040 <= int(drop[1]) <= 1200, 'Expected exactly one discarded packet'
assert flows['client_to_server']['data_spans'] == [(0, 1000), (0, 1000)]
assert flows['client_to_server']['repeated_sequence_payload_bytes'] == 1000
assert flows['server_to_client']['repeated_sequence_payload_bytes'] == 0

"""Bounded isolated Linux loopback write-disposition controls; no external traffic."""
import array, copy, fcntl, json, os, platform, re, signal, socket, struct, subprocess, time
from pathlib import Path
PORT = 49189
SIOCOUTQ, SIOCOUTQNSD = 0x5411, 0x894B


def ioctl_int(sock, option):
    value = array.array('i', [0])
    fcntl.ioctl(sock, option, value, True)
    return value[0]


def snapshot(sock):
    info = sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 256)
    assert len(info) >= 216, len(info)
    return {'state': info[0], 'outq': ioctl_int(sock, SIOCOUTQ),
            'unsent': ioctl_int(sock, SIOCOUTQNSD),
            'tcp_unacked_segments': struct.unpack_from('=I', info, 24)[0],
            'tcp_notsent_bytes': struct.unpack_from('=I', info, 144)[0],
            'tcp_bytes_acked': struct.unpack_from('=Q', info, 120)[0],
            'tcp_bytes_received': struct.unpack_from('=Q', info, 128)[0],
            'tcp_bytes_sent': struct.unpack_from('=Q', info, 200)[0],
            'tcp_bytes_retrans': struct.unpack_from('=Q', info, 208)[0]}


def until(predicate, seconds=2):
    limit = time.monotonic() + seconds
    while time.monotonic() < limit:
        if predicate(): return
        time.sleep(.001)
    raise AssertionError('Bounded control wait timed out')


def connected():
    listener = socket.socket()
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
    listener.bind(('127.0.0.1', PORT)); listener.listen(1)
    client = socket.socket()
    client.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 8192)
    client.setsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG, 1024)
    client.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    client.connect(('127.0.0.1', PORT))
    server, _ = listener.accept(); listener.close()
    client.setblocking(False); server.setblocking(False)
    return client, server


def control(name, size, disposition):
    client, server = connected()
    try:
        row = {'name': name, 'port': client.getsockname()[1], 'requested': size,
               'disposition': disposition, 'initial': snapshot(client), 'receiver_initial': snapshot(server), 'writes': []}
        accepted = 0
        if disposition == 'delayed-ack':
            server.setsockopt(socket.IPPROTO_TCP, socket.TCP_QUICKACK, 0)
        if disposition == 'reset-before':
            server.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0)); server.close()
            until(lambda: snapshot(client)['state'] == 7)
        while accepted < size:
            try:
                count = client.send(b'x' * (size - accepted))
                assert count > 0
                row['writes'].append({'requested': size - accepted, 'accepted': count})
                accepted += count
            except OSError as error:
                row['writes'].append({'requested': size - accepted, 'accepted': 0, 'errno': error.errno})
                break
        row['accepted'] = accepted
        row['immediate'] = snapshot(client)
        # Observe a stable stalled window or a completed small write.
        time.sleep(.06)
        row['before_disposition'] = snapshot(client)
        row['receiver_before'] = snapshot(server) if server.fileno() >= 0 else None
        received = 0
        if disposition in ('drain', 'reset-after', 'delayed-ack'):
            def drain():
                nonlocal received
                try:
                    data = server.recv(65536)
                    received += len(data)
                except BlockingIOError: pass
                return received == accepted and snapshot(client)['outq'] == 0
            until(drain)
            row['drained'] = snapshot(client)
            row['receiver_drained'] = snapshot(server)
        row['application_received'] = received
        if disposition in ('reset-pending', 'reset-after'):
            server.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0)); server.close()
            until(lambda: snapshot(client)['state'] == 7)
            row['after_reset'] = snapshot(client)
            try:
                row['post_reset_write'] = {'accepted': client.send(b'z')}
            except OSError as error:
                row['post_reset_write'] = {'accepted': 0, 'errno': error.errno}
        elif disposition in ('drain', 'delayed-ack'):
            client.shutdown(socket.SHUT_WR)
            until(lambda: server.recv(1) == b'')
            server.close()
            until(lambda: client.recv(1) == b'')
            row['after_graceful'] = snapshot(client)
        row['final'] = snapshot(client)
        return row
    finally:
        client.close(); server.close()


def capture_rows(path):
    rows = {}
    with open(path, 'rb') as f:
        h = f.read(24)
        endian = {'d4c3b2a1':'<', 'a1b2c3d4':'>'}[h[:4].hex()]
        assert struct.unpack_from(endian+'I', h, 20)[0] == 1
        while record := f.read(16):
            _, _, caplen, original = struct.unpack(endian+'IIII', record)
            packet = f.read(caplen)
            assert len(packet) == caplen and packet[12:14] == b'\x08\x00'
            ip = packet[14:]; ihl = (ip[0] & 15)*4
            assert ip[9] == 6 and not struct.unpack_from('!H', ip, 6)[0] & 0x3fff
            assert ip[12:16] == ip[16:20] == socket.inet_aton('127.0.0.1')
            size = struct.unpack_from('!H', ip, 2)[0]
            tcp = ip[ihl:]; src, dst, seq, ack = struct.unpack_from('!HHII', tcp)
            assert PORT in (src, dst) and original == size + 14
            thl = (tcp[12] >> 4)*4; flags = tcp[13]; length = size-ihl-thl
            assert length >= 0 and len(tcp) >= thl
            port = dst if src == PORT else src
            direction = 'receive' if src == PORT else 'send'
            row = rows.setdefault(port, {'send': [], 'receive': []})
            row[direction].append({'seq':seq, 'ack':ack, 'flags':flags, 'payload':length})
    for row in rows.values():
        for direction in ('send', 'receive'):
            packets = row[direction]
            syn = [p for p in packets if p['flags'] & 2]
            assert len(syn) == 1
            base = (syn[0]['seq']+1) % 2**32
            ranges = sorted(((p['seq']-base) % 2**32, p['payload']) for p in packets if p['payload'])
            end = 0
            for start, count in ranges:
                assert start <= end, 'Missing captured sequence range'
                end = max(end, start+count)
            row[direction] = {'packets':len(packets), 'unique':end,
                              'payload':sum(p['payload'] for p in packets),
                              'repeat':sum(p['payload'] for p in packets)-end,
                              'reset_packets':sum(bool(p['flags'] & 4) for p in packets),
                              'events':[{**p, 'seq_relative':(p['seq']-base) % 2**32} for p in packets]}
    return rows


def verify(row):
    accepted = row['accepted']; before = row['before_disposition']; initial = row['initial']
    assert accepted == sum(w['accepted'] for w in row['writes'])
    if row['name'] in ('drained-24','drained-44','reset-after-emission','emitted-awaiting-ack'):
        assert accepted == row['requested']
    if row['name'] == 'pending-drain':
        assert before['unsent'] > 0 and accepted < row['requested']
    if row['name'] == 'pending-reset-other-size':
        assert accepted == row['requested']
    assert before['unsent'] == before['tcp_notsent_bytes']
    wire = row['packet']['send']
    sent = row['final']['tcp_bytes_sent']-initial['tcp_bytes_sent']
    retrans = row['final']['tcp_bytes_retrans']-initial['tcp_bytes_retrans']
    acked = before['tcp_bytes_acked']-initial['tcp_bytes_acked']
    if row['disposition'] != 'reset-before':
        # Valid only before reset while this established connection has never lost data.
        assert accepted == acked + before['outq']
        assert 0 <= before['unsent'] <= before['outq']
    assert wire['payload'] == sent and wire['repeat'] == retrans
    assert wire['unique'] == sent-retrans
    if row['disposition'] == 'delayed-ack':
        assert row['immediate']['outq'] == accepted and row['immediate']['unsent'] == 0
        assert row['immediate']['tcp_unacked_segments'] > 0
    if row['disposition'] == 'reset-pending':
        assert before['unsent'] > 0 and before['outq'] > 0
        assert row['application_received'] == 0 and accepted > wire['unique']
        assert row['after_reset']['state'] == 7
        assert row['packet']['receive']['reset_packets'] >= 1
        assert row['post_reset_write']['accepted'] == 0
    elif row['disposition'] in ('drain', 'reset-after', 'delayed-ack'):
        assert row['application_received'] == accepted == wire['unique']
        assert row['drained']['outq'] == row['drained']['unsent'] == 0
        assert row['receiver_drained']['tcp_bytes_received']-row['receiver_initial']['tcp_bytes_received'] == accepted
    elif row['disposition'] == 'reset-before':
        assert accepted == wire['unique'] == 0
        assert row['writes'][0]['errno'] != 0
    return {'accepted':accepted, 'wire_unique':wire['unique'], 'never_emitted':accepted-wire['unique'],
            'before_unsent':before['unsent'], 'before_outstanding':before['outq'],
            'before_emitted_unacked':before['outq']-before['unsent']}


def main():
    path = '/tmp/socket-control.pcap'
    command = ['tcpdump','--immediate-mode','-p','-U','-i','lo','-s','128','-w',path,
               f'ip and tcp and src host 127.0.0.1 and dst host 127.0.0.1 and port {PORT}']
    capture = subprocess.Popen(command, stderr=subprocess.PIPE, text=True)
    ready = capture.stderr.readline()
    assert 'listening on lo' in ready, ready
    rows = []
    try:
        for name,size,mode in [('drained-24',24,'drain'), ('drained-44',44,'drain'),
                               ('pending-drain',1048576,'drain'), ('pending-reset',1048576,'reset-pending'),
                               ('pending-reset-other-size',8192,'reset-pending'),
                               ('emitted-awaiting-ack',512,'delayed-ack'),
                               ('reset-before-write',44,'reset-before'), ('reset-after-emission',44,'reset-after')]:
            rows.append(control(name,size,mode))
        time.sleep(.15)
    finally:
        capture.send_signal(signal.SIGINT)
        _, stats = capture.communicate(timeout=3)
    assert capture.returncode == 0 and re.search(r'^0 packets dropped by kernel',stats,re.M), stats
    packets = capture_rows(path)
    assert len(packets) == len(rows) and set(packets) == {r['port'] for r in rows}
    for row in rows:
        row['packet'] = packets[row['port']]
        try: row['verified'] = verify(row)
        except AssertionError:
            print(json.dumps({'failed_control': row}, indent=2), flush=True)
            raise
    print(json.dumps({'platform':platform.platform(), 'capture_command':command, 'capture_stats':stats,
                      'controls':rows, 'qualification':'synthetic socket accounting only; historical 380 bytes remain unknown'},indent=2))


if __name__ == '__main__': main()

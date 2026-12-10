"""Reconcile independently captured packets to the existing two-hop WSS test."""
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from tcp_lifetimes import CaptureAmbiguity
from tcp_packet_capture import read_tcp_capture, take_connection

from desktop_supervisor import wait_for_evaluator

mode = 'desktop-coverage-diagnostic'
run = subprocess.run
def git(*args, **kwargs):
    return subprocess.check_output(['git', *args], text=True, **kwargs).strip()

run(['git','init','-q'],check=True)
run(['git','add','-f','--pathspec-from-file=/control/paths','--pathspec-file-nul'],check=True)
commit = git('hash-object','-t','commit','-w','/control/commit')
assert commit == Path('/control/commit-id').read_text().strip()
assert git('write-tree') == Path('/control/commit').read_text().splitlines()[0].split()[1]
Path('.git/shallow').write_text(commit + chr(10))
run(['git','update-ref','HEAD',commit],check=True)
run(['ip','link','set','dev','lo','mtu','1500'],check=True)
run(['ethtool','-K','lo','tso','off','gso','off','gro','off'],check=True)
settings = subprocess.check_output(['ethtool','-k','lo'],text=True)
for field in ('tcp-segmentation-offload','generic-segmentation-offload','generic-receive-offload'):
    assert f'{field}: off' in settings
evaluator = Path('packages/eval/src/client-held-integrated-resources.ts')
code = evaluator.read_text()
point = '    const proxySnapshots = runtime.proxies.map(proxy => proxy.snapshot());'
assert code.count(point) == 1
export = """    writeFileSync('/tmp/edges.json', JSON.stringify(proxySnapshots.map(proxy => proxy.connections)));
    writeFileSync('/tmp/locals.json', JSON.stringify(stoppedDesktops.map(desktop => ({ pid: desktop.pid, connections: desktop.localConnections ?? [] }))));
"""
evaluator.write_text(code.replace(point, point + chr(10) + export))
proxy = Path('packages/eval/src/client-held-integrated-network.ts')
proxy_source = proxy.read_text()
counter_point = '    record.clientBytesRead = front.bytesRead;'
assert proxy_source.count(counter_point) == 1
back_connected = "    back.once('connect', () => {"
assert proxy_source.count(back_connected) == 1
proxy_source = proxy_source.replace(back_connected, back_connected + chr(10) +
    '      Object.assign(record, { diagnosticBackConnectedAtMicros: Math.floor((performance.timeOrigin + performance.now()) * 1000) });')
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
    with open('/tmp/desktop.log','w') as log:
        command = ['node','--import','tsx',str(evaluator),'--mode','smoke','--session-preflight',
                   '--root','/tmp/dec026-desktop','--publications','12','--operations','6','--run','1']
        process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
                   env={**os.environ,'NODE_EXTRA_CA_CERTS':'/app/packages/relay/src/__tests__/fixtures/tls/test-ca.crt'})
        result = wait_for_evaluator(process)
finally:
    time.sleep(.25)
    capture.send_signal(signal.SIGINT)
    _, stats = capture.communicate(timeout=6)
    print(stats.strip(), flush=True)
assert capture.returncode == 0 and re.search(r'^0 packets dropped by kernel', stats, re.M)

def safe_error(value):
    safe = ('rate_limited', 'timeout', 'connection_closed', 'admission_refused',
            'no_good_mailbox_match', 'run_incomplete', 'offered_wait_aborted', 'exact_retry_failed')
    return value if value is None or value in safe else 'other'


artifacts = list(Path('/tmp/dec026-desktop/artifacts').glob('*.json'))
print('evaluator_exit', result, 'artifact_names', [file.name for file in artifacts],flush=True)
for file in artifacts:
    if 'seed' in file.name:
        continue
    artifact = json.loads(file.read_text())
    if file.name.startswith('client-held-session-preflight-interruption-'):
        checkpoint = {k: artifact.get(k) for k in ('status', 'cause', 'stage', 'substage',
                      'capturedBeforeAbort', 'capturedBeforeCleanup', 'operations', 'edges', 'phaseElapsedMs', 'phaseHistory', 'schedulers')}
        print(json.dumps({'artifact': file.name, 'interruption': checkpoint}), flush=True)
        continue
    if artifact.get('evaluation'):
        semantic = artifact.get('semantic') or {}
        relay = semantic.get('relay') or {}
        totals = relay.get('totals') or {}
        reason_counts = {}
        for ledger in [relay, *(semantic.get('desktopLocal') or [])]:
            for failure in ledger.get('failures', []):
                reason = failure.get('reason') or 'unknown'
                reason_counts[reason] = reason_counts.get(reason, 0) + 1
        for scope, ledger in [('relay', relay), *[('desktop-local', item) for item in semantic.get('desktopLocal', [])]]:
            by_id = {f"{row['relayIndex']}:{row['connectionId']}": row for row in ledger.get('connections', [])}
            for failure in ledger.get('failures', []):
                key = failure.get('connection')
                row = by_id.get(key, {})
                print(json.dumps({'semantic_failure': {'scope': scope, 'reason': failure.get('reason'),
                      'edge_or_pid': row.get('relayIndex'), 'connection': row.get('connectionId'),
                      'events': row.get('events'), 'socket_bytes': row.get('physicalBytes')}}), flush=True)
        memory = artifact.get('processTree') or {}
        net = artifact.get('network') or {}
        content = artifact.get('content') or {}
        print(json.dumps({'forecast_evidence': {
            'operations': [{k: row.get(k) for k in ('sequence','kind','outcome','latencyMs','offeredWaitMs')} | {'errorClass': safe_error(row.get('errorClass'))}
                           for row in artifact.get('operationRecords', [])],
            'semantic_failure_counts': reason_counts,
            'semantic_valid': relay.get('valid'),
            'semantic_totals': {k: totals.get(k) for k in ('byPhase','costsByPhase','costsByOperationKind','costsByTrafficClass')},
            'admission': artifact.get('admission'),
            'elapsedMs': (artifact.get('achieved') or {}).get('elapsedMs'),
            'memory': {k: memory.get(k) for k in ('peakApplicationRssBytes','peakAggregateRssBytes','startupPeakRssBytes')},
            'network': {k: net.get(k) for k in ('relayEdgeBytes','desktopLocalApiBytes','totalPhysicalBytes','bytesPerGoodOperation')},
            'content': {
                **{k: content.get(k) for k in ('good','submitted','failures')},
                'errors': [safe_error(value) for value in (content.get('errors') or [])],
                'setup': ({k: (content.get('setup') or {}).get(k) for k in ('status','step','offeredWaitMs')}
                          | {'error': safe_error((content.get('setup') or {}).get('error'))}),
                'attempts': [{k: attempt.get(k) for k in ('iteration','good','latencyMs','offeredWaitMs','phases')}
                             for attempt in (content.get('attempts') or [])],
            },
        }}), flush=True)
    operations = artifact.get('operations') or {}
    print(json.dumps({'artifact':file.name,'evaluation':artifact.get('evaluation'),
        'pass':artifact.get('pass'),'operation_counts':{k:v for k,v in operations.items()
        if k in ('good','submitted','failed','inconclusive','successRate')},
        'stage':artifact.get('stage'),'failureClass':safe_error(artifact.get('failureClass')),
        'candidate':artifact.get('candidate')}),flush=True)
if not Path('/tmp/edges.json').exists():
    raise SystemExit('Evaluator produced no closed-flow export. Stop without a forecast.')

def normalize(address):
    return str(ipaddress.ip_address(address))

def endpoints(tuple_):
    return ((normalize(tuple_['localAddress']), tuple_['localPort']),
            (normalize(tuple_['remoteAddress']), tuple_['remotePort']))

with open('/tmp/wss.pcap', 'rb') as pcap:
    count, packets, lifetimes = read_tcp_capture(pcap)
assert int(re.search(r'^(\d+) packets captured', stats, re.M)[1]) == count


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


def diagnose_mappings(edges, locals_):
    failures = 0
    used = set()
    for scope, index, edge, row, socket, observed_at in (
        [('relay', index, edge, row, row[key], at)
         for index, connections in enumerate(edges)
         for row in connections
         for edge, key, at in (
             ('front', 'clientTuple', row['observedAtMicros']),
             ('back', 'relayTuple', row.get('diagnosticBackConnectedAtMicros')),
         )]
        + [('desktop-local', desktop['pid'], 'front', row, row['clientTuple'], row['observedAtMicros'])
           for desktop in locals_ for row in desktop['connections']]
    ):
        if socket and observed_at is not None:
            direction = endpoints(socket)
            candidates = lifetimes.by_tuple.get(tuple(sorted(direction)), ())
            closed_at = row['closedAtMicros']
            try:
                sent, received = take_connection(packets, lifetimes, used, direction, observed_at, closed_at)
                if scope == 'relay' and (row['clientBytesRead'] != row['diagnosticBackBytesWritten']
                        or row['clientBytesWritten'] != row['diagnosticBackBytesRead']):
                    print(json.dumps({'proxy_counter_gap_leg': {
                        'relay': index, 'connection': row['connectionId'], 'leg': edge,
                        'captured_unique_sent': sent['unique'], 'captured_unique_received': received['unique'],
                    }}), flush=True)
                continue
            except CaptureAmbiguity as error:
                reason = str(error)
            flows = [{'closed': item.closed,
                      'syn_minus_socket_us': item.started_at - observed_at,
                      'last_minus_socket_us': item.last_at - observed_at}
                     for item in candidates]
        else:
            reason, flows = 'missing socket tuple or observation timestamp', []
        failures += 1
        print(json.dumps({'packet_mapping_failure': {'scope': scope, 'edge_or_pid': index,
              'leg': edge, 'connection': row['connectionId'], 'reason': reason,
              'flows': flows}}), flush=True)
    print(json.dumps({'packet_mapping_summary': {'failed_legs': failures,
           'matched_directions': len(used), 'captured_directions': len(packets)}}), flush=True)


edges = json.loads(Path('/tmp/edges.json').read_text())
locals_ = json.loads(Path('/tmp/locals.json').read_text())
for relay, connections in enumerate(edges):
    for row in connections:
        if (row['clientBytesRead'] != row['diagnosticBackBytesWritten']
                or row['clientBytesWritten'] != row['diagnosticBackBytesRead']):
            print(json.dumps({'proxy_counter_gap': {
                'relay': relay, 'connection': row['connectionId'],
                'front_read': row['clientBytesRead'], 'front_written': row['clientBytesWritten'],
                'back_read': row['diagnosticBackBytesRead'], 'back_written': row['diagnosticBackBytesWritten'],
            }}), flush=True)
diagnose_mappings(edges, locals_)
rows = []
mismatches = []
explained = []
consumed = set()
for relay, connections in enumerate(edges):
    for row in connections:
        assert row['complete'] and row['backendConnected']
        pairs = {}
        for edge,key in [('front','clientTuple'),('back','relayTuple')]:
            forward = endpoints(row[key])
            observed_at = row['observedAtMicros'] if edge == 'front' else row['diagnosticBackConnectedAtMicros']
            directions = take_connection(packets, lifetimes, consumed, forward, observed_at, row['closedAtMicros'])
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
local_rows = []
for desktop in locals_:
    for row in desktop['connections']:
        forward = endpoints(row['clientTuple'])
        assert row['complete']
        sent, received = take_connection(packets, lifetimes, consumed, forward,
                                         row['observedAtMicros'], row['closedAtMicros'])
        assert (sent['unique'],received['unique']) == (row['clientBytesWritten'],row['clientBytesRead'])
        local_rows.append({'desktop':desktop['pid'],'connection':row['connectionId'],
                           'ip':sent['ip']+received['ip'],
                           'unique':sent['unique']+received['unique']})
assert consumed == set(packets), 'Unexpected or missing connections'
totals = {edge:{field:sum(row[edge][field] for row in rows) for field in rows[0][edge]}
          for edge in ('front','back')}
local_ip = sum(row['ip'] for row in local_rows)
print(json.dumps({'profile':mode,'evaluator_exit':result,'captured_packets':count,
                  'all_observed_ip_bytes':sum(edge['ip'] for edge in totals.values())+local_ip,
                  'mapped_workload_ip_bytes':totals['front']['ip']+local_ip,
                  'artificial_proxy_back_ip_bytes':totals['back']['ip'],
                  'local_http_ip_bytes':local_ip,'local_http_connections':len(local_rows),
                  'total':totals,'connections':rows,'classified_shutdown':explained,
                  'unexplained':mismatches},indent=2))
assert not mismatches, 'Approved packet reconciliation failed'
raise SystemExit(result)

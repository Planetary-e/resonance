"""Explicit offline candidate proof; does not rewrite the original run/result.

Uses native CLOCK_REALTIME initial brackets for native socket/lifetime association,
and a FIN before the captured suffix (possibly after the pre-close native sample).
Never matches by byte residual, nearest time, array order, or expected size.
"""
if not __debug__:raise RuntimeError('Repaired audit requires assertions enabled')
import ipaddress,json,sys
from collections import defaultdict
from pathlib import Path
import native_edge_reconciliation as gate
import run_native_preflight as runner
from native_edge_capture import read_packet_metadata
from audit_native_smoke import receipt_json
from exported_lifetimes import ExportedLifetimes
from tcp_lifetimes import CaptureAmbiguity


def late_closed_read(local,remote,received,terminal):
    extra=remote['unique']-received
    if extra<=0:return False
    data=[p for p in remote['trace'] if p['payload'] and gate.sequence(p,remote['initial'])>=received]
    if not data or sum(p['payload'] for p in data)!=extra:return False
    end=received
    for p in sorted(data,key=lambda p:gate.sequence(p,remote['initial'])):
        if gate.sequence(p,remote['initial'])!=end or p['time_us']<=terminal['afterMicros']:return False
        end+=p['payload']
    for fin in local['trace']:
        if not(fin['flags']&gate.FIN and fin['flags']&gate.ACK) or fin['payload']:continue
        # All locally emitted payload precedes this FIN; its ACK independently
        # states the accepted remote prefix. Snapshot and FIN must be ordered.
        if gate.sequence(fin,local['initial'])!=local['unique']:continue
        if gate.sequence(fin,remote['initial'],'ack')!=received:continue
        if terminal['beforeMicros']<=fin['time_us']<=terminal['afterMicros']:continue
        if fin['time_us']>=min(p['time_us'] for p in data):continue
        fin_end=gate.sequence(fin,local['initial'])+1
        if not all(p['flags']&gate.ACK and gate.sequence(p,local['initial'],'ack')==fin_end for p in data):continue
        if any(p['flags']&gate.RST and gate.sequence(p,local['initial'])==fin_end
               and p['time_us']>max(d['time_us'] for d in data) for p in local['trace']):return True
    return False


class NativeBracketLifetimes:
    def __init__(self,tracker,export):
        rows=[];self.lookup={};brackets=[];orders=defaultdict(list)
        for connections in export['edges']:
            for row in connections:
                for side,key in (('front','clientTuple'),('back','relayTuple')):
                    direction=runner.endpoints(row[key]);initiator=direction[::-1] if side=='front' else direction
                    report=row.get('nativeDisposition',{}).get(side,{})
                    sample=report.get('initial')
                    if not report.get('valid') or not isinstance(sample,dict):raise CaptureAmbiguity('Missing valid native identity bracket')
                    before=sample.get('beforeMicros');after=sample.get('afterMicros')
                    if type(before)is not int or type(after)is not int or before>after:raise CaptureAmbiguity('Invalid native initial bracket')
                    # No single-flow shortcut: both endpoints must lie in exactly
                    # one closed lifetime, even when the tuple was never reused.
                    fits=[flow for flow in tracker.by_tuple.get(tuple(sorted(direction)),())
                          if flow.closed and flow.initiator==initiator and flow.started_at<=before<=after<=flow.last_at]
                    if len(fits)!=1:raise CaptureAmbiguity('Native bracket does not identify exactly one lifetime')
                    terminal=report.get('terminal') or {}
                    close_before=terminal.get('beforeMicros');close_after=terminal.get('afterMicros')
                    if type(close_before)is not int or type(close_after)is not int or not after<=close_before<=close_after:
                        raise CaptureAmbiguity('Native initial/terminal bracket order invalid')
                    if any(flow.started_at>fits[0].started_at and flow.started_at<=close_after
                           for flow in tracker.by_tuple[tuple(sorted(direction))]):
                        raise CaptureAmbiguity('Native terminal crosses a future tuple lifetime')
                    opened=row['observedAtMicros'] if side=='front' else row['backendConnectedAtMicros']
                    orders[tuple(sorted(direction))].append((opened,before))
                    original=(direction,opened,row['closedAtMicros'])
                    if original in self.lookup:raise CaptureAmbiguity('Duplicate native socket observation')
                    self.lookup[original]=(direction,before,row['closedAtMicros'])
                    rows.append((direction,initiator,before,row['closedAtMicros'],row['complete']))
                    brackets.append((direction,before,after,row['closedAtMicros'],fits[0].id))
        for desktop in export['locals']:
            for row in desktop['connections']:
                direction=runner.endpoints(row['clientTuple']);original=(direction,row['observedAtMicros'],row['closedAtMicros'])
                self.lookup[original]=original
                rows.append((direction,direction[::-1],row['observedAtMicros'],row['closedAtMicros'],row['complete']))
        for group in orders.values():
            ordered=sorted(group)
            if any(a[0]>=b[0] or a[1]>=b[1] for a,b in zip(ordered,ordered[1:])):
                raise CaptureAmbiguity('Native brackets contradict socket opening order')
        self.mapper=ExportedLifetimes(tracker,rows)
        for direction,before,after,closed,expected in brackets:
            if self.mapper.match(direction,before,closed)!=expected:raise CaptureAmbiguity('Native bracket mapping changed')
    def match(self,direction,observed_at,closed_at):
        try:args=self.lookup[direction,observed_at,closed_at]
        except KeyError:raise CaptureAmbiguity('Socket absent from native bracket export') from None
        return self.mapper.match(*args)


def reconcile_repaired(export,metadata,stats,expected_edges=None):
    if stats.get('kernelDrops')!=0:raise ValueError('Kernel capture drops')
    count,packets,_=read_packet_metadata(metadata)
    if count!=stats.get('records'):raise ValueError('Capture record count differs')
    if not all(ipaddress.ip_address(endpoint[0]).is_loopback for _,direction in packets for endpoint in direction):
        raise ValueError('Non-loopback packet header')
    # Explicit, temporary dependency injection into the unchanged strict gate.
    # Every numeric/native/API/capture/FIN/coverage check still runs there.
    original_late=gate.late_closed_read;original_map=runner.ExportedLifetimes
    gate.late_closed_read=late_closed_read
    runner.ExportedLifetimes=lambda tracker,rows:NativeBracketLifetimes(tracker,export)
    try:return runner.reconcile_export(export,metadata,stats,expected_edges)
    finally:gate.late_closed_read=original_late;runner.ExportedLifetimes=original_map


if __name__=='__main__':
    path=Path(sys.argv[1]);export=receipt_json(path/'edges.json');metadata=receipt_json(path/'packet-metadata.json');result=receipt_json(path/'result.json')
    assert result['capture']['kernelDrops']==0
    print(json.dumps(reconcile_repaired(export,metadata,result['capture'],8),indent=2))

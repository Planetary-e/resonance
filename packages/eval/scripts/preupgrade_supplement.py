"""Bounded OFFLINE-ONLY pre-upgrade supplement; never a full semantic verdict.

Usage: python3 preupgrade_supplement.py PRIVATE_RUN [--bounds BOUNDS] [--output SAFE_JSON]
Imports the unchanged physical gate and replays all native/header evidence first.
No message parsing/decryption, routing, workload or digest export.
"""
import argparse,collections,copy,hashlib,ipaddress,json,math,sys
from pathlib import Path
sys.dont_write_bytecode=True
from native_edge_capture import read_packet_metadata,endpoints
from native_edge_repaired_audit import reconcile_repaired
from preupgrade_capture_bounds import MARKERS
MAX_INPUT_BYTES=64*1024*1024
COST_FIELDS={'signedApplicationRequestBytes','signedApplicationResponseBytes','admissionCapabilityBytes','policyRequestBytes','policyCertificateBytes','policyProofBytes','issuanceBytes','ackBytes','jsonSyntaxBytes','base64ExpansionBytes','hpkeFramingBytes','paddingExpansionBytes'}
class Reject(ValueError):pass

def require(value, reason):
    if not value:raise Reject(reason)
def integer(x):return type(x)is int and 0<=x<2**53

def read(path):
    require(path.stat().st_size<=MAX_INPUT_BYTES,'input_size_limit')
    raw=path.read_bytes();return json.loads(raw),raw

def tuple_key(value):
    require(isinstance(value,dict),'missing_socket_tuple')
    result=endpoints(value)
    require(all(ipaddress.ip_address(a).is_loopback and integer(p) and 0<p<65536 for a,p in result),'invalid_socket_tuple')
    return result

def unordered(value):return tuple(sorted(value))

def check_bounds(bounds, export, metadata, edges_bytes, metadata_bytes):
    require(isinstance(bounds,dict),'missing_capture_ownership_bounds')
    require(bounds.get('schemaVersion')==1 and bounds.get('clock')=='linux-monotonic-micros-and-unix-micros','invalid_capture_bounds_schema')
    require(bounds.get('binding')=={'candidate':export.get('candidate',{}).get('head'),
        'edgesSha256':hashlib.sha256(edges_bytes).hexdigest(),'metadataSha256':hashlib.sha256(metadata_bytes).hexdigest()},'capture_bounds_binding_mismatch')
    markers=bounds.get('markers',{})
    require(isinstance(markers,dict) and all(isinstance(v,dict) for v in markers.values()),'malformed_capture_markers')
    require(set(markers)==set(MARKERS),'missing_capture_marker')
    for key in ('monotonicMicros','wallMicros'):
        values=[markers[name].get(key) for name in MARKERS]
        require(all(integer(x) and x>0 for x in values) and values==sorted(values),'invalid_capture_marker_order')
    own=bounds.get('ownership',{})
    require(isinstance(own,dict),'malformed_ownership_record')
    namespace=bounds.get('namespace',{})
    require(isinstance(namespace,dict),'missing_namespace_census')
    collector=None
    for key in ('beforeEvaluator','afterEvaluator'):
        census=namespace.get(key,{})
        require(isinstance(census,dict) and census.get('complete') is True and census.get('supervisorPid')==1
            and type(census.get('supervisorPid'))is int and integer(census.get('capturePid')) and census['capturePid']>1
            and census.get('livePids')==[1,census['capturePid']] and 'error' not in census
            and census.get('dedicatedV2Root') is True and type(census.get('kernelTasks'))is int and census['kernelTasks']==2
            and census.get('collectorStateAfterCounter') in ('R','S','D','T','t','I','P','W','K'),'incomplete_namespace_census')
        require(all(type(pid)is int for pid in census['livePids']),'invalid_namespace_pid')
        require(collector is None or collector==census['capturePid'],'capture_collector_changed')
        collector=census['capturePid']
    root_pids=[own.get('evaluatorPid')]+[row.get('pid') for row in export['locals']+export['relays']]
    require(all(integer(pid) and pid>1 for pid in root_pids) and len(set(root_pids))==len(root_pids)
        and not {1,collector}.intersection(root_pids),'missing_or_duplicate_owned_root_identity')
    roots=1+len(export['edges'])+len(export['locals'])
    require(own.get('kind')=='registered-roots-and-owned-groups-v1' and own.get('complete') is True
        and all(integer(own.get(k)) for k in ('registeredRoots','closedRoots','liveMembers','errors'))
        and own.get('registeredRoots')==own.get('closedRoots')==roots and own.get('liveMembers')==0 and own.get('errors')==0,'incomplete_owned_group_closure')
    cleanup=export.get('cleanup',{})
    require(cleanup.get('joinedBeforeExport') is True and cleanup.get('registeredDesktops')==len(export['locals']),'missing_joined_worker_closure')
    require(len(export.get('relays',[]))==len(export['edges'])
        and all(r.get('stopped') is True and r.get('evidenceAvailable') is True for r in export['relays'])
        and all(o.get('registeredAtCreation') is True and o.get('stopped') is True and o.get('evidenceAvailable') is True
            and o.get('evidenceFailed') is False for o in export['locals']),'missing_owned_endpoint_closure')
    stamps=[r['seconds']*1000000+r['micros'] for r in metadata['records']]
    require(stamps and markers['captureReady']['wallMicros']<=min(stamps)<=max(stamps)<=markers['captureStopAfter']['wallMicros'],'capture_not_enclosed')
    return markers

def source_events(export):
    groups={}; bad=set()
    for kind in ('locals','relays'):
        for ordinal,owner in enumerate(export.get(kind,[])):
            if kind=='relays':require(owner.get('relayIndex')==ordinal,'relay_source_order_mismatch')
            evidence=owner.get('semanticEvidence') or {}
            require(isinstance(evidence,dict) and isinstance(evidence.get('events'),list) and 'observerErrors' in evidence
                and ('overflow' in evidence or 'observerOverflow' in evidence),'missing_observer_source_fields')
            require(not evidence.get('overflow',False) and not evidence.get('observerOverflow',False)
                and evidence.get('observerErrors',[])==[] and not evidence.get('evidenceFailed',False),'incomplete_observer_source')
            for event in evidence.get('events',[]):
                require(isinstance(event,dict),'malformed_observer_event')
                observer=event.get('observerId');require(isinstance(observer,str) and 0<len(observer)<128,'invalid_observer_identity')
                row=groups.setdefault(observer,{'origin':(kind,ordinal),'events':[]})
                if row['origin']!=(kind,ordinal):bad.add(observer)
                row['events'].append(event)
    return groups,bad

def validate_group(group, role):
    events=group['events'];require(len(events)<=4096,'observer_event_limit')
    require(all(e.get('observerRole')==role for e in events),'observer_role_conflict')
    sequences=[e.get('sequence') for e in events]
    require(all(integer(s) and s>0 for s in sequences) and sorted(sequences)==list(range(1,len(events)+1)),'observer_sequence_or_duplicate')
    lifecycles=[e for e in events if e.get('frameKind')=='lifecycle']
    require(len(lifecycles)==1 and lifecycles[0]['sequence']==len(events),'missing_or_duplicate_terminal_lifecycle')
    require(all(e.get('frameKind') in ('terminal','lifecycle') and integer(e.get('frameBytes')) and e['frameBytes']==0
        and isinstance(e.get('costs'),dict) and set(e['costs'])==COST_FIELDS and all(integer(v) and v==0 for v in e['costs'].values())
        and (e.get('frameKind')!='terminal' or e.get('outcome') in ('unknown','error','cancelled','rejected')) for e in events),'raw_inner_or_nonzero_application_evidence')
    tuples={tuple_key(e.get('socket')) for e in events};require(len(tuples)==1,'observer_socket_changed')
    lifecycle=lifecycles[0]
    require(isinstance(lifecycle.get('transportLifecycle'),dict),'missing_transport_lifecycle')
    require(integer(lifecycle['transportLifecycle'].get('frames')) and lifecycle['transportLifecycle']['frames']==0,'nonzero_transport_frames')
    require(lifecycle['transportLifecycle'].get('byteBoundary') in ('socket-stream','tls-plaintext-stream')
        and integer(lifecycle['transportLifecycle'].get('closeBytes')),'invalid_transport_byte_boundary')
    return lifecycle,next(iter(tuples))

def protocol(event, source, markers):
    p=event['transportLifecycle'].get('protocol');require(isinstance(p,dict),'missing_endpoint_protocol_attestation')
    require(p.get('source')==source and p.get('valid') is True and p.get('tcpConnected') is True
        and p.get('transport')=='tls' and p.get('monotonicClock')=='node-hrtime-same-host','invalid_connected_protocol_attestation')
    for key in ('tcpConnected','tlsEstablished','httpObserved','upgradeObserved','webSocketEstablished','valid'):
        require(type(p.get(key)) is bool,'invalid_protocol_flag')
    times=[p.get(k) for k in ('monotonicStartedMicros','monotonicConnectedMicros','monotonicClosedMicros')]
    require(all(integer(t) and t>0 for t in times) and times==sorted(times),'invalid_endpoint_lifetime')
    require(markers['ownedStartBefore']['monotonicMicros']<=times[0]<=times[-1]<=markers['ownedEnd']['monotonicMicros'],'endpoint_outside_owned_capture')
    require(integer(p.get('startedAtMicros')) and integer(p.get('closedAtMicros'))
        and markers['ownedStartBefore']['wallMicros']<=p['startedAtMicros']<=p['closedAtMicros']<=markers['ownedEnd']['wallMicros'],'endpoint_wall_lifetime_outside_capture')
    require(integer(event.get('observedAtMicros')) and p['closedAtMicros']<=event['observedAtMicros']<=markers['ownedEnd']['wallMicros'],'lifecycle_emission_outside_capture')
    require(p['tlsEstablished'] or p.get('tlsAuthorized') is None,'authorization_without_tls')
    require(not p['webSocketEstablished'] or p['upgradeObserved'] and p['httpObserved'] and p['tlsEstablished'],'contradictory_established_protocol')
    return p

def empty_wire(event, *, complete):
    wire=event['transportLifecycle'].get('wire')
    require(isinstance(wire,dict),'missing_wire_attestation')
    require(wire.get('valid') is complete,'incomplete_wire_attestation' if complete else 'unexpected_established_client_wire')
    # valid=true is a POSITIVE hook + ended + parser.finish attestation in the
    # frozen/prospective source. finish rejects partial headers/payload/fragments.
    for side in ('sent','received'):
        value=wire.get(side,{})
        require(integer(value.get('messages')) and value['messages']==0 and integer(value.get('payloadBytes')) and value['payloadBytes']==0 and value.get('digest')==''
            and integer(value.get('controls')),'nonzero_or_missing_wire_data')
        if not complete:require(value['controls']==0,'preupgrade_client_control_contradiction')

def analyze(export, metadata, result, bounds=None, *, edges_bytes=None, metadata_bytes=None, expected_edges=8):
    edges_bytes=edges_bytes or json.dumps(export).encode();metadata_bytes=metadata_bytes or json.dumps(metadata).encode()
    safe={'schemaVersion':1,'scope':'offline-preupgrade-supplement-only','fullSemanticPass':False,'qualificationEligible':False,
        'historicalSemanticResultUnchanged':True,'status':'partial-component-evidence','supportedSockets':0,'unknownSockets':None,'rawInputSha256':{'edges':hashlib.sha256(edges_bytes).hexdigest(),'metadata':hashlib.sha256(metadata_bytes).hexdigest()},'sockets':[]}
    try:
        native=reconcile_repaired(export,metadata,result['capture'],expected_edges)
        require(native['nativeReconciled'] and native['captureDirections']==native['consumedDirections'],'incomplete_native_bijection')
        _,_,tracker=read_packet_metadata(metadata)
        safe['physical']={'valid':True,'directions':native['captureDirections'],'mappedWorkloadIpBytes':native['mappedWorkloadIpBytes']}
    except (ValueError,KeyError,AssertionError,TypeError):
        safe['physical']={'valid':False,'reason':'physical_prerequisite_failed'};return safe
    bounds_reason=None
    try:
        pm=result.get('processTreeMemory',{})
        require(isinstance(pm,dict) and integer(pm.get('finalLiveMembers')) and pm['finalLiveMembers']==0
            and integer(pm.get('samplingErrors')) and pm['samplingErrors']==0,'missing_independent_owned_closure')
        markers=check_bounds(bounds,export,metadata,edges_bytes,metadata_bytes)
    except (Reject,KeyError,TypeError,AttributeError):bounds_reason='missing_or_invalid_capture_ownership_bounds';markers=None
    safe['captureOwnershipBounds']={'valid':markers is not None,'reason':bounds_reason}
    try:groups,bad=source_events(export)
    except (Reject,KeyError,TypeError,AttributeError) as error:
        safe['observerPrerequisite']={'valid':False,'reason':str(error) if isinstance(error,Reject) else 'malformed_observer_source'};return safe
    safe['observerPrerequisite']={'valid':True}
    physical=[]
    for relay,rows in enumerate(export['edges']):
        for ordinal,row in enumerate(rows):
            physical.append((relay,ordinal,row))
    candidates=[]
    for observer,group in groups.items():
        for event in group['events']:
            p=event.get('transportLifecycle',{}).get('protocol',{})
            if event.get('frameKind')=='lifecycle' and event.get('observerRole') in ('desktop-client','relay-outbound') and p.get('webSocketEstablished') is False:
                candidates.append((observer,group,event));break
    require(len(candidates)<=256,'candidate_limit')
    claimed=collections.Counter()
    # Count ALL role-compatible observer groups at each tuple, even if malformed.
    tuple_groups=collections.defaultdict(set)
    for observer,group in groups.items():
        for event in group['events']:
            try:t=tuple_key(event.get('socket'))
            except (Reject,ValueError):continue
            tuple_groups[(event.get('observerRole'),t)].add(observer)
    for ordinal,(observer,group,event) in enumerate(candidates):
        row_safe={'candidateOrdinal':ordinal,'status':'unknown','uniqueObservedKernelJoin':False,'reason':None}
        safe['sockets'].append(row_safe)
        try:
            require(observer not in bad,'observer_origin_collision')
            client,client_tuple=validate_group(group,event['observerRole'])
            expected_side='front' if event['observerRole']=='desktop-client' else 'back'
            require((group['origin'][0]=='locals') if expected_side=='front' else group['origin'][0]=='relays','role_source_mismatch')
            require(expected_side=='front','outbound_role_not_supported_by_v1')
            matches=[(r,o,row) for r,o,row in physical if tuple_key(row['clientTuple'])==client_tuple[::-1]]
            require(len(matches)==1,'missing_or_duplicate_role_correct_export')
            relay,index,row=matches[0]
            # This bounded v1 addresses desktop→entry front plus its proxy back.
            front=tuple_key(row['clientTuple']);back=tuple_key(row['relayTuple'])
            require(unordered(front)!=unordered(back),'front_back_alias')
            for selected in (front,back):
                flows=tracker.by_tuple.get(unordered(selected),[])
                require(len(flows)==1 and flows[0].closed,'reused_or_missing_whole_capture_tuple')
                require(flows[0].initiator==(client_tuple if selected==front else back),'kernel_initiator_role_mismatch')
                require(sum(unordered(tuple_key(rr[key]))==unordered(selected) for _,_,rr in physical for key in ('clientTuple','relayTuple'))==1,'duplicate_exported_socket')
            server_tuple=back[::-1]
            server_ids=tuple_groups[('relay-inbound',server_tuple)]
            require(len(tuple_groups[(event['observerRole'],client_tuple)])==1 and len(server_ids)==1,'duplicate_or_missing_role_observer')
            server_id=next(iter(server_ids));server_group=groups[server_id]
            require(server_id not in bad and server_group['origin']==('relays',relay),'server_role_source_mismatch')
            server,_=validate_group(server_group,'relay-inbound')
            claimed[(relay,index)]+=1;require(claimed[(relay,index)]==1,'multiple_clients_claim_socket')
            row_safe.update(uniqueObservedKernelJoin=True,relayOrdinal=relay,connectionOrdinal=index)
            cp0=client['transportLifecycle'].get('protocol') or {};sp0=server['transportLifecycle'].get('protocol') or {}
            wire0=server['transportLifecycle'].get('wire') or {}
            row_safe.update(clientConnectedAttested=cp0.get('valid') is True and cp0.get('tcpConnected') is True,
                serverConnectedAttested=sp0.get('valid') is True and sp0.get('tcpConnected') is True,
                serverProtocolPresent=bool(sp0), serverFinalizedWirePresent=wire0.get('valid') is True)
            if bounds_reason:raise Reject(bounds_reason)
            cp=protocol(client,'client-http-request',markers);sp=protocol(server,'relay-http-server',markers)
            require(cp['webSocketEstablished'] is False and cp['upgradeObserved'] is False,'client_established_or_upgrade_contradiction')
            require(client['transportLifecycle'].get('upgradeBytes') is None and client['transportLifecycle'].get('openBytes') is None,'client_upgrade_counter_contradiction')
            empty_wire(client,complete=False)
            if not sp['webSocketEstablished']:
                require(not cp['tlsEstablished'] and not sp['tlsEstablished'] and not cp['httpObserved'] and not sp['httpObserved'] and not sp['upgradeObserved'],'not_supported_pre_tls_case')
                require(server['transportLifecycle'].get('upgradeBytes') is None and server['transportLifecycle'].get('openBytes') is None,'server_upgrade_counter_contradiction')
                if 'wire' in server['transportLifecycle']:empty_wire(server,complete=False)
                classification='both-endpoints-pre-tls-before-http'
            else:
                require(cp['tlsEstablished'] and cp.get('tlsAuthorized') is True and sp['tlsEstablished'] and sp['httpObserved'] and sp['upgradeObserved'],'asymmetric_upgrade_not_attested')
                empty_wire(server,complete=True)
                classification='asymmetric-upgrade-zero-data'
            row_safe.update(status='supplement-supported',classification=classification,
                noApplicationData=True,allTransportBytesRemainCharged=True,reason=None)
        except (Reject,KeyError,TypeError,ValueError) as error:
            row_safe['reason']=str(error) if isinstance(error,Reject) else 'missing_or_malformed_required_input'
    safe['supportedSockets']=sum(r['status']=='supplement-supported' for r in safe['sockets'])
    safe['unknownSockets']=len(safe['sockets'])-safe['supportedSockets']
    return safe

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('private_run',type=Path);parser.add_argument('--bounds',type=Path);parser.add_argument('--output',type=Path);args=parser.parse_args()
    export,eraw=read(args.private_run/'edges.json');metadata,mraw=read(args.private_run/'packet-metadata.json');result,_=read(args.private_run/'result.json')
    bounds=None
    if args.bounds:
        try:
            require(args.bounds.stat().st_size<=65536,'bounds_size_limit')
            bounds,_=read(args.bounds)
        except (OSError,ValueError,TypeError,RecursionError):pass # Missing/malformed supplement cannot erase physical replay.
    output=analyze(export,metadata,result,bounds,edges_bytes=eraw,metadata_bytes=mraw)
    text=json.dumps(output,indent=2)+'\n'
    if args.output:args.output.write_text(text)
    else:print(text,end='')

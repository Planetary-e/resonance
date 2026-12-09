"""Strict prospective native-per-edge/capture check. Never allocates from residual size.

Directions use tcp_packet_capture.py's trace/initial/unique/payload counters.
Raw Linux receive sequence bytes include a received FIN, but exclude SYN.
"""
if not __debug__:
    raise RuntimeError('Native physical reconciliation requires Python assertions enabled')

FIN, SYN, RST, ACK = 1, 2, 4, 16
MAX_SAFE = 2**53-1


class DispositionMismatch(ValueError):
    pass


def require(condition, reason):
    if not condition: raise DispositionMismatch(reason)


def sequence(packet, initial, field='seq'):
    return ((packet[field]-initial+2**31) % 2**32)-2**31


def late_closed_read(local, remote, received, terminal):
    """Independent sequence/time/FIN/RST signature, no fixed byte allowance."""
    extra = remote['unique']-received
    if extra <= 0: return False
    data = [p for p in remote['trace'] if p['payload'] and sequence(p,remote['initial']) >= received]
    if not data or sum(p['payload'] for p in data) != extra: return False
    end=received
    for p in sorted(data,key=lambda p:sequence(p,remote['initial'])):
        if sequence(p,remote['initial']) != end or p['time_us'] <= terminal['afterMicros']: return False
        end += p['payload']
    for fin in local['trace']:
        if not (fin['flags'] & FIN and fin['flags'] & ACK) or fin['payload']: continue
        if sequence(fin,remote['initial'],'ack') != received or fin['time_us'] > terminal['afterMicros']: continue
        fin_end=sequence(fin,local['initial'])+1
        if not all(p['flags'] & ACK and sequence(p,local['initial'],'ack') == fin_end for p in data): continue
        if any(p['flags'] & RST and sequence(p,local['initial']) == fin_end
               and p['time_us'] > max(d['time_us'] for d in data) for p in local['trace']):
            return True
    return False


def reconcile_direction(report, local, remote, *, shutdown_proof=late_closed_read):
    require(report.get('schemaVersion')==1 and report.get('valid') is True and report.get('failure') is None,
            'native_observation_missing_or_invalid')
    require(report.get('boundary')=='linux-tcp-info-before-handle-close','unsupported_native_boundary')
    terminal=report.get('terminal'); initial=report.get('initial')
    require(isinstance(terminal,dict) and isinstance(initial,dict),'missing_native_snapshots')
    fields=('state','outstanding','unsent','unread','sentBytes','repeatedBytes','receivedSequenceBytes',
            'ackedSequenceBytes','beforeMicros','afterMicros')
    for sample in (initial,terminal):
        require(all(type(sample.get(k)) is int and 0<=sample[k]<=MAX_SAFE for k in fields),'invalid_native_counter')
        require(sample['beforeMicros']<=sample['afterMicros'],'invalid_native_clock')
        require(sample['repeatedBytes']<=sample['sentBytes'] and sample['unsent']<=sample['outstanding'],'invalid_native_counter')
    require(terminal['beforeMicros']>=initial['afterMicros'],'native_clock_regressed')
    require(all(terminal[k]>=initial[k] for k in ('sentBytes','repeatedBytes','receivedSequenceBytes')),'native_counter_regressed')
    require(local['payload']==local['unique']+local['repeated_payload'],'invalid_capture_accounting')
    require(remote['payload']==remote['unique']+remote['repeated_payload'],'invalid_capture_accounting')
    require(local['unique']==terminal['sentBytes']-terminal['repeatedBytes'],'native_sent_capture_mismatch')
    require(local['payload']==terminal['sentBytes'] and local['repeated_payload']==terminal['repeatedBytes'],
            'native_retransmission_capture_mismatch')
    api_written=report.get('apiWrittenAtDestroy'); api_read=report.get('apiReadAtDestroy')
    require(type(api_written) is int and type(api_read) is int and 0<=api_written<=MAX_SAFE and 0<=api_read<=MAX_SAFE,'invalid_api_counter')
    require(api_written>=local['unique'],'api_written_below_native_emitted')
    # FIN retransmissions occupy one receive sequence position, not payload bytes.
    fin_positions=set()
    for packet in remote['trace']:
        if packet['flags'] & FIN:
            require(not (terminal['beforeMicros']<=packet['time_us']<=terminal['afterMicros']), 'fin_snapshot_order_ambiguous')
            if packet['time_us']<terminal['beforeMicros']:
                fin_positions.add(sequence(packet,remote['initial'])+packet['payload'])
    require(len(fin_positions)<=1,'multiple_remote_fin_positions')
    received=terminal['receivedSequenceBytes']-len(fin_positions)
    require(api_read<=received<=remote['unique'],'native_received_capture_mismatch')
    unread=received-api_read
    if terminal['state']==1:
        require(terminal['unread']==unread,'established_unread_queue_mismatch')
    late=remote['unique']-received
    require(not late or shutdown_proof(local,remote,received,terminal),'unexplained_post_close_payload')
    return {'nativeUniqueSent':local['unique'],'nativeReceivedPayload':received,'apiCountedUnemittedBytes':api_written-local['unique'],
            'kernelReceivedNotApiReadBytes':unread,'unreadQueueBytesAtObservation':terminal['unread'],
            'unreadQueueCorroboration':'equal-established' if terminal['state']==1 else 'not-interpreted-in-terminal-state',
            'postCloseCapturedBytes':late,
            'capturedPayloadBytes':local['payload']+remote['payload'],
            'disposition':'late-shutdown-reset' if late else 'exact-native-capture'}


def reconcile_connection(connection, front, back, *, shutdown_proof=late_closed_read):
    require(connection.get('complete') is True and connection.get('backendConnected') is True,'incomplete_proxy_connection')
    native=connection.get('nativeDisposition')
    require(isinstance(native,dict) and isinstance(native.get('front'),dict) and isinstance(native.get('back'),dict),'missing_native_disposition')
    fields=(('front','clientBytesRead','clientBytesWritten'),('back','backendBytesRead','backendBytesWritten'))
    for side,read_field,write_field in fields:
        require(type(connection.get(read_field)) is int and type(connection.get(write_field)) is int,'missing_published_socket_counter')
        require(connection[read_field]==native[side].get('apiReadAtDestroy')
                and connection[write_field]==native[side].get('apiWrittenAtDestroy'),'published_native_api_mismatch')
    require(type(connection.get('authoritativeBytes')) is int and 0<=connection['authoritativeBytes']<=MAX_SAFE
            and connection['authoritativeBytes']==connection['clientBytesRead']+connection['clientBytesWritten'],
            'published_authoritative_mismatch')
    require(connection.get('lifecycle',{}).get('closedBytes')==connection['authoritativeBytes'],'published_lifecycle_mismatch')
    result={edge:reconcile_direction(native[edge],directions[0],directions[1],shutdown_proof=shutdown_proof) for edge,directions in (('front',front),('back',back))}
    result['forwardApiReadNotWritten']=connection['clientBytesRead']-connection['backendBytesWritten']
    result['reverseApiReadNotWritten']=connection['backendBytesRead']-connection['clientBytesWritten']
    return result

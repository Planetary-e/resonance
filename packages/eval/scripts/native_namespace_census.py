"""Prospective empty-namespace proof: live processes and stable kernel task identities."""
from pathlib import Path
from time import monotonic_ns

LIVE_STATES = ('R', 'S', 'D', 'T', 't', 'I', 'P', 'W', 'K')
MAX_PROCESSES = 4096
MAX_THREADS = 128


def _stat(path, expected):
    raw = path.read_bytes()
    if int(raw.split(b' ', 1)[0]) != expected:
        raise ValueError('stat identity mismatch')
    fields = raw[raw.rindex(b')') + 2:].split()
    return {'birthTicks': int(fields[19]), 'state': fields[0].decode('ascii')}


def _snapshot(proc, expected):
    before = monotonic_ns() // 1000
    live = []
    nonlive = []
    entries = [entry for entry in proc.iterdir() if entry.name.isdigit()]
    if len(entries) > MAX_PROCESSES:
        raise ValueError('process census capacity')
    for entry in entries:
        pid = int(entry.name)
        identity = _stat(entry/'stat', pid)
        if identity['state'] not in ('Z', 'X'):
            live.append(pid)
        else:
            tids = sorted(int(t.name) for t in (entry/'task').iterdir() if t.name.isdigit())
            if not tids or len(tids) > MAX_THREADS: raise ValueError('nonlive thread census capacity')
            nonlive.append({'pid': pid, **identity, 'dedicatedV2Root': (entry/'cgroup').read_text().strip() == '0::/',
                            'threads': [{'tid': tid, **_stat(entry/'task'/str(tid)/'stat', tid)} for tid in tids]})
    processes = []
    for pid in sorted(expected):
        path = proc/str(pid)
        identity = _stat(path/'stat', pid)
        tids = sorted(int(entry.name) for entry in (path/'task').iterdir() if entry.name.isdigit())
        if not tids or len(tids) > MAX_THREADS:
            raise ValueError('thread census capacity')
        threads = []
        for tid in tids:
            task = path/'task'/str(tid)
            status = (task/'status').read_bytes().splitlines()
            groups = [int(line.split(b':',1)[1]) for line in status if line.startswith(b'Tgid:')]
            if groups != [pid]:
                raise ValueError('thread group mismatch')
            threads.append({'tid': tid, **_stat(task/'stat', tid), 'dedicatedV2Root': (task/'cgroup').read_text().strip() == '0::/'})
        processes.append({'pid': pid, **identity, 'dedicatedV2Root': (path/'cgroup').read_text().strip() == '0::/', 'threads': threads})
    return {'beforeMicros': before, 'afterMicros': monotonic_ns() // 1000, 'livePids': sorted(live), 'processes': processes, 'nonliveProcesses': sorted(nonlive, key=lambda p:p['pid'])}


def _valid(row):
    try:
        if row.get('schemaVersion') != 2 or row.get('kind') != 'stable-pid-thread-census-v1' or 'error' in row:
            return False
        supervisor, collector = row['supervisorPid'], row['capturePid']
        if type(supervisor) is not int or supervisor != 1 or type(collector) is not int or collector <= 1:
            return False
        expected = [1, collector]
        if row['livePids'] != expected or not all(type(pid) is int for pid in row['livePids']) or row['dedicatedV2Root'] is not True:
            return False
        proof = row['threadCensus']; before, after = proof['before'], proof['after']; counter = proof['counter']
        times = [before['beforeMicros'],before['afterMicros'],counter['beforeMicros'],counter['afterMicros'],after['beforeMicros'],after['afterMicros']]
        if not all(type(t) is int and t > 0 for t in times) or times != sorted(times):
            return False
        fingerprints = []
        for snapshot in (before, after):
            if snapshot['livePids'] != expected or not all(type(pid) is int for pid in snapshot['livePids']) or [p['pid'] for p in snapshot['processes']] != expected:
                return False
            fingerprint, seen = [], set()
            for process in snapshot['processes']:
                if type(process['pid']) is not int or process['state'] not in LIVE_STATES or process['dedicatedV2Root'] is not True or type(process['birthTicks']) is not int or process['birthTicks'] < 0:
                    return False
                threads = process['threads']
                if not 1 <= len(threads) <= MAX_THREADS or [t['tid'] for t in threads] != sorted(t['tid'] for t in threads):
                    return False
                if process['pid'] not in [t['tid'] for t in threads]:
                    return False
                for thread in threads:
                    if type(thread['tid']) is not int or thread['tid'] <= 0 or thread['tid'] in seen or thread.get('dedicatedV2Root') is not True or thread['state'] not in LIVE_STATES or type(thread['birthTicks']) is not int or thread['birthTicks'] < 0:
                        return False
                    if thread['tid'] == process['pid'] and thread['birthTicks'] != process['birthTicks']:
                        return False
                    seen.add(thread['tid'])
                fingerprint.append((process['pid'],process['birthTicks'],[(t['tid'],t['birthTicks']) for t in threads]))
            fingerprints.append((fingerprint,len(seen)))
        return (fingerprints[0] == fingerprints[1] and type(counter['tasks']) is int
                and counter['tasks'] == fingerprints[0][1] == row['kernelTasks']
                and row['collectorStateAfterCounter'] == after['processes'][1]['state'])
    except (KeyError, TypeError, ValueError):
        return False


def valid_namespace_census(row):
    return isinstance(row, dict) and row.get('complete') is True and _valid(row)


def namespace_process_identities(row):
    return [(p['pid'],p['birthTicks']) for p in row['threadCensus']['before']['processes']]


def capture_namespace_census(supervisor_pid, capture_pid, proc=Path('/proc'), cgroup=Path('/sys/fs/cgroup')):
    row = {'schemaVersion':2, 'kind':'stable-pid-thread-census-v1', 'supervisorPid':supervisor_pid,
           'capturePid':capture_pid, 'livePids':[], 'complete':False}
    if supervisor_pid != 1 or type(capture_pid) is not int or capture_pid <= 1:
        return row
    try:
        before = _snapshot(proc, {supervisor_pid,capture_pid})
        low = monotonic_ns() // 1000
        tasks = int((cgroup/'pids.current').read_text())
        high = monotonic_ns() // 1000
        after = _snapshot(proc, {supervisor_pid,capture_pid})
        row.update(livePids=after['livePids'], dedicatedV2Root=all(p['dedicatedV2Root'] for side in (before,after) for p in side['processes']),
                   kernelTasks=tasks,collectorStateAfterCounter=after['processes'][1]['state'],
                   threadCensus={'before':before,'counter':{'beforeMicros':low,'afterMicros':high,'tasks':tasks},'after':after})
        row['complete'] = _valid(row)
    except (OSError,ValueError,IndexError) as error:
        row['error'] = type(error).__name__
    return row

def closed_preflight_roots(export, parent_pid, supervisor_pid, capture_pid):
    desktops, relays = export['locals'], export['relays']
    if (len(desktops) != 4 or len(relays) != 8
            or export['cleanup'].get('joinedBeforeExport') is not True
            or export['cleanup'].get('registeredDesktops') != len(desktops)):
        return None
    if not all(row.get('registeredAtCreation') is True for row in desktops):
        return None
    children = desktops + relays
    if not all(row.get('stopped') is True for row in children):
        return None
    pids = [parent_pid] + [row.get('pid') for row in children]
    if (not all(type(pid) is int and pid > 1 for pid in pids)
            or len(set(pids)) != len(pids) or {supervisor_pid, capture_pid}.intersection(pids)):
        return None
    return len(pids)

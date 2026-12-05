"""Verify the capture namespace has no surviving workload process, including detached descendants."""
from pathlib import Path


def capture_namespace_census(supervisor_pid, capture_pid, proc=Path('/proc'), cgroup=Path('/sys/fs/cgroup')):
    expected = {supervisor_pid, capture_pid}
    row = {'supervisorPid': supervisor_pid, 'capturePid': capture_pid, 'livePids': [], 'complete': False}
    if supervisor_pid != 1 or type(capture_pid) is not int or capture_pid <= 1:
        return row
    live = []
    try:
        for entry in proc.iterdir():
            if not entry.name.isdigit():
                continue
            # A disappearing or unreadable entry makes this census inconclusive.
            raw = (entry / 'stat').read_bytes()
            state = raw[raw.rindex(b')') + 2:].split()[0]
            if state not in (b'Z', b'X'):
                live.append(int(entry.name))
        # The kernel task counter includes threads and all descendant cgroups. At exactly two,
        # the known live supervisor and collector occupy every slot, even if procfs iteration raced.
        row['dedicatedV2Root'] = all((proc/str(pid)/'cgroup').read_text().strip() == '0::/' for pid in expected)
        row['kernelTasks'] = int((cgroup/'pids.current').read_text())
        row['collectorStateAfterCounter'] = (proc/str(capture_pid)/'stat').read_bytes().rsplit(b') ', 1)[1].split()[0].decode('ascii')
    except (OSError, ValueError, IndexError) as error:
        row['error'] = type(error).__name__
        return row
    row.update(livePids=sorted(live), complete=(set(live) == expected and row['dedicatedV2Root']
               and row['kernelTasks'] == 2 and row['collectorStateAfterCounter'] not in ('Z', 'X')))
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

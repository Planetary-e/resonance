"""Bounded numeric attribution alongside (never replacing) the native RSS aggregate."""
from array import array
import json
from pathlib import Path

ROLES = ('parent', 'desktop', 'relay', 'loader-helper', 'unknown')
PHASES = ('setup', 'foreground', 'content', 'shutdown', 'post-shutdown', 'mixed', 'unknown')


def command_role(raw):
    """Never retain arguments, paths, environment or application data."""
    if len(raw) > 65536:
        return 'unknown'
    args = raw.split(b'\0')
    executable = args[0].rsplit(b'/', 1)[-1] if args else b''
    if executable == b'esbuild' and any(arg.startswith(b'--service=') for arg in args[1:]):
        return 'loader-helper'
    if executable not in (b'node', b'nodejs'):
        return 'unknown'
    skip = False
    for arg in args[1:]:
        if skip:
            skip = False
            continue
        if arg in (b'--import', b'--require', b'-r', b'--loader', b'--experimental-loader'):
            skip = True
            continue
        if arg.startswith((b'--max-old-space-size=', b'--max-semi-space-size=', b'--import=', b'--require=')) or arg in (b'--optimize-for-size', b'--jitless'):
            continue
        if arg.startswith(b'-'):
            return 'unknown'
        name = arg.rsplit(b'/', 1)[-1]
        if name in (b'client-held-resource-desktop-process.ts', b'client-held-resource-desktop-process.js'):
            return 'desktop'
        if name in (b'client-held-integrated-relay.ts', b'client-held-integrated-relay.js'):
            return 'relay'
        return 'unknown'
    return 'unknown'


def read_role(root, pid, born):
    try:
        with (root / str(pid) / 'cmdline').open('rb') as file:
            raw = file.read(65537)
        stat = (root / str(pid) / 'stat').read_bytes()
        if int(stat[stat.rindex(b')') + 2:].split()[19]) != born:
            return 'unknown'  # PID reuse between independent reads.
        return command_role(raw)
    except (OSError, ValueError, IndexError):
        return 'unknown'  # Exited child still contributes its already observed RSS.


def phases(path, parent_pid):
    if path is None:
        return None
    try:
        with Path(path).open('rb') as file:
            raw = file.read(262145)
        if len(raw) > 262144:
            return None
        value = json.loads(raw)
        assert value['schemaVersion'] == 1 and value['clock'] == 'linux-monotonic-microseconds'
        assert value['parentPid'] == parent_pid and value['complete'] is True and value['overflow'] is False
        events = value['events']
        assert 1 <= len(events) <= 512 and events[-1]['phase'] == 'post-shutdown'
        previous = -1
        for event in events:
            assert type(event['atMicros']) is int and event['atMicros'] >= previous
            assert event['phase'] in PHASES
            previous = event['atMicros']
        return events
    except (OSError, ValueError, KeyError, TypeError, AssertionError):
        return None


def phase_at(events, start, end):
    if not events:
        return 'unknown'
    selected = None
    for event in events:
        if event['atMicros'] <= start:
            selected = event
        elif event['atMicros'] <= end:
            return 'mixed'  # The independent procfs scan crossed a phase boundary.
        else:
            break
    return selected['phase'] if selected else 'unknown'


class Attribution:
    def __init__(self, process, max_samples=4096, max_members=128, max_identities=256):
        self.process = process
        self.max_samples = max_samples
        self.max_members = max_members
        self.max_identities = max_identities
        self.identities = []
        self.index = {}
        self.root_birth = None
        self.root_reused = False
        self.overflow = False
        self.samples = []
        self.peak = None

    def observe(self, root, table, members, page, start_us, total, new_peak):
        row = table.get(self.process.pid)
        if row:
            if self.root_birth is None and self.process.poll() is None:
                self.root_birth = row[2]
            elif self.root_birth is not None and row[2] != self.root_birth:
                self.root_reused = True
        points = array('Q')
        allocated = 0
        for pid in sorted(members, key=lambda value: (value != self.process.pid, value))[:self.max_members]:
            born, rss = table[pid][2], table[pid][3] * page
            identity = (pid, born)
            if identity not in self.index:
                if len(self.identities) >= self.max_identities:
                    self.overflow = True
                    continue
                self.index[identity] = len(self.identities)
                self.identities.append({'pid': pid, 'birthTicks': born})
            role = 'parent' if pid == self.process.pid and born == self.root_birth else read_role(root, pid, born)
            points.extend((self.index[identity], ROLES.index(role), rss))
            allocated += rss
        if len(members) > self.max_members:
            self.overflow = True
        sample = {'startMicros': start_us, 'endMicros': None, 'totalBytes': total,
                  'points': points, 'unallocatedBytes': total - allocated}
        if len(self.samples) < self.max_samples:
            self.samples.append(sample)
        else:
            self.overflow = True
        if new_peak:
            self.peak = sample  # Retain exact aggregate high-water even after timeline cap.
        return sample

    def finish(self, journal=None):
        events = phases(journal, self.process.pid) if self.root_birth is not None and not self.root_reused else None
        def summarize(sample):
            totals = {role: 0 for role in ROLES}
            rows = []
            for i in range(0, len(sample['points']), 3):
                identity = self.identities[sample['points'][i]]
                role = ROLES[sample['points'][i+1]]
                rss = sample['points'][i+2]
                totals[role] += rss
                rows.append({**identity, 'role': role, 'rssBytes': rss})
            totals['unknown'] += sample['unallocatedBytes']
            assert sum(totals.values()) == sample['totalBytes']
            return {'startMicros': sample['startMicros'], 'endMicros': sample['endMicros'],
                    'phase': phase_at(events, sample['startMicros'], sample['endMicros']),
                    'totalBytes': sample['totalBytes'], 'byRoleBytes': totals,
                    'unallocatedBytes': sample['unallocatedBytes'], 'members': rows}
        peak = summarize(self.peak) if self.peak else None
        per_phase = {}
        per_role = {}
        for sample in self.samples:
            row = summarize(sample)
            role_peaks = per_role.setdefault(row['phase'], {})
            for role, value in row['byRoleBytes'].items():
                if role not in role_peaks or value > role_peaks[role]['rssBytes']:
                    role_peaks[role] = {'rssBytes': value, 'startMicros': row['startMicros'], 'endMicros': row['endMicros'], 'aggregateBytesAtObservation': row['totalBytes']}
            previous = per_phase.get(row['phase'])
            if previous is None or row['totalBytes'] > previous['totalBytes']:
                per_phase[row['phase']] = row
        return {'schemaVersion': 1, 'source': 'independent-procfs-pid-birth-rss-and-sanitized-command-role',
                'clock': 'linux-monotonic-microseconds', 'parentPid': self.process.pid,
                'parentBirthTicks': self.root_birth, 'parentPidReuseObserved': self.root_reused,
                'phaseJournalAccepted': events is not None, 'overflow': self.overflow,
                'limits': {'samples': self.max_samples, 'membersPerSample': self.max_members, 'identities': self.max_identities},
                'aggregateHighWater': peak, 'observedPhaseHighWaters': per_phase,
                'observedRoleHighWatersByPhase': per_role, 'roleHighWaterWarning': 'Per-role maxima can occur at different times and must not be summed.',
                'identities': self.identities, 'pointEncoding': ['identityIndex', 'roleIndex', 'rssBytes'], 'roles': ROLES,
                'samples': [{**sample, 'points': list(sample['points'])} for sample in self.samples],
                'unobservedBetweenSamplesBytes': None,
                'coverage': 'Observed processes only; children born and gone between scans cannot be bounded. Unknown and capped rows remain in aggregate/unknown totals. No historical backfill.'}

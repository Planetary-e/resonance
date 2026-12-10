"""Sample the dedicated evaluator process family without asking a child to report readiness."""
from pathlib import Path
from threading import Event, Thread
from time import monotonic_ns
import os
from native_memory_attribution import Attribution


def proc_table(root):
    table = {}
    for directory in root.iterdir():
        if not directory.name.isdigit():
            continue
        try:
            raw = (directory / 'stat').read_bytes()
        except (FileNotFoundError, ProcessLookupError):
            continue
        # comm can contain spaces, newlines and parentheses; all fields after it are numeric except state.
        fields = raw[raw.rindex(b')') + 2:].split()
        if fields[0] in (b'Z', b'X'):
            continue
        table[int(directory.name)] = (int(fields[1]), int(fields[2]), int(fields[19]), int(fields[21]))
    return table


def family(table, group, retained):
    members = {pid for pid, (_, pgid, born, _) in table.items() if pgid == group or (pid, born) in retained}
    while True:
        expanded = members | {pid for pid, (parent, _, _, _) in table.items() if parent in members}
        if expanded == members:
            return members
        members = expanded


class TreeMemory:
    def __init__(self, process, interval=.25, phase_journal=None):
        self.process = process
        self.attribution = Attribution(process)
        self.phase_journal = phase_journal
        self.interval = interval
        self.stopping = Event()
        self.thread = Thread(target=self._sample_until_exit, name='evaluator-rss', daemon=True)
        self.samples = 0
        self.errors = 0
        self.retained = set()
        self.peak = 0
        self.peak_members = 0
        self.peak_us = None
        self.max_scan_us = 0
        self.max_gap_us = 0
        self.last = None
        self.started = monotonic_ns()
        self.page = os.sysconf('SC_PAGE_SIZE')
        self.root = Path('/proc')

    def _sample(self):
        started = monotonic_ns()
        table = proc_table(self.root)
        members = family(table, self.process.pid, self.retained)
        self.retained = {(pid, table[pid][2]) for pid in members}
        if not members:
            return 0
        total = sum(table[pid][3] for pid in members) * self.page
        self.samples += 1
        new_peak = total > self.peak
        if new_peak:
            self.peak = total
            self.peak_members = len(members)
            self.peak_us = (started - self.started) // 1000
        if self.last is not None:
            self.max_gap_us = max(self.max_gap_us, (started - self.last) // 1000)
        self.last = started
        attributed = self.attribution.observe(self.root, table, members, self.page, started // 1000, total, new_peak)
        attributed['endMicros'] = monotonic_ns() // 1000
        self.max_scan_us = max(self.max_scan_us, (monotonic_ns() - started) // 1000)

        return len(members)

    def _record(self):
        try:
            return self._sample()
        except (OSError, ValueError, IndexError):
            self.errors += 1
            return None

    def _sample_until_exit(self):
        while True:
            self._record()
            if self.stopping.wait(self.interval):
                return

    def start(self):
        self.thread.start()

    def finish(self):
        self.stopping.set()
        self.thread.join()
        final_members = self._record()
        return {'source':'linux-proc-stat-field-24', 'scope':'dedicated evaluator group plus observed descendants',
                'intervalMs':self.interval * 1000, 'samples':self.samples, 'finalLiveMembers':final_members, 'samplingErrors':self.errors,
                'peakBytes':self.peak, 'membersAtPeak':self.peak_members, 'peakRelativeMicros':self.peak_us,
                'maximumStartGapMicros':self.max_gap_us, 'maximumScanMicros':self.max_scan_us,
                'observedExcessOver2GiB':max(0,self.peak - 2*1024**3) if self.samples else None,
                'attribution':self.attribution.finish(self.phase_journal)}

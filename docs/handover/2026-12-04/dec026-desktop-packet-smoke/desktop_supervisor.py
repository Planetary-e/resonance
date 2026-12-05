"""Preserve the evaluator's interrupt checkpoint before stopping its children."""
from os import killpg
from signal import SIGKILL, SIGTERM
from subprocess import SubprocessError, TimeoutExpired, check_output
import sys
from time import monotonic, sleep


def signal_group(group, signum):
    try:
        killpg(group, signum)
        return True
    except ProcessLookupError:
        return False


def live_group_members(group):
    """Report live group members. Zombies are already stopped."""
    try:
        table = check_output(['ps', '-axo', 'pid=,pgid=,stat='], text=True, timeout=0.5)
        return [int(pid) for pid, pgid, state in (row.split() for row in table.splitlines())
                if int(pgid) == group and not state.startswith('Z')]
    except (OSError, SubprocessError, ValueError):
        return None


def wait_for_evaluator(process, *, timeout=600, parent_grace=10, cleanup_grace=5):
    """Wait for a Popen created with start_new_session=True."""
    try:
        return process.wait(timeout=timeout)
    except TimeoutExpired:
        pass

    # A group signal here would race the relay exits against the checkpoint.
    process.terminate()
    try:
        process.wait(timeout=parent_grace)
    except TimeoutExpired:
        pass

    if signal_group(process.pid, SIGTERM):
        deadline = monotonic() + cleanup_grace
        while monotonic() < deadline:
            process.poll()
            if live_group_members(process.pid) == []:
                break
            sleep(min(0.05, max(0, deadline - monotonic())))
        else:
            signal_group(process.pid, SIGKILL)
    deadline = monotonic() + 2
    remaining = None
    while monotonic() < deadline:
        process.poll()
        remaining = live_group_members(process.pid)
        if remaining == []:
            break
        if remaining is None:
            break
        sleep(min(0.05, max(0, deadline - monotonic())))
    if remaining != [] or process.poll() is None:
        print(f'evaluator group cleanup could not be verified; live_members={remaining}',
              file=sys.stderr, flush=True)
    return 124

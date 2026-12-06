"""Own only independently observed descendants of one joined prerequisite process."""
import os,subprocess,time
from pathlib import Path


def proc_rows(root=Path('/proc')):
    rows=[]
    paths=[p for p in root.iterdir() if p.name.isdigit()]
    if len(paths)>4096:raise RuntimeError('prerequisite process census capacity')
    for p in paths:
        try:
            raw=(p/'stat').read_bytes();fields=raw[raw.rindex(b')')+2:].split()
            rows.append({'pid':int(p.name),'ppid':int(fields[1]),'birthTicks':int(fields[19]),'state':fields[0].decode('ascii')})
        except (FileNotFoundError,ProcessLookupError):continue
    return rows


def adoptable(row, expected, supervisor_pid, joined):
    return (joined and row['pid']==expected['pid'] and row['birthTicks']==expected['birthTicks']
            and row['ppid']==supervisor_pid and row['state']=='Z')


def claim_execution(output):
    """Persistent atomic reservation; never removed, even on failed prerequisites."""
    path=Path(output)/'.execution-claimed'
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    try:
        os.write(fd,b'DEC026 one evaluator invocation reserved\n');os.fsync(fd)
    finally:os.close(fd)
    directory=os.open(output,os.O_RDONLY)
    try:os.fsync(directory)
    finally:os.close(directory)


def run_prerequisite(command, *, cwd):
    before=proc_rows();supervisor=os.getpid()
    process=subprocess.Popen(command,cwd=cwd,stdout=subprocess.DEVNULL,start_new_session=True)
    root=None;known={};ancestry=[];errors=[]
    # No evaluator exists yet. The bounded observer never samples application processes.
    try:
        while True:
            rows=proc_rows();current={r['pid']:r for r in rows}
            if root is None:
                candidate=current.get(process.pid)
                if candidate is not None and candidate['ppid']==supervisor:
                    root=candidate;known[(candidate['pid'],candidate['birthTicks'])]=candidate
            for _ in range(len(rows)):
                added=False
                for row in rows:
                    key=(row['pid'],row['birthTicks']);parent=current.get(row['ppid'])
                    if key in known or parent is None:continue
                    if (parent['pid'],parent['birthTicks']) in known:
                        known[key]=row;ancestry.append({'pid':row['pid'],'birthTicks':row['birthTicks'],'observedParentPid':parent['pid'],'observedParentBirthTicks':parent['birthTicks']});added=True
                if not added:break
            if len(known)>128:raise RuntimeError('prerequisite descendant capacity')
            try:process.wait(timeout=.002);break
            except subprocess.TimeoutExpired:pass
    except BaseException:
        process.wait()  # Join our prerequisite before failing; never launch evaluator after observer failure.
        raise
    joined=process.returncode is not None
    reaped=[]
    joined_identities={(root['pid'],root['birthTicks'])} if root is not None and joined else set()
    # Only an observed descendant is eligible; unknown or still-live children remain untouched.
    for key,expected in known.items():
        if expected['pid']==process.pid:continue
        row=next((r for r in proc_rows() if r['pid']==expected['pid']),None)
        if row is None:continue
        if row['birthTicks']!=expected['birthTicks']:
            errors.append('observed descendant PID reused');continue
        parent_proof=next((x for x in ancestry if x['pid']==expected['pid'] and x['birthTicks']==expected['birthTicks']),None)
        owner_joined=parent_proof is not None and (parent_proof['observedParentPid'],parent_proof['observedParentBirthTicks']) in joined_identities
        if not adoptable(row,expected,supervisor,owner_joined):
            errors.append('observed descendant not terminated and adopted');continue
        try:
            pid,status=os.waitpid(expected['pid'],os.WNOHANG)
            if pid!=expected['pid']:errors.append('known descendant not reapable')
            else:
                reaped.append({'pid':pid,'birthTicks':expected['birthTicks'],'waitStatus':status});joined_identities.add((pid,expected['birthTicks']))
        except ChildProcessError:errors.append('observed descendant not our child')
    after=proc_rows()
    report={'kind':'observed-prerequisite-descendants-v1','root':root,'rootJoined':joined,'rootExit':process.returncode,
            'before':before,'ancestry':ancestry,'reaped':reaped,'after':after,'errors':errors,
            'unknownAncestryPolicy':'Never reap or accept; downstream namespace census remains authoritative.'}
    if process.returncode:raise subprocess.CalledProcessError(process.returncode,command)
    if root is None or errors:raise RuntimeError('Incomplete prerequisite child ownership/cleanup')
    return report

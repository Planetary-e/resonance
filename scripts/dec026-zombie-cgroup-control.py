import json,os,time
from pathlib import Path

def snapshot():
 rows=[]
 for p in Path('/proc').iterdir():
  if not p.name.isdigit():continue
  try:
   raw=(p/'stat').read_text();f=raw[raw.rindex(')')+2:].split()
   tasks=[]
   for t in (p/'task').iterdir():
    z=(t/'stat').read_text();q=z[z.rindex(')')+2:].split();tasks.append({'tid':int(t.name),'state':q[0],'birthTicks':int(q[19])})
   rows.append({'pid':int(p.name),'state':f[0],'birthTicks':int(f[19]),'threads':sorted(tasks,key=lambda x:x['tid'])})
  except (FileNotFoundError,ProcessLookupError):raise
 return {'processes':sorted(rows,key=lambda x:x['pid']),'kernelTasks':int(Path('/sys/fs/cgroup/pids.current').read_text())}
before=snapshot();pid=os.fork()
if pid==0:os._exit(42)
os.waitid(os.P_PID,pid,os.WEXITED|os.WNOWAIT)
zombie=snapshot();assert next(x for x in zombie['processes']if x['pid']==pid)['state']=='Z'
os.waitpid(pid,0)
after=snapshot()
result={'kind':'isolated-real-linux-zombie-cgroup-charge','before':before,'unreapedZombie':zombie,'afterReap':after,'zombieCharged':zombie['kernelTasks']==before['kernelTasks']+1,'reapRestoresCount':after['kernelTasks']==before['kernelTasks'],'scope':'One actual unreaped exited child, no evaluator/app; historical cause not established.'}
Path('/out/result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))

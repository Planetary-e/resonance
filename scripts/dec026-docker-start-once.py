"""Start one immutable created container; inspect boundedly; never restart an observed run."""
import argparse,json,subprocess,time


def start_once(container_id, invoke=subprocess.run):
    if len(container_id)!=64 or any(c not in '0123456789abcdef'for c in container_id):raise ValueError('Require immutable full container ID')
    def inspect():
        result=invoke(['docker','inspect',container_id],capture_output=True,text=True,timeout=5,check=True)
        rows=json.loads(result.stdout)
        if len(rows)!=1 or rows[0]['Id']!=container_id:raise RuntimeError('Container identity mismatch')
        return rows[0]['State']
    def pristine(state):
        return state.get('Status')=='created' and state.get('Pid')==0 and state.get('StartedAt')=='0001-01-01T00:00:00Z' and state.get('FinishedAt')=='0001-01-01T00:00:00Z'
    initial=inspect()
    if not pristine(initial):raise RuntimeError('Refusing to start a previously activated container')
    starts=0
    for _ in range(2):
        starts+=1
        try:invoke(['docker','start',container_id],capture_output=True,text=True,timeout=5,check=True)
        except (subprocess.TimeoutExpired,subprocess.CalledProcessError):pass
        state=inspect()
        if state['Status'] in ('running','exited','dead'):
            return {'startsRequested':starts,'state':state}
        if not pristine(state):raise RuntimeError('Ambiguous start state; never retry')
    raise RuntimeError('Container remained pristine after two bounded start requests')


def main():
    parser=argparse.ArgumentParser();parser.add_argument('container_id');args=parser.parse_args()
    start_once(args.container_id)
    # No later start requests. Even a start/inspect race is fenced by the persistent in-container execution claim.
    deadline=time.monotonic()+1200
    while time.monotonic()<deadline:
        result=subprocess.run(['docker','inspect',args.container_id],capture_output=True,text=True,timeout=5,check=True)
        rows=json.loads(result.stdout)
        if len(rows)!=1 or rows[0]['Id']!=args.container_id:raise RuntimeError('Container identity changed')
        state=rows[0]['State']
        if state['Status'] in ('exited','dead'):
            subprocess.run(['docker','logs',args.container_id],timeout=10,check=True)
            raise SystemExit(state.get('ExitCode',1) if state['Status']=='exited' else 1)
        if state['Status']!='running':raise RuntimeError('Unexpected state after activation; refusing restart')
        time.sleep(.5)
    raise RuntimeError('Container exceeded1200s controller observation bound; never restart')
if __name__=='__main__':main()

"""Generate the next diagnostic runner without changing the historical runner."""
from hashlib import sha256
from pathlib import Path
import json
import sys


def prepare(historical, target):
    base = historical.read_bytes()
    if sha256(base).hexdigest() != 'f8dcc50bbb61cf2c6a13701bc2e052d06e575b2decdc2a475f53da124059d293':
        raise ValueError('Historical desktop runner does not match the recorded source')
    source = base.decode()
    original_wait = '''        try:
            result = process.wait(timeout=600)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
            result = 124
'''
    artifact_load = '    artifact = json.loads(file.read_text())\n'
    if source.count(original_wait) != 1 or source.count(artifact_load) != 1:
        raise ValueError('Historical runner anchors changed')
    source = source.replace('import time\n', 'import time\n\nfrom desktop_supervisor import wait_for_evaluator\n', 1)
    source = source.replace(original_wait, '        result = wait_for_evaluator(process)\n')
    source = source.replace(artifact_load, artifact_load + '''    if file.name.startswith('client-held-session-preflight-interruption-'):
        print(json.dumps({'artifact': file.name, 'interruption': artifact}), flush=True)
        continue
''')
    source = source.replace("'failureClass':artifact.get('failureClass'),", "'stage':artifact.get('stage'),'failureClass':artifact.get('failureClass'),")
    if target.resolve() == historical.resolve().parent:
        raise ValueError('Refusing to write beside or replace the historical runner')
    runner = source.encode()
    supervisor = Path(__file__).with_name('desktop_supervisor.py').read_bytes()
    files = {'desktop.py': runner, 'desktop_supervisor.py': supervisor}
    hashes = {name: sha256(value).hexdigest() for name, value in files.items()}
    files['runner-hashes.json'] = (json.dumps(hashes, indent=2) + chr(10)).encode()
    if any((target / name).exists() or (target / name).is_symlink() for name in files):
        raise FileExistsError('Refusing to overwrite an existing generated candidate')
    target.mkdir(parents=True, exist_ok=True)
    for name, value in files.items():
        with (target / name).open('xb') as output:
            output.write(value)


if __name__ == '__main__':
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))

"""Run the original spec and new terminal-state cases on two disposable copies of the real store."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / 'docs/handover/2026-12-07/dec026-partial-outage'
STORE = Path('packages/node/src/offline-request-store.ts')
SPEC = Path('packages/node/src/__tests__/offline-request-store.test.ts')
EXTRA = ROOT / 'scripts/dec026-outage-receipt-cases.txt'
PATCH = DOC / 'receipt-state.patch'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(cwd, args, env=None):
    command = subprocess.run(args, cwd=cwd, env=env, text=True, capture_output=True)
    if command.returncode:
        raise RuntimeError(f'{args[0]} returned {command.returncode}: {command.stdout[-5000:]} {command.stderr[-2000:]}')


def arm(mode):
    with tempfile.TemporaryDirectory(prefix='res-receipt-state-') as name:
        work = Path(name)
        (work / 'package.json').write_text('{"name":"temporary-receipt-check","type":"module","private":true}')
        (work / 'node_modules').symlink_to(ROOT / 'node_modules', target_is_directory=True)
        for src in [STORE, SPEC, STORE.with_name('encrypted-local-state.ts')]:
            (work / src).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / src, work / src)
        shutil.copyfile(ROOT / STORE, (work / STORE).with_name('original-offline-request-store.ts'))
        with (work / SPEC).open('a') as f:
            f.write('\n' + EXTRA.read_text())
        if mode == 'candidate':
            run(work, ['git', 'apply', '--check', str(PATCH)])
            run(work, ['git', 'apply', str(PATCH)])
        report = work / 'report.json'
        env = dict(os.environ, DEC026_RECEIPT_CANDIDATE=str(int(mode == 'candidate')))
        cmd = [str(ROOT / 'node_modules/.bin/vitest'), 'run', '--root', str(work), '--maxWorkers=1', '--reporter=json', '--outputFile', str(report), str(SPEC)]
        run(work, cmd, env)
        outcome = json.loads(report.read_text())
        assert outcome['success'] and outcome['numFailedTests'] == 0
        run(work, [str(ROOT / 'node_modules/.bin/tsc'), '--noEmit', '--target', 'es2022', '--module', 'nodenext',
                   '--moduleResolution', 'nodenext', '--esModuleInterop', '--skipLibCheck', '--strict', str(STORE)])
        return {'mode': mode, 'tests': outcome['numTotalTests'], 'passed': outcome['numPassedTests'], 'strictTypecheck': True,
                'storeSHA256': digest(work / STORE), 'distinguishingCases': [r['title'] for suite in outcome['testResults']
                for r in suite['assertionResults'] if 'DEC-026 late selected replica receipt' in r['ancestorTitles']]}


if __name__ == '__main__':
    original = digest(ROOT / STORE)
    arms = [arm('stock'), arm('candidate')]
    assert digest(ROOT / STORE) == original == arms[0]['storeSHA256']
    print(json.dumps({'qualified': False, 'arms': arms, 'patchSHA256': digest(PATCH), 'originalSuiteSHA256': digest(ROOT / SPEC),
                      'newCasesSHA256':digest(EXTRA), 'candidateAppliedOnlyToTemporaryCopy': True,
                      'issue': 'Stock recordReceipt overwrites request delivery state using only placement count even when the latest original signed recipient ACK remains present.',
                      'stockAfterThreeSelectedReceiptsAndDuplicate':'queued','candidateAfterSameSequence':'acknowledged',
                      'scope': 'Candidate store semantics and active generation only; no runtime, network, authorization issuance, production deployment or whole-workload grade.'}, indent=2))

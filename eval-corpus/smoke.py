"""Run a bounded regression panel. Execute from the root of the candidate checkout."""
import argparse
import subprocess
from pathlib import Path

SUITES = {
    "K1": "packages/node/src/__tests__/offline-request-store.test.ts",
    "K2": "packages/eval/src/__tests__/history-checkpoint-model.test.ts",
    "K3": "packages/eval/src/__tests__/witness-availability.test.ts",
    "K4": "packages/core/src/__tests__/blind-admission-v2.test.ts",
    "K5": "packages/eval/src/__tests__/fingerprint-corpus-prepare.test.ts",
    "K6": "packages/eval/src/__tests__/timing-correlation.test.ts",
    "K7": "packages/eval/src/__tests__/client-held-disk-accounting.test.ts",
    "K8": "packages/eval/src/__tests__/service-availability-feasibility.test.ts",
}
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("capabilities", nargs="*", help="K1 through K8; default runs all eight")
parser.add_argument("--json", metavar="NEW_FILE", help="save a Vitest JSON result outside existing receipts")
args = parser.parse_args()
caps = args.capabilities or list(SUITES)
if any(k not in SUITES for k in caps):
    parser.error("choose from " + ", ".join(SUITES))
command = ["node_modules/.bin/vitest", "run", "--maxWorkers=1"]
if args.json:
    with Path(args.json).open("x"):
        pass
    command.extend(["--reporter=json", "--outputFile", args.json])
raise SystemExit(subprocess.call(command + [SUITES[k] for k in caps]))

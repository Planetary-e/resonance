"""Compare selected numeric fields in two like-for-like JSON receipts."""
import argparse
import json
import math
from pathlib import Path


def select(document, pointer):
    if not pointer.startswith("/"):
        raise ValueError("use a JSON Pointer starting with /")
    for segment in pointer[1:].split("/"):
        key = segment.replace("~1", "/").replace("~0", "~")
        document = document[int(key)] if isinstance(document, list) else document[key]
    return document


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("baseline", type=Path)
parser.add_argument("candidate", type=Path)
parser.add_argument("metrics", nargs="+", help="numeric JSON Pointers, e.g. /quality/0/recallAt5")
parser.add_argument("--match", action="append", required=True, help="required identical provenance or workload field; repeat as needed")
args = parser.parse_args()
before, after = [json.loads(p.read_bytes()) for p in (args.baseline,args.candidate)]
for key in args.match:
    if select(before,key) != select(after,key):
        parser.error("comparison context differs at " + key)
rows = []
for key in args.metrics:
    a, b = select(before,key), select(after,key)
    if any(type(n) not in (int,float) or not math.isfinite(n) for n in (a,b)):
        parser.error("expected finite numbers at " + key)
    rows.append(dict(metric=key,baseline=a,candidate=b,delta=b-a))
print(json.dumps(rows, indent=2))

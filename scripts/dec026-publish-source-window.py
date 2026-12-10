#!/usr/bin/env python3
"""Sanitized retrospective source-window facts; no residual allocation or outcome repair."""
import argparse
import collections
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("artifact", type=Path)
parser.add_argument("--sequence", type=int, default=3)
args = parser.parse_args()
raw = args.artifact.read_bytes()
data = json.loads(raw)
operation = next(row for row in data["operationRecords"] if row["sequence"] == args.sequence)
window = operation["evidenceWindow"]
event = operation["relayEvidence"][0]
offset = event["atMicros"] - event["monotonicAtMicros"]
start = window["startedMicros"] + offset
end = window["respondedMicros"] + offset
sources = []
for edge in data["network"]["relayEdges"]:
    rows = [r for r in edge["rateLimits"] if r["action"] == "discovery"]
    before = [r for r in rows if r["timestamp"] * 1000 <= start
              and r.get("windowExpiresAt", 0) * 1000 > start and r["accepted"]]
    during = [r for r in rows if start < r["timestamp"] * 1000 <= end]
    refusals = [r for r in during if not r["accepted"]]
    sources.append(dict(relaySlot=edge["relayIndex"], acceptedActiveBefore=sum(r["count"] for r in before),
        acceptedDuring=sum(r["count"] for r in during if r["accepted"]), refusedDuring=len(refusals),
        firstRefusalAfterStartMs=(refusals[0]["timestamp"] * 1000 - start) / 1000 if refusals else None))
requests = collections.Counter()
for observer in data["semantic"]["observerDiagnostics"]:
    if observer.get("relayIndex", 99) >= 5:
        continue
    for row in observer["events"]:
        if start <= row["observedAtMicros"] <= end and row["frameKind"] == "inner" and row["phase"] == "application-request":
            requests[row["operationKind"]] += 1
print(json.dumps(dict(schemaVersion=1, sourceSha256=hashlib.sha256(raw).hexdigest(), sequence=args.sequence,
    originalOutcome=operation["outcome"], apiDurationMs=(end-start)/1000,
    sourceWindows=sources, destinationApplicationRequestKinds=dict(requests),
    interpretation="Temporal overlap only. Inner search includes lease lookups. No allocation of discovery charges to an owner/API, and no retrospective promotion."), indent=2))

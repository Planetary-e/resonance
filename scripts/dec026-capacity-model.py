#!/usr/bin/env python3
"""Offline logical-demand bounds. No sockets, clocks, workload or policy changes."""
import collections
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
trace = json.loads((ROOT / "docs/evals/dec026-capacity-trace-2026-12-05.json").read_text())
rows = trace["rows"]
ok = [row for row in rows if row["result"] == "ok"]
assert len(rows) == 37 and len(ok) == 22
assert max(row["startMs"] + row["durationMs"] for row in ok) - min(row["startMs"] for row in ok) < 60_000

def demand(events, policy):
    # One fresh route: two entry discoveries, one destination discovery,
    # then one entry forward and one destination forward. A policy query
    # reuses this route, adds a forward at each hop and a destination query.
    admitted = sum(row["operation"] != "offline-ack" for row in events)
    return {"routes": len(events), "entryAggregate": 3 * len(events) + policy * admitted,
            "destinationAggregate": 2 * len(events) + 2 * policy * admitted}

without_lookups = [row for row in ok if row["operation"] != "publication-lookup"]
assert demand(ok, False) == {"routes": 22, "entryAggregate": 66, "destinationAggregate": 44}
assert demand(without_lookups, False)["entryAggregate"] == 45
physical_bytes, observed_good, submitted, cap = 36_055_286, 4, 6, 1_048_576
# Counterexample to denominator-only rescue: even perfect 6/6 is over cap.
assert physical_bytes / submitted > cap
print(json.dumps({
    "sourceTraceSha256": trace["sourceSha256"],
    "successfulTraceOperations": dict(sorted(collections.Counter(row["operation"] for row in ok).items())),
    "successfulTraceOnly": {"fixtureSourceModelNoPolicyObservation": demand(ok, False), "counterfactualPolicyEveryAdmittedOperation": demand(ok, True)},
    "unsafeRemoveAllPublicationLookupsCounterfactual": {"noPolicyObservation": demand(without_lookups, False), "counterfactualPolicyEveryAdmittedOperation": demand(without_lookups, True)},
    "historicalBytesDenominatorTest": {
        "physicalBytes": physical_bytes, "observedGood": observed_good, "submitted": submitted,
        "MiBPerObservedGood": physical_bytes / observed_good / cap,
        "MiBPerGoodIfAllSixSucceeded": physical_bytes / submitted / cap,
        "minimumByteReductionFractionAtSixGood": 1 - submitted * cap / physical_bytes},
    "limits": ["Aggregate demand is not one relay/IP bucket.", "A sub-minute interval can straddle fixed windows.",
               "Failed and untraced calls, policy proof traffic, fallback and background work are omitted.",
               "Fixture source installs no observer pins; policy-enabled demand is counterfactual, not observed.",
               "No byte attribution or session savings forecast is established."]
}, indent=2))

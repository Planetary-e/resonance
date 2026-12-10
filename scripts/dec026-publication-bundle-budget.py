"""Reprice the complete publication path and ordinary discovery from frozen observations."""
import hashlib
import json
import math
from pathlib import Path
from runpy import run_path

ROOT = Path(__file__).resolve().parents[1]
CURRENT = Path("docs/handover/2026-12-07")
REPORT = CURRENT / "dec026-routed-registration"
ROUTE = CURRENT / "dec026-routed-watch"
PREVIOUS = Path("docs/handover/2026-12-06")


def calculate():
    sources = {}

    def read(path):
        data = (ROOT / path).read_bytes()
        sources[str(path)] = hashlib.sha256(data).hexdigest()
        return json.loads(data)

    sender = read(REPORT / "workload.json")
    gap = read(CURRENT / "dec026-gap-preflight/workload.json")
    extra_calls = {row["name"]: row["totalExtraRpcs"] for row in gap["arbitraryPhaseCases"]}
    reference = read(PREVIOUS / "dec026-notification-budget/result.json")["referenceRpcPrices"]
    workload = next(p for p in read(PREVIOUS / "dec026-feed-budget/signed-result.json")["cases"] if
                    (p["workers"], p["slotsPerDestination"], p["senderAckFetchesPerMailbox"]) == (8, 2, 1))
    counts = workload["rpcCounts"]
    issued = counts["publication-submit"]
    assert issued == 1910 and counts["publication-lookup"] == 2 * issued
    assert (counts["search"], counts["offline-target"]) == (1670, 1670)
    scheduler = Path("scripts/dec026-feed-budget.py")
    sources[str(scheduler)] = hashlib.sha256((ROOT / scheduler).read_bytes()).hexdigest()
    service_ms = run_path(str(ROOT / scheduler))["service_ms"]

    separate = read(ROUTE / "publication-separate.json")
    bundled = read(ROUTE / "publication-bundled.json")
    for run in (separate, bundled):
        assert run["complete"] and run["times"]["durableComplete"] < run["originalWindowMs"] == 10000
        assert run["funding"] == [{"search:accepted": 2, "publication-write:accepted": 1}] * 5

    def highest(phase, runs):
        samples = []
        for run in runs:
            rows = [r for r in run["prices"] if r["phase"] == phase]
            assert {r["front"] for r in rows} == set(range(5)) and len(rows) == 5
            assert all(r["independentClosed"] and r["connections"] == 5 for r in rows)
            samples.extend(r["encryptedTcpBytes"] for r in rows)
        return max(samples)

    per_origin = {
        "absent": highest("initial-absence", [separate, bundled]),
        "writeWithIndependentWatch": highest("write-and-watch", [bundled]),
        "exactReadback": highest("post-write-exact-readback", [separate, bundled]),
    }
    query = read(ROUTE / "healthy-queries.json")
    assert query["complete"] and query["funding"] == [{"search:accepted": 3}] * 5
    search = highest("search-live-match", [query])
    target = highest("requester-offline-target", [query])
    miss_control = highest("search-live-miss", [query])
    query_delta = (counts["search"] * (search - reference["search"])
                   + counts["offline-target"] * (target - reference["offline-target"]))
    previous_publication = (2 * reference["publication-lookup"] + reference["publication-submit"]
                            + max(sender["publicationPrices"]))
    publication_delta = issued * (sum(per_origin.values()) - previous_publication)
    remaining_calls = workload["totalRPCs"] - counts["empty-fetch"]
    assert workload["totalRPCs"] == 17994 and remaining_calls == 14414

    def feed_cost(n):
        return math.ceil(service_ms(n) / 1000) * workload["bytesPerFeedTick"]

    def mib(remaining):
        return (sender["budgetBytes"] - remaining) / sender["goodOperationsAssumed"] / 1048576

    healthy = read(PREVIOUS / "dec026-early-receipt/workload.json")
    healthy_fixed = int(healthy["remainingHealthyBytes"]) + sender["netForecastCorrection"] - publication_delta - query_delta
    healthy_recomputed = healthy_fixed + feed_cost(workload["totalRPCs"]) - feed_cost(remaining_calls)
    rows = []
    for case in sender["cases"]:
        name = case["name"]
        left = case["remainingBytes"] - publication_delta
        extra = extra_calls[name]
        floor_saving = feed_cost(workload["totalRPCs"] + extra) - feed_cost(remaining_calls + extra)
        fixed = left - query_delta
        revised = fixed + floor_saving
        rows.append({"name": name, "remainingAfterPublicationRepricing": left,
                     "feedDifferenceAtLowerServiceFloorOnly": floor_saving,
                     "remainingAtHistoricalDwell": fixed, "MiBPerGoodAtHistoricalDwell": mib(fixed),
                     "remainingAtRecomputedServiceFloor": revised, "MiBPerGoodAtRecomputedServiceFloor": mib(revised),
                     "averageBytesToRemovePerRemainingHealthyRPCAtFixedDwell": math.ceil(max(0, -fixed) / remaining_calls),
                     "averageBytesToRemovePerRemainingHealthyRPCAtRecomputedFloor": math.ceil(max(0, -revised) / remaining_calls),
                     "extraFullFeedSecondsAffordableAtRecomputedFloor": max(0, revised) // workload["bytesPerFeedTick"]})
    return {"qualified": False, "goodOperationsAssumed": sender["goodOperationsAssumed"],
            "budgetBytes": sender["budgetBytes"], "sources": sources, "publicationPhaseMaxima": per_origin,
            "observedFiveFrontBatchSaving": sum(r["encryptedTcpBytes"] for r in separate["prices"])
                - sum(r["encryptedTcpBytes"] for r in bundled["prices"]),
            "previousChargedBytesPerFrontPublication": previous_publication,
            "additionalPublicationBytesComparedWithSenderOnly": publication_delta,
            "queryMaxima": {"oneMatch": search, "distinctExternalTarget": target, "unpricedMissControl": miss_control},
            "additionalOrdinaryQueryBytes": query_delta,
            "sixHourFeedRemainingBeforeReconciliation": sender["repricedSixHourFullFeedBeforeReconciliation"] - publication_delta - query_delta,
            "healthyBeforeAnyReconnect": {"remainingAtHistoricalDwell": healthy_fixed, "remainingAtRecomputedServiceFloor": healthy_recomputed},
            "healthyServiceFloorSecondsBeforeAndAfter": [math.ceil(service_ms(n) / 1000) for n in (workload["totalRPCs"], remaining_calls)],
            "healthyRPCsBeforeAndAfter": [workload["totalRPCs"], remaining_calls], "cases": rows,
            "limits": ["The primary projection retains historical feed time and the fixed denominator.",
                       "The recalculated service floor is a separate favorable scenario, not measured elapsed time.",
                       "Each publication requires paid absence, a paid write with an independently funded watch, and paid post-barrier readback.",
                       "The charge uses the largest per-origin price observed in the named phase, not an upper bound on the population."]}


if __name__ == "__main__":
    print(json.dumps(calculate(), indent=2))

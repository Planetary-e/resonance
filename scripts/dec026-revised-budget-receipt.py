"""Summarize one source-pinned revised preflight without publishing application data."""
import argparse
import hashlib
import json
import re
from pathlib import Path


def load(path):
    raw = path.read_bytes()
    return json.loads(raw), hashlib.sha256(raw).hexdigest()


def numeric_fields(row, keys):
    return {k: row[k] for k in keys if k in row and type(row[k]) in (int, float, bool)}


def publication_plan(row):
    plan = numeric_fields(row.get("status", {}), ["requested", "begun", "completed", "unknown", "unused", "complete"])
    plan.update(numeric_fields(row, ["pair", "worker", "sequence", "supportedMaintenanceRounds"]))
    if "overCapacitySources" in row:
        plan["overCapacitySources"] = [numeric_fields(value, ["source", "requiredUnits", "limit"])
                                       for value in row["overCapacitySources"]]
    if row.get("admission"):
        admission = row["admission"]
        plan["admission"] = {
            key: [numeric_fields(value, ["source", "weight"]) for value in admission[key]]
            for key in ["foreground", "allowance", "total"]
        }
        plan["admission"].update(numeric_fields(admission, ["supportedConcurrentMaintenanceRounds", "hardBackgroundBound"]))
    return plan


def summarize(root):
    native, native_hash = load(root / "result.json")
    prerequisites = native["prerequisites"]
    budget = prerequisites["designControls"]["revisedBudget"]
    assert budget == {"ownerAuthorizations": 128, "maximumBytesPerGoodOperation": 1_572_864}
    candidate = prerequisites["candidate"]
    assert re.fullmatch(r"[a-f0-9]{40}", candidate)
    artifacts = root / "artifacts"
    completed = list(artifacts.glob("*revised-budget*six-nominal-run-1.json"))
    interrupted = list(artifacts.glob("*revised-budget*six-interruption-nominal-run-1.json"))
    assert len(completed) + len(interrupted) == 1
    run, artifact_hash = load((completed or interrupted)[0])
    seed, seed_hash = load(next(artifacts.glob("*development-smoke-seed.json")))
    assert seed["candidate"]["head"] == candidate and seed["designControls"]["revisedBudget"] == budget
    if completed:
        assert run["candidate"]["head"] == candidate and run["designControls"]["revisedBudget"] == budget
    story = run.get("processTree", run)
    content = run["content"]["attempts"] if completed else run["boundedResults"]["contentAttempts"]
    attempts = []
    for row in content:
        outcome = numeric_fields(row, ["good", "latencyMs", "offeredWaitMs"])
        if not completed:
            status = row["status"]
            assert status in {"waiting-for-capacity", "active", "good", "failed"}
            outcome["statusAtInterruption"] = status
        if row.get("grantHttp"):
            grant = row["grantHttp"]
            assert grant["disposition"] in {"accepted", "counterparty_offline", "empty_wallet", "refused"}
            outcome["grantHttp"] = {"status": int(grant["status"]), "disposition": grant["disposition"]}
        recovery = row.get("ownerRecovery") or {}
        outcome["recovery"] = numeric_fields(recovery, ["considered", "getAttempts", "httpStatus"])
        for moment in ("walletBefore", "walletAfter"):
            wallets = row.get(moment, {})
            if wallets:
                outcome[moment] = {role: numeric_fields(wallets[role], ["available", "reserved", "total"])
                                   if isinstance(wallets.get(role), dict) else None for role in ("owner", "requester")}
                capacity = (wallets.get("owner") or {}).get("replyCapacity")
                if capacity is not None:
                    outcome[moment]["owner"]["replyCapacity"] = numeric_fields(capacity,
                        ["enabled", "attempted", "acquired", "funded", "refused", "released", "active", "invalidated"])
        attempts.append(outcome)
    summary = {
        "candidate": candidate, "privateInputHashes": {"native": native_hash, "artifact": artifact_hash, "seed": seed_hash},
        "budget": budget, "normalCompletion": bool(completed), "evaluatorExit": native["evaluatorExit"],
        "physical": numeric_fields(native, ["nativeReconciled", "captureDirections", "consumedDirections", "mappedWorkloadIpBytes"]),
        "strictReconciled": native["originalStrict"].get("nativeReconciled"),
        "peakRssBytes": native["processTreeMemory"].get("peakBytes"),
        "warmups": [numeric_fields(row, ["pair", "worker", "exactCommits", "selected", "ready", "waitMs", "elapsedMs"])
                    for row in story["warmups"]],
        "publicationPlans": [publication_plan(row) for row in story["publicationVectorAttempts"]],
        "primary": numeric_fields(run["operations"], ["started", "submitted", "completed", "good", "failed", "refused", "uncertain", "inconclusive", "deadlineExceeded"]),
        "contentAttempts": attempts, "network": None, "forecastQualified": False
    }
    if prerequisites["designControls"].get("guardedBudgetSix"):
        edges, digest = load(root / "edges.json")
        assert edges["candidate"]["head"] == candidate
        summary["privateInputHashes"]["edges"] = digest
        summary["ownerGuardAtCleanup"] = [
            {"desktopOrdinal": ordinal, "counts": numeric_fields(row["replyCapacityAtCleanup"],
                ["enabled", "attempted", "acquired", "funded", "refused", "released", "active", "invalidated"])
             if isinstance(row["replyCapacityAtCleanup"], dict) else None}
            for ordinal, row in enumerate(edges["locals"]) if "replyCapacityAtCleanup" in row
        ]
    if completed:
        network = run["network"]
        summary["network"] = numeric_fields(network, ["totalPhysicalBytes", "relayEdgeBytes", "desktopLocalApiBytes", "bytesPerGoodOperation"])
        relay = run["semantic"]["relay"]
        if relay["valid"]:
            phases = numeric_fields(relay["totals"]["byPhase"], [
                "contact-discovery", "indirect-discovery", "private-entry-request",
                "destination-forward", "application-request", "application-response"
            ])
            assert sum(phases.values()) == relay["semanticBytes"]
            assert relay["semanticBytes"] + relay["transportResidualBytes"] == network["relayEdgeBytes"]
            summary["measuredNetworkPartitions"] = {
                "relayDataBytesByPhase": phases,
                "relayTransportResidualBytes": relay["transportResidualBytes"],
                "desktopLocalApiBytes": network["desktopLocalApiBytes"],
                "relayDataBytesByTrafficClass": numeric_fields(relay["totals"]["byTrafficClass"],
                    ["cold", "background", "retry", "steady", "repair"])
            }
        good = run["operations"]["good"]
        ratio = network["bytesPerGoodOperation"]
        assert ratio == (network["totalPhysicalBytes"] / good if good and network["totalPhysicalBytes"] is not None else None)
        assert run["evaluation"]["revisedBudgetNetworkPass"] == (ratio is not None and ratio <= budget["maximumBytesPerGoodOperation"])
        summary["gates"] = {name: val for name, val in run["evaluation"].items() if name.endswith("Pass") and type(val) is bool}
        summary["issued"] = [{role: int(pair[role]["issued"]) for role in ("owner", "requester")} for pair in run["configuration"]["walletFunding"]]
        assert all(pair["owner"] == budget["ownerAuthorizations"] for pair in summary["issued"])
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    print(json.dumps(summarize(parser.parse_args().run), indent=2))

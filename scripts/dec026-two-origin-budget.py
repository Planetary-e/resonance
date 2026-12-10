"""Join measured custody, retries, public reconnect and live-rate deltas to the frozen workload."""
import hashlib
import json
import math
from pathlib import Path
from runpy import run_path

ROOT = Path(__file__).resolve().parents[1]
CURRENT = Path("docs/handover/2026-12-07")
REPORT = CURRENT / "dec026-two-origin"
OLD = CURRENT / "dec026-routed-registration"
DEC6 = Path("docs/handover/2026-12-06")


def calculate():
    sources = {}

    def read(path):
        data = (ROOT / path).read_bytes()
        sources[str(path)] = hashlib.sha256(data).hexdigest()
        return json.loads(data)

    base = read(OLD / "full-path.json")
    sender = read(OLD / "workload.json")
    gap = read(CURRENT / "dec026-gap-preflight/workload.json")
    previous = {r["name"]: r for r in base["cases"]}
    geometry = next(r for r in read(DEC6 / "dec026-feed-budget/signed-result.json")["cases"]
                    if (r["workers"], r["slotsPerDestination"], r["senderAckFetchesPerMailbox"]) == (8, 2, 1))
    historical_calls, revised_calls = base["healthyRPCsBeforeAndAfter"]
    assert historical_calls == geometry["totalRPCs"] and revised_calls == 14414
    scheduler = Path("scripts/dec026-feed-budget.py")
    sources[str(scheduler)] = hashlib.sha256((ROOT / scheduler).read_bytes()).hexdigest()
    service_ms = run_path(str(ROOT / scheduler))["service_ms"]

    def seconds(n):
        return math.ceil(service_ms(n) / 1000)

    raw, compact, concurrent = [read(REPORT / name) for name in
                                ("live-full.json", "live-compact.json", "live-concurrent.json")]
    old_rate = geometry["bytesPerFeedTick"]
    reverse = raw["receiptStreamBytes"] // raw["ticks"]
    assert all(r["complete"] and r["completion"]["exactRecipientAndSenderReopen"] and
               r["custody"]["unconfirmed"] == 0 and r["custody"]["verified"] == [r["ticks"]] * 5 and
               r["receiptStreamBytes"] == reverse * r["ticks"] for r in (raw, compact, concurrent))
    max_paid = max(sum(row["encryptedTcpBytes"] for row in r["prices"]) for r in (raw, compact, concurrent))
    baseline_paid = read(DEC6 / "dec026-early-receipt/workload.json")["meanUsedForPricing"]
    full_margin = max(0, max_paid - (baseline_paid + sender["perMailboxPenalty"]))
    old_five_deposits = next(r["encryptedTcpBytes"] for r in read(CURRENT / "dec026-routed-watch/separate.json")["prices"]
                             if r["phase"] == "deposit")
    max_five = max(row["encryptedTcpBytes"] for run in (raw, compact) for row in run["prices"] if row["phase"] == "bundled")
    # Earlier model used the larger of whole-chain and matched deposit penalties.
    mailbox_uplift = int(max(full_margin, max_five - old_five_deposits - sender["perMailboxPenalty"], 0)) * sender["mailboxesRepriced"]
    ongoing = compact["tickWireBytes"][1]
    anchor_tick = old_rate + reverse
    for run in (compact, concurrent):
        assert run["tickWireBytes"] == [anchor_tick] + [ongoing] * (run["ticks"] - 1)
    assert anchor_tick - ongoing == 16 * (15 + 5 * 16)
    # 15 origin links and 48 desktop links over all lifetimes. Add a full header
    # on 16 returning desktops and each of the 3 edges of two restarted origins.
    first_anchors = 15 * 16 + (geometry["feedConnectionsOverLifetimes"] - 15) * 80
    incident_anchors = 16 * 80 + 2 * 3 * 16

    source = read(REPORT / "source-fenced.json")
    wire = read(REPORT / "cache-wire.json")
    replay_bytes = (ROOT / REPORT / "source-replay.json").read_bytes()
    sources[str(REPORT / "source-replay.json")] = hashlib.sha256(replay_bytes).hexdigest()
    assert wire["inputSha256"] == hashlib.sha256(replay_bytes).hexdigest()
    assert wire["complete"] and not source["originalForegroundSuccess"] and len(source["ackProofs"]) == 2
    assert [r["state"] for r in source["beforeRestart"]] == ["covered", "unknown"]
    totals = wire["totals"]
    assert totals["baselineCopies"] == totals["receiptConfirmedCopies"] == 15
    periodic = gap["periodicPublication"]
    assert periodic["assumedIdenticalSealRounds"] == 36
    archive_uplift = (totals["confirmedCopyActiveBytes"] - totals["baselineActiveBytes"]) * 36
    incident_retries = totals["failedCopyActiveBytes"]
    # Add both incident lookups to all earlier archive/tail traffic. Only three
    # actually reread: provision 16 at the greatest observed post-repair price.
    first_wave, repair_wave = totals["reconnect"]
    assert (first_wave["readers"], repair_wave["readers"]) == (16, 3)
    followup = max(r["stream"]["encryptedTcpBytes"] for r in wire["reconnectCosts"]
                   if r["stage"] == "after-source-recovery") * 16
    # Full socket lifecycle less each exchange's measured payload: a setup/close
    # reference for six additional resumed source feed links, not a packet bound.
    def lifecycle_overhead(link):
        active = sum(row["activeBytes"] for row in wire["phaseRows"]
                     if (row["cache"], row["front"]) == (link["cache"], link["front"]))
        return link["closedBytes"] - active
    six_reopens = 6 * max(lifecycle_overhead(x) for x in wire["lifecycle"])
    fixed_incident = incident_retries + first_wave["tcpBytes"] + followup + six_reopens
    original_cases = {r["name"]: r for r in gap["arbitraryPhaseCases"]}
    prices = gap["measuredCompactRpcBytes"]
    hit = prices["nonempty"] + prices["ackWrite"] + prices["ackRead"]
    rows = []
    subjects = [
        ("healthy before reconnect", None, 0, 0, False),
        ("both archives verified, one original hit", "fifth-front-only", 0, 0, True),
        ("both archives verified, two distinct original hits", "fifth-front-only", 3, hit, True),
        ("one archive pending, reserve fallback for 144 scopes and one covered hit", "1-origins-unusable", 1, prices["empty"], True),
        ("one archive pending with one hit inside and one outside its 144 scopes", "1-origins-unusable", 3, hit, True),
        ("two archives unusable with one hit inside affected scopes", "2-origins-unusable", 0, 0, True),
        ("two archives unusable with two hits inside affected scopes", "2-origins-unusable", 2, hit-prices["empty"], True),
    ]
    for label, name, extra_calls, extra_bytes, incident in subjects:
        old = previous[name] if name else base["healthyBeforeAnyReconnect"]
        prior_calls = original_cases[name]["totalExtraRpcs"] if name else 0
        # The base always budgets one prior hit for each incident case. No extra
        # offer or good operation is introduced; two distinct deposits must already
        # belong to the frozen offer population for the two-hit scenario to apply.
        for duration, remaining_key, calls in (
                ("historical", "remainingAtHistoricalDwell", historical_calls),
                ("recomputed-service-floor", "remainingAtRecomputedServiceFloor", revised_calls)):
            original_seconds = seconds(calls + prior_calls)
            new_seconds = seconds(calls + prior_calls + extra_calls)
            # The older healthy-before-reconnect row had no base archive publication.
            # The prior incident rows already charge the 36 seals and fresh heads.
            fixed = archive_uplift + mailbox_uplift + extra_bytes + (fixed_incident if incident else periodic["modeledSourceTrafficBytes"])
            for form, rate in (("full", anchor_tick), ("compact", ongoing)):
                anchors = (first_anchors + (incident_anchors if incident else 0)) if form == "compact" else 0
                remaining = old[remaining_key] + original_seconds * old_rate - new_seconds * rate - fixed - anchors
                rows.append({"case": label, "duration": duration, "format": form, "feedSeconds": new_seconds,
                             "originalScopeRecoveryCallsProvisioned": prior_calls + extra_calls,
                             "discoveryUnitsForTheseCalls": 3 * (prior_calls + extra_calls),
                             "remainingBytes": remaining, "MiBPerGood": (base["budgetBytes"] - remaining) / 997 / 1048576})
    bridge = read(REPORT / "source-bridge.json")
    assert not bridge["originalForegroundSuccess"]
    assert bridge["populations"]["fresh"]["perOriginRequiredWhileDown"] == [1, 144]
    assert bridge["populations"]["fresh"]["perOriginMatchesAfterOriginalSourceRecovery"] == [1, 0]
    assert bridge["liveBridge"]["verified"]["bufferedSuccessor"] == bridge["liveBridge"]["verified"]["headTick"] + 1
    old_bridge = read(CURRENT / "dec026-gap-preflight/tail-bridge.json")["wire"]
    # A subsequent all-reader rejoin is deliberately provisioned in full, even
    # though the initial public wave and the ordinary live tail were already paid.
    new_head = periodic["observedOneHeadRoundTcpBytes"]
    rejoin = (gap["durableLiveHandoff"]["observedClientFacingTcpBytes"]
              + old_bridge["publication"]["tcpBytes"] + old_bridge["reconnect"]["tcpBytes"] + new_head)
    repaired = []
    for row in rows:
        if row["case"] != "both archives verified, two distinct original hits":
            continue
        rate = ongoing if row["format"] == "compact" else anchor_tick
        # Reserve another ten actual seconds of feed plus a fresh full anchor
        # on each additional rejoining desktop. No restoration of original success.
        remaining = row["remainingBytes"] - rejoin - 10 * rate - (16 * 80 if row["format"] == "compact" else 0)
        repaired.append({"duration": row["duration"], "format": row["format"], "remainingBytes": remaining,
                         "MiBPerGood": (base["budgetBytes"] - remaining) / 997 / 1048576})
    return {"qualified": False, "goodOperationsAssumed": 997, "budgetBytes": base["budgetBytes"], "sources": sources,
            "originalFeedBytesPerSecond": old_rate, "additionalReturnBytesPerSecond": reverse,
            "completeCompactFeedBytesPerSecond": ongoing, "fullAnchorTickBytes": anchor_tick,
            "archivalReceiptUpliftAcross36Intervals": archive_uplift, "failedCopyBytes": incident_retries,
            "incidentInitial16ClientReadBytes": first_wave["tcpBytes"], "observedThreeClientRepairReadBytes": repair_wave["tcpBytes"],
            "provisionFor16PostRepairReads": followup, "sixAdditionalFeedConnectionReopens": six_reopens,
            "allHealthyAnchorUplift": first_anchors, "incidentAnchorUplift": incident_anchors,
            "healthyMailboxWireUplift": mailbox_uplift, "maximumObservedPaidMailboxBytes": max_paid,
            "sixHourCompactMarginBeforeReconciliation": base["sixHourFeedRemainingBeforeReconciliation"]
                + 21600 * (old_rate - ongoing) - archive_uplift - mailbox_uplift - first_anchors
                - (periodic["modeledSourceTrafficBytes"] - gap["publicationWireBytes"]),
            "cases": rows, "secondCompletePublicHandoffWireProvision": rejoin,
            "afterLateRepairWithTwoHitsAndSecondAllReaderHandoff": repaired,
            "limits": ["The two-outage source and fresh-head conditions must be satisfied separately before assigning a covered case.",
                       "The reduced feed duration is a favorable service floor. Public custody never authorizes payment or changes original deadlines.",
                       "Early timeout, process write cost, bridge/handshake changes beyond these provisions and native retransmissions are extra.",
                       "Loss of all usable copies and an unavailable source can leave requests pending indefinitely; the fallback row is only a provision.",
                       "The additional hits illustrate the fixed 997-good workload. Neither of the two late diagnostic singleton offers earns a good operation."]}


if __name__ == "__main__":
    print(json.dumps(calculate(), indent=2))

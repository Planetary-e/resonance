"""Price the measured partial feed against every frozen 997-good compact row."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CURRENT = Path("docs/handover/2026-12-07")
REPORT = CURRENT / "dec026-partial-outage"


def calculate():
    sources = {}

    def read(path):
        content = (ROOT / path).read_bytes()
        sources[str(path)] = hashlib.sha256(content).hexdigest()
        return json.loads(content)

    base = read(CURRENT / "dec026-two-origin/workload.json")
    owner = read(CURRENT / "dec026-routed-registration/owner-lifetime-reopen.json")
    feed = read(REPORT / "feed-reanchor.json")
    late = read(REPORT / "feed-late.json")
    full = read(REPORT / "feed-full.json")
    cold = read(REPORT / "feed-compact.json")
    assert feed["verifiedMarkerDesktops"] == late["verifiedMarkerDesktops"] == 16
    assert late["losses"]["expiredCustodyRows"] == 5
    assert cold["unresolvedByOrigin"][3] == list(range(1, 33))
    assert feed["unresolvedByOrigin"] == full["unresolvedByOrigin"] == [[], [], [], [1], [3, 4, 5]]
    normal = base["completeCompactFeedBytesPerSecond"]
    period = feed["sourceAnchorEvery"]
    prices = feed["tickBytes"]
    premium = prices[12] - normal
    assert (period, premium) == (4, 240)
    assert prices[12:] == [normal + (premium if i % period == 0 else 0) for i in range(12, 34)]

    source = read(REPORT / "source.json")
    commitment = source["size"]["signedRangeCommitmentBytes"]
    assert commitment == 256
    publication = 36 * 5 * 3 * commitment
    one_full_pass = 36 * 5 * 16 * commitment
    reread = 5 * 16 * commitment
    desktop_reanchor = 16 * 5 * 16
    rows = []
    for row in base["cases"]:
        if row["format"] != "compact":
            continue
        ticks = row["feedSeconds"]
        # Allow a full source anchor even on the first tick already provisioned.
        # Price steady-state as if all five origins are healthy throughout.
        scheduled = ((ticks + period - 1) // period) * premium
        incident = row["originalScopeRecoveryCallsProvisioned"] > 0
        # Reserve two separate epoch announcements (all 16 clients), in addition
        # to the cold/reconnect anchors already charged by the old forecast.
        remaining = row["remainingBytes"] - scheduled - publication
        with_readers = remaining - one_full_pass
        after_repair = with_readers - (reread + 2 * desktop_reanchor if incident else 0)
        rows.append({"case": row["case"], "duration": row["duration"], "feedSeconds": ticks,
                     "ongoingAnchorUpliftBytes": scheduled,
                     "marginAfterCachePublicationsOnly": remaining,
                     "marginWithFullReaderPass": with_readers,
                     "marginWithOneIntervalRereadAndTwoDesktopAnchors": after_repair,
                     "marginIfRereadAll36IntervalsInstead": after_repair - (35*reread if incident else 0),
                     "MiBPerGoodWithOneIntervalReread": (base["budgetBytes"] - after_repair)/997/1048576})
    observed = {}
    for mode in ("reachable", "singleton", "reanchor-reachable", "reanchor-singleton"):
        arm = read(REPORT / ("route-" + mode + ".json"))
        assert arm["complete"] and not arm["qualified"] and arm["diagnosis"]["all16RecognizedGap"]
        good = arm["diagnosis"]["originalGood"]
        phases = {p["phase"]: p["clientEntry"] + p["entryDestination"] for p in arm["phases"]}
        phases["feedThroughRecovery"] = arm["feedResult"]["life"]["encryptedTcpBytes"]
        phases["allObservedBytes"] = sum(phases.values())
        observed[mode] = {"scopedForegroundPass":good, "phases":phases,
                          "originalCompletionMs":arm["diagnosis"]["originalCompletionMs"]}
    return {"qualified":False, "budgetBytes":base["budgetBytes"], "goodOperationsAssumed":997,
            "offerAllowanceLostPerAdditionalFailure":1572864,
            "ownerAuthorizations": [owner["ownerSpendIncludingCoupons"],owner["ownerAllocation"]],
            "sourceAnchorUpliftPerFourTicks":premium, "healthyMeanFeedBytesPerSecond":normal+premium/period,
            "commitmentPayloadToThreeCaches":publication, "commitmentPayloadToSixteenReaders":one_full_pass,
            "oneAdditionalIntervalReread":reread, "twoColdEpochDesktopAnchors":2*desktop_reanchor,
            "cases":rows, "observedIndependentDiagnostics":observed, "sources":sources,
            "limits":["These are payload provisions for appending the commitment to existing messages. Extra framing, proof retrieval, additional churn, retransmission and additional settlement episodes can exceed these amounts.",
                      "No per-reader full-history audit is included. Each such source interval independently audited needs its 124800 original bytes unless already held.",
                      "The observed diagnostic offers do not replace a workload member, estimate outage frequency, or add any goods. No credit for absent-source traffic or lower diagnostic RPC costs.",
                      "Continue charging the original global backlog and rate bounds independently of any scoped foreground success."]}


if __name__ == "__main__":
    print(json.dumps(calculate(), indent=2))

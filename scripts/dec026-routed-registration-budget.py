"""Reprice the two registration terms in the frozen DEC-026 late-recovery forecast."""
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
        content = (ROOT / path).read_bytes()
        sources[str(path)] = hashlib.sha256(content).hexdigest()
        return json.loads(content)

    base = read(CURRENT / "dec026-gap-preflight/workload.json")
    original = read(PREVIOUS / "dec026-early-receipt/workload.json")
    profile = next(case for case in read(PREVIOUS / "dec026-feed-budget/signed-result.json")["cases"]
                   if (case["workers"], case["slotsPerDestination"], case["senderAckFetchesPerMailbox"]) == (8, 2, 1))
    scheduler = Path("scripts/dec026-feed-budget.py")
    sources[str(scheduler)] = hashlib.sha256((ROOT / scheduler).read_bytes()).hexdigest()
    service_ms = run_path(str(ROOT / scheduler))["service_ms"]
    arms = {name: read(ROUTE / (name + ".json")) for name in ("separate", "bundled", "early", "interrupted")}
    for arm in arms.values():
        assert arm["complete"] and arm["completion"]["exactRecipientAndSenderReopen"]
    prices = {name: {p["phase"]: p["encryptedTcpBytes"] for p in arm["prices"]} for name, arm in arms.items()}
    for name in ("bundled", "early"):
        assert arms[name]["completion"]["activatedFronts"] == 5
        assert sum(p["calls"] for p in arms[name]["prices"]) == 16

    fronts, mailboxes, publications = 5, original["assumedMailboxOffers"], 382
    senders, publishers = fronts * mailboxes, fronts * publications
    reference = int(base["originalReferenceEmptyBytes"])
    avoided = senders * reference
    assert (senders, publishers) == (1670, 1910)
    assert avoided == base["senderBundleSensitivity"]["conditionalAvoidedHistoricalStandaloneWire"]
    assert senders + publishers == profile["rpcCounts"]["empty-fetch"]
    samples = []
    for path in ("publication-route.json", "publication-route-reopen.json"):
        obs = read(REPORT / path)
        assert obs["complete"] and len(obs["phases"]) == fronts
        for p in obs["phases"]:
            assert p["success"] and p["grantWrites"] == 1 and p["connections"] == 5
            samples.append(p["totalTcpBytes"])
    pub_extra = publishers * (max(samples) - reference)
    deposit_delta = max(prices[n]["bundled"] for n in ("bundled", "early")) - prices["separate"]["deposit"]
    full_delta = max(sum(prices[n].values()) for n in ("bundled", "early")) - original["meanUsedForPricing"]
    unit_penalty = math.ceil(max(0, deposit_delta, full_delta))
    correction = avoided - pub_extra - mailboxes * unit_penalty

    good, budget = base["goodOperations"], base["budgetBytes"]
    assert good == 997 and budget == good * 1572864
    rows = []
    for case in base["durableLiveHandoff"]["cases"]:
        remaining = case["remainingBytes"] + correction
        rows.append({"name": case["name"], "priorRemainingBytes": case["remainingBytes"], "remainingBytes": remaining,
                     "projectedMiBPerGood": (budget - remaining) / good / 1048576})

    # Each interrupted install already has one healthy deposit in the main estimate.
    # This sensitivity uses a floor of the smallest sampled five-deposit MEAN as the
    # replacement amount. Individual per-origin call prices are not identifiable.
    healthy_mean = min(prices[n]["bundled"] for n in ("bundled", "early")) // fronts
    interrupted = prices["interrupted"]
    extra_interruption = interrupted["interrupted-deposit"] + interrupted["exact-retry"] - healthy_mean
    separate_single = math.ceil(prices["separate"]["standalone"] / fronts)

    def dwell(rpcs):
        return math.ceil(service_ms(rpcs) / 1000) * profile["bytesPerFeedTick"]

    one_origin = next(row["remainingBytes"] for row in rows if row["name"] == "1-origins-unusable")
    base_calls = profile["totalRPCs"] + base["arbitraryPhase"]["firstOriginPublicationFallbackExtraCalls"]
    sensitivities = []
    for label, per_call in (("unbundled registrations", separate_single), ("interrupted installs", extra_interruption)):
        for count in (1, 5, 60, 128, 334):
            extra_feed = dwell(base_calls + count) - dwell(base_calls)
            sensitivities.append({"case": label, "count": count, "additionalCallBytes": count * per_call,
                                  "additionalFeedBytesAtServiceFloor": extra_feed,
                                  "remainingBytesWithOneMissingOrigin": one_origin - count * per_call - extra_feed})
    return {"qualified": False, "goodOperationsAssumed": good, "budgetBytes": budget, "sources": sources,
            "historicalStandaloneSenderAllowanceRemovedOnce": avoided, "publicationPrices": samples,
            "publicationAllowanceUplift": pub_extra, "fiveDepositDeltaBytes": deposit_delta,
            "sixteenPaidCallDeltaBytes": full_delta, "perMailboxPenalty": unit_penalty,
            "mailboxesRepriced": mailboxes, "netForecastCorrection": correction,
            "netMeasuredRegistrationSavingInFiveFrontComparison": prices["separate"]["deposit"]
                + prices["separate"]["standalone"] - prices["bundled"]["bundled"],
            "estimatedIncrementalBytesPerInterruptedInstall": extra_interruption,
            "standaloneRoundedMean": separate_single, "additionalAuthorizationOrDwellCredits": 0,
            "cases": rows, "sensitivities": sensitivities, "historicalElapsedSensitivity": base["elapsedSensitivity"],
            "repricedSixHourFullFeedBeforeReconciliation": base["elapsedSensitivity"]["remainingAtSixHourFullFeedBeforeReconciliation"] + correction,
            "limits": ["The denominator, mixed offer population, favorable dwell and token provisions are inherited.",
                       "The largest observed publication price is a sampled reference, not a population ceiling.",
                       "All removed registrations require equivalent funded grants at capable origins.",
                       "Interrupted work stays in the numerator. Background recovery cannot turn an expired offer into a good operation.",
                       "Sensitivity rows model extra RPCs within the same cohort. Fixed-window alignment and stalled origins can cost more.",
                       "Original measured feed bytes, error records and strict-close failures remain in the receipts. No physical upper bound."]}


if __name__ == "__main__":
    print(json.dumps(calculate(), indent=2))

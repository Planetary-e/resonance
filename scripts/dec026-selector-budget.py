"""Join the two independent selector and custody measurements to the original workload."""
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CURRENT = Path("docs/handover/2026-12-07")
REPORT = CURRENT / "dec026-partial-outage"


def calculate():
    sources = {}

    def read(path):
        content = (ROOT / path).read_bytes()
        sources[str(path)] = sha256(content).hexdigest()
        return json.loads(content)

    base = read(REPORT / "workload.json")
    previous = read(CURRENT / "dec026-two-origin/workload.json")
    widths = read(REPORT / "selector-first.json")
    custody = read(REPORT / "selector-custody-pair.json")
    broad, narrow = widths["arms"]
    assert [broad["selectorBytes"], narrow["selectorBytes"]] == [32, 20]
    assert all(arm["verifiedOriginalSignaturesAtReceiver"] for arm in (broad, narrow))
    assert custody["complete"] and not custody["lateReceipt"]["originalSuccess"]
    one, two, faults = custody["reports"]
    assert one["forwardBytes"] == two["forwardBytes"]
    assert [r["reverseBytes"] for r in one["rows"]] == [460]*8
    assert [r["reverseBytes"] for r in two["rows"]] == [0,465]*4
    assert faults["reverseBytes"] == 465
    assert custody["lateReceipt"]["extraReverseBytes"] == 93
    anchor = narrow["periodicSourceAnchorTickBytes"] - narrow["healthyShortTickBytes"]
    ref = one["reverseBytes"]//8
    pair = two["reverseBytes"]//4
    saved = broad["healthyShortTickBytes"] - narrow["healthyShortTickBytes"]
    assert saved == 4560 and anchor == 240
    late = custody["lateReceipt"]["extraReverseBytes"]

    def paired_return(ticks):
        # Conservative phase alignment: pay for the last incomplete pair in full.
        return ((ticks+1)//2)*pair

    def profile(ticks):
        # Full five-origin peak, plus every-fourth source anchors. Initial and
        # cold/rejoin desktop anchors are provisioned in the underlying workload.
        return ((narrow["healthyShortTickBytes"]-ref)*ticks + ((ticks+3)//4)*anchor
                + paired_return(ticks))

    rows = []
    limit = base["budgetBytes"]
    for row in base["cases"]:
        ticks = row["feedSeconds"]
        margin = row["marginWithOneIntervalRereadAndTwoDesktopAnchors"]
        single = margin + saved*ticks
        joined = single + ref*ticks - paired_return(ticks) - late
        six_hours = 21600
        extended = joined - (profile(six_hours)-profile(ticks))
        ceiling = profile(ticks) + joined
        low, high = 0, six_hours
        while low < high:
            middle = (low + high + 1) // 2
            if profile(middle) <= ceiling:
                low = middle
            else:
                high = middle - 1
        rows.append({"case":row["case"],"duration":row["duration"],"feedSeconds":ticks,
                     "marginWith20ByteSelectorsAndSingleReceipts":single,
                     "marginWith20ByteSelectorsAndPairedReceipts":joined,
                     "MiBPerGoodForPair":(limit-joined)/997/1048576,
                     "marginIfRereading36Intervals":joined - (margin-row["marginIfRereadAll36IntervalsInstead"]),
                     "marginAt21600ActiveFeedSecondsWithSameRecovery":extended,
                     "maximumActiveSecondsWithinSixHoursAtThisRecoveryCost":low,
                     "additionalBytesPerSecondToSaveAtFullSixHours":max(0,-extended)/six_hours})
    # Keep the older sensitivity's separate workload definition. The 21,600-second
    # before-reconciliation row never included the full private recovery numerator.
    projected = (previous["sixHourCompactMarginBeforeReconciliation"] + 21600*saved
                 - 5400*anchor - base["commitmentPayloadToThreeCaches"] - base["commitmentPayloadToSixteenReaders"]
                 - base["oneAdditionalIntervalReread"] - base["twoColdEpochDesktopAnchors"])
    observed_routes = []
    for mode in ("reachable", "singleton"):
        arm = read(REPORT / ("route-selector-pair-" + mode + ".json"))
        snapshot = arm["deadlineSnapshot"]
        assert arm["selectorPair"] and arm["diagnosis"]["all16RecognizedGap"]
        assert arm["availabilityCut"]["actualOfflineMs"] >= 10000
        assert arm["feedResult"]["metrics"]["receiptWire"] == arm["custody"]["receipts"] * (pair // 5)
        phases = {p["phase"]: p["clientEntry"] + p["entryDestination"] for p in arm["phases"]}
        phases["feedThroughRecovery"] = arm["feedResult"]["life"]["encryptedTcpBytes"]
        observed_routes.append({"case":mode,"fixtureCompleted":arm["complete"],
                                "foregroundGood":arm["diagnosis"]["originalGood"],
                                "durablePlacementReceipts":snapshot["placementReceipts"],
                                "pendingRecipientACKs":snapshot["pendingAcks"],
                                "originalSenderProofMs":arm["times"].get("foregroundExactProof"),
                                "recoveredSenderProofMs":arm["times"].get("backgroundExactProof"),
                                "bytesByPhase":phases,"allObservedBytes":sum(phases.values())})
    controls = []
    for case in ("old-reachable", "repaired-reachable", "repaired-singleton"):
        arm = read(REPORT / ("route-visibility-" + case + ".json"))
        snapshot = arm["deadlineSnapshot"]
        assert arm["diagnosis"]["all16RecognizedGap"] and arm["availabilityCut"]["actualOfflineMs"] >= 10000
        assert arm["feedResult"]["life"]["connections"] == 31
        read2 = next((r for r in arm["ownerReads"] if r["front"] == 2), None)
        if arm["mode"] == "reachable":
            assert arm["faultRound"] == 4 and snapshot["placementReceipts"] == 3
            mask = next(m["mask"] for m in arm["custody"]["masks"] if m["front"] == 2 and m["first"] == 3)
            assert mask == 1 and read2 is not None
            assert read2["exact"] == arm["repairedVisibility"] == arm["diagnosis"]["originalGood"]
        else:
            assert snapshot["placementReceipts"] == 0 and not arm["diagnosis"]["originalGood"]
        phases = {p["phase"]: p["clientEntry"] + p["entryDestination"] for p in arm["phases"]}
        phases["feedThroughRecovery"] = arm["feedResult"]["life"]["encryptedTcpBytes"]
        controls.append({"case":case,"foregroundGood":arm["diagnosis"]["originalGood"],
                         "placementReceipts":snapshot["placementReceipts"],"pendingACKs":snapshot["pendingAcks"],
                         "front2ReadCount":None if read2 is None else read2["count"],
                         "originalSenderProofMs":arm["times"].get("foregroundExactProof"),
                         "originalReopenMs":arm["diagnosis"]["originalCompletionMs"],
                         "afterRecoveryReopenMs":arm["recovery"]["verifiedAtOfferMs"],
                         "bytesByPhase":phases,"allObservedBytes":sum(phases.values())})
    return {"qualified":False,"sources":sources,"goodOperationsAssumed":997,
            "controlledVisibilityComparison":controls,
            "firstCombinedPaidRoutes":observed_routes,
            "historicalThresholdsUnchanged":True,"singleReceiptShortTickBytes":narrow["healthyShortTickBytes"],
            "singleReceiptMeanRateBytesPerSecond":widths["measuredShortAndPeriodicMixtureBytesPerSecond"],
            "pairedMeanRateBytesPerSecond":profile(21600)/21600,"pairedReturnBytesPerTwoSeconds":pair,
            "paidDelayedExtraReceiptBytes":late,"cases":rows,
            "sixHourBeforePrivateReconciliation":{
                "20ByteSelectorsOneReceiptPerTickMargin":projected,
                "20ByteSelectorsPairedMarginIncludingOneLateReceipt":projected + ref*21600 - paired_return(21600) - late},
            "limits":["Measured inputs use the five original signatures, all 95 row copies and fixed cover. The paired receipt confirms only its present signed rows and the issuer needs a private full obligation binding.",
                      "The full-dwell columns add public feed time at the measured rate to the indicated frozen row while keeping its existing private recovery price. Other new background work during that dwell would cost extra.",
                      "The population's incidence and dwell have not been independently measured. No additional primary success, owner funding or native packet bound is assumed."]}


if __name__ == "__main__":
    print(json.dumps(calculate(), indent=2))

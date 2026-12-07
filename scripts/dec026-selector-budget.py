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
        extended = joined - (profile(21600)-profile(ticks))
        rows.append({"case":row["case"],"duration":row["duration"],"feedSeconds":ticks,
                     "marginWith20ByteSelectorsAndSingleReceipts":single,
                     "marginWith20ByteSelectorsAndPairedReceipts":joined,
                     "MiBPerGoodForPair":(limit-joined)/997/1048576,
                     "marginIfRereading36Intervals":joined - (margin-row["marginIfRereadAll36IntervalsInstead"]),
                     "marginAt21600ActiveFeedSecondsWithSameRecovery":extended})
    # Keep the older sensitivity's separate workload definition. The 21,600-second
    # before-reconciliation row never included the full private recovery numerator.
    projected = (previous["sixHourCompactMarginBeforeReconciliation"] + 21600*saved
                 - 5400*anchor - base["commitmentPayloadToThreeCaches"] - base["commitmentPayloadToSixteenReaders"]
                 - base["oneAdditionalIntervalReread"] - base["twoColdEpochDesktopAnchors"])
    return {"qualified":False,"sources":sources,"goodOperationsAssumed":997,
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

"""Offline DEC-026 healthy five-destination wallet demand. Run from any directory."""
from pathlib import Path
import hashlib
import json
import math

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs/handover/2026-12-05"
shape = DOCS / "dec026-offline-hint-checkpoint/frozen-inputs.json"
run = DOCS / "dec026-bundled-six-0185e9a/operations.json"
evidence = json.loads(run.read_text())
profiles = json.loads(shape.read_text())["profiles"]
owner_allowances = {pair["owner"]["issued"] for pair in evidence["walletFundingByPair"]}
assert owner_allowances == {64}
replicas = 5
mailboxes = 334
minimum_good = math.ceil(1002 * .995)
minimum_mailboxes = minimum_good - 668  # Give credit for every publish and search.
warmup = 3 * replicas  # independent lookup, write, readback; one destination-specific reservation each.
available = owner_allowances.pop()
points = []
for profile in profiles:
    pairs = profile["pairs"]
    rows = []
    for initial in (warmup, 0):
        left = available - initial
        full, residual = divmod(left, replicas)
        # A partial final scan might still receive an authentic deposit. Grant it
        # a good result in this upper bound. Never count that scan as fully funded.
        max_good = (full + bool(residual)) * pairs
        rows.append({
            "warmupTokensPerOwner": initial,
            "fullFiveReadsPerOwner": full,
            "residualTokensPerOwner": residual,
            "maxGoodMailboxOffersIncludingOnePartialReadPerOwner": max_good,
            "minimumGapToNominalMailboxTarget": max(0, minimum_mailboxes - max_good),
            "fundingShortfallForAllCompleteFiveReads": initial * pairs + replicas * mailboxes - available * pairs,
        })
    points.append({"pairs": pairs, "allocation": profile["allocation"], "minimumPeakMailboxOffersOnOneOwner": math.ceil(mailboxes/pairs),
                   "healthyFullReadDemand": rows})
result = {
    "scope": "offline healthy five-replica/private-fetch path with original per-role issuance",
    "artifactSource": evidence["source"], "fundedPerOwner": available, "mailboxOffers": mailboxes,
    "minimumGoodNominal": minimum_good, "minimumGoodMailboxIfEveryOtherOfferGood": minimum_mailboxes,
    "receiptHashes": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (shape, run)},
    "profiles": points,
    "full48OperationPair": [{"paidDestinationsPerMailbox": k, "remainingAfterWarmupAnd16Mailboxes": available-warmup-16*k}
                            for k in (1, 2, 3, 5)],
}
print(json.dumps(result, indent=2))

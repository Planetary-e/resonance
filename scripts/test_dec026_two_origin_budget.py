"""Regression checks for the two-origin pricing and the separate coverage grades."""
from pathlib import Path
from runpy import run_path
import unittest


class TwoOriginBudgetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.result = run_path(str(Path(__file__).with_name("dec026-two-origin-budget.py")))["calculate"]()

    def test_receipt_and_header_are_each_priced_once(self):
        r = self.result
        self.assertEqual(r["fullAnchorTickBytes"], r["originalFeedBytesPerSecond"] + 460)
        self.assertEqual(r["completeCompactFeedBytesPerSecond"], r["fullAnchorTickBytes"] - 16 * (15 + 5 * 16))
        self.assertEqual(r["archivalReceiptUpliftAcross36Intervals"], 36 * 15 * 140)
        for full, compact in zip(r["cases"][::2], r["cases"][1::2], strict=True):
            anchors = r["allHealthyAnchorUplift"]
            if full["case"] != "healthy before reconnect":
                anchors += r["incidentAnchorUplift"]
            self.assertEqual(compact["remainingBytes"] - full["remainingBytes"], full["feedSeconds"] * 1520 - anchors)

    def test_repair_uses_all_readers_but_grants_no_foreground_credit(self):
        r = self.result
        self.assertEqual(r["goodOperationsAssumed"], 997)
        self.assertEqual(r["budgetBytes"], 997 * 1572864)
        self.assertEqual(r["provisionFor16PostRepairReads"], 16 * 9780)
        self.assertGreater(r["provisionFor16PostRepairReads"], r["observedThreeClientRepairReadBytes"])
        self.assertFalse(r["qualified"])

    def test_second_hit_replaces_one_empty_only_if_inside_unusable_scopes(self):
        r = [row for row in self.result["cases"] if row["format"] == "compact" and row["duration"] == "recomputed-service-floor"]
        by_case = {row["case"]: row for row in r}
        both = by_case["two archives unusable with two hits inside affected scopes"]
        one = by_case["two archives unusable with one hit inside affected scopes"]
        self.assertEqual(both["discoveryUnitsForTheseCalls"] - one["discoveryUnitsForTheseCalls"], 6)
        self.assertEqual(one["remainingBytes"] - both["remainingBytes"], 243479 - 73871)
        self.assertGreater(one["discoveryUnitsForTheseCalls"], 360)

"""Prevent double counting and phantom success when repricing the registration path."""
import unittest
from pathlib import Path
from runpy import run_path


class RoutedRegistrationBudgetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runner = Path(__file__).with_name("dec026-routed-registration-budget.py")
        cls.result = run_path(str(runner))["calculate"]()

    def test_only_charged_standalone_allowance_is_removed(self):
        r = self.result
        correction = (1670 * 47878 - 1910 * (max(r["publicationPrices"]) - 47878)
                      - 334 * max(0, r["fiveDepositDeltaBytes"], r["sixteenPaidCallDeltaBytes"]))
        self.assertEqual(r["netForecastCorrection"], correction)
        self.assertEqual(r["netMeasuredRegistrationSavingInFiveFrontComparison"], 369341)
        for case in r["cases"]:
            self.assertEqual(case["remainingBytes"] - case["priorRemainingBytes"], correction)
            self.assertAlmostEqual(case["projectedMiBPerGood"],
                                   (997 * 1572864 - case["remainingBytes"]) / 997 / 1048576)

    def test_fallback_charges_increase_at_window_boundary(self):
        r = self.result
        one = next(c["remainingBytes"] for c in r["cases"] if c["name"] == "1-origins-unusable")
        for model in ("unbundled registrations", "interrupted installs"):
            rows = [s for s in r["sensitivities"] if s["case"] == model]
            self.assertGreater(rows[-1]["additionalFeedBytesAtServiceFloor"], 0)
            for row in rows:
                self.assertEqual(row["remainingBytesWithOneMissingOrigin"],
                                 one - row["additionalFeedBytesAtServiceFloor"] - row["additionalCallBytes"])
        self.assertFalse(r["qualified"])
        self.assertEqual(r["goodOperationsAssumed"], 997)

    def test_complete_pricing_includes_all_three_publication_and_two_query_terms(self):
        full = run_path(str(Path(__file__).with_name("dec026-publication-bundle-budget.py")))["calculate"]()
        self.assertEqual(full["healthyRPCsBeforeAndAfter"], [17994, 14414])
        self.assertEqual(full["additionalOrdinaryQueryBytes"], 86986960)
        self.assertEqual(full["additionalPublicationBytesComparedWithSenderOnly"], 8132780)
        self.assertEqual(full["healthyBeforeAnyReconnect"]["remainingAtHistoricalDwell"], -37717536)
        for previous, updated in zip(self.result["cases"], full["cases"], strict=True):
            self.assertEqual(previous["name"], updated["name"])
            self.assertEqual(previous["remainingBytes"] - 8132780 - 86986960, updated["remainingAtHistoricalDwell"])
            self.assertEqual(updated["remainingAtHistoricalDwell"] + updated["feedDifferenceAtLowerServiceFloorOnly"],
                             updated["remainingAtRecomputedServiceFloor"])

import unittest

from exported_lifetimes import ExportedLifetimes
from tcp_lifetimes import CaptureAmbiguity, Lifetime, TcpLifetimes

DIRECTION = (('::1', 17), ('::1', 42))


class ExportedLifetimeTests(unittest.TestCase):
    def group(self, intervals, rows):
        tracker = TcpLifetimes()
        tracker.by_tuple[DIRECTION] = [Lifetime(i + 1, DIRECTION, start, end, reset=closed)
                                       for i, (start, end, closed) in enumerate(intervals)]
        return ExportedLifetimes(tracker, [(DIRECTION, initiator, start, end, True)
                                            for initiator, start, end in rows])

    def test_singleton_accept_after_fin(self):
        group = self.group([(10, 15, True)], [(DIRECTION, 16, 20)])
        self.assertEqual(group.match(DIRECTION, 16, 20), 1)

    def test_reuse_requires_distinct_supported_associations(self):
        intervals = [(10, 15, True), (20, 25, True)]
        valid = self.group(intervals, [(DIRECTION, 11, 19), (DIRECTION, 21, 28)])
        self.assertEqual(valid.match(DIRECTION, 21, 28), 2)
        for second in (11, 12, 26):
            invalid = self.group(intervals, [(DIRECTION, 11, 19), (DIRECTION, second, 28)])
            with self.assertRaises(CaptureAmbiguity):
                invalid.match(DIRECTION, 11, 19)

    def test_missing_duplicate_reversed_and_unclosed(self):
        for intervals, rows in [
            ([(10, 20, True)], []), ([], [(DIRECTION, 15, 20)]),
            ([(10, 20, True)], [(DIRECTION, 15, 20)] * 2),
            ([(10, 20, True)], [(DIRECTION[::-1], 15, 20)]),
            ([(10, 20, False)], [(DIRECTION, 15, 20)]),
        ]:
            group = self.group(intervals, rows)
            self.assertTrue(group.errors)
            self.assertFalse(group.assignments)

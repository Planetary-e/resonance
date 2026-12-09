import unittest
from copy import deepcopy
from dec026_shared_downstream_observations import observe
from itertools import product
from dec026_shared_downstream_model import (Observation, connection_labels, origin_noninterference,
                                          missing_fresh_query_witness, requester_paid_subset, forecast, reset_affected_ordinals, frozen_burst_lifetimes)


class ScopeControls(unittest.TestCase):
    def test_partition_counterexample_and_entry_global_invariance(self):
        self.assertEqual(origin_noninterference('independent'), (True, 1))
        self.assertEqual(origin_noninterference('entry-global'), (True, 1))
        self.assertGreater(origin_noninterference('origin-partitioned')[1], 1)

    def test_observed_pairs_require_acceptance_and_same_unique_closed_lifetime(self):
        connection = {'clientTuple': {'remoteAddress':'127.0.0.1','remotePort':1111,'localAddress':'127.0.0.1','localPort':2222},
                      'observedAtMicros':1,'closedAtMicros':9,'complete':True,'authoritativeBytes':200}
        event = {'observerId':'synthetic','observerRole':'desktop-client','frameKind':'raw','phase':'private-entry-request',
                 'socket':{'localAddress':'127.0.0.1','localPort':1111,'remoteAddress':'127.0.0.1','remotePort':2222}}
        events = [{**event,'observedAtMicros':2,'direction':'client_to_relay','frameBytes':20},
                  {**event,'observedAtMicros':8,'direction':'relay_to_client','frameBytes':30},
                  {**event,'frameKind':'terminal','outcome':'accepted'}]
        edges = {'edges':[[],[],[],[],[],[connection],[],[]], 'locals':[{'semanticEvidence':{'events':events}}], 'relays':[]}
        summary=observe(edges)['categories']['first-hop-private-entry-request']
        self.assertEqual(summary, {'count':1,'dataMin':50,'dataMax':50,'streamResidualMin':150,'streamResidualMax':150})
        missing=deepcopy(edges);missing['locals'][0]['semanticEvidence']['events'].pop()
        self.assertEqual(observe(missing)['categories'], {})
        ambiguous=deepcopy(edges);ambiguous['edges'][5].append(deepcopy(connection))
        self.assertEqual(observe(ambiguous)['categories'], {})
        reused=deepcopy(edges);reused['edges'][5].append({**connection,'observedAtMicros':10,'closedAtMicros':19})
        reused['locals'][0]['semanticEvidence']['events'][1]['observedAtMicros']=12
        self.assertEqual(observe(reused)['categories'], {})

    def test_exact_public_pair_stays_separate(self):
        events = [Observation(0, 0, 0, 0), Observation(1, 0, 1, 0),
                  Observation(2, 1, 0, 1), Observation(3, 0, 0, 1)]
        self.assertEqual(connection_labels(events, 'entry-global'), (0, 1, 2, 0))

    def test_all_omitted_independent_queries_have_honest_singleton_counterexample(self):
        for n in (1, 5, 17):
            all_queries = set(product(range(n), range(5)))
            self.assertIsNone(missing_fresh_query_witness(n, 5, all_queries))
            for missed in all_queries:
                queried = all_queries - {missed}
                witness = missing_fresh_query_witness(n, 5, queried)
                self.assertEqual(witness, missed)
                # Identical replies on every queried front; only the full read
                # distinguishes empty world from a just-arrived singleton.
                empty, changed = {}, {witness: 'fresh opaque deposit'}
                self.assertEqual([empty.get(q) for q in sorted(queried)], [changed.get(q) for q in sorted(queried)])
                self.assertNotEqual([empty.get(q) for q in sorted(all_queries)], [changed.get(q) for q in sorted(all_queries)])

    def test_shared_connection_failure_couples_previously_independent_operations(self):
        events = [Observation(i, 0, 0 if i < 3 else 1, i % 2) for i in range(4)]
        self.assertEqual(reset_affected_ordinals(events, 'independent', 0), (0,))
        self.assertEqual(reset_affected_ordinals(events, 'entry-global', 0), (0, 1, 2))
        # No success, automatic replay or cross-destination failure is inferred.

    def test_exact_frozen_full_lifetimes_already_overrun_individual_funding(self):
        rows = frozen_burst_lifetimes()
        full = [row for row in rows if row['offers'] == 48]
        self.assertEqual(len(rows), 24)
        self.assertEqual(len(full), 16)
        self.assertEqual(sum(row['emptyRequesterFetches'] for row in rows), 14230)
        self.assertEqual(sorted(row['emptyRequesterFetches'] for row in full), [680]*4+[760]*12)
        self.assertEqual(sum(requester_paid_subset(row['emptyRequesterFetches'])-1024 for row in full), 2096)

    def test_transport_sharing_changes_no_funding_units(self):
        self.assertEqual(requester_paid_subset(680), 1095)
        self.assertEqual(requester_paid_subset(760), 1175)
        self.assertGreater(requester_paid_subset(680), 1024)

    def test_affordability_boundary_does_not_hide_other_work(self):
        value = forecast(100, 10, 5, 4, 150)
        self.assertEqual(value['fixedBodyBytes'], 120)
        self.assertEqual(value['maximumAffordableFirstHopResidualPerRPC'], 3)
        self.assertEqual(120 + 10 * 3, 150)
        self.assertGreater(120 + 10 * 3 + 1, 150)


if __name__ == '__main__':
    unittest.main()

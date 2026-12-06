"""Lightweight distinguishing controls; no captures, crypto, sockets or workload."""
import copy
import unittest
from dec026_fixed_prefix_observations import metadata_connection_index, match_metadata_connection


def fixture(slot=5, begin=10, end=20, source='127.0.0.1', target='127.0.0.1'):
    connection = {
        'clientTuple': {'remoteAddress': source, 'remotePort': 50001, 'localAddress': target, 'localPort': 60001},
        'observedAtMicros': begin, 'closedAtMicros': end, 'complete': True,
    }
    edges = [[] for _ in range(8)]
    edges[slot].append(connection)
    event = {'socket': {'localAddress': source, 'localPort': 50001, 'remoteAddress': target, 'remotePort': 60001}, 'observedAtMicros': 15}
    return edges, event


class Matching(unittest.TestCase):
    def test_exact_reverse_and_ipv4_mapped(self):
        edges, event = fixture()
        event['socket']['localAddress'] = '::ffff:127.0.0.1'
        self.assertEqual(match_metadata_connection(metadata_connection_index(edges), event, 'entry')[0], 5)

    def test_either_address_change_refuses(self):
        for name in ('localAddress', 'remoteAddress'):
            edges, event = fixture()
            event['socket'][name] = '::1'
            self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))

    def test_roles_do_not_manufacture_uniqueness(self):
        edges, event = fixture(slot=0)
        self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))
        self.assertEqual(match_metadata_connection(metadata_connection_index(edges), event, 'destination')[0], 0)
        edges[5].append(copy.deepcopy(edges[0][0]))
        self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))

    def test_reuse_selects_only_actual_lifetime(self):
        edges, event = fixture()
        later = copy.deepcopy(edges[5][0])
        later.update(observedAtMicros=30, closedAtMicros=40)
        edges[5].append(later)
        index = metadata_connection_index(edges)
        self.assertEqual(match_metadata_connection(index, event, 'entry')[1]['observedAtMicros'], 10)
        event['observedAtMicros'] = 35
        self.assertEqual(match_metadata_connection(index, event, 'entry')[1]['observedAtMicros'], 30)
        event['observedAtMicros'] = 25
        self.assertIsNone(match_metadata_connection(index, event, 'entry'))

    def test_overlapping_duplicate_or_incomplete_refuses(self):
        edges, event = fixture()
        edges[5].append(copy.deepcopy(edges[5][0]))
        self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))
        edges[5][1]['complete'] = False
        self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))
        edges[5][1]['closedAtMicros'] = None
        self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))
        edges, event = fixture()
        edges[5][0]['complete'] = False
        self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))

    def test_past_future_and_endpoint_reversal_refuse(self):
        for at in (9, 21):
            edges, event = fixture()
            event['observedAtMicros'] = at
            self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))
        edges, event = fixture()
        event['socket']['localPort'], event['socket']['remotePort'] = 60001, 50001
        self.assertIsNone(match_metadata_connection(metadata_connection_index(edges), event, 'entry'))


if __name__ == '__main__':
    unittest.main()

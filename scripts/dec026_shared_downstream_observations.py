"""Whitelisted current-connection measurements, no payloads or identifiers exported."""
import collections
from dec026_fixed_prefix_observations import metadata_connection_index, match_metadata_connection


def summarize(values):
    if not values:
        return {'count': 0}
    return {'count': len(values), 'dataMin': min(a for a, _ in values), 'dataMax': max(a for a, _ in values),
            'streamResidualMin': min(b - a for a, b in values), 'streamResidualMax': max(b - a for a, b in values)}


def observe(edges):
    index = metadata_connection_index(edges['edges'])
    samples, excluded = collections.defaultdict(list), collections.Counter()
    for role in [*edges['locals'], *edges['relays']]:
        groups = collections.defaultdict(list)
        for event in role.get('semanticEvidence', {}).get('events', []):
            groups[event['observerId'], event['observerRole']].append(event)
        for (_, observer), events in groups.items():
            raw = [event for event in events if event['frameKind'] == 'raw']
            if not raw:
                continue
            phase = raw[0]['phase']
            category, receiver = None, None
            if observer == 'desktop-client':
                if phase in ('contact-discovery', 'indirect-discovery', 'private-entry-request'):
                    category, receiver = 'first-hop-' + phase, 'entry'
            elif observer == 'relay-outbound' and 5 <= role.get('relayIndex', -1) < 8 and phase == 'contact-discovery':
                category, receiver = 'downstream-contact-discovery', 'destination'
            if category is None:
                continue
            if len(raw) != 2 or len({event['direction'] for event in raw}) != 2 or any(event['phase'] != phase for event in raw):
                excluded['incomplete-or-mixed-raw-pair'] += 1
                continue
            if observer == 'desktop-client':
                terminals = [event for event in events if event['frameKind'] == 'terminal']
                if len(terminals) != 1 or terminals[0]['outcome'] != 'accepted':
                    excluded['no-accepted-client-terminal'] += 1
                    continue
            # Both raw occurrences must select the very same closed connection.
            joins = [match_metadata_connection(index, event, receiver) for event in raw]
            if any(join is None for join in joins) or joins[0][0] != joins[1][0] or joins[0][1] is not joins[1][1]:
                excluded['ambiguous-or-unmatched-lifetime'] += 1
                continue
            data = sum(event['frameBytes'] for event in raw)
            stream = joins[0][1]['authoritativeBytes']
            if stream < data:
                raise ValueError('Negative measured transport residual')
            samples[category].append((data, stream))
    return {'categories': {key: summarize(values) for key, values in sorted(samples.items())},
            'excluded': dict(excluded),
            'boundary': 'Original unmodified TCP stream minus original WS DATA payload; not compact transport, not IP bytes.',
            'destinationAcceptance': 'Two opposite raw frames and one closed tuple lifetime; no terminal acceptance asserted.'}

"""Pure, fail-closed tuple/lifetime matching for the offline forecast reducer."""
from collections import defaultdict
from ipaddress import ip_address


def normalized_address(address):
    value = ip_address(address)
    return str(value.ipv4_mapped or value) if value.version == 6 else str(value)


def endpoint(address, port):
    if isinstance(port, bool) or not isinstance(port, int) or not 1 <= port <= 65535:
        raise ValueError('Invalid observed endpoint port')
    return normalized_address(address), port


def metadata_connection_index(edges):
    """Index native proxy frontends in the semantic client's orientation."""
    index = defaultdict(list)
    for slot, edge in enumerate(edges):
        for connection in edge:
            try:
                observed = connection['clientTuple']
                source = endpoint(observed['remoteAddress'], observed['remotePort'])
                target = endpoint(observed['localAddress'], observed['localPort'])
            except (KeyError, TypeError, ValueError):
                continue
            index[source, target].append((slot, connection))
    return index


def match_metadata_connection(index, event, expected_role, destinations=5, total=8):
    """Require both addresses/ports, expected receiver role and one closed lifetime.

    Reused tuples are never assigned to a past/future lifetime by proximity. An
    event fitting overlapping lifetimes is ambiguous even if one has the expected
    role; role filtering must not manufacture a unique connection.
    """
    if expected_role not in ('entry', 'destination'):
        raise ValueError('Unknown expected proxy role')
    try:
        observed = event['socket']
        source = endpoint(observed['localAddress'], observed['localPort'])
        target = endpoint(observed['remoteAddress'], observed['remotePort'])
        at = event['observedAtMicros']
        if isinstance(at, bool) or not isinstance(at, int):
            return None
    except (KeyError, TypeError, ValueError):
        return None
    matches = []
    for slot, connection in index.get((source, target), ()):
        begin, end = connection.get('observedAtMicros'), connection.get('closedAtMicros')
        if isinstance(begin, bool) or not isinstance(begin, int):
            return None
        if end is None:
            if begin <= at:
                return None  # An open/unknown overlapping lifetime cannot be discarded.
            continue
        if isinstance(end, bool) or not isinstance(end, int) or end < begin:
            return None
        if begin <= at <= end:
            matches.append((slot, connection))
    if len(matches) != 1:
        return None
    slot, connection = matches[0]
    if connection.get('complete') is not True:
        return None
    correct_role = 0 <= slot < destinations if expected_role == 'destination' else destinations <= slot < total
    return (slot, connection) if correct_role else None

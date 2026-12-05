"""Associate an entire closed socket export with an isolated capture before counting bytes."""
from collections import defaultdict

from tcp_lifetimes import CaptureAmbiguity


class ExportedLifetimes:
    def __init__(self, tracker, rows):
        self.by_tuple = tracker.by_tuple
        self.assignments = {}
        self.errors = {}
        groups = defaultdict(list)
        for direction, initiator, opened, closed, complete in rows:
            groups[tuple(sorted(direction))].append((direction, initiator, opened, closed, complete))
        for key in groups.keys() | self.by_tuple.keys():
            flows = self.by_tuple.get(key, [])
            group = groups[key]
            if len(group) != len(flows):
                self.errors[key] = 'Socket export and captured lifetime counts differ'
                continue
            assignments = {}
            try:
                for direction, initiator, opened, closed, complete in group:
                    if not complete or opened is None or closed is None or opened > closed:
                        raise CaptureAmbiguity('Incomplete socket export')
                    if len(flows) == 1:
                        flow = flows[0]
                    else:
                        selected = tracker.match(direction, opened, closed)
                        flow = next(candidate for candidate in flows if candidate.id == selected)
                    if not flow.closed or flow.initiator != initiator:
                        raise CaptureAmbiguity('TCP closure or opening direction mismatch')
                    assignments[direction, opened, closed] = flow.id
                if len(set(assignments.values())) != len(group):
                    raise CaptureAmbiguity('Socket observations do not identify distinct lifetimes')
            except CaptureAmbiguity as error:
                self.errors[key] = str(error)
            else:
                self.assignments.update(assignments)

    def match(self, direction, observed_at, closed_at):
        try:
            return self.assignments[direction, observed_at, closed_at]
        except KeyError:
            raise CaptureAmbiguity(self.errors.get(tuple(sorted(direction)), 'Socket absent from complete export')) from None


def exported_socket_rows(edges, local_desktops, endpoints):
    for connections in edges:
        for row in connections:
            front = endpoints(row['clientTuple'])
            yield front, front[::-1], row['observedAtMicros'], row['closedAtMicros'], row['complete']
            if row['relayTuple'] is None:
                raise CaptureAmbiguity('Missing backend tuple')
            back = endpoints(row['relayTuple'])
            yield back, back, row.get('diagnosticBackConnectedAtMicros'), row['closedAtMicros'], row['complete']
    for desktop in local_desktops:
        for row in desktop['connections']:
            local = endpoints(row['clientTuple'])
            yield local, local[::-1], row['observedAtMicros'], row['closedAtMicros'], row['complete']

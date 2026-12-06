"""Prospective evaluator-only capture ordering record. No process or socket is created.

The native supervisor owns every hook and the positive group-closure check.
A sampled zero alone must not be passed as a complete ownership census.
Use complete_group_census=False when unproven: actual markers are still retained
but the offline supplement must reject that record as incomplete.
"""
from hashlib import sha256
from time import monotonic_ns, time_ns

MARKERS=('captureReady','ownedStartBefore','ownedStartAfter','ownedEnd','captureStopBefore','captureStopAfter')

class CaptureOwnershipBounds:
    def __init__(self, clock=None):
        self.clock=clock or (lambda:{'monotonicMicros':monotonic_ns()//1000,'wallMicros':time_ns()//1000})
        self.markers={}; self.ownership=None
    def mark(self, name):
        assert name in MARKERS and name not in self.markers
        assert list(self.markers)==list(MARKERS[:MARKERS.index(name)]), 'Out-of-order capture hook'
        value=self.clock()
        assert set(value)=={'monotonicMicros','wallMicros'} and all(type(v)is int and 0<v<2**53 for v in value.values())
        self.markers[name]=value
    def closed(self, *, registered_roots, closed_roots, live_members, errors, complete_group_census):
        assert list(self.markers)==list(MARKERS[:3])
        assert type(complete_group_census) is bool
        assert type(registered_roots) is int and registered_roots>0
        assert type(closed_roots) is int and 0<=closed_roots<=registered_roots
        assert live_members is None or type(live_members)is int and live_members>=0
        assert type(errors)is int and errors>=0
        if complete_group_census:assert registered_roots==closed_roots and live_members==0 and errors==0
        self.ownership={'kind':'registered-roots-and-owned-groups-v1','complete':complete_group_census,
            'registeredRoots':registered_roots,'closedRoots':closed_roots,'liveMembers':live_members,'errors':errors}
        self.mark('ownedEnd')
    def finish(self, *, export_bytes, metadata_bytes, candidate):
        assert list(self.markers)==list(MARKERS) and self.ownership is not None
        return {'schemaVersion':1,'clock':'linux-monotonic-micros-and-unix-micros','markers':self.markers,
            'ownership':self.ownership,'binding':{'candidate':candidate,'edgesSha256':sha256(export_bytes).hexdigest(),
                'metadataSha256':sha256(metadata_bytes).hexdigest()}}

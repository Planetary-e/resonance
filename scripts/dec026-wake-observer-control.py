"""Offline synthetic destination-observer distinguishing control; no traffic or protocol."""
import hashlib
import json
from pathlib import Path
if not __debug__:
    raise RuntimeError('Observer control requires assertions enabled')
ROOT = Path(__file__).resolve().parents[1]
# Two possible ownership worlds. These labels are truth only, never trace fields.
WORLDS = (((0, 1), (2, 3)), ((0, 2), (1, 3)))
checks = []
def check(value, label):
    assert value, label
    checks.append(label)

def ordered(events):
    return sorted(events, key=lambda e: (e['tick'], e['scope'], e['kind'], e['stream']))

def event(tick, scope, kind, stream):
    # The destination sees the scope and downstream connection, not client identity/IP.
    return dict(tick=tick, scope=scope, kind=kind, stream=stream)

def pull(world, delay_first=False, separated=False):
    """Owner loops are serial, as receiveOffline across publications is today.

    Starts0/10 and service10 give the SAME merged trace in both worlds. The
    second world does not assume impossible simultaneous serial owner reads.
    ACK for scope0 occurs after its owner's pass, as submitPendingOfflineAcks.
    """
    events = []
    for owner, scopes in enumerate(world):
        at = owner * (100 if separated else 10)
        for scope in scopes:
            stream = scope  # Each original private exchange opens its own downstream socket.
            events.append(event(at, scope, 'fetch', stream))
            at += 10 + (100 if delay_first and scope == 0 else 0)
            events.append(event(at, scope, 'response', stream))
        if 0 in scopes:
            events.append(event(at, 0, 'original-signed-ACK', 4))
    return ordered(events)

def wake(world, transport, action='targeted', refill_all_owner_scopes=False):
    """Registration is new hypothetical authority, not an existing API.

    Pooling assumes the operator emits scope-independent fixed ordering. This
    function never adds application-owner fields to an observer's trace.
    """
    owner_of = {scope: owner for owner, scopes in enumerate(world) for scope in scopes}
    stream = lambda scope: owner_of[scope] if transport == 'owner-shared' else scope if transport == 'per-scope' else 0
    events = [event(0, scope, 'registration', stream(scope)) for scope in range(4)]
    events.append(event(100, 0, 'chosen-wake', stream(0)))
    scopes = (0,) if action == 'targeted' else world[owner_of[0]]
    for position, scope in enumerate(scopes):
        events.extend([event(101+position*10, scope, 'paid-fetch', stream(scope)),
                       event(111+position*10, scope, 'response', stream(scope))])
    events.append(event(121, 0, 'original-signed-ACK', stream(0)))
    if refill_all_owner_scopes:
        for scope in world[owner_of[0]]:
            events.append(event(150, scope, 'registration-after-owner-refill', stream(scope)))
    return ordered(events)

def covered(world):
    # Optimistic oracle: genuine authorized, indistinguishable work is available
    # in EVERY slot, and private per-owner refill/stall never changes this view.
    # Funding and implementation are not supplied by the trace construction.
    events = [event(0, scope, 'registration', 0) for scope in range(4)]
    events.append(event(100, 0, 'chosen-wake', 0))
    for tick in (101, 111, 121):
        for scope in range(4):
            events.append(event(tick, scope, 'authorized-fixed-slot', 0))
    return ordered(events)


def main():
    traces = {}
    def compare(name, producer, equal):
        views = [producer(world) for world in WORLDS]
        check((views[0] == views[1]) == equal, name)
        for view in views:
            check(all(set(row) == {'tick', 'scope', 'kind', 'stream'} for row in view), name+': no hidden owner field in view')
        traces[name] = {'observationallyEqualInTwoWorlds': views[0] == views[1], 'views': views}
    compare('overlapping-serial-pull-plus-original-ACK', pull, True)
    compare('separated-pull-already-leaks-timing', lambda w: pull(w, separated=True), False)
    compare('baseline-active-response-delay-already-distinguishes', lambda w: pull(w, delay_first=True), False)
    compare('owner-shared-downstream-connection', lambda w: wake(w, 'owner-shared'), False)
    compare('independent-scopes-targeted-only', lambda w: wake(w, 'per-scope'), True)
    compare('pooled-ingress-targeted-only', lambda w: wake(w, 'global-pool'), True)
    compare('per-scope-wake-followed-by-owner-global-refresh', lambda w: wake(w, 'per-scope', 'global'), False)
    compare('global-pool-does-not-hide-owner-global-refresh', lambda w: wake(w, 'global-pool', 'global'), False)
    compare('global-pool-does-not-hide-owner-refill-burst', lambda w: wake(w, 'global-pool', refill_all_owner_scopes=True), False)
    compare('ideal-funded-fixed-slots-hide-this-modelled-signal', covered, True)
    # Explicit, deterministic source of shared-stream distinguishability.
    shared = traces['owner-shared-downstream-connection']['views']
    partners = []
    for view in shared:
        registrations = [row for row in view if row['kind'] == 'registration']
        stream0 = next(row['stream'] for row in registrations if row['scope'] == 0)
        partners.append([row['scope'] for row in registrations if row['stream'] == stream0 and row['scope'] != 0])
    check(partners == [[1], [2]], 'destination recovers different scope0 partner from shared stream alone')
    # Sparse participation: pool guarantees cannot manufacture independent owners.
    sparse = [{'activeOwners': n, 'maximumOwnerCandidatesFromPopulationAlone': n,
               'oneOwnerPopulationMakesAllRealScopesSameOwner': n == 1} for n in (1, 2, 8)]
    check(sparse[0]['maximumOwnerCandidatesFromPopulationAlone'] == 1, 'one-owner pool has no owner anonymity set')
    pricing = []
    for owners in (1, 2, 8):
        for seconds in (1, 10, 30):
            ticks = 1800 // seconds
            # Illustrative 1024B duplex slots for each owner on BOTH hops.
            # This is not a designed valid wire encoding or a measured stream.
            data = 4 * owners * ticks * 1024
            ws = owners * ticks * (2*(1024+8) + 2*(1024+4))
            # Even just ONE genuine covered empty fetch per owner/tick costs
            # one fresh original authorization; full five-front coverage costs more.
            per_owner = ticks
            pricing.append({'owners': owners, 'periodSeconds': seconds, 'windowSeconds': 1800,
                            'hypotheticalDuplex1024SlotDataBytes': data,
                            'hypotheticalWsBytesWithMasking': ws,
                            'unpricedTLSHandshakeHeartbeatPacketAndFailureCosts': True,
                            'slotEncodingIsNotExistingPaidFetchWire': True,
                            'oneFrontOneScopePerOwnerOnly': True,
                            'optimisticOneAuthorizedCoverFetchPerOwnerPerTick': per_owner,
                            'shortfallVersus128BeforeAnyUsefulWork': max(0, per_owner-128),
                            'original256AvailableTokenImportBatchesAtLeast': (per_owner+255)//256,
                            'localHTTPTokenCharactersAtLeastIfGenuinelyFunded': 472*owners*per_owner,
                            'existingColdFetchAlternativeEntryUnits': 3*owners*per_owner,
                            'existingColdFetchAlternativeDestinationUnits': 2*owners*per_owner})
    check(next(r for r in pricing if r['owners']==8 and r['periodSeconds']==1)['hypotheticalDuplex1024SlotDataBytes']==58982400,
          'eight-owner one-second ideal-slot DATA sensitivity is58982400B')
    check(next(r for r in pricing if r['owners']==8 and r['periodSeconds']==1)['shortfallVersus128BeforeAnyUsefulWork']==1672,
          'one genuine cover fetch per second alone exceeds unchanged owner inventory')
    paths = ['scripts/dec026-wake-observer-control.py','packages/node/src/client-held-runtime.ts','packages/node/src/private-relay-client.ts',
             'packages/core/src/admission-v2.ts','packages/core/src/client-held-rpc-v1.ts','packages/relay/src/server.ts',
             'docs/developers/v0.4-mailbox-ack-maintenance.md']
    return {'kind': 'offline-synthetic-wake-observer-distinguishing-control', 'qualified': False,
            'realNetworkOrProtocolImplemented': False, 'checks': checks,
            'observer': 'One destination sees scoped application metadata/time and entry-to-destination connections, not client IP, issuer issuance linkage or hidden owner labels. Global-network and colluding-hop adversaries are NOT modelled.',
            'truthWorlds': WORLDS, 'traces': traces, 'sparsePopulation': sparse, 'pricingSensitivities': pricing,
            'result': 'Independent scope streams plus truly multi-owner ingress pooling remove explicit owner-shared stream grouping in this toy view. They do not hide owner-global actions/refill coupling, sparse participation or timing by themselves. Baseline serial pull already permits chosen response-delay linkage. No K6 or integrated qualification follows.',
            'source': [{'path':p,'sha256':hashlib.sha256((ROOT/p).read_bytes()).hexdigest()} for p in paths]}


if __name__ == '__main__':
    print(json.dumps(main(), indent=2))

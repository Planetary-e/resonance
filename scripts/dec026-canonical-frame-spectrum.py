"""Export only aggregate received-frame lengths from previously reconciled private receipts."""
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
strict = json.loads((ROOT / 'docs/handover/2026-12-06/dec026-fixed-prefix-measured/forecast-strict-three.json').read_bytes())
roles = ('entry-request', 'destination-request', 'destination-response', 'entry-response')


def spectrum(directory):
    raw = (directory / 'edges.json').read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    receipt, = (r for r in strict['boundedCaptures'] if r['inputs']['edgesSha256'] == digest)
    edges = json.loads(raw)
    counters = {role: Counter() for role in roles}
    for source in edges['locals'] + edges['relays']:
        relay = source.get('relayIndex')
        for event in source['semanticEvidence']['events']:
            if event['frameKind'] != 'raw' or event['costs']['base64ExpansionBytes'] < 2730:
                continue
            key = event['observerRole'], event['phase'], event['direction']
            role = None
            if relay is None and key == ('desktop-client', 'private-entry-request', 'relay_to_client'):
                role = 'entry-response'
            elif relay is not None and relay >= 5:
                if key == ('relay-inbound', 'private-entry-request', 'client_to_relay'):
                    role = 'entry-request'
                elif key == ('relay-outbound', 'application-response', 'relay_to_client'):
                    role = 'destination-response'
            elif relay is not None and key == ('relay-inbound', 'destination-forward', 'client_to_relay'):
                role = 'destination-request'
            if role:
                counters[role][event['frameBytes']] += 1
    assert {role: sum(count.values()) for role, count in counters.items()} == receipt['eligibleCompleteReceivedFrameCounts']
    return {'candidate': receipt['candidate'], 'edgesSha256': digest, 'eligibleReceivedFrameLengths': counters}


if __name__ == '__main__':
    print(json.dumps([spectrum(Path(directory)) for directory in sys.argv[1:]], indent=2))

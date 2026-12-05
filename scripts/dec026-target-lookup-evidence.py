#!/usr/bin/env python3
"""Read frozen observer phases; never count a method attempt as transmitted DATA."""
import collections
import hashlib
import json
from pathlib import Path
import sys

path = Path(sys.argv[1] if len(sys.argv) > 1 else 'docs/handover/2026-12-05/dec026-mailbox-status/composed-8c9b6f8.json')
raw = path.read_bytes()
evidence = json.loads(raw)
forecast = evidence['operationForecast']
tasks = {(row['role'], row['incarnation'], row['sequence']): row for row in forecast['tasks']}
rows = []
for method in forecast['methods']:
    if method['label'] != 'offline-target':
        continue
    phases = method['phases']
    sent = {key: value for key, value in phases.items() if ':raw:none:private-entry-request:client_to_relay:' in key}
    received = {key: value for key, value in phases.items() if ':raw:none:private-entry-request:relay_to_client:' in key}
    signed = {key: value for key, value in phases.items() if ':inner:signed-application:application-request:' in key}
    sent_count = sum(value['events'] for value in sent.values())
    assert sent_count == method['signedRequest']['messages'] == sum(value['events'] for value in signed.values()), 'contradictory target request evidence'
    parent = tasks[(method['role'], method['incarnation'], method['parentTaskSequence'])]
    assert parent['method'] == 'processOfflineRequest'
    rows.append({'role': method['role'], 'incarnation': method['incarnation'], 'sequence': method['sequence'],
        'outcome': method['outcome'], 'parentMethod': parent['method'], 'parentTrigger': parent['trigger'],
        'signedRequestMessages': method['signedRequest']['messages'], 'signedRequestBytes': method['signedRequest']['bytes'],
        'signedResponseMessages': method['signedResponse']['messages'], 'signedResponseBytes': method['signedResponse']['bytes'],
        'entryRequestDataMessages': sent_count, 'entryRequestDataBytes': sum(value['bytes'] for value in sent.values()),
        'entryResponseDataBytes': sum(value['bytes'] for value in received.values()),
        'phases': {key: {'events': value['events'], 'bytes': value['bytes']} for key, value in phases.items()}})
roles = {}
for role in sorted({row['role'] for row in rows}):
    subset = [row for row in rows if row['role'] == role]
    roles[role] = {'methodAttempts': len(subset), **{key: sum(row[key] for row in subset) for key in (
        'signedRequestMessages', 'signedRequestBytes', 'signedResponseMessages', 'signedResponseBytes',
        'entryRequestDataMessages', 'entryRequestDataBytes', 'entryResponseDataBytes')}}
search = [row for row in forecast['methods'] if row['label'] == 'search']
result = {'source': {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest()},
    'qualifiedCoverage': False, 'retainedLedgerCompleteness': evidence['completeness'],
    'methodCompleteness': forecast['completeness'], 'roles': roles, 'methodAttempts': len(rows),
    'targetRequestsActuallySent': sum(row['entryRequestDataMessages'] for row in rows),
    'attemptsWithoutTargetData': dict(collections.Counter(row['outcome'] for row in rows if row['entryRequestDataMessages'] == 0)),
    'distinctSearchLabel': {'methodAttempts': len(search), 'signedRequests': sum(row['signedRequest']['messages'] for row in search),
      'limitation': 'The generic search label does not identify currentPartnerIndex versus initial discovery or ordinary search callers.'},
    'boundary': 'offline-target is runtime currentTargetIndex exact lookup under processOfflineRequest. Desktop-entry outer DATA and nested signed bodies are separate, non-additive measurements; no packet or both-hop total inferred.',
    'rows': rows}
print(json.dumps(result, indent=2))

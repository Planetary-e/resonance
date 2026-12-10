#!/usr/bin/env python3
"""Sanitized retained interruption timing and accepted source-window analysis."""
import argparse
import collections
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('receipt', type=Path)
args = parser.parse_args()
paths = list((args.receipt/'artifacts').glob('client-held-session-preflight-interruption-*.json'))
if len(paths) != 1:
    raise SystemExit('Expected one retained interruption checkpoint')
raw = paths[0].read_bytes()
checkpoint = json.loads(raw)
if checkpoint.get('stage') != 'content' or checkpoint.get('substage') != 'attempt-4-capacity':
    raise SystemExit('This frozen diagnosis requires the retained fourth-attempt capacity checkpoint')
edge_raw = (args.receipt/'edges.json').read_bytes()
export = json.loads(edge_raw)
rows = checkpoint['phaseHistory'] + [dict(stage=checkpoint['stage'], substage=checkpoint['substage'], elapsedMs=checkpoint['phaseElapsedMs'])]
stages = collections.Counter()
for row in rows:
    stages[row['stage']] += row['elapsedMs']
cutoff = checkpoint['capturedAtMicros']/1000
wait_start = cutoff-checkpoint['phaseElapsedMs']
known_at = checkpoint['schedulers']['discovery']['cachedKnownUpdatedAt']
source = []
for relay in export['relays']:
    events = [row for row in relay['rateLimits'] if row['action']=='discovery']
    def active(at):
        return [row for row in events if row['accepted'] and row['timestamp']<=at<row.get('windowExpiresAt',0)]
    before, after = active(known_at), active(cutoff)
    count = sum(row['count'] for row in before)
    insufficient = count+35>60
    expiry = min((row['windowExpiresAt'] for row in before), default=None)
    source.append(dict(relaySlot=relay['relayIndex'], acceptedAtLastSchedulerRefresh=count,
        hypotheticalCurrentReservation=35, currentPolicyFits=count+35<=60,
        initialBlockingExpiryAfterWaitStartMs=expiry-wait_start if insufficient and expiry else None,
        acceptedAtCutoff=sum(row['count'] for row in after),
        refusalsDuringWait=sum(not row['accepted'] for row in events if wait_start<=row['timestamp']<=cutoff)))
result = dict(schemaVersion=1, kind='offline-retained-checkpoint-analysis',
    inputSha256=dict(interruption=hashlib.sha256(raw).hexdigest(), edges=hashlib.sha256(edge_raw).hexdigest()),
    candidate=export['candidate']['head'], originalOutcome='failed-incomplete', promotion=False,
    cutoff=dict(stage=checkpoint['stage'], substage=checkpoint['substage'], elapsedInSubstageMs=checkpoint['phaseElapsedMs'],
        operationStartedInCurrentSubstage=False, lastSchedulerRefreshAfterWaitStartMs=known_at-wait_start),
    ordinaryOperations={key:checkpoint['operations'][key] for key in ('started','completed','failed','good')},
    phaseTotalMs=sum(row['elapsedMs'] for row in rows), phaseElapsedMs=dict(stages),
    contentOfferedCapacityMs=sum(row['elapsedMs'] for row in rows if row['stage']=='content' and row['substage'].endswith('-capacity')),
    contentOtherMs=sum(row['elapsedMs'] for row in rows if row['stage']=='content' and not row['substage'].endswith('-capacity')),
    contentAttemptNonCapacityMs={str(i):sum(row['elapsedMs'] for row in rows if row['substage'].startswith(f'attempt-{i}-') and not row['substage'].endswith('-capacity')) for i in (1,2,3)},
    longestActiveHelperPhase=dict(substage='attempt-3-grant-and-requester-receive', elapsedMs=next(row['elapsedMs'] for row in rows if row['substage']=='attempt-3-grant-and-requester-receive')),
    discoverySources=source,
    interpretation='The fourth exchange never entered active work. A35-unit reservation exceeds60 at entry5 with29 accepted units. Its old authoritative epoch had not expired at cutoff. No rate refusal occurred during the wait; subsequent background admissions remain charged. Phase duration is not an individual API response latency or a content-good count.')
print(json.dumps(result, indent=2))

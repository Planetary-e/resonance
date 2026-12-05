"""Read-only retrospective assertion of the sanitized rendezvous receipts."""
import json
from pathlib import Path
HERE=Path(__file__).parent


def order(row, first, second):
    events=[e['event'] for e in row['events']]
    assert events.index(first)<events.index(second),(row['name'],first,second)


def main():
    reports={name:json.loads((HERE/file).read_text()) for name,file in
             [('baseline','baseline.json'),('initial','variants-initial.json'),('additional','variants-additional.json')]}
    baseline=reports['baseline']['receipts']; initial=reports['initial']['receipts']; additional=reports['additional']['receipts']
    rows=baseline+[row for row in initial if row['name']!='sender-comparator-favorable']+additional
    assert len(rows)==len({row['name'] for row in rows})==10
    indexed={row['name']:row for row in rows}
    for row in rows:
        assert row['senderDeadlineMs']==10000
        if row['durableRequestsAfterReopen']:
            order(row,'M1-durable-received','recipient-ACK-start')
            order(row,'recipient-ACK-start','M1-sender-ok')
        if 'recipient-only' in row['name'] or row['name'].startswith('sender-comparator'):
            assert row['recipientPollMs']==10000 and row['rearm']=='before-ack'
        if row['name'].startswith('sender-comparator'):
            assert row['contentSendAdmissionChecks']==3 and row['sendCalls']==2
    for name in ('delayed-registration','recipient-only-desktop-poll','recipient-after-ACK'):
        row=indexed[name]
        order(row,'M2-sender-counterparty_offline','P2-registered')
        assert row['durableRequestsAfterReopen']==1
    order(indexed['registered-positive'],'P2-registered','M2-send')
    assert indexed['registered-positive']['durableRequestsAfterReopen']==2
    receiver=indexed['recipient-only-desktop-poll']
    order(receiver,'P2-dispatched','recipient-ACK-start')
    assert receiver['configuredAdmission']['mailbox-deposit:accepted']==2
    assert receiver['configuredAdmission'].get('mailbox-deposit:replay',0)==0
    favorable=indexed['sender-comparator-favorable']
    order(favorable,'destination-refusal-1','P2-registered')
    order(favorable,'P2-registered','content-send-admission-3')
    order(favorable,'M2-durable-received','M2-sender-ok')
    assert favorable['configuredAdmission']['mailbox-deposit:accepted']==2
    assert favorable['configuredAdmission']['mailbox-deposit:replay']==1
    assert favorable['admissionDelta']=={'accepted':1,'exactReplay':1}
    assert favorable['recipientFlights']==['completed'] and favorable['durableRequestsAfterReopen']==2
    late=indexed['sender-comparator-late-registration']
    order(late,'destination-refusal-2','P2-registered')
    assert late['destinationRefusals']==2 and late['durableRequestsAfterReopen']==1
    order(indexed['recipient-after-ACK'],'recipient-ACK-complete','P2-dispatched')
    duplicate=indexed['recipient-before-ACK-duplicate']
    order(duplicate,'P2-dispatched','M1-durable-duplicate')
    order(duplicate,'M1-durable-duplicate','recipient-ACK-start')
    assert not any(e['event']=='P2-registered' for e in duplicate['events'])
    assert duplicate['recipientPollInvocations']==duplicate['receiveCalls']==2
    assert duplicate['durableRequestsAfterReopen']==1
    # Raw identities, equality material and credentials must not occur in exported evidence.
    raw='\n'.join(json.dumps(report) for report in reports.values())
    for secret in ('did:key:','wss://','pub_','chn_','creq_','hmac-sha512:','frameDigest','exchangeDigest','privateKey','requestBinding'):
        assert secret not in raw,secret
    print(json.dumps({'distinct_controls':10,'configured_accepted_replay_delta':favorable['admissionDelta'],
                      'recipient_only_gap':'observed','before_ack_duplicate':'observed','after_ack_gap':'observed',
                      'single_replay_readiness_guarantee':False,'qualification':'NO-GO unchanged'},indent=2))


if __name__=='__main__':main()

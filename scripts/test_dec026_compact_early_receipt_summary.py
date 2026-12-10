"""Defensive numeric reducer tests; synthetic counters are not protocol evidence."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('receipt_summary', Path(__file__).with_name('dec026-compact-early-receipt-summary.py'))
summary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(summary)


def receipt(arm):
    early = arm == 'B'
    active = [4500, 4600] if early else [6500, 6600]
    rpc = []
    for pair in range(2):
        for method in ('deposit', 'recipient-fetch', 'recipient-ack'):
            rpc += [dict(pair=pair, front=f, entry=f % 3, method=method, ok=True) for f in range(5)]
        rpc.append(dict(pair=pair, front=0, entry=0, method='sender-ack-fetch', ok=True))
    events = [dict(kind=kind, pair=pair, front=0, atMs=1500 + offset)
              for pair in range(2) for kind, offset in [('first-confirmed-deposit', 0), ('early-dispatch', 1)]]
    stats = dict(connections=160, encryptedTcpPayloadBytes=3000000, strictNaturalCloseFailures=0, independentlyClosed=True)
    driver = dict(receiptWait='early' if early else 'late', failure=None, rpcRows=rpc,
                  reopened=[dict(inboxRows=1, pendingAcks=0, exactSenderAck=True) for _ in range(2)],
                  postCommitCounts=[dict(deposits=5, recipientReceives=5, relayAcks=5, senderAck=8000, activeMs=x) for x in active],
                  admissions=[{'mailbox-deposit:accepted': 2, 'mailbox-fetch:accepted': 4 if f == 0 else 2} for f in range(5)],
                  rateRows=[dict(role=r, phase='offered', action='discovery', units=u, accepted=True)
                            for r, u in enumerate([42, 36, 18, 16, 12, 12, 12, 12])]
                           + [dict(role=3, phase='offered', action='search', units=2, accepted=True)],
                  offers=[dict(ok=True, admittedMs=1000, completedMs=1000 + x) for x in active],
                  feed=dict(encryptedTcpBytes=200000))
    if early:
        driver['earlyAck'] = dict(enabled=True, externalLifecycleHook=False, events=events,
                                  resources=dict(permits=0, pending=0, observerErrors=0),
                                  serverAdapter=dict(changedSemanticSites=2, originalModuleIdentityMatched=True, originalAdmissionAndSearchPreserved=True, productFileWritten=False))
    return dict(kind='fixture-only-paced-paid-RSC1-comparison', mode='rsc1', pairs=2, timing='ordinary',
                receiptWait='early' if early else 'late', qualified=False, originalServiceVerified=True,
                exceptionClass=None, driver=driver, driverSourceSha256='a' * 64, wrapperSourceSha256='b' * 64,
                codecSourceSha256='c' * 64, ws={'implementationSha256': 'd' * 64},
                rpcStream={'offered': dict(stats), 'all': dict(stats)},
                transport=dict(transmissions=128, receives=128, restored=128, ineligible=0, ledgerOutstanding=0,
                               exactSavedDataBytes=348416, byDirection={k: dict(sent=32, received=32, restored=32, eligible=32)
                                                                     for k in summary.DIRECTIONS}))


class ReductionControls(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        (self.base / 'prespec.json').write_text(json.dumps(dict(order=['A', 'B', 'B', 'A'], pairsPerRun=2,
                                                               usefulEffectThresholdMs=1000, plannedOffers=8)))
        for name, arm, _ in summary.FILES:
            self.write(name, receipt(arm))

    def write(self, name, value):
        (self.base / name).write_text(json.dumps(value))

    def change(self, name, callback):
        value = json.loads((self.base / name).read_text())
        callback(value)
        self.write(name, value)

    def test_positive_numeric_control(self):
        result = summary.compose(self.base)
        self.assertTrue(result['usefulEffectEstablished'])
        self.assertEqual(result['medianReductionMs'], 2000)
        self.assertFalse(result['qualified'])

    def test_missing_run_stays_partial(self):
        (self.base / '04-A.json').unlink()
        result = summary.compose(self.base)
        self.assertFalse(result['allEightOriginalOutcomesVerified'])
        self.assertIsNone(result['medianActiveMs'])
        self.assertFalse(result['usefulEffectEstablished'])

    def test_fast_failure_cannot_improve_median(self):
        def fail(row):
            row['driver']['postCommitCounts'][0]['activeMs'] = 1
            row['driver']['failure'] = 'fixture-defensive-failure'
        self.change('02-B.json', fail)
        result = summary.compose(self.base)
        self.assertIsNone(result['medianActiveMs'])
        self.assertFalse(result['usefulEffectEstablished'])

    def test_duplicate_front_not_five_independent_acks(self):
        def duplicate(row):
            row['driver']['rpcRows'][4]['front'] = 3
            row['driver']['rpcRows'][4]['entry'] = 0
        self.change('02-B.json', duplicate)
        self.assertFalse(summary.compose(self.base)['usefulEffectEstablished'])

    def test_duplicate_charge_blocks_effect(self):
        self.change('03-B.json', lambda r: r['driver']['admissions'][0].update({'mailbox-fetch:accepted': 5}))
        self.assertFalse(summary.compose(self.base)['usefulEffectEstablished'])

    def test_missing_hold_cleanup_blocks_effect(self):
        self.change('02-B.json', lambda r: r['driver']['earlyAck']['resources'].update(pending=1))
        self.assertFalse(summary.compose(self.base)['usefulEffectEstablished'])

    def test_source_change_rejected(self):
        self.change('04-A.json', lambda r: r.update(driverSourceSha256='e' * 64))
        with self.assertRaises(AssertionError):
            summary.compose(self.base)

    def test_close_failure_not_silently_green(self):
        self.change('01-A.json', lambda r: r['rpcStream']['all'].update(strictNaturalCloseFailures=1))
        result = summary.compose(self.base)
        self.assertTrue(result['usefulEffectEstablished'])
        self.assertFalse(result['strictPairedWireComplete'])
        self.assertFalse(result['qualified'])

    def test_below_prespecified_effect(self):
        for name in ('02-B.json', '03-B.json'):
            self.change(name, lambda r: [x.update(activeMs=6100) for x in r['driver']['postCommitCounts']])
        self.assertFalse(summary.compose(self.base)['usefulEffectEstablished'])


if __name__ == '__main__':
    unittest.main()

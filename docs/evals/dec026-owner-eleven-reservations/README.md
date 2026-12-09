# Eleven remaining owner reservations: observed depletion

Frozen source `f10d9fe18c3d5c5dc78fafb63ed58228668d85ea`; private input `/tmp/dec026-native-control.xDOoK8`. This is a bounded offline reduction of an unsuccessful overall application run. Content was 1/4 successful; that does not make the run pass. No runtime, evaluator or VM was run for this receipt.

## What the independent counters establish

The owner was initialized with 64 tokens and its recorded total remains 64. Available/reserved counts are:

| Snapshot | Available | Reserved | Cumulative observed presentations |
| --- | ---: | ---: | ---: |
| Before first content attempt | 14 | 50 | 0 |
| After successful first attempt | 11 | 53 | 4 |
| Before second attempt | 0 | 64 | 15 |

**Presentations are not generally distinct reservations.** The first attempt has four presentations but only three new reserved slots. The subsequent interval independently has eleven additional presentations and eleven additional reserved slots. The allocator reports no empty/unconfigured/other errors in those snapshots. Exactly eleven unique paid inner request observations cover that interval: five ordinary background mailbox fetches and six content polls. The frozen managed-wallet/observer path and the separately recorded inventory delta support the conclusion that this interval exhausted the eleven remaining slots. This is not a token-identity export or a general rule equating presentations with spending.

All following times are seconds relative to the exact first grant's creation:

| Paid work between the first and second attempts | Presentation times |
| --- | --- |
| Five background mailbox fetches | 13.261558, 13.267012, 13.275728, 13.296723, 13.308124 |
| Six content polls | 13.301458, 22.547803, 33.189020, 45.650296, 58.743487, 71.587316 |

The second attempt waited 71.308s for offered capacity after the first completed. Normal automatic mailbox and content availability continued during that wait. It was not free, and this receipt does not propose suppressing it.

## A funded poll can receive when no token remains for the response

The final funded poll was emitted at +71.587316s, reached its destination at +71.617993s, and received a 2,162-byte signed delivery response at +73.553720s. The next owner's content GET returned at +73.578629s. The failure snapshot contains the same exact second request on both sides, with matching channel, publication/generation, requester relationship, creation and expiry; the original request is distinct. The second grant was created at +74.484s. The owner was already at zero available before that attempt, but the previously admitted poll could still receive within its own validity period.

The second grant returned explicit HTTP409 / `empty_wallet`, leaving its exact response pending and outcome unknown. The comparator correctly had `considered=0`, `getAttempts=0`: this was not a snapshot-eligibility refusal and it did not attempt an extra GET. Both app channel and actual runtime consent remained active. This supports a funded-receive / unfunded-new-response failure, not a consent denial.

The delivered second-request identity is proved by retained durable summaries and the frozen receive/grant path, with the unique last poll's destination exchange separately observed. The complete plaintext operation carried inside that poll is not independently retained for byte-equality replay. No private request/grant/party identifier or operation is exported.

## First retry timing and limits

The first grant's original HTTP409 / `counterparty_offline` remains retained. The helper executed one ordinary owner GET, +0.541959s to +1.586441s, returning HTTP200. The repeated response was emitted at +1.034672s, reached its destination at +1.065115s and was acknowledged at +1.569121s. The first attempt qualified under its original deadline in **2,865.069ms**. A later snapshot independently has the same original requester record completed with `responseReceived` and the same original grant used.

That repeated response's four raw frames at two relay-inbound hop observers total **50,048B DATA**. This counts each hop once and excludes local HTTP, upgrades, TLS and control overhead. The helper verified exact pending bytes locally; raw later operation-byte equality is not separately retained in the observer trace.

The ordering is consistent with the normal joined-GET recovery path. It does **not** isolate sole causality from an already active shared run or automatic retry: there is no retry-producer tag, and the 16-entry maintenance ring no longer covers the first attempt. Neither the GET's causal incremental cost nor a counterfactual without the GET is established.

Each of the four observed requester content-POST windows (POST start through the following ten seconds) has zero independently recorded backend source-gate refusals. Other entry refusals elsewhere in the run cannot be assigned to these windows. This receipt preserves the failed overall application result and original strict native failure; it is not an assertion that the whole run qualified.

## Reproduction and defensive checks

```sh
python3 scripts/dec026-owner-eleven-reservations.py \
  /tmp/dec026-native-control.xDOoK8 /tmp/dec026-owner-eleven.json --self-test
cmp /tmp/dec026-owner-eleven.json docs/evals/dec026-owner-eleven-reservations/numeric-audit.json
```

The reducer requires the exact frozen source, bounded private input sizes, full semantic-pass record, clear observer error/overflow flags, complete native capture bounds and native reconciliation. The original strict native result remains independently false under the recorded repaired proof. This reduction consumes those retained results; it does not rerun the full physical audit.

One positive and eight distinguishing negatives pass. Negatives reject a changed reservation delta, changed presentation count, false recovery activation, relabeled empty-wallet error, withdrawn runtime consent, mismatched second-request generation, duplicate last-poll destination evidence and a missing final funded poll. A fresh second reduction is byte-identical to the committed JSON. Input SHA256 values bind the original application, supervisor and edge files. No raw identifiers, HMAC values, socket endpoints, errors, signed operations, keys or absolute timestamps leave the reducer.

# Single-grant recovery six: completed repeat

**NO-GO.** Native run xDOoK8 on `f10d9fe18c3d5c5dc78fafb63ed58228668d85ea`
finished with evaluator exit 1: **5/6 primary good, 1/4 content good**, and one
incomplete publication vector. This is a separately named bounded development
control, not the full DEC-026 workload or a default app change.

The [first attempt](../dec026-single-grant-recovery-six-9d06d15/README.md) failed
in warmup before recovery and remains retained. `git diff 9d06d15 f10d9fe --stat`
shows only the earlier publication-vector evidence directory: the repeat did not
change runtime code. Repeating an earlier failure is not independent proof of
reliability; neither attempt is discarded or promoted.

## Primary and publication outcomes

[Sanitized result](result-summary.json) retains all six plans and primary results.
Four initial warmups and primary publication sequence 3 completed all 15 planned
exchanges. Primary publication sequence 0 was **refused**: its plan was armed,
claimed and closed, with requested 15, begun 5, completed 4, unknown 1 and unused
10. Thus publicationVectorPlansPass and sixGoodOffersPass remain false. Both
searches and both mailbox offers were good; the remaining publication was good.
An exact replay passed without wallet change or late promotion, and the invalid
admission probe was rejected. These are frozen evaluator observations, not a
new public verification of application signatures or acceptance of the unknown
exchange.

## Actual grant and recovery observations

| Attempt | Original grant HTTP | Recovery owner GET | Original exchange | Owner available/reserved before → after |
| --- | --- | --- | --- | --- |
| 1 | 409 / counterparty_offline | Exactly one; HTTP 200 | Good, 2,865.069 ms | 14/50 → 11/53 |
| 2 | 409 / empty_wallet | Not considered, zero attempts | Failed, 10,003.598 ms | 0/64 → 0/64 |
| 3 | No retained response | Not considered, zero attempts | Failed, 10,004.167 ms | 0/64 → 0/64 |
| 4 | No retained response | Not considered, zero attempts | Failed, 10,008.745 ms | 0/64 → 0/64 |

The first recovery receipt has considered=1, getAttempts=1, disposition=attempted,
httpStatus=200. Its original grant result remains **409**, not rewritten to 200.
The frozen content-exchange success path additionally checks the original
requester's expected text and that exact grant's durable used state within the
original deadline; HTTP 200 alone does not establish success. No producer tag excludes a concurrent
shared maintenance retry: the real GET 200 and same grant used in time are
observed, but exclusive GET causality is **unproven**. Public receipt
exports no grant/request/channel identity, text or retained signed bytes.

The control requires the actual offline response, matching retained grant and
current consent before the one ordinary GET. It creates no replacement grant or
funding. The existing 105-unit offered reservation does **not** establish a bound
on additional owner GET/background work, including any work continuing after an
HTTP deadline. All observed traffic, memory, failed work, waits and cleanup remain
charged. Owner available units fell from 11 after attempt 1 to zero before attempt
2; the receipt does not attribute that intervening consumption solely to recovery.
All three later failures remain failures. Missing grant HTTP means unavailable,
not an inferred refusal class or success.

[Cleanup analysis](timers-and-wallets.json) records requester ordinal 0 exhausted
at 0/256 and owner ordinal 1 at 0/64, including empty-allocation counts and actual
timer observations. Owner empty counts are mailbox-fetch 46 and mailbox-deposit
10; requester counts are fetch 6, search 30 and deposit 3. Other desktops' cleanup
wallets are absent, not assumed empty. Five paid publish frames occur after
ordinal 2's own last HTTP response; other ordinals have zero under that particular
boundary. This is not a global quiet window or proof of a timer's causal role.

## Physical, semantic and resource evidence

The normal [public physical receipt](physical/summary.json) built and
[verified](physical-verification.json) exact original-versus-projection
strict/native replay. Native reconciliation consumes **10,352/10,352 directions**
and charges **47,050,397 mapped workload IP bytes**, including failed/background
and recovery work. Local HTTP is 623,070 bytes in the workload accounting;
46,599,535 artificial proxy-back bytes are separately retained rather than added
twice. With only five good primary offers, this is not near the original
1 MiB/good gate, and it is not a full-shape forecast.

The original strict socket verdict remains
`DispositionMismatch: unexplained_post_close_payload`. Per-socket rows and errors
are preserved in `physical/strict-audit.json.gz`, with the separate native
bracket/FIN/ACK/reset proof in `physical/native-audit.json.gz`. No tolerance or
loss waiver is introduced. Relay and all four local semantic ledgers are valid;
disk reconciliation passes. All four desktop/eight relay roots stopped; ownership
bounds retain 13 registered/closed roots and two namespace kernel tasks before
and after. Header/native replay exports no application payload.

Independent procfs peak is **1,051,975,680 B**, 13 members, in **mixed** phase:
parent 142,823,424; desktops 328,794,112; relays 580,358,144; helper/unknown zero.
There are 2,296 samples, zero sampling errors and zero final live members.
[Existing memory-model output](conditional-memory.json) checks exact accounting
and preserves 444 mixed and 241 unknown phase samples. The largest conditional
same-sample 16-desktop + eight-relay + actual-parent projection is
**2,100,555,776 B**, in setup, only **46,927,872 B** below 2 GiB. This is not a
measured 24-role peak and does not add full-workload state, initialization overlap
or increased parent demand. No scale memory pass is inferred.

Load elapsed was 193,844.728 ms versus 192,158.801 ms for the earlier 65dbe0b
publication-vector run. These are one run each, include offered waits during the
load interval, and exclude later replay/content timing; they are not whole-run
elapsed or a causal performance comparison. The first interrupted recovery run
has no completed-load counterpart. No efficacy rate is estimated from these few
selected outcomes.

## Reproduction

Run offline after native measurement stops, with fresh output:

```sh
out=$(mktemp -d /tmp/dec026-recovery-repeat.XXXXXX)
python3 scripts/dec026-public-physical-receipt.py build /tmp/dec026-native-control.xDOoK8 "$out/physical"
python3 scripts/dec026-public-physical-receipt.py verify "$out/physical"
python3 scripts/dec026-bounded-capacity-trace.py /tmp/dec026-native-control.xDOoK8 > "$out/timers-and-wallets.json"
python3 scripts/dec026-six-memory-analysis.py /tmp/dec026-native-control.xDOoK8 > "$out/conditional-memory.json"
python3 docs/handover/2026-12-06/dec026-single-grant-recovery-six-f10d9fe/summarize.py /tmp/dec026-native-control.xDOoK8 /tmp/dec026-native-control.HG0sO7 > "$out/result-summary.json"
```

Without private inputs, the public verifier still replays the archived physical
proof. Source hashes are retained. The summary generator exports only whitelisted
outcomes, booleans, counts, timings, ordinal costs and hashes; raw errors, tokens,
keys, application snapshots and bodies remain private. Fresh-file summary
reproduction, fixed-field privacy checks and diff checks passed. No new evaluator,
VM workload, build or application tests were launched for this receipt.

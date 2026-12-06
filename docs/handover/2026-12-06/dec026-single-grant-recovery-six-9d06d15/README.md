# Single-grant recovery six: interrupted first control

**NO-GO; recovery was not exercised.** The retained native run H4RTSz on
`9d06d157a6cd3f0bce7ae64de9af008e3c9127a4` exited 1 during warmup with
`run_incomplete`. Its pre-abort/pre-cleanup checkpoint reports two primary
operations started, none completed/good, and zero content attempts. Zero in the
checkpoint's failed counter is not success: the run-level failure remains.
Exact replay and invalid-admission outcomes are unavailable, not passed.

[Whitelisted summary](result-summary.json) retains both observed warmups:

| Pair/role | HTTP | Exact commits | Ready | Planned/begun/completed/unknown |
| --- | ---: | ---: | --- | --- |
| 0 / need | 200 | 5 of 5 | true | 15 / 15 / 15 / 0 |
| 0 / offer | 200 | 5 of 5 | false | 15 / 15 / 13 / 2 |

Both plans were armed, claimed and closed, with zero unused exchanges. Exact
commit visibility and full plan completion are distinct evidence; the second
HTTP 200 does not repair its two unknown exchanges. The retained load substage
elapsed is 17,200.514 ms, not completed workload latency. Raw error/stack,
publication identities, signed bodies, snapshots and tokens stay private.

The single-grant comparator requires an actual original 409/counterparty_offline,
current matching retained grant and consent, then at most one ordinary owner GET
under the original deadline. This run reached none of that path. There is no
measured grant HTTP, recovery GET, recovery efficacy or owner pre/post balance.
The planned extra GET has no verified 105-unit upper bound; any work after its
HTTP deadline would remain charged. No favorable outcome is imputed here.

## Physical and semantic accounting

The normal [public physical exporter](physical/summary.json) built a header/native
projection and [verified](physical-verification.json) exact strict/native replay.
Native reconciliation closes **850/850 directions**, with **3,794,242 mapped
workload IP bytes**, including failed warmup and teardown. No per-good byte ratio
is defined with zero good operations. Proxy-back bytes remain separate in the
native audit; they are not double counted or silently removed from retained data.

The original strict verdict remains red:
`DispositionMismatch: unexplained_post_close_payload`. Original per-socket rows
are retained in `physical/strict-audit.json.gz`; the separate native
bracket/FIN/ACK/reset proof is in `physical/native-audit.json.gz`. Native closure
is not an application pass. Ownership bounds are complete and all four desktops
and eight relays stopped.

The retained partial semantic relay ledger is valid and completeObservers=true.
All four partial local ledgers are valid with byteCoverage=true; their numeric
physical/semantic/residual partitions are in result-summary.json. The current
public exporter reads completed local artifact ledgers but does not populate
its local[] from `partialSemantic.local`; its empty array must not be interpreted
as four independently verified public local replays. These are frozen reported
partial-ledger results, not re-verification of unexported application signatures.

[Capacity analysis](timers-and-wallets.json) preserves null cleanup wallet
observations. After each desktop's own final HTTP response, ordinal 0 has five
paid mailbox application frames, other ordinals zero. This is not a global quiet
boundary and does not prove which timer caused the work.

## Memory and limits

Independent procfs peak is **1,021,964,288 B** at setup with 13 members:
parent 123,691,008; desktops 351,752,192; relays 546,521,088; helper/unknown zero.
There are 76 samples, zero sampling errors and zero final live members. The
[existing model](conditional-memory.json) checks exact sample sums and yields a
**conditional setup-only** 16-desktop + eight-relay + actual-parent projection of
2,077,220,864 B, 70,262,784 below 2 GiB. It neither measures 24 roles nor covers
foreground/content, initialization overlap, extra state or full-load parent cost.
The observed phase samples are 75 setup and one unknown. No full-load memory
pass or comparison with a completed six is inferred.

## Reproduction

All commands are offline, after the native run stopped. Use fresh output:

```sh
out=$(mktemp -d /tmp/dec026-recovery-receipt.XXXXXX)
python3 scripts/dec026-public-physical-receipt.py build /tmp/dec026-native-control.H4RTSz "$out/physical"
python3 scripts/dec026-public-physical-receipt.py verify "$out/physical"
python3 scripts/dec026-bounded-capacity-trace.py /tmp/dec026-native-control.H4RTSz > "$out/timers-and-wallets.json"
python3 scripts/dec026-six-memory-analysis.py /tmp/dec026-native-control.H4RTSz > "$out/conditional-memory.json"
python3 docs/handover/2026-12-06/dec026-single-grant-recovery-six-9d06d15/summarize.py /tmp/dec026-native-control.H4RTSz > "$out/result-summary.json"
```

Public physical verification works without private inputs. Source hashes are
retained; no original artifact is rewritten. No new evaluator or live network
work was launched. The later repeat is a separate observation and cannot replace
this failed first attempt.

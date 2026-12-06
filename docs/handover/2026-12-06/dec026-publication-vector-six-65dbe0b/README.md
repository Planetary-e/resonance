# Publication-vector six: retained native receipt

**NO-GO.** The separately named bounded development control on
`65dbe0b9e72a6fbf6c89441a3e43251119acfda7` completed normally with evaluator exit 1.
All six primary offers were good, but **0/4 content exchanges** completed within
the original ten-second attempt budgets. This is one retained run, not the full
DEC-026 workload, a qualification result, or a release-default change.

## Application and publication evidence

[Fixed-field summary](result-summary.json) retains all six publication plans:
four initial warmups and two primary publications. Each plan reports 15 requested,
begun and completed exchanges, zero unknown/unused, and armed/claimed/closed/
complete true. All four warmups returned HTTP 200 with five selected and five
exact commits. Both publications, both searches and both mailbox offers passed.
One exact replay passed with unchanged wallet and no late promotion; the invalid
admission probe was rejected. These are frozen evaluator observations; this
public receipt does not export or independently reverify application signatures.

The explicitly enabled control includes publication vectors/contact reuse,
scoped content status, content handoff, JITless workers and the identity KDF lane.
Content poll hold is 8,000 ms and private operation budget 10,000 ms. It must not
be relabeled an unchanged default-launch result.

Content setup was ready. The table retains **actual grant HTTP evidence**, not a
successful response inferred from state or eventual background behavior. A missing
record means unavailable, not HTTP success or a second counterparty-offline result.
Owner counts are available/reserved, always from the original total of 64.

| Attempt | Active elapsed ms | Offered wait ms | Grant HTTP | Owner before → after |
| --- | ---: | ---: | --- | --- |
| 1 | 10,001.039 | 53,715.865 | 409 / counterparty_offline | 14/50 → 11/53 |
| 2 | 10,000.891 | 20.680 | Not retained | 11/53 → 3/61 |
| 3 | 10,002.789 | 41,366.942 | 409 / counterparty_offline | 2/62 → 0/64 |
| 4 | 10,002.029 | 1.914 | Not retained | 0/64 → 0/64 |

All four original outcomes remain failures. Available units also fell from 3 to 2
between attempts; no per-attempt attribution is invented for that intervening
work. At cleanup owner ordinal 1 retained zero available, 64 reserved and seven
empty mailbox-fetch allocation attempts. [Timer/wallet analysis](timers-and-wallets.json)
retains all four desktops, including absent cleanup-wallet observations. Paid
application frames after each desktop's own final local HTTP response were
`{content:2, mailbox:5, search:5}` for ordinal 0 and zero for ordinals 1–3. This
boundary is per desktop, not a global quiet interval or proof of a scheduler cause.

## Independent physical and memory checks

The normal [public physical receipt](physical/summary.json) was built from the
private retained inputs and successfully [verified](physical-verification.json).
Original-versus-public strict/native replay is identical. Native reconciliation
consumes **7,604/7,604 directions**, with **37,243,041 mapped workload IP bytes**.
Artificial proxy-back IP bytes (36,780,166) are separately retained, not added a
second time; local HTTP is 565,813 bytes within the reported workload accounting.
Headers/native disposition evidence contains no application payload. All four
desktops and eight relays stopped; ownership bounds are complete (13 registered
and closed roots, namespace kernel tasks 2 before and 2 after).

The original strict socket audit **still fails** with
`DispositionMismatch: unexplained_post_close_payload`. Its per-socket rows and
errors are preserved in `physical/strict-audit.json.gz`; the separate native
bracket/FIN/ACK/reset proof reconciles successfully in `physical/native-audit.json.gz`.
No strict failure was erased, tolerated, or reclassified as application DATA.
Frozen semantic relay and all four local ledgers are valid, with no reported
failure reasons. Disk reconciliation also passed. Physical closure does not cure
the content failures or establish full-workload acceptance.

Independent procfs high-water is **1,057,411,072 B**, 13 members, during foreground:
parent 147,050,496; four desktops 330,252,288; eight relays 580,108,288;
loader-helper/unknown/unallocated zero at that point. There are 1,561 samples,
zero sampling errors and zero final live members. The [existing memory model](conditional-memory.json)
checks every sample's accounting and retains mixed/unknown phases (206/242
samples). Its largest **conditional**, same-sample 16-desktop + eight-relay +
actual-parent replication is **2,048,167,936 B**, only 99,315,712 below 2 GiB.
This is not a measured 24-role peak: it does not add growth from the full workload,
extra initialization overlap, state or changed parent demand. No memory pass for
that larger configuration is inferred.

## Single-run comparison

The retained aa67805 load elapsed was 316,048.406 ms; this run is 192,158.801 ms:
123,889.605 ms (39.20%) lower. These are each evaluator `achieved.elapsedMs`,
including offered waits in the load interval, **not whole-process elapsed**.
This compares one run each with intervening code/control changes, not a repeated
benchmark or causal estimate of publication planning. aa67805 had 6/6 primary and
1/4 content versus this run's 6/6 and 0/4; its local semantic failure remains
historical. No increased content reliability is claimed. Source hashes and exact
comparison values are retained in the summary.

## Reproduction and privacy

From repository root, using fresh temporary outputs (never overwrite archived
receipts):

```sh
out=$(mktemp -d /tmp/dec026-vector-receipt.XXXXXX)
python3 scripts/dec026-public-physical-receipt.py build /tmp/dec026-native-control.HG0sO7 "$out/physical"
python3 scripts/dec026-public-physical-receipt.py verify "$out/physical"
python3 scripts/dec026-bounded-capacity-trace.py /tmp/dec026-native-control.HG0sO7 > "$out/timers-and-wallets.json"
python3 scripts/dec026-six-memory-analysis.py /tmp/dec026-native-control.HG0sO7 > "$out/conditional-memory.json"
python3 docs/handover/2026-12-06/dec026-publication-vector-six-65dbe0b/summarize.py /tmp/dec026-native-control.HG0sO7 /tmp/dec026-native-control.pKpooB > "$out/result-summary.json"
```

Without private inputs, the public physical verifier still replays the archived
header/native proof using its recorded hashes. The summary generator selects only
fixed counts, booleans, recognized outcomes, ordinal plan costs and source hashes;
it exports no publication/channel/request IDs, keys, signed bodies, URLs or content.
Normal exporter build+verify and existing trace/memory analyses were run offline;
no evaluator, VM, build, application test or live network workload was launched.

# Revised resource-budget preflight

The owner selected **1,572,864 bytes per good primary operation** and **128 owner authorizations per lifetime** before the measurements. The two requesters use the same inventory formula as the original comparator, which issues 256 each for this workload. This six-primary development control includes full startup, four content exchanges, an exact replay, invalid admission and teardown. Each run draws its own normal routes. The separate full-workload forecast uses 1,002 offers and at least 997 good operations.

## Budget-only baseline

Source `b5c24d0` reached normal completion with exit 1. Five of six primary operations passed. The first publication committed on five stores but completed only 13 of its 15 planned exchanges and remained uncertain after a discovery-capacity refusal. All four content exchanges delivered the expected original and durably acknowledged the grant within 2.482–5.605 seconds. All four grants returned HTTP 200 on their first attempt. The owner started the first with 78 available and ended the fourth with 60. The ordinary grant-recovery read was never needed. This is one independently drawn run. [Numeric result](baseline/result.json)

| Measured baseline cost | Bytes |
| --- | ---: |
| Private entry request, destination forwarding and application response DATA | 17,650,843 |
| Direct and indirect discovery DATA | 2,922,272 |
| Relay socket bytes outside attributed DATA | 8,117,219 |
| Desktop local HTTP | 433,003 |
| **Total at the evaluator network boundary** | **29,123,337** |

The five good operations give **5.555 MiB per good** against 1.5. Even deleting all 17,650,843 private DATA bytes on paper leaves 11,472,494 bytes from the other measured categories, or 2.188 MiB per good with those categories held fixed. This is a sensitivity for this sample. Actual frame size can also affect transport overhead. The independent IP audit mapped 32,260,020 workload bytes and reconciled all 6,458 packet directions. The original strict socket verifier still reported a failure. [Replayable physical evidence](baseline/physical/summary.json)

## Reproduction

The budget-only native command is:

```sh
bash scripts/run-dec026-native-preflight.sh --execute --bundled-native \
  --publication-contacts --content-handoff --scoped-content-status \
  --jitless-workers --identity-kdf-lane --publication-vector-six \
  --single-grant-recovery-six --revised-budget-six
```

With the retained private run, regenerate its public numeric summary using `python3 scripts/dec026-revised-budget-receipt.py PRIVATE_RUN`. For the archived public packet receipt, run `python3 scripts/dec026-public-physical-receipt.py verify docs/handover/2026-12-06/dec026-revised-budget/baseline/physical`.

## Guarded comparator design

Before running the guarded control, the baseline showed concurrent background mailbox work from both members of the publishing pair during primary publication 0. The guarded control budgets one five-relay maintenance scan beside each startup publication and two beside a primary publication. For each scan it holds 15 discovery units on each possible entry and two per destination alongside the original frozen publication choices. Outstanding reservations survive window resets. The relay continues to enforce its 60-unit limit and other background work continues normally. An impossible draw fails with its required source counts and is retained. The allowance prices these observed overlaps. Other scans and future arrivals can still consume capacity.

The owner also protects one independently payable response slot before polling. The guarded control records actual wallet hold acquisitions and conversions to paid reservations. A reservation is distinct from delivery or durable acknowledgement. Both controls use the same 128-owner inventory, 1.5 MiB cutoff, 10-second active deadline and original success rules.

## Guarded comparator result

Source `e5ef01d` finished with six of six primary operations good. All four warmup publications and both primary publications completed all 15 planned exchanges. All four content attempts ran. Three delivered the original and durably acknowledged the grant within the original ten seconds. On the third attempt, the owner started with 75 available, funded the response, received HTTP 409 `counterparty_offline`, and made one eligible recovery read that returned HTTP 200. The exchange missed its deadline. The owner ended that attempt with 72 available. By the end of the run the active owner had funded four response holds, refused zero allocations for this protection and still had 62 available authorizations. [Numeric result and per-source allowances](guarded/result.json) · [Owner-budget activation and tests](../../../evals/dec026-owner-reply-budget/README.md)

| Measured outcome | Budget only | Guarded |
| --- | ---: | ---: |
| Good primary operations | 5 / 6 | 6 / 6 |
| Content exchanges completed within deadline | 4 / 4 | 3 / 4 |
| Complete publication plans | 5 / 6 | 6 / 6 |
| Evaluator network bytes | 29,123,337 | 29,700,897 |
| MiB per good primary operation | 5.555 | 4.721 |
| Owner authorizations available after fourth content attempt | 60 | 62 |

In the third content exchange the immediate grant retry arrived **442 ms before** the requester’s poll reached the destination relay. The next grant retry reached the relay after the original deadline. The wallet had capacity throughout. A local recovery read returning HTTP 200 therefore cannot establish that the receiver is ready at the destination. [Exact relative timings and limits of the late acknowledgement evidence](../../../evals/dec026-guarded-third-timing/README.md)

The guarded run transferred **577,560 more bytes** at the evaluator boundary. Its lower per-good ratio reflects the extra successful primary operation. The two runs had independently drawn routes, so this comparison does not isolate a causal effect size. The guarded native audit reconciled all 6,694 directions and 32,872,506 workload IP bytes. The exact replay, rejection of invalid admission and all semantic ledgers passed. The original strict socket verifier remained red. Public verification replays both native and original strict verdicts. For this run add `--guarded-budget-six` to the baseline command and point the public verifier at `guarded/physical`. [Packet accounting](guarded/physical/summary.json)

## Compact encoding

The independent codec control sent the original and compact forms through actual two-hop WSS connections. It restored the original signed/encrypted serialization on both hops. Each four-frame eligible exchange saved **10,888 DATA bytes**. The production-format native runs measured the full traffic above. Applying the measured per-frame saving to individually eligible complete frames, keeping all other captured costs, gives **4.894 MiB/good** for the baseline and **4.164 MiB/good** for the guarded comparison. These are projections. The application did not transmit the compact carrier in either run. The forecast for 997 good operations still exceeds the revised budget once the existing route-discovery traffic and fresh transport costs are charged. [Codec measurements, scope and forecast](../dec026-fixed-prefix-measured/README.md)

Using the measured compact frames and fresh connections, the 997-good budget leaves room for at most **3,072** cold relay-discovery exchanges at the lowest observed cost if all other omitted costs were zero. The current burst placement still calls for at least **23,154** of those exchanges. The resulting forecast is **1.969 MiB/good** for burst and **2.059 MiB/good** for the separate 22-pair nominal placement scenario. The figures project measured templates onto the specified workload. They are not measurements of a 1,002-operation run. The next design needs to eliminate repeated relay discovery or reduce its per-exchange cost while preserving fresh authorization, independent routes and privacy. Further raising the owner inventory would leave the network deficit intact. [Three-run cost reduction and source-bound scenarios](../dec026-fixed-prefix-measured/forecast-strict-three.json)

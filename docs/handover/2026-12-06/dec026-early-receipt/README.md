# Opening the paid sender receipt read after deposit

**December 7 follow-up.** The [signed recovery and byte decision](../../2026-12-07/dec026-gap-preflight/README.md) measures cold paid reads, single-origin recovery, honest cache failover and forwarding under contention.

**The early read brought all four compact deliveries under six seconds.** In the matched comparison the median fell from 6.530 s to 5.6135 s. The 916.5 ms gain fell 83.5 ms short of the one-second improvement specified before the runs. All eight offers completed within the original ten seconds. DEC-026 remains NO-GO for the private-session prototype. [Frozen rule and results](../dec026-paid-rsc1/early/README.md)

| Ordinary two-hop path | Active completion, in run order | Median | Within 6 s | Within 10 s |
| --- | --- | ---: | ---: | ---: |
| Sender waits for its receipt wake | 6.648, 6.526, 6.534, 6.451 s | 6.530 s | 0/4 | 4/4 |
| Sender opens its paid read after its first verified deposit | 5.774, 5.677, 5.550, 5.440 s | 5.6135 s | 4/4 | 4/4 |

## Where the time went

Under the original ordering the sender still needed a median 1.2065 s after the fifth recipient ACK reply. With the new ordering that residual fell to 8.5 ms. The median time to the fifth reply itself was 5.3305 s in the late arm and 5.607 s in the early arm. That shift explains why removing a roughly 1.2 s tail yielded a smaller end-to-end gain in these runs. Four samples per strategy cannot establish a population p95 or show that opening the read caused the recipient replies to slow. The experiment retained all four scheduled runs. [Per-offer timing and paid service](../dec026-paid-rsc1/early/summary.json) · [Stage calculation](workload.json)

Both strategies made 16 original protected calls per delivery. Every pair had five signed deposits, five recipient reads, five original relay ACK writes, one paid sender receipt read, and the exact durable proof after the inbox and outbox were reopened. All 512 selected compact DATA messages restored their original bytes. The two early arms held a maximum of two waits concurrently and drained their permits. A separate raw-carrier control reached the same durable result with one and two pairs. Its pre-offer adapter startup failure is retained with the correction. [Raw controls](../dec026-deferred-ack/README.md)

## When the paid connection or a relay disappears

Three single-offer controls used ordinary timing and the original raw carrier. Each interruption occurred after the selected destination had authorized the exact read. A second read required a verified wake from a different front, a fresh paid authorization and time left on the original clock.

| Interruption | What the sender could prove after reopening | Five-front outcome |
| --- | --- | --- |
| First paid connection closed | Front 0 returned the exact ACK after the connection to front 1 failed. Two sender reads were charged. | Complete in 6.413 s. [Receipt](alternate.json) |
| First paid connection closed and alternate wakes withheld from selection | The outbox reopened queued with five deposit receipts and no ACK. Only the original sender read was charged. | All five relay ACKs existed, but sender confirmation expired at the original deadline. [Receipt](no-alternate.json) |
| Selected relay stopped after payment | Front 0 supplied the exact ACK. The outbox reopened acknowledged, with proof obtained 6.435 s after admission. | Four of five recipient ACKs reached durable relay storage. The offer failed the five-front gate. [Receipt](offline-front.json) |

In the last control the driver marked the offer failed before the in-flight recovery finished. The sender proof time comes from its durable-write timestamp. A failed offer's early return must not be used to price the end of recovery or release capacity while recovery work continues. The three observations test failure semantics. The interrupted raw-carrier chain used 1,910,701 offered RPC bytes, versus 1,848,393 in the healthy single-pair raw control. Both had one strict-close failure. The 62,308-byte difference is specific to the raw carrier.

The same loss was then exercised on the compact carrier. One fresh interrupted delivery used **1,731,047 offered RPC bytes** and completed in **6.674 s**. Its fresh healthy comparator used **1,674,182 bytes** and completed in **5.209 s**. The interrupted run made 17 calls with two separately paid sender reads. Sixteen calls succeeded and all five relay ACKs and the sender proof survived reopen. The extra RPC traffic was **56,865 bytes**. The feed also ran for one extra tick. Each run had one strict-close failure. [Compact loss comparator](../dec026-paid-rsc1/loss/README.md)

## What fits the budget

For the existing 997-good workload, pricing its 334 mailbox deliveries at the more expensive of the two measured healthy compact arm means leaves **27.10 MB** at the favorable service-time floor, about **1.4741 MiB/good**. A second complete reference-price read on every mailbox, its extra feed time and its token body leave **3.55 MB**, about **1.4966 MiB/good**. Substituting the measured 56,865-byte extra read for the reference price leaves only **547,994 bytes across all 997 good operations**, about **1.4995 MiB/good**. Feed dwell is already charged in this calculation. A single observed difference cannot certify that margin. The previously modeled out-of-retention recovery for eight mature pairs exceeds the allowance by **22.50 MB**, about **1.5215 MiB/good**. These projections use 1.5 MiB/good, 128 owner authorizations and the original requester inventory. The modeled peak owner uses 100 of 128 authorizations. The peak requester uses 676 of 1,024 when healthy or 692 with one extra read on every mailbox. The projections exclude unmeasured overhead. [Inputs, arithmetic and inventory](workload.json)

The recovery design has a concrete target. At 720 catch-up calls, their mean RPC price would have to fall from 47,878 to at most 16,630 bytes. At the existing per-call price the budget can fund at most 378 such calls, including the recomputed feed time and the full original token-body floor. Any design that removes the other 342 calls has to demonstrate how it discovers every missing delivery across the gap. Authenticated replay of a longer common feed interval could cover shorter gaps. Sending the current 1,040-byte batch to sixteen returning clients costs at least 16,640 payload bytes per missed second. Even before overhead, the healthy margin funds at most 1,628 seconds of such replay. Six hours would require 359,424,000 payload bytes. Longer gaps require a cheaper way to prove coverage and direct any funded recovery reads. [Recovery sensitivity](workload.json) · [Measured two-minute replay](../dec026-public-replay/README.md)

## What still determines the decision

- **Connection timing is visible.** Across both runs of each strategy, 10 of 192 early client-to-entry connections and 6 of 128 early entry-to-destination connections lasted longer than the longest corresponding late connection. The maxima rose from 1.562 to 2.869 s and from 0.427 to 1.874 s. Those are observable differences in this sample. They do not quantify what an observer can infer about an individual request. Seven transient RPC streams also failed the strict natural-close check. The observed encrypted payload is consequently insufficient for a physical transport bound. [Connection measurements](workload.json) · [Per-run transport counts](../dec026-paid-rsc1/early/summary.json)
- **The wait occupies an entry forwarding slot.** Eight pending reads plus eight other active forwards filled the stock sixteen slots. An ACK that could have released a wait expired in the three-second entry queue. Eight waits alone left room for an ACK. This controlled case makes queue progress an explicit design condition. [Independent lifecycle and contention tests](../dec026-early-receipt-review/README.md)
- **Remote permission has two parts.** Timed runs selected the exact signed read through an in-process opt-in. A separate offline control bound the sender's signed intent to its exact query, destination and expiry. It added 979 application bytes and stayed within the existing request padding on both encrypted hops. The original paid read survived decoding and replay checks. A relay still needs a bounded policy for granting the hold, plus a way to advertise support and preserve the original deadline. [Wire-format control and its limits](../dec026-receipt-wait-format/README.md)

Keep the early read as a candidate. The next design question is whether a relay can accept a hold while guaranteeing that the ordinary recipient ACK which releases it can run, without exposing message type at the entry. Evaluate that capacity and visible-duration tradeoff before using the wait in a private-session prototype. For further latency work the measured critical path is now the last of the five recipient ACK replies. Repeating the same timing sample cannot settle either question.

## Question and decision rule

On the previous compact two-pair path, all five relay ACK replies arrived within 5.712 seconds. The sender's durable receipt and the completion of the operation took 7.337 and 7.462 seconds. Test whether a sender that has verified its first signed deposit receipt can spend one exact authorized read at that front and await the original signed ACK there. Keep all five writes, recipient fetches and recipient ACKs. Keep relay-triggered notifications, ordinary relay mixing, SDK timing, original deadlines and source limits. [Baseline and original receipts](../dec026-paid-rsc1/ordinary/README.md)

Before the new timing runs, the target for a useful improvement is at least one second off median active completion time in the bounded compact comparison. Count confirmations within six seconds and within ten seconds separately. Use two pairs per arm and both run orders. Include every offered pair and failed attempt. Measure admission wait, elapsed service, all paid operations, held resources, presented wire bytes and strict close failures. A controlled delivery needs exact signed evidence after reopening both sides. A lost read can consume a second authorization on a different front. Report that cost separately. An expiry, loss or cancellation cannot count as confirmation.

This experiment uses isolated evaluation code. Product changes and private-session qualification remain subject to DEC-026. [Decision and budgets](../../../../delivery/decisions/DEC-026.md)

## Why the sender joins the outstanding deposit replies

The existing encrypted outbox has two independent writes. The sender records each relay's signed deposit receipt and later records the recipient's signed ACK. If the ACK is recorded first, a late deposit receipt can change the outbox state back to `queued`. Reopening retained the exact ACK bytes and all five receipts but still reported `queued`. Recording the five deposit receipts first and the same ACK last reopened as `acknowledged`. The control used the same encrypted starting state, recipient proof and five signed relay receipts for both orders. A third arm retained only one deposit receipt and the valid recipient proof. It correctly reopened as acknowledged. The five-front benchmark grades replica coverage separately. [Reproduction and results](outbox-order.json)

A sender can open the paid read as soon as the first verified deposit reply arrives. The bounded experiment joins the already-running deposit writes before committing sender success. This keeps the read and recipient delivery concurrent. Crash recovery before local success still depends on the durable remote proof and a funded retry. An integration that accepts late duplicate receipt writes after local success needs the outbox itself to preserve that state.


## Reproduction

The compact comparison has its own pinned driver, exact run order and reducer. Follow its reproduction instructions to repeat it in a fresh directory. From the checkout root the following commands reproduce the joined accounting and exercise each loss scenario independently. The stored receipts preserve the original runs.

```sh
python3 -B scripts/dec026-early-receipt-budget.py
node --import tsx scripts/dec026-early-receipt-outbox.ts
node --import tsx scripts/dec026-early-receipt-loss.ts alternate
node --import tsx scripts/dec026-early-receipt-loss.ts no-alternate
node --import tsx scripts/dec026-early-receipt-loss.ts offline-front
```

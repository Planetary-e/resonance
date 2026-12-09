# Can the five-front mailbox finish in ten seconds?

A larger requester wallet would pay for the reads. The relay gates must also admit those reads before the original deadline. A healthy mailbox with 17 resident requester publications needs **101 cold RPCs** with a cached target and **106** with a target lookup. The most favorable start anywhere inside the observed six-offer traces had entry capacity for **84 RPCs in the baseline and 81 in the guarded run**. Those historical workloads used smaller mailboxes. This is a counterfactual capacity check over their recorded traffic. DEC-026 remains **NO-GO**. [Funding and byte budget](../dec026-roster-service-time/README.md) · [Native counter replay](native-window-phases.json)

## Where the capacity goes

The modeled mailbox offer spends five RPCs depositing, five on the owner's inbox, one on the recipient ACK, five on sender ACK retrieval and five per resident requester publication. Additional target discovery costs five on a cache miss. The evaluator starts the ten-second deadline before wallet refill and finishes after the requester's status returns. The model credits free refill time, latency and all other work. It assumes complete healthy coverage, no previously started work, fresh routes on every RPC, and one shared backend source at each of three entries. A successful current evaluator status can coexist with incomplete inbox reads. [Evaluator](../../../../packages/eval/src/client-held-integrated-resources.ts) · [Genuine wallet control](../dec026-paid-inbox-coverage/README.md)

Each RPC uses three discovery units at its chosen entry. Each entry admits 60 per window and needs 60,001 ms between consecutive window starts. One foreground deadline can span at most two windows per entry. Even with perfect allocation and unused counters, three entries can therefore serve at most 60, 80, 100 or 120 cold RPCs when zero, one, two or three distinct entries reset before that deadline. The actual source limiter reproduced both boundaries. Aligned resets allowed 120 discovery units at each of the three entries. Staggering their initial windows by 20 seconds allowed 120, 60 and 60 units in the same interval. [Limiter control](limiter.json) · [Actual limiter](../../../../packages/relay/src/rate-limiter.ts)

| Placement | Target searches | Offers requiring at least one entry reset | At least two | All three |
| --- | --- | ---: | ---: | ---: |
| Burst | None | 160 | 76 | 12 |
| Burst | All 334 | 184 | 92 | 28 |
| Nominal, equal speed | None | 180 | 100 | 20 |
| Nominal, equal speed | All 334 | 202 | 120 | 40 |

These counts are out of 334 mailbox offers in each placement. They apply even if an ideal dispatcher could choose any distribution among entries: all guards still charge the required units. Recovery can move a request to another eligible entry, but cannot supply another window. Actual nominal worker placement depends on completion times. [Workload and modeled distributions](result.json)

## How much usable capacity did the native runs have?

The replay pins the two native artifacts to their previously published SHA-256 digests. It reads recorded source-window expiry, accepted discovery units, and any action that starts a window. Only relative window starts and aggregate counts leave the capture. The six subsequent three-entry turnovers within each run were closely aligned: their spreads were 3–1,019 ms in the baseline and 5–1,329 ms in the guarded run. Overlap was available. Prior traffic had already consumed part of the window.

For each eligible integer start time, the replay takes the observed counters immediately after events at that time and gives the proposed operation all available future capacity. If an existing window expires strictly before the deadline, it also grants the next entire allowance. A source with no active window can start one immediately. The calculation charges three units per cold RPC at the same entry, discards remainders independently by entry, assumes zero transmission time and ignores destination contention. An interval sweep checks the entire observed time range common to all three entries, excluding the final ten seconds. An exhaustive synthetic millisecond replay checks its boundaries. [Extractor](../../../../scripts/dec026-native-window-phases.py) · [Tests](../../../../scripts/test_dec026_mailbox_deadline.py)

| Frozen native counter history | Start milliseconds checked | Milliseconds supporting at least 81 cold RPCs | Highest possible RPC count |
| --- | ---: | ---: | ---: |
| Budget-only | 360,294 | 9,865 | 84 |
| Guarded | 354,480 | 9,801 | 81 |

An independent replay enumerated every eligible integer millisecond directly and matched both full histograms. Treating every debit in the start millisecond as still available also gave maxima of 84 and 81. Capture timestamps and window expiry sequences were monotonic on all six observed entry streams.

The first cache-hit case that exceeds both observed maxima is **14 resident publications**, or 86 RPCs. These maxima describe the recorded prefixes. Changing earlier pacing or permitting another source would change the inputs. No large mailbox was run and these counts do not estimate the deadline failure rate.

## What a pacing change can recover

The current mailbox admission path reserves a flat 35 discovery units per source with three entries, regardless of the growing resident count. A limiter-only constructive control used the same fixed 106-request route sequence each time. With 10 units already used per entry, starting five seconds before aligned resets admitted all 106. Starting immediately after reset admitted 60. With 30 units already used per entry, the pre-reset start admitted 90. The test gives the dispatcher ideal atomic three-unit reservations and zero transport time. The balanced path is a specified test input, not a routing policy. [Scheduler](../../../../packages/eval/src/client-held-integrated-scheduler.ts) · [Control source](../../../../scripts/dec026-mailbox-window-control.ts)

A candidate pacer must account for current residency, each independently selected entry, current counter occupancy and time until reset before it admits a mailbox offer. To make a large offer feasible it may need to defer earlier foreground traffic to leave capacity before reset. Background and in-flight work continue to consume their normal budgets. Queue time, route distribution, original deadlines and subsequent work still need to be measured.

Finite capacity also matters when all three resets align and every window starts empty. For the existing independent uniform first choices, the exact multinomial calculation gives an expected **5.281** burst mailbox offers whose chosen routes cannot fit even in two windows per entry with no extra target searches, and **11.302** with all target searches. The probabilities of more than five such first-choice overflows under those fixed scenarios are 43.67% and 98.48%. The existing client may try another entry if discovery fails before application presentation. A later DATA refusal occurs at a different stage. These figures measure first-choice routing pressure; final outcomes depend on recovery, latency and background traffic. [Calculation](../../../../scripts/dec026-mailbox-deadline.py) · [Private client](../../../../packages/node/src/private-relay-client.ts)

A separate cache audit checked fourteen original signed indexes in three native captures. All three observed warmup pairs had matching fingerprints, so an unexpired retained exact target can serve the repeated query. The captures had zero repeated mailbox operations on the same pair; target hit frequency is unmeasured. On eight repeated identical queries a conservative query cache and the existing cache each needed one search. A broader threshold-match cache returned a stale candidate after a real signed withdrawal. Neither design justifies an additional search saving. [Signed targets and withdrawal test](../../../evals/dec026-query-target-memo/README.md)

## Reproduction

Run from the repository root with its locked dependencies:

```sh
node --import tsx scripts/dec026-mailbox-window-control.ts | cmp - docs/handover/2026-12-06/dec026-mailbox-deadline/limiter.json
python3 -B scripts/dec026-mailbox-deadline.py | cmp - docs/handover/2026-12-06/dec026-mailbox-deadline/result.json
python3 -B -m unittest discover -s scripts -p 'test_dec026*.py'
```

With the original two protected capture directories, pass them in baseline, guarded order to `scripts/dec026-native-window-phases.py` and compare the output to `native-window-phases.json`.

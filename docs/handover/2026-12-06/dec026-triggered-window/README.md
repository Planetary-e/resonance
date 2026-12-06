# Triggered delivery: ten-second source-window cuts

Focused offline extension of the notification reducer. No all-publication inbox scan is charged. The numeric results condition on retaining the existing fresh private-route mechanism: **three entry discovery debits and two destination discovery debits per cold RPC**, with three entries, five destinations and a shared caller/IP bucket at each fixture relay. Held notification responses themselves do not start a fresh discovery operation. New subscription frame gate semantics still need implementation evidence.

## Exact critical work, without resetting budgets between stages

| Work within one active operation | Cold RPCs | Aggregate entry debits | Worst one-entry debits |
|---|---:|---:|---:|
| Singleton recipient fetch + ACK, five sender follow-ups | 7 | 21 | 21 |
| Pending singleton after five mailbox registrations, same follow-ups | 12 | 36 | 36 |
| Five recipient fetches + five ACKs | 10 | 30 | 30 |
| Those recipient actions + five sender follow-ups | 15 | 45 | 45 |
| Publication's existing lookup/write/readback + five incoming registrations | 20 | 60 | 60 |
| Deposit + recipient fetch/ACK + sender follow-up, five each | 20 | 60 | 60 |
| Previous row + five target lookups | 25 | 75 | 75 |
| Previous row + five exact outgoing-request receipt registrations | 30 | 90 | 90 |
| Previous row + five cap renewals + five paid catchups | 40 | 120 | 120 |

An exact outgoing request does not yet exist at publication time. Its receipt registration is retained unless a separately reviewed standing publication scope explicitly authorizes future receipt delivery. Moving incoming registration into publication does not silently authorize that broader receipt scope.

Every row through 20 calls fits an empty entry window for every possible entry draw, ignoring other traffic. Rows 25/30/40 do not. Exact IID frozen-route demand gives refusal probabilities **0.00007862% / 0.0132991% / 2.86552%** in otherwise empty windows. These are probabilities of demand exceeding a limiter, not measured operation failure rates or permission to reroll. Partly used windows can be much worse. Even a low-probability concentration prevents an unconditional guarantee.

For balanced five-front stages, the 30-call chain charges 12 destination discovery units per front; the 40-call chain charges 16. Singleton follow-up has 6 at its delivering front and 2 at each other front. Source `handleClientHeld` separately gates publication writes at 10/window, publication search and sender ACK fetch at 30/window. Exact lookup, recipient fetch and recipient ACK have no additional search check in that handler. Paid capability verification and all transport gates remain required; no invented extra application check is charged.

## Feasible gate witness versus a latency claim

The reducer uses the source's strict reset condition `now - start > 60000`. A fully consumed bucket still refuses at 60000 and renews at 60001. It carries usage across all stages.

Thirty frozen cyclic entry choices fit in one empty set of windows. Thirty choices concentrated at the same entry fail without a reset. The **same** concentrated vector can fit by dispatching 20 calls before a known reset and 10 after it: the symbolic witness spans 2,901 ms. This neither rerolls nor grants a new deadline. It only demonstrates gate feasibility; it does not measure TLS, cryptography, dependency-wave latency or authorization expiry. A real implementation must reserve and validate the full exact route/stage plan against fresh current source windows, including all actors and pending work, and prove that the original ten seconds suffice. Waiting for admission before active work remains whole-run elapsed cost.

A completion does not restore already spent window units. Serializing recipient work after a foreground publication therefore does not magically make it fit. To guarantee any possible concentration of one unscheduled 15-call recipient/sender chain, reserve 45 at **each** entry. That leaves only 45 aggregate units, less than the 60 required by a 20-call publication plus registration. This is a concrete cut against guaranteeing both with unknown routes in the same windows. Known supported route vectors or another window can change the situation; unbounded unsolicited work cannot be priced as one guaranteed round.

## Burst and recovery cuts

A ten-second interval can intersect at most two windows at each caller/relay. Even granting favorable phases, zero prior usage and zero other work, three entries supply at most 360 discovery units (120 cold RPCs).

With publication 20, search 5 and mailbox 30, the three eight-offer mix placements require **135,145 or 160 cold RPCs**: **405,435 or 480 entry debits**, each above 360. Thus those eight operations cannot all share the same ten-second active interval under the unchanged cold gate. With optimistic publication contact reuse, the entry totals fall to 345,395 and 420: two placements still fail that cut. The source evaluator can stagger admission before individual active intervals, so this is not proof the entire offered batch must fail; the resulting extra service time remains charged. It rules out claiming all eight are simultaneously feasible merely because per-operation averages look small.

A mature requester reconnect has 85 publication/front registrations; its owner adds 5. Their 90 cold RPCs exceed one empty aggregate window but can fit the aggregate across a favorable reset (actual route/phase constraints still matter). Eight mature pairs have 720 registrations, requiring 2,160 entry units: impossible in any common ten-second interval even across resets. The deliberately favorable service floor is 600,010 ms. Initial eight-pair publication plus registration is 320 RPCs before other bootstrap/discovery work. Catch-up therefore needs a visible staged recovery schedule; it cannot borrow a new active deadline or claim immediate complete coverage.

Token refill is authenticated local HTTP/issuer work in the existing fixture. It remains physical and elapsed cost, but is not assigned fictitious E3+D2 private-route units. Real policy queries, failed registration attempts, reconnect retries, other foreground jobs and background work must be added from their actual paths. No proof here permits suppressing them or subtracting their time from an unrelated foreground operation.

## Reproduction

```sh
python3 -B -m unittest discover -s scripts -p test_dec026_triggered_window.py
candidate=$(mktemp /tmp/dec026-triggered-window.XXXXXX)
python3 -B scripts/dec026-triggered-window.py > "$candidate"
cmp "$candidate" docs/handover/2026-12-06/dec026-triggered-window/result.json
```

Five focused controls distinguish exact reset,20/21-call limit, shared stage usage, route probability and a fixed-route boundary witness. No product, network or evaluator execution occurred. Source hashes and all conditional cuts are in `result.json`.

A fixed-route eight-offer witness preserves the evaluator's distinction between queued time and the active operation deadline. With one used unit at each source, four offers start immediately, three at 60,001 ms and the last at 120,002 ms. Entry peaks are 58, 57 and 60, and each destination peaks at 22. Under the assumed nine-second active service time, the last offer finishes at 129.002 seconds. The eight offers accrue 300.005 seconds of combined waiting and the wave delivers 0.0620 offers per elapsed second. This proves that queuing can resolve this particular rate-window conflict. Qualifying actual active latency still requires a measured chain including concurrent work. The seeded routes, per-stage debit timing and start times are reproduced by `staggered_wave()` in the reducer.

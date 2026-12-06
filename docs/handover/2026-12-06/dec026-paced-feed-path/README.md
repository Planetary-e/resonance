# Paced signed packed feed through five real fronts

Bounded fixture-only control from `46dc0c4`, plus the unchanged transparent RPC helper from `f23629f`. Source is `cac132a`. No product, quota, gate, workload or evaluator changes. Initial publications and wake grants are installed locally; this is a routed delivery-path control, not a fully paid publication/registration lifecycle or qualification.

## Reproduction

Run controls serially without competing host performance work; outputs are new candidates, never overwrite retained receipts:

```sh
node --import tsx --test scripts/dec026-feed-admission-wait.test.ts
python3 -m unittest scripts/test_dec026_paced_feed_reduce.py
node --import tsx scripts/dec026-paced-feed-path.ts 1 > /tmp/dec026-paced-one-candidate.json
node --import tsx scripts/dec026-paced-feed-path.ts 2 > /tmp/dec026-paced-two-candidate.json
node --import tsx scripts/dec026-paced-feed-path.ts 8 > /tmp/dec026-paced-eight-candidate.json
```

The five wait controls distinguish finite expiry, real active completion, cancellation of unused timers, active failure and impossible no-expiry/no-active state. Five receipt controls reject missing RPCs, missing exact durable receipt and unexpected gate charges, while preserving strict socket failures.

## Corrected eight-offer result

`eight.json` is the final repeat on unchanged `cac132a` source, SHA-256 `05a69d7bf52fa53fe9adc04cb25ebdcd8a222876740992444f0e29def4a5bb2b`. It exited normally with empty stderr. The deterministic `summary.json` validates all three positive captures:

```sh
python3 scripts/dec026-paced-feed-reduce.py docs/handover/2026-12-06/dec026-paced-feed-path/one.json docs/handover/2026-12-06/dec026-paced-feed-path/two.json docs/handover/2026-12-06/dec026-paced-feed-path/eight.json > /tmp/dec026-paced-summary-candidate.json
cmp /tmp/dec026-paced-summary-candidate.json docs/handover/2026-12-06/dec026-paced-feed-path/summary.json
```

All eight offers completed **128 real RPCs**: 40 deposits, 40 recipient fetches, 40 recipient ACKs and eight sender receipt fetches. All eight encrypted stores reopen with one inbox row, no pending ACK and the exact sender ACK. Configured verifiers accepted 40 deposits and 48 independently bound paid reads; ACKs themselves do not add admission spend. Actual discovery units were entries **169/145/73**, destinations **65/49/49/49/49**, including one calibration charge at each relay. There were **zero rate refusals**.

| Pair | Queued before admission (ms) | Active (ms) | Offered to completion (ms) |
|---|---:|---:|---:|
| 0 | 0 | 3,272 | 3,272 |
| 1 | 93 | 3,082 | 3,175 |
| 2 | 3,175 | 2,281 | 5,456 |
| 3 | 3,272 | 2,864 | 6,136 |
| 4 | 63,051 | 3,317 | 66,368 |
| 5 | 63,414 | 2,965 | 66,379 |
| 6 | 123,228 | 3,338 | 126,566 |
| 7 | 123,632 | 2,921 | 126,553 |

Offered-through-feed-close elapsed is **127.120 seconds**, with **185.807 seconds** from initial fixture assembly. Do not report the active 2.281–3.338 seconds as the elapsed eight-offer throughput denominator. The 126 signed feed ticks continue during admission waiting and leave zero queued tickets at closure.

RPC proxies retained **14,787,291 B offered-phase + 56,017 B setup**, over 648 connections. The 31 naturally closed feed connections retained **2,747,215 B**, including their cold setup and all queued idle ticks. Their combined observed sum is **17,590,523 B**. All RPC proxy endpoints closed, but **three strict RPC natural-close failures remain**; no complete physical upper-bound, packet audit or qualification is claimed. Ordinary SDK wire representation is unchanged: this is not the static/compact-codec price arm. Publication writes, paid grant authority installation and real HTTP issuer framing remain outside this path's observed network sum.

This is a constructive finite admission example: a fixed-route eight-offer wave can settle through all five real fronts under unchanged source gates when admission is staggered and waiting is charged. It does not rescue simultaneous active admission, establish full-profile throughput, or close the byte/privacy/funding/memory acceptance gates.

## What the fixture actually does

Five real destination relay servers and three real entry relay servers retain independent identities, stores and rate limiters. Trusted WSS uses the existing IPv6-aware TLS identity check. Every deposit, recipient fetch, recipient ACK and sender ACK fetch uses `createRelayClient` through a fixed two-hop route: destination ordinal modulo three selects its entry. Routes are fixed before offering and never rerolled. All relays run in one host process (three IPv4 entry listeners and five IPv6 destination listeners), not independent production hosts/operators. As in the preceding controls, relay private entry/reply mixing is disabled and the client uses a 10 ms batch window with zero jitter; these observed latencies do not establish normal privacy-mixing performance.

Each operation sends five independently authorized deposits. Actual destination durable-commit handlers enqueue five wake tickets. Recipients perform five paid, signed targeted fetches, persist the exact delivery, and send five original ACKs through the private transport. Each durable destination ACK queues its sender wake. The first matching sender wake obtains one independently paid exact signed ACK receipt. All five recipient ACK responses are still required before operation completion. The identical local ACK is retired once; later successful independent front ACKs must find that exact ACK in delivered inbox history.

The unchanged signed feed helper carries all five origin records through all three entries to sixteen logical clients, over 31 additional WSS connections/proxies. Two 64-byte cells hold four independent 32-byte tickets per destination/tick; each destination origin record also retains its 80-byte counter/header/signature. Inactive clients still receive the same feed. Tickets are wake indications only; actual scoped reads retain their ordinary authorization. This path does not price real grant issuance or prove long-duration grant/replay authority.

Every source limiter is identified using one real public peer-request calibration at that endpoint. Its charge is retained. The wrapper calls the original `RateLimiter.checkMany` unchanged and records its actual decision, units and expiry. Before an operation starts its original ten-second clock, the fixture reserves its entire anticipated discovery work: entry `[21,21,12]` and each destination `8`. This includes the worst possible first sender-receipt destination and is conservative versus 48 actual entry units per operation. Actual accepted charges remain inclusive while reservations are held. No expiry reset, rate increase, source-key split or arbitrary quiet wait is used. When no finite window exists but active reservations prevent admission, the scheduler waits for actual active completion, not a timer.

All eight offers share one offered timestamp. Capacity waiting, feed traffic during waiting, actual operation execution and feed closure remain in offered elapsed time. Setup/issuer work is also retained in the larger assembly elapsed clock. That larger clock ends after feed close/reopen and before final relay/wallet teardown; it is not an all-process memory or shutdown-duration claim.

## Evidence boundaries and preserved failures

`one.json` and `two.json` predate only the final infinite-wait correction; neither exercises that branch. One pair completed all 16 RPCs in 2.136 seconds active; two concurrent pairs completed all 32 in 3.182/3.075 seconds. Both have zero rate refusals and exact owner/sender encrypted-store reopen checks.

`first-local-retirement-failure.json` retains the earlier fixture error: all five actual remote ACKs succeeded, but repeated local retirement threw after the first identical ACK had already been consumed. The fix requires exact delivered history, not merely absence of pending work. A still earlier setup-only calibration lacked the existing IPv6 TLS identity normalization and rejected the valid expanded IPv6 SAN; it had no offers or successful delivery and no numeric receipt. Its raw exception stays private.

`eight-defective-wait.json` retains the first eight-pair observation and `first-source.ts` its exact source. All eight deliveries completed, but twelve `TimeoutOverflowWarning` occurrences exposed an empty finite-expiry set being passed as Infinity to Node's timer. Its timing/CPU is not promoted. The corrected helper has distinguishing tests; the final repeat is separately retained, not substituted into the earlier evidence.

Every RPC relay endpoint has a transparent proxy. `rpcStreams` retains setup versus offered phase, every connection, both read directions and strict natural-close result. Sum entry incoming and destination incoming streams once each; do not sum relay outbound observations again. Strict failures remain failures even if both endpoints eventually close. Feed streams use independent natural-drain checks. These are TCP payload observations, not packet/native physical qualification. Raw tokens, addresses, payloads, identifiers and key material are not exported.

The simultaneous cold-wave cut remains valid: eight operations × (5 deposits + 5 fetches + 5 ACKs + 1 sender receipt) = 128 cold RPCs = 384 entry units, exceeding the generous 360 units available across two windows intersecting a common ten-second interval. Constructive staggered admission can avoid that common-active-window cut, but must pay its queued time; it does not establish mixed-workload throughput or p95. This control also omits fresh target lookup, new grant registration, failure recovery, full owner/requester lifetime funding, real distributed latency, content operations and native memory/observer qualification.

Independent read-only review by the measurement agent found no blocking finite-fixture positive-grade issue. It emphasized that observed spent units and the full held reservation coexist until completion: this is conservative admission, not a proof of minimum possible wait. There is no separate enforced 600-second outer supervisor in this standalone script.

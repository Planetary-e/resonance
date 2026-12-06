# Pinned 2/4-slot common-feed budget

## Corrected primary: authenticated destination-origin records

**The raw-only table below is superseded for authenticated feed feasibility.** It omitted 80 bytes on every destination batch: a 16-byte public counter/header and 64-byte Ed25519 signature. Committed feed-wire measurement `22bfb5c` demonstrates 208/336-byte origin records for two/four 64-byte cells. Its public result is copied unchanged as `origin-wire-input.json`, hashed by the reducer. Preserve each origin signature through all three entries and all clients; entry-only trust is not substituted. `signed-result.json` is the corrected primary receipt; original `result.json` stays immutable as the explicitly incomplete raw-only sensitivity. This is a declared supplement to base364e56f, not a claim that the base already contained the measurement.

Fifteen inter-relay records plus sixteen clients receiving five records add **7,600 B/tick**, making two/four-slot totals **20,566 / 32,726 B/tick**. Four-client nominal adds2,800 B/tick. Replay bodies now retain these authentication records too.

| Burst slots | Sender receipt reads | Remaining at favorable cold service floor (B) | Maximum dwell before omitted costs (s) | Remaining after mature eight-pair catchup at updated floor (B) |
|---|---:|---:|---:|---:|
| 2 | 1 | 217,455,592 | 28,454 | 167,854,952 |
| 4 | 1 | 22,632 | 17,881 | -58,333,208 |
| 2 | 5 | 124,478,912 | 25,313 | 74,878,272 |
| 4 | 5 | -109,734,848 | 15,907 | -168,090,688 |

Thus signed four-slot/five-receipt already fails this reference-price/population scenario at its favorable service floor. Four-slot/one-receipt leaves only22,632 B (less than one tick); no full-design pass is defensible from that subtotal. Two-slot retains byte margin but its latency and full-duration authorization remain open. The new packed32-byte ticket arm could carry four wakes at the signed two-slot price, but is a distinct authentication/cache/replay design and is not included as evidence here. Actual full geometry, natural drain, active timings and all omitted charges still need the independent run.

## Retained raw-only sensitivity (not the qualifying representation)

Independent offline composition on **364e56f**, not a product implementation or qualification. `result.json` includes input SHA-256 identities, per-method counts, per-identity inventory, timing, recovery, replay and memory sensitivities. Newer live feed timings and the separate packed 32-byte-ticket experiment are deliberately excluded.

```sh
python3 -m unittest scripts/test_dec026_feed_budget.py
python3 scripts/dec026-feed-budget.py > /tmp/dec026-feed-budget-candidate.json
cmp /tmp/dec026-feed-budget-candidate.json docs/handover/2026-12-06/dec026-feed-budget/signed-result.json
```

Five focused checks pass. The original comparison is 997 good operations × 1.5 MiB = **1,568,145,408 B**, owner 128 and requester 1,024 independent units. Neither denominator nor quotas change.

## Composition and remaining bytes

The exact burst placement has 24 pairs, 334 publication offers, 334 searches and 334 mailbox offers. Include two initial publications per pair. Preserve initial all-front publication lookup, write and post-barrier readback; five recipient fetches and ACKs; five sender target lookups; five receipt-interest registrations per mailbox; and five registrations per publication. There is no per-success re-registration. A standing grant has 16 emissions. Replaced global empty inbox scans are absent only under the proposed feed contract.

First-honest exact sender receipt uses one paid fetch (334 total); five independent fetches (1,670) are an adverse comparison, not a claim about the measured arm. Total RPCs are respectively **17,994 / 19,330**. Complete 48-offer requester inventory is **676 / 740** and owner **100**, leaving **348 / 284** requester and **28** owner units. This includes setup and separately paid registrations, but does not authorize their proposed protocol.

Every ordinary RPC reference already includes cold transport/metadata. The common feed replaces the former individual wake carriers and scope sockets: do not add them again. Add only 15 persistent inter-relay connections plus one connection per desktop lifetime (63 burst connections over the run, 31 concurrent). Two slots cost **12,966 B/s**, four **25,126 B/s**, with 16 clients continuously connected. This is a population scenario, not an unconditional lower bound during initial startup or replacement.

| Burst slots | Sender receipt reads | Base before feed (B) | Favorable service floor (s) | Remaining at rounded floor (B) | Maximum dwell before omitted costs (s) |
|---|---:|---:|---:|---:|---:|
| 2 | 1 | 982,949,170 | 17,880.298 | 353,351,192 | 45,133 |
| 4 | 1 | 982,949,170 | 17,880.298 | 135,918,232 | 23,290 |
| 2 | 5 | 1,047,544,770 | 19,260.321 | 270,862,512 | 40,151 |
| 4 | 5 | 1,047,544,770 | 19,260.321 | 36,648,752 | 20,719 |

Service floor is `(ceil(RPCs/60)-2)*60001 ms`: three entries, 60 units per fixed window, three entry charges per cold RPC, optimistically allowing two boundary windows. All queued time remains charged. It is not a constructive schedule or latency measurement. The illustrative 4.5-hour subtotal cannot establish feasibility because it is below this cold service floor. A separate optimistic publication-contact-reuse timing sensitivity retains cold byte prices and does not claim free metadata savings.

At six hours, four slots/five receipts exceed budget by **22,120,962 B** before omitted costs. A full mature eight-pair gap requires 720 independent catchup RPCs; at its recomputed service floor this arm exceeds budget by **16,235,088 B**. These are conditional reference-price failures, not universal physical impossibility. Four slots/one receipt retain 135.9 MB at the favorable floor; two slots have more byte headroom but weaker latency margin. The nominal two-worker equal-speed placement is separately labeled in JSON, not asserted to be the actual asynchronous nominal placement.

Local token bodies are charged at 472 B/unit and at least the initial 256 requester/128 owner imports; JSON also shows the larger all-issued-import scenario. Issuer and local HTTP framing, content operations, additional failures, actual replay authorization, metadata overflow and reconnection beyond the explicit cases are additional. Optional measured ping/pong is separate: steady feed traffic may itself maintain the connection. No claim that these are packet totals.

## Timing, lifetime, replay and memory limits

Eight simultaneous mailbox operations cause 16 cells per destination (recipient then sender). Optimistic FIFO capacity alone consumes eight ticks at two slots or four at four slots, leaving respectively 2/6 seconds of the 10-second budget, and -2/2 seconds of the warm six-second budget. This excludes arrival phase, earlier backlog, causal fetch/ACK work, retries and registration. It is not the later live eight-pair causal measurement and cannot infer workload p95. Sixteen simultaneous operations exceed 10 seconds at two slots before those costs. Admission staggering can reduce queue pressure but its full waiting time remains elapsed throughput time.

The retained q16 fixture grants expire after 120 seconds. That duration cannot simply be stretched silently: the first two full burst cohorts need at least 6,300.105 seconds of interior service even with one sender receipt, excluding the entire first startup batch. Continuous five-front renewal would add 260 owner coupons, yielding **360 > 128**, before renewal catchups. Five receipts are worse. Thus the useful funding arm requires a genuinely lease-long or otherwise adequately prepaid grant, not continuous renewal of the demonstrated 120-second grant. The standalone grant can use the publication lease; long-duration q16 integration remains unmeasured. Expiry, generation retirement and sixteen-emission exhaustion must fail closed.

The toy replay log retains four ticks only. A 30/120-second gap is not covered; the receipt exposes independent scoped recovery and replacement-coupon costs. Replay byte sensitivities keep the full connected-population base and add replay, a conservative overlap bracket, not an assertion that disconnected clients also received live bytes.

Peak feed endpoints are 62, versus thousands for per-scope connections. Raw full-population key bytes and replay-cell storage are only floors. A retained 32-connection, GC-assisted single-process comparator measured 5,193,728–6,848,512 B extra RSS; it is not an independent-process workload peak and cannot be subtracted from unrelated 99.3 MB conditional historical slack. CPU estimates use pinned trial-decryption wall time; no idle-CPU or production throughput pass follows. Actual full-system RSS, allocator retention, bounded replay maps and all supported failures remain to measure.

Equal inbound cells do not hide targeted outbound fetches. The existing pull baseline also exposes ACK associations; neither automatic K6 acceptance nor a newly invented mandatory cover rule is justified. The optional constant outbound-cover scenario already exceeds the entire byte budget on its first leg alone. Observer comparison, source authorization, mixed versions and natural drain remain required.

**Historical raw-only decision, superseded above:** ordinary four-slot/one-receipt was a conditional byte/funding contender, not a passing design; four-slot/five-receipt has a narrow dwell and recovery frontier. Two-slot has wider byte headroom and tighter active latency. No arm establishes original success ≥99.5%, p95 ≤6 s, p99/private budget ≤10 s, protected decision ≤3 s, RSS ≤2 GiB, relay RSS ≤512 MiB or idle CPU ≤1%. No runtime, quota, acceptance or evaluator changes were made.

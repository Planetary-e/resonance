# Fixed two-entry, two-phase ticket control

Separately named follow-up to the preserved [one-entry capacity failure](../tickets/README.md) and [2/4-cell baseline](../README.md). New standalone script only; no product changes. The [sanitized source-pinned result](result.json) passed **68 named checks**, original protocol/store assertions and standalone strict TypeScript on Node 24.19.0, Darwin. No native run or packet work.

## Result

All eight legitimate deposits, all eight original owner fetch/ACK paths and **all eight original sender ACK-fetch/outbox commits** complete. Every sender store closes/reopens with its exact original generation ACK bytes and acknowledged state. No source refusal, retry, reroll, limiter override or explicit limiter reset occurs. Every scoped ticket obligation handled by the positive sender path is cleared only after its exact proof succeeds.

| Observation | Actual result |
| --- | ---: |
| Frozen entry assignment, pair ordinals 0–7 | 0,1,0,1,0,1,0,1 |
| Actual original private data RPCs | 24 |
| Entry 0 discovery units | 37 = 36 data + 1 charged setup proof |
| Entry 1 discovery units | 37 = 36 data + 1 charged setup proof |
| Destination discovery / ACK-fetch search units | 48 / 8 |
| Distinct accepted paid deposit / fetch admissions | 8 / 16 |
| Reopened owner inboxes / original relay ACKs | 8 / 8 |
| Reopened sender outboxes with exact signed ACK | 8 |
| Refused source units / pending sender outcomes | 0 / 0 |
| Maximum commit→local durable receive | 2,082.71 ms |
| Maximum commit→actual relay ACK persistence | 2,298.66 ms |
| Maximum commit→sender durable exact ACK | 4,057.70 ms |
| Fixed batches / cells / tickets per cell | 6 / 2 × 64 bytes / 2 × 32 bytes |
| Held client feed streams / downstream feed streams | 17 / 2 |
| Naturally closed feed DATA / full encrypted TCP payload | 23,712 / 122,217 bytes |

The immutable pair-parity assignments are prepared before any deposit offer or outcome. The pair's owner fetch, original ACK and sender ACK fetch all use its single preassigned entry URL; each original private client has one entry and an empty fallback list. This is a deliberately controlled balanced route vector, **not IID route selection evidence, a production scheduling policy or a claim that arbitrary route draws are balanced**. It isolates the one-entry source bottleneck without changing its 60-unit gate. Each entry's entire observed total, including the binding probe, is below that gate.

Each real entry independently accepts the destination's signed descriptor. One ordinary fresh contact proof is performed per entry, verifies the expected current relay identity/key, and binds the test's rate-observer instance before concurrent work; both discovery units and their TCP streams remain charged. These probes are not cached as authority for later operations. All 24 data RPCs perform the original fresh per-operation route discovery, TLS/HPKE and current admission checks. The two entries have distinct real relay identities/endpoints, but they share one host and IPv4 address. The destination uses an independently addressed IPv6 loopback endpoint. This is **not independent operator or IP diversity qualification**.

Actual unchanged `RateLimiter.checkMany` calls show E37/E37 and D48, plus the eight original destination search units. Every action is retained, no unknown source attribution is accepted, and no policy/rate function is weakened. Managed wallets/verifiers accept 24 distinct original admissions with zero replay/refusal: eight deposits, eight owner reads and eight sender reads. Original owner ACKs require no new blind admission. The receiver fixture wallet retains 8 available/8 reserved of 16; the sender fixture wallet has 0 available/16 reserved of 16. No refill, transfer or wake-fetch entitlement is inferred.

## Queue, persistence and timing

Two real held D→E feed connections supply two separate E feed brokers. Each broker broadcasts the exact same fixed signed 208-byte batches to its clients. Owners and senders use their preassigned broker; one unrelated client uses broker 0. All 17 clients receive byte-identical complete batches. Keys/ticket namespaces bind front, generation, direction, fixed route and expiry, with locally provisioned candidate grant state. No client/mailbox identifier is included in feed cells.

All eight real front commits arrive before tick 2. FIFO emits inbox tickets at ticks 2–3. Each actual original recipient-signed relay ACK persistence enqueues its sender receipt ticket on the same limited FIFO; those tickets emit at ticks 4–5. The first and last ticks remain cover/dummy batches. Maximum observed tick lateness was 11.52 ms. Peak concurrent owner jobs, owner fetches and original owner ACKs were all four. Eight sender exact-ACK commits occur 3,088.54–4,057.70 ms after their original deposit commits. Every positive path is ordered actual relay ACK persistence → later feed reception → original signed ACK fetch → exact durable sender commit/reopen. The fixture-wide original ten-second window begins at the deposit wave; successful completion remains inside it and each original private RPC retains its own original ten-second limit.

Initial signed publications are locally seeded. Sender deposits use original protected **direct** WSS and one-front signed receipts; all owner fetches/ACKs and sender ACK fetches use real unchanged **private two-hop** client/relay handlers. Real sender outboxes create and preserve exact original request/generation/reservation identity, store the actual receipt, then record the original signed ACK. One-front evidence is not asserted to prove three-queue placement or complete five-front fresh inbox coverage.

## Physical accounting and limits

All **19 held feed streams** pass the strict natural-close proxy audit: verified fresh TLS with no resumption/compression/redirect, WSS close 1000, both FIN/end observations and both close events, zero error/residue/forced cleanup, and exact independent cross-direction API/data/write equality. The measured 122,217 encrypted TCP payload bytes include both brokers' setup, upgrade, six batches and teardown. This is one joined loopback sample, excludes IP/TCP headers and retransmissions, and has no independent native/capture attestation.

Original RPC stream counts are 37 at each entry and 56 at the destination (48 downstream private stages + eight direct deposits); setup binding probes are included. Their observed byte totals are 613,534 + 613,555 + 1,092,402. **Two of these 130 original RPC streams fail the original strict natural/error-free closure predicate** (one entry-0, one destination); exact states/errors/missing FIN observations remain retained. All proxy endpoints close before sampling, but the **2,441,708-byte gross fixture sum is observed TCP payload, not a complete physical upper bound**. No late/reset bytes are allocated by residual and no native physical reconciliation pass is claimed. The strict positive feed audit remains separate from original transient attrition.

The feed uses 19 edges here, versus 18 in the one-entry arm: the extra real D→E stream is charged. The completed data workload also increases from 20 to 24 actual private RPCs; this is not an equal-work byte saving comparison. The one-entry partial result remains unchanged and correctly demonstrates its actual E60/4-refusal limit. The two-entry positive shows only that this deliberately balanced one-front cohort can complete under the unchanged gates.

Omitted: remote wake subscription/grant authority, actual registration/key-provisioning/rotation/revocation wire, durable feed service/reconnect/gap/retry/overflow, full five-front/three-entry topology, independent remote hosts/operators, desktop HTTP/runtime/background traffic, token issuance wire, full publication setup, large local watch inventories, cover reactions/global timing privacy, workload memory/capacity and full qualification. Grant/ticket journals here retain the shared helper's single-writer atomic-rename limits. Entry/reply mixing remains disabled; receiver scheduling is 10 ms/zero jitter, as in the other diagnostic arms. No deployability, privacy or complete-workload GO is implied.

## Reproduction

Run with installed dependencies from the repository root on a quiet host; no external service is contacted. Dependency is the shared helper `1338ce1`, present on this branch as `7c521f5`. Baseline `22bfb5c` and one-entry failure `b7b8500` are preserved.

```sh
node --import tsx scripts/dec026-feed-two-entry-control.ts > /tmp/dec026-feed-two-entry.json
./node_modules/.bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck --strict scripts/dec026-feed-two-entry-control.ts
```

This positive arm explicitly fails unless all eight exact sender proofs reopen, every observed backend charge is accepted, per-source totals equal the frozen vector plus two retained probes, and every held feed stream closes naturally. An unexpected RPC refusal is retained and cannot downgrade the success criterion.

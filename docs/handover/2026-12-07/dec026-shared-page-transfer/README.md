# Signed shared recovery-page transfer preflight — work record

Parent blocker: the DEC-026 recovery projection has no measured transport price for the proposed common signed recovery summary. K2 recovery coverage, K5/K6 observer/authority and every product/session gate remain open. Owner authorization is limited to this isolated preflight from `263285d`; no production/runtime integration or broad campaign.

Observable result: transfer the same finite signed public page interval to sixteen independent reconnecting WSS clients, with exact signature/interval verification and independently counted encrypted TCP up/down plus original strict close flags. A six-hour **logical** retained case is the target where the agreed format makes finite execution feasible; it is not six hours of wall-clock or idle-resource observation.

Invariant: public requests contain no private scope selector; every client obtains identical authenticated interval bytes. Missing, stale, reordered, wrong-origin and altered material must not become successful empty coverage. The page producer's semantic completeness, fresh global head, authority, grant retirement and protected follow-up remain the independent source protocol's responsibilities.

Acceptance evidence: explicit encoder/API/source hash agreement with Measurement; focused exact-size/parser/signature/interval negative controls; one bounded actual WSS reconnect transfer with original natural-close instrumentation and all sixteen complete outcomes; no ignored failure. Record elapsed time and creation/healthy front-to-entry distribution separately from on-demand entry-to-desktop replay, so the original feed/distribution is never charged twice.

Frozen transport geometry:600-second intervals ×36 over logical six hours; five1024-byte signed origin pages/interval,26opaque32-byte ticket slots/page.180pages are created,540origin-page copies distributed to three caches, and16clients request identical36-interval bodies. Healthy source→cache payload552,960B and desktop replay payload2,949,120B are separately priced before transport overhead. The analytically rejected60-second geometry requires29,491,200desktop payload bytes alone; it is analytic only and will not be run. API c4ed429 was frozen before execution. One bounded transfer completed with no rerun, exit0 and empty stderr. Existing `dec026-public-replay-control.ts`, signed origin helper and lossless-stream proxy are the reference path, not a physical packet proof.

Exclusions: no protected read or coupon/grant authority implemented; no native capture, retransmission/IP/TCP bound, six-hour idle resource claim, whole-workload forecast pass, privacy equivalence, availability/absence proof or DEC-026 qualification. RSC1/private DATA changes and previous early-receipt samples are outside this deliverable. Use only actual current encoder bytes, never splice old serialization samples into measured stream totals.

Block resource entry: trusted shared account usage read reports ordinaryUsageAllowed=true and primary usedPercent65 (seven-day window). This counter is shared/coarse; no per-agent usage/cost is inferred. Exact runtime model/effort is not exposed by the available trusted metadata. One executor, no spawned subagents. Measurement owns semantic producer/API; this control owns only bounded transfer and cost closure.

Scoped additions authorized before execution: (1) after the primary15+16streams, one client tries a cache with an omitted origin page then exactly one healthy cache for the same public range; a second client tries two incomplete copies and stays unknown. All four failed/successful streams are separately charged; no protected reads or paid-chain join is inferred. Never-signed origin data cannot be manufactured by copying, and observed cache failures cannot prove global origin absence. (2) price one separate16-client replay of719authentic existing signed live ticks (five208-byte records/tick), not a six-hour live scan. The arbitrary-phase600s/120s freshness bridge and trust/cut binding are owned independently; this transfer does not implement that bridge. Tail desktop body lower bound11,964,160B; initial live-source distribution remains charged elsewhere, not duplicated here.


## Observed result

All fifteen source/cache history transfers and sixteen reconnect transfers verified the exact requested signed bytes and closed naturally under the original strict proxy checks. The nineteen named controls passed; standalone strict TypeScript passed. Three intentionally incomplete replica streams remain failed. Every one of the51streams used a fresh authorized TLS handshake without session reuse and passed strict natural closure. The48complete streams include one healthy alternate, not the three rejected copies.

| Separately measured phase | Fresh TLS streams | Accepted signed body B | Encrypted TCP up B | Down B | Total B | Phase elapsed ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Source→three caches, finite history burst | 15 | 552,960 | 28,950 | 607,559 | 636,509 | 103.37 |
| Common36interval replay→16clients | 16 | 2,949,120 | 30,880 | 3,007,361 | 3,038,241 | 262.23 |
| Separate719tick existing live replay→16clients | 16 | 11,964,160 | 30,992 | 12,306,524 | 12,337,516 | 3,964.16 |

The180signed pages took81.37ms to encode after15.39ms identity setup, using4,680new-domain HMAC computations and92,418microseconds measured process CPU. This is a pure encoder test with synthetic maximal ticket occupancy, not the real durable publisher/journal's creation cost. Cache images were actually written, file-fsynced and reopened, but no process/power failure was injected here. Signatures, epoch, sequence, interval and previous-page digest were verified independently for every received page. Every existing live record independently verified its origin signature, nonce, width and absolute sequence.

Publication636,509B is the price of15fresh TLS **history bursts**, each carrying36pages. It does not measure36healthy ten-minute publications, a six-hour idle/held transport, or540fresh incremental publication sockets. The healthy cadence's552,960B body is exact; its setup/idle/churn price remains unknown. Desktop page replay plus the separate live tail totals15,375,757B. Adding the measured history publication gives16,012,266B, before paid protected follow-ups, current-head acquisition, bridge binding or other work. These are additions across separately measured phases, not an accepted joint protocol forecast.

## Bounded cache faults

One primary cache omitted an origin page in tuple8. The verifier retained only the seven preceding complete tuples, rejected the bad tuple, and received additional already-sent bytes before close; all those bytes are charged. Exactly one other cache then supplied and verified the complete original range. The two streams cost260,437B (70,546failed +189,891successful), adding70,546B over that actual healthy alternate. Both closed strictly.

A different case tried exactly two incomplete copies (tuple8 and tuple12 faults). Its166,822B is charged, both failures remain explicit, and the complete frontier stays false. No third route or protected scope read occurred. A separate null-origin negative leaves that origin unqualified. A missing cache copy cannot establish that the origin never signed, and a second copy cannot create never-signed authentic bytes. The local context and original signed history were preinstalled; this does not establish a cache-selection authority or a paid fallback join.

## Freshness and authority limits

The pages cover the already-pinned latest closed600s cut. The pure matcher rejects a latest cut older than120s. The719tick tail uses a separate existing live signer/epoch context and is **not bound to those page checkpoints** here. Its roughly3.96s replay is longer than a hypothetical2s head-freshness ceiling. No finish-time live head or buffered suffix was acquired, so this receipt cannot claim arbitrary-phase recovery. Also, the oldest of36full pages expires720s after the latest cut; a719s phase plus transfer time can exceed that expiry. The independent bridge must handle checkpoint/range/expiry and finish-time head explicitly.

There is no inbox completeness, durable publisher truth, eligibility, paid reconciliation, privacy equivalence, six-hour availability, physical packet bound or DEC-026 GO claim. The actual component transfer is positive; qualification remains false. All clients used an empty local grant lookup, so this excludes real per-key matching CPU and every protected action. Fine-grained elapsed observations are samples, not latency quantiles. The60s alternative remains analytically unaffordable at29,491,200desktop body bytes alone, without execution.

## Reproduction

Use this checkout and the API c4ed429 checkout as the explicit read-only dependency:

```sh
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-shared-page-wire.ts scripts/dec026-shared-page-transfer.ts
node --import tsx scripts/dec026-shared-page-transfer.ts --codec /absolute/measurement-checkout/scripts/dec026-recovery-summary.ts --codec-sha 6a596fe97cd15e525ee8db89b7e97ea5918f7072d80e25de98632ee156198ce1 > result.json
```

The recorded result pins the tested main/carrier/proxy/live-format sources plus external encoder, witness and original crypto sources. Source hashes are public provenance; no identity key, ticket, private scope, signed payload or protocol digest is exported. Anonymous per-stream counters retain successful and failed bytes before cleanup. Replay uses only public range fields. Strict close proves drained encrypted TCP stream payload counters for these local sockets; it does not count IP/TCP headers or retransmissions.

Resource exit: ordinaryUsageAllowed remains true; shared seven-day primary usedPercent71 versus65 at entry. Other agents shared the window, so the six-point movement is not attributable to this task. No monetary or per-agent delta is inferred. No subagents or broad evaluator were run; host released immediately after the bounded control.

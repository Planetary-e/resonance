# Prespecified compact ordinary early-receipt comparison

**The prespecified useful effect was not established.** All eight original offers completed, but median full active time fell by916.5ms, below the frozen1000ms threshold. No retries, replacement samples or post-result threshold changes were made. `qualified:false` remains explicit.

The plan was committed as `cdb2a01` before new primary outcomes; the wrapper and defensive reducer were frozen as `ef2ee7c` after strict TypeScript and nine synthetic numeric reducer tests passed. The primary sequence is exactly **A–B–B–A**, two pairs/run, compact RSC1 and ordinary relay/SDK timing in both arms. A uses the original late paid sender ACK fetch. B dispatches one freshly paid exact sender ACK read after the first original SDK-confirmed signed deposit receipt and waits boundedly for that same front's actual durable ACK. Every one of the four scheduled processes exited0 with empty stderr. The plan required all eight durable original outcomes, no ten-second violation and at least1000ms reduction in median active time from admission. It is not a population p95 study.

Shared driver source is Measurement's `7376eba`, SHA256 `5229b3dcf44aa002bbe5ff9b53d5decd383eccfe4d7045ab1fd019c32cfbf013`. The three source-pinned eval helpers are `dec026-deferred-ack.ts`, `dec026-deferred-ack-server.ts` and `dec026-deferred-ack-notify.ts`. They are imported read-only from that checkout; no duplicate driver or product file is added here. The external driver's later evidence-only commit does not change this frozen source.

| Run | Arm | Full active times (ms) | Exact sender proof times from admission (ms) | Last of5 original recipient ACK replies from admission (ms) | Strict RPC close failures | Feed ticks |
|---|---|---|---|---|---:|---:|
|01|A late|6648 /6526|6646 /6524|5455 /5347|1|6|
|02|B early|5774 /5677|5710 /5630|5768 /5676|1|6|
|03|B early|5550 /5440|5549 /5426|5538 /5429|2|5|
|04|A late|6534 /6451|6532 /6450|5314 /5215|3|6|

Median full active time: A6530ms, B5613.5ms, reduction916.5ms—**83.5ms short of the prespecified useful threshold**. The separate six-second counts are A0/4, B4/4; ten-second counts are4/4 in both arms. These counts do not establish population warm p95, protected3second behavior or general ten-second availability. The sample median exact-sender-proof improvement is938.5ms (6528→5589.5ms), also below1000ms. Median all-five ACK-reply time was5330.5ms in A and5607ms in B; earlier sender proof did not make those five independent operations disappear. Source-level mechanism and small-sample timing variation cannot identify a causal slowdown in recipient ACKs.

`summary.json` retains each pair's exact original relay ACK commit time separately from the later ACK RPC reply and full completion. The reported primary statistic uses full completion, not the earlier sender proof. All offer, admission and completion clocks remain in every receipt. No failed/censored outcome was discarded to construct the median.

## Genuine paid path and authority boundary

Each run executes32unchanged private SDK RPCs: ten deposits, ten paid recipient fetches, ten signed recipient ACKs and two paid sender ACK fetches. Exactly five distinct original fronts are used per pair; no cross-front dedup shortcut removes an ACK. Every run has128real private DATA transmissions,128actual byte-exact RSC1 restorations before original listeners/parsers, zero ineligibility/fallback and no outstanding transport ledger entry. Exact DATA saving against the corresponding original representation is348,416B/run in **both** arms; there is no incremental DATA saving between A and B.

Each original configured verifier accepts ten deposit and twelve fetch admissions per run, with no replay/refusal or duplicate paid SDK query. Actual backend discovery/search charges are identical per run: E96, D64 and D-search2; all decisions pass. Every run retains160offered RPC streams plus eight setup calibration streams. No routing retry, route reroll, new token, new grant, backend threshold change or deadline reset is introduced. Original SDK, admission and rate-limit code still executes.

Original encrypted inbox/outbox snapshots reopen with exactly one inbox request and exact acknowledged sender generation per pair, no pending local ACK and five original signed store receipts. All40original recipient ACKs across the eight offers commit independently. The final original outbox receipt contract and all five writes are joined before qualifying sender success; an early ACK cannot hide another failed deposit.

All four early requests actually enter the paid pending-wait branch. Run02holds were1677/1635ms; run03holds1538/1582ms. Both runs peak at two held queries and finish with zero permits, pending waits, observer errors or cancellations. Anonymous events prove first SDK-confirmed receipt→single same-front early dispatch→post-admission installation→actual durable original ACK/release→exact sender persistence. The default reply mix remains after release. Existing original current-time/query checks are rerun before response emission, including after asynchronous response construction.

The eval server is a temporary module derived from the exact original server source: one post-admission/search wait seam plus a final response-validity guard. Original module identities for limiter, mailbox store, WS constructor and controller are asserted. The product source file is never written. The query permit is an **out-of-band, same-process fixture opt-in**, not an existing remote authorization or product protocol. Actual original signature, fresh admission, search gate, original store `fetchAck`, query expiry and original active deadline still constrain every protected result. The waiter is capped at8global/2per-front/10seconds, with install-then-read, cancellation and original durable-notification guards. This does not qualify its larger-load starvation behavior or a distributed permit protocol.

## Costs and remaining failures

Observed all-RPC-plus-held-feed TCP payload per run is A01=3,683,709B, B02=3,683,725B, B03=3,663,127B, A04=3,683,676B. The two A runs total7,367,385B, the two B runs7,346,852B. Their20,533B difference mainly reflects one fewer signed feed tick in B03. It is not a proven full-workload saving: the continuously shared public feed and unchanged backend rate floor remain independently priced. Both arms still pay one sender ACK read per offer; this change does not repair funding or remove an admission.

All original proxy endpoints close, but strict natural-close failures in ABBA order are **1,1,2,3**. Their exact counters, errors and missing end observations are retained. The paired strict-wire predicate therefore remains false. These are independently counted encrypted TCP payload observations, not native packet totals or complete physical upper bounds. IP/TCP headers, retransmissions and deployment network behavior are absent. All31held feed connections per run retain their original signed fixed batches and strict natural-close checks. No failed RPC stream is erased or credited as free.

The proposed bounded wait occupies an original entry-mix slot. This two-pair fixture does not establish safety when many held queries compete with the recipient ACKs that resolve them. Observable request order, hold time and late reaction behavior change despite ordinary mixing and a uniform compact carrier. No privacy/K6 classifier or campaign ran. Initial publications and wake grants are locally installed, fixed front%3 routes do not establish IID/fairness, and issuance wire, full independently funded desktop lifetimes, memory/CPU, replay/failure envelope and every DEC-026 product/session gate remain open.

## Reproduction

The driver and wrapper tested in the two worktrees are both available in [follow-up PR #38](https://github.com/Planetary-e/resonance/pull/38) at `c17c691`. Run from that integrated checkout or use the byte-identical separate sources `7376eba` and `ef2ee7c`. Both representations are RSC1; do not use the wrapper's separate raw-wire `--baseline` option for this semantic comparison. Omitted `--receipt-wait` keeps the historical late default; explicit late verifies the new shared driver's baseline declaration. No product import enables this path.

```sh
paid_driver="$PWD/scripts/dec026-paced-feed-path.ts"
paid_driver_sha=5229b3dcf44aa002bbe5ff9b53d5decd383eccfe4d7045ab1fd019c32cfbf013
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-paid-rsc1-control.ts
python3 -m unittest scripts/test_dec026_compact_early_receipt_summary.py
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode rsc1 --timing ordinary --receipt-wait late > /tmp/01-A.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode rsc1 --timing ordinary --receipt-wait early > /tmp/02-B.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode rsc1 --timing ordinary --receipt-wait early > /tmp/03-B.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode rsc1 --timing ordinary --receipt-wait late > /tmp/04-A.json
# Place the four receipts together with the unchanged prespec.json, then:
python3 scripts/dec026-compact-early-receipt-summary.py /path/to/that/directory
```

[Prespecification](prespec.json), [summary](summary.json) and all four unchanged anonymous receipts ([01A](01-A.json), [02B](02-B.json), [03B](03-B.json), [04A](04-A.json)) are retained. Source pins and physical counters are present in every receipt. No raw application logs, addresses, identifiers, capabilities, tickets, private digests or keys are published. The nine reducer controls distinguish missing runs, fast failures, duplicate fronts/charges, pending cleanup, changed sources, sub-threshold effects and retained wire failures; their synthetic counters are not protocol evidence.

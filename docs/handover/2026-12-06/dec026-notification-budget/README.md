# Notification lifecycle funding and resource frontier

Offline source audit from `86f3898`. Original comparison: 1,002 offers, 997-good budget of **1,568,145,408 bytes**, requester **1,024** and owner **128** per pair lifetime. No quota, runtime or live workload changed. This prices the new triggered-delivery contract; it does not silently retain the removed global-status polling costs.

## Necessary failure of the current ten-second registration

The frozen signed-WSS fixture uses a one-use listener with the original fetch request's **10-second expiry**. A registration spends an independently authorized read and checks pending state. Its 250 ms quiet observation cannot establish an indefinitely live channel. A new generation-long standing authority is not created by retaining the socket.

For every full 48-offer lifetime, the requester has 16 publications, 16 searches and 16 mailbox deposits. Ignoring owner work, notifications and all unrelated traffic, their foreground cost gives a lower bound on elapsed shared-source entry-window service. Each publication uses at least 45 entry units all-cold, or an optimistic 25 with previously studied publication-scoped contact reuse; searches and five deposits each use 15. Three entries provide at most 180 units/window. The reducer grants two whole boundary windows free, then charges 60,001 ms per remaining window.

For each new publication it uses only the foreground suffix *after* creation. Counting strictly interior ten-second renewals understates the required registrations. Every renewal must maintain five independent publication/front interests. One initial five-front registration per publication, outgoing receipt registrations and one five-front receipt-fetch pass are already in the **660-unit** requester base; optional target lookups are omitted from this falsifier.

| Routing scenario | Additional requester registrations, full lifetime | Requester subset total |
|---|---:|---:|
| Every original RPC cold | 1,020–1,080 | **1,680–1,740** |
| Optimistic publication-scoped contacts | 600–630 | **1,260–1,290** |

Both exceed 1,024 in all 16 full lifetimes. This is a necessary failure **conditional on continuous live coverage, the source shared-IP rate geometry, and retaining the current ten-second registration authority**. Allowing offline gaps requires visible unavailability and cannot guarantee original-time delivery for an arrival inside a gap. It is not proof that a separately authorized longer-lived subscription is impossible.

## Scope population

Exact burst allocation has 24 pairs, 358 requester publications and 24 owner publications: **382 publication instances × 5 = 1,910 initial mailbox registrations**. The 334 outgoing requests add **1,670** five-front receipt registrations, before reconnect, rearm or generation changes.

The mature eight-pair population has **720 publication/front scopes**, hence **1,440 TLS legs / 2,880 socket endpoints** for independent two-hop paths. Healthy one-outstanding-request-per-worker adds up to 40 receipt scopes. Retaining 16 unresolved outgoing requests per pair can add 640 scopes. These are population bounds under stated retention assumptions, not measured socket memory.

The explicit uniform 126-batch, 4.5-hour scenario accumulates **5,936,142.86 publication/front scope-seconds**. Publication scopes begin at the end of their creation batch; initial scopes begin at batch start; pair rollover ends the old scopes. Startup before load, final quiet/content and receipt-channel dwell are excluded. This is neither an observed duration nor a certified duration lower bound.

## Generation-long authority: conditional reference prices

To see whether longer-lived authority deserves design work, independently price every new registration/pending check using the measured compact empty-fetch exchange plus cold two-hop setup and static fresh metadata. This is a **47,878-byte reference**, not a measured subscription transcript. Original publication/search/deposit/target/read/ACK costs use their separate retained method prices. Recipient ACKs cost network bytes but no owner token. A wake is referenced as an original compact private reply on both hops: **16,978 DATA bytes**. The measured single-hop wake mean of 351 bytes is not mistaken for its two-hop encrypted cost. Wake transport overhead remains excluded.

All rows below include five target lookups per mailbox, five outgoing receipt registrations and five receipt fetches, token HTTP body floor, and conservative five sender receipt wakes. They exclude content, failures, retries, repair, issuer/policy/local API framing and any required extended metadata.

| Recipient fetches + ACKs per arrival | Rearms per arrival | Full-lifetime owner units | Requester units | Referenced subtotal | Remaining before idle and other costs |
|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 52 | 740 | 947,420,728 | 620,724,680 |
| 1 | 5 | 116 | 740 | 1,011,385,736 | 556,759,672 |
| 5 | 1 | 116 | 740 | 1,119,922,376 | 448,223,032 |
| 5 | 5 | **180** | 740 | 1,184,280,088 | 383,865,320 |

The last row independently fails owner funding. Coalescing exact duplicate recipient work or suppressing redundant rearm could avoid that case, but needs a correctness control spanning independent fronts, singleton arrival, races and missed wakes. No tested sender-receipt channel or generation-long authorization exists in the source receipt. The remaining bytes are not qualification margin.

For the 1-fetch/5-rearm row, a 30-second keepalive interval permits at most **2,813.74 both-hop bytes/cycle** before *all* omitted costs. The independently committed `be69d4b` control measured **104 encrypted TCP bytes/pulse** in all eight rounds across two WSS legs (28 up + 24 down per leg). This independently matches 16 WebSocket framing bytes plus four 22-byte TLS records. At 30 seconds the uniform dwell scenario has 196,795–198,685 phase-rounded cycles, at most **20,663,240 bytes**. I consumed that receipt without rerunning it. It is not a measured NAT cadence, privacy cover schedule or physical packet price. In contrast, a 31,405-byte padded application heartbeat every 30 seconds costs approximately **6.21 GB**, necessarily exceeding the gate under that scenario. The reducer exports break-even periods and costs at 10/30/60 seconds. Keepalive representation and actual cadence therefore matter; zero 250 ms traffic does not settle them.

## Separate six-emission grant sensitivity

The parent's proposed standalone grant has one paid wake coupon, six total emissions and no per-success rearm. This is distinct from the original one-use, ten-second fixture and is not falsified by treating it as that fixture. For 16 emissions at each of five fronts, the owner needs 15 coupons (three grants/front), ten paid cap-triggered catchups, and one to five targeted fetches per logical arrival. Including setup gives **56 or 120 owner units**, both within 128, leaving **72 or 8** for all other work. Duplicate/lost emissions can consume the cap sooner and are not free.

Across the full burst, the 24 lifetimes add 400 coupon/catchup operations beyond initial registration. Using the same empty-fetch reference for those operations, no per-success rearm, and all target lookups yields **950,580,676 / 1,123,082,324 bytes** for one/five targeted fetches. These are source-shaped sensitivities; grant serialization/lifetime renewal and sender receipt grants still require implementation evidence. There is no necessary wallet or byte failure established for that longer-lived, coalesced design from these counts alone.

The 4.5-hour dwell is deliberately only a sensitivity: the reference-shaped all-cold RPC scenarios with target lookups require about **4.60–5.80 hours** of aggregate shared-entry service, even giving two boundary windows free. Publication-scoped contact reuse can reduce those conditional service floors. Both bounds are exported; actual dwell and registration lifetime must be composed with the chosen scheduler.

For the expressly independent **five-front fetch plus five ACK** path, no owner-global cache hit or selective follow-up is credited. With a grant quota q and 16 distinct events per front, owner units are `15 + 5 ceil(16/q) + 80 + 5(ceil(16/q)-1) = 90 + 10 ceil(16/q)`. The smallest feasible healthy quota is **6**: q=5 costs 130, q=6 costs 120, q=8 costs 110, and q=16 costs 100. A quota of 16 includes all healthy emissions in the original five coupons; q=6 requires ten additional coupons and ten paid cap-close catchups. These renewal liabilities need funding before relying on continued service; they are not free rearming. An independently charged initial catchup beyond the coupon would add five more units, still leaving q=6 at 125 but only three spare. Lost/duplicate notifications consume the emission cap and can invalidate these healthy counts.

## Multiplexing is not needed to rescue this conditional byte subtotal

Per-scope generation-long reference bytes do not themselves prove infeasibility. Memory remains unmeasured. At peak, pooling first-hop pipes per desktop/entry would change 720 first-hop legs to at most 48 while preserving 720 isolated downstream legs: **768 total**, versus 1,440. Entry-global/destination downstream pipes would yield **735** total if first hops remain independent; both pools would yield 63. Logical independent authorization/scope state remains 720 in all cases.

These are structural sensitivities, not approved pooling. A per-desktop connection gives an entry a common-origin grouping it need not know for clients behind shared NAT. Immediate downstream isolation does not erase that first-hop observation. A downstream pool must be entry-global across unrelated clients, with reviewed fixed-cadence scheduling and independent logical capabilities. A shared *owner* handle grouping previously independent publications is not an acceptable substitute. Constant public cadence adds cover costs and shared failure dependencies. For 15 entry/destination pipes, one 8,515-byte downstream padded frame per second for 4.5 hours costs **2,069,145,000 bytes**, exceeding the entire gate before other work. A five-second cadence costs 413,829,000 bytes. Against the 1-fetch/5-rearm row's remaining margin, the optimistic break-even period is **3.7164 seconds**, before first-hop upkeep, content, other traffic or batching latency. The 8,515-byte price is one measured 8,489-byte compact reply plus 4 WebSocket and 22 TLS bytes, a reference rather than a measured batch. This does not establish that such latency or cover is acceptable. Neither pooling eliminates per-scope registrations, paid renewal or ownership checks, so it cannot repair the ten-second wallet failure above.

## Reproduction and evidence boundaries

```sh
python3 -B -m unittest discover -s scripts -p test_dec026_notification_budget.py
candidate=$(mktemp /tmp/dec026-notification-budget.XXXXXX)
python3 -B scripts/dec026-notification-budget.py > "$candidate"
cmp "$candidate" docs/handover/2026-12-06/dec026-notification-budget/result.json
```

Seven focused controls check exact placement, favorable boundary windows, zero-suffix behavior, all full-lifetime renewal failures phase-rounded pulses and linear dwell sensitivity. Source hashes are retained. The source fixture's actual 19 registrations, eight paid targeted fetches, eight on-wire wakes and seven ACK writes remain bounded observations, not these full-shape projections. No two-hop standing notification measurement, arbitrary-traffic guarantee, privacy approval or resource pass is claimed.

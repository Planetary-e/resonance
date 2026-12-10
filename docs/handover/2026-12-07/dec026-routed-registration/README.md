# DEC-026 routed watch installation

> The [two-origin recovery comparison](../dec026-two-origin/README.md) supersedes this price forecast for the compact live feed with durable custody. Its raw observations and the earlier registration comparisons remain independently reproducible.

## Decision after pricing the complete route

**Keep both notification changes. DEC-026 remains NO-GO for the private-session prototype.** A sender can attach its independently funded receipt watch to the deposit. A publisher can attach its independently funded incoming watch to the publication write. Each removed five protected calls in a real five-origin comparison. Neither change requires the client to poll a mailbox. The owner spent 100 of the approved 128 authorizations. [Sender route](../dec026-routed-watch/README.md) · [Publication route and all three ordinary query measurements](../dec026-routed-watch/publication-bundle.md) · [Owner lifetime](owner-lifetime-reopen.json)

The publication arm still paid for and verified five pre-write absence checks, five accepted writes, and five exact readbacks after the write barrier. Bundling saved **369,598 B** and reached durable completion in **5.446 s**. The sender comparison saved **369,341 B**. The requester-funded mailbox arm reopened both stores in **6.632 s**. Both completed within ten seconds. One mailbox observation exceeded the six-second warm target. The offer set is too small to estimate p95. [Publication receipt](../dec026-routed-watch/publication-bundled.json) · [Mailbox receipt](../dec026-routed-watch/early.json)

### Where the budget goes

Replacing only the separate registrations left a misleading impression of headroom. The historical model priced each ordinary publication write, lookup, foreground search and remote target lookup at 47,878 B. On the measured two-hop route, the largest samples of these small paid calls were **73,921–73,923 B**. The owner’s readback and the sender’s subsequent remote target lookup have distinct wallets, request bindings and purposes. Pricing all three publication phases changes the sender-only estimate by a further **8,132,780 B** even after eliminating the separate publication watch. Repricing 1,670 foreground searches and 1,670 external target lookups costs **86,986,960 B** more. The miss control adds zero healthy search calls. The search sample contains one result. Multiple-result searches could cost more. [Fifty-call comparison and controls](../dec026-routed-watch/publication-bundle.md) · [Reproducible calculation](full-path.json)

| 997-good workload, bytes remaining | At historical feed duration | At recalculated minimum service time |
| --- | ---: | ---: |
| Healthy, before reconnect | −37,717,536 | +35,086,104 |
| Reconnect and verify a fifth-origin delivery, all origins certify history | −58,738,723 | +14,064,917 |
| One origin lacks signed coverage | −73,004,156 | **+1,033,444** |
| Two origins lack signed coverage | −86,109,500 | **−13,305,860** |
| Three origins lack signed coverage | −100,448,804 | −26,411,204 |
| All five origins lack signed coverage | −126,678,844 | −53,875,204 |

The first column retains the previously budgeted feed dwell for each case. The second recomputes the original fixed-window service model after removing 3,580 standalone installations. Healthy work falls from 17,994 to 14,414 private calls. Its favorable service floor falls from 17,881 to 14,341 seconds. No shortened mixed run was observed. For one missing origin the optimistic projection is **1.4990 MiB/good** and 50 more seconds of full-rate feed would consume almost all its margin. For two the optimistic projection is **1.5127 MiB/good**. If the full feed actually runs for six hours, it exceeds budget by **118,198,200 B before reconciliation**. These projections retain the 997-good denominator, independently funded grants and original deadlines. [All cases, equations and pinned inputs](full-path.json)

The remaining design work has two separate targets. At unchanged recovery semantics, the two-origin case needs another 13,305,860 B of savings even at the favorable service floor. Spread across the 14,414 ordinary private calls, that is **924 B per call** on average. Reducing the bytes on a call leaves the simultaneous-recovery discovery limit intact. Recovering a missing interval without individual reads requires an authentic copy of the affected origin’s own coverage or fresh admissible evidence from that origin for every affected scope. A different relay's silence cannot certify it. Signed current-state snapshots or replicated original commitments require a separate continuity, withdrawal, sizing and timing review. [Coverage and rate analysis](../dec026-gap-preflight/README.md)

Independent review reproduced the publication and query charges, both duration scenarios, role-specific wallet spending and the retention controls. The matched registration comparisons pass. Mixed-workload success, warm latency, wall-clock CPU and memory, independent privacy acceptance and native transport accounting still gate the prototype. DEC-026 stops before session implementation when the forecast fails. [Owner decision](../../../../delivery/decisions/DEC-026.md)

## Sender registration and crash recovery

A sender can pay for a receipt watch inside the original paid deposit, receive a fresh confirmation of its activation, and later fetch the original recipient-signed ACK on a relay notification. Five bundled registrations saved **369,341 encrypted TCP bytes and five private calls** in the matched five-origin comparison. With a seven-day target and the requester funding its own proof, both client stores reopened in **6.632 seconds**. The first matched ticket arrived at 5.031 seconds and the paid proof arrived at 6.581 seconds. Issuing that read while the five replica replies were outstanding still missed the six-second warm target in this sample. The ten-second foreground deadline held. [Routed arms and funding](../dec026-routed-watch/README.md)

A fifth-origin failure after the original durable deposit left its watch reserved and inactive. Exact retry recovered its original payment and independent watch coupon. The interrupted attempt cost 133,407 B and the retry 150,439 B. A separate destination-process SIGKILL reproduced the state transition. Recovery after the ten-second deadline permanently preserves the original foreground failure. In the first-signalled arm, a signed withdrawal suppressed a queued sender ticket and an unconsumed local ticket before further paid access. The fixture supplied local revocation knowledge. The stock close diagnostic retained two exceptions in each of A and B and one in each of C and D. [Process restart and grant ordering](../dec026-routed-watch-authority/README.md) · [Raw first-signalled arm](../dec026-routed-watch/early.json)

### Owner lifetime and relay capacity

One fixture coupon funded up to 16 distinct signals at each front until the current signed publication expired. On five fronts the owner spent **100 of 128** authorizations, comprising 15 ordinary setup requests, 80 paid reads and five separate grants. The relay pushed 80 wakes. The owner sent zero application frames on the five wake links, retained 16 distinct inbox records after reopen, and acknowledged all 80 replica deposits. Each of the 80 persisted ticket reservations was reconstructed before emission. Expiry, withdrawal, duplicate binding and the seventeenth request were rejected. The deposits retained short original expiries. The arrivals span 6,300,105 ms of injected time on a seven-day signed lease. The final physical run took 73.774 seconds. Ordinary service was local and WSS carried the wakes. This evidence depends on an issuer offering a bounded lease-priced grant. [Owner receipt](owner-lifetime-reopen.json)

An earlier setup used a lease with only a minute of slack for creating five issuers. With concurrent capacity checks, setup consumed that slack and the last request would have exceeded its lease; the fixture stopped at its original expiry assertion. The corrected setup uses the desktop's seven-day signed lease, keeps the full arrival span, and still checks every original request expiry. [First shorter-lease receipt](owner-lifetime.json) · [Seven-day rerun](owner-lifetime-seven-day.json)

| At one origin | Population exercised | Reopened encrypted file |
| --- | --- | ---: |
| Sender receipt watches | 334 representative active records with 334 spent bindings | 363,970 B |
| Sender upper limit | 512 representative active records with 2,048 spent bindings | 832,303 B |
| Publication grants | 382 genuine, simultaneously live, signed and paid registrations from one issuer | 505,542 B |
| Publication upper limit | Same 382 granted scopes with 6,112 synthetic spent signal slots and 1,666 synthetic retired coupons | 1,039,837 B |

The original 128-sender table applied an individual wallet limit to the whole relay. These per-origin bounds preserve the wallet limit. A real paid deposit and its committed ACK were recovered behind 1,017 unrelated signed withdrawals. The publication authority rejects grant 383 at full occupancy, preserves retired coupon bindings and reserves space for all promised emissions on admission. Compact digest storage preserves legacy hex event ordinals. The upper-limit snapshots measure storage representation. Full-process memory, snapshot-write cost under mixed load and unattended issuer renewal remain open. [Sender source and storage](../dec026-routed-watch-authority/capacity.json) · [Publication grants and occupancy](publication-capacity-compact.json)

### Sender-only registration forecast

The 997-good workload already allowed 47,878 bytes for each of the 1,670 standalone sender watches and 1,910 publication watches. Removing the former credits 79,956,260 B once. Ten genuine publication registrations measured 73,848–73,874 B. Repricing all 1,910 at the largest observation costs another 49,652,360 B. Five bundled deposits cost 12 B more than five standalone deposits in the matched sample. Charging that difference on each of 334 offers costs 4,008 B. The larger of the paired deposit and whole-mailbox penalties is used. Owner funding and service time get zero credit. Other ordinary RPCs retain historical prices in this comparison. [Original cumulative forecast](../dec026-gap-preflight/workload.json) · [Observed publication installations](publication-route-reopen.json) · [Reducer and all retry cases](workload.json)

| Origins without usable signed coverage | Prior remaining | With bundled sender registration | Projected MiB/good |
| --- | ---: | ---: | ---: |
| One | −8,184,308 B | +22,115,584 B | 1.4788 |
| Two | −21,289,652 B | +9,010,240 B | 1.4914 |
| Three | −35,628,956 B | −5,329,064 B | 1.5051 |
| Five | −61,858,996 B | −31,559,104 B | 1.5302 |

For one missing origin, 128 interrupted installations reduce the projected margin to 2,570,544 B, including extra feed dwell at the original rate floor. With the full feed spanning six wall-clock hours, the sender-only estimate is already **23,078,460 B over before reconciliation**. Baseline prices, 997 successful operations, timing, resource ceilings and publication coverage are assumptions for the arithmetic. Each failed transfer remains chargeable. A recovered late offer contributes no extra good operation.

### Why fallback still blocks the decision

If an origin committed a still-live deposit that nobody else saw, four honest peers can return exactly the same observations whether that deposit exists or the mailbox is empty. A valid cached copy of the origin’s own signed history resolves the ambiguity. If every authenticated copy is missing, each affected scope must remain pending or obtain current authorized service. One synchronized cohort needs 146 fresh private calls under the current API. That takes 438 discovery units against a maximum of 360 in any ten-second interval even with favorable window alignment. Two missing origins need 290 calls and 870 units. These are whole-cohort costs, not a prediction that every foreground offer fails. Independent protocol/privacy acceptance and native transport accounting remain outstanding. [Coverage, rate and deadline conditions](../dec026-gap-preflight/README.md)

### Reproduce

From the repository root, build the workspaces and run the local diagnostics with Node 24. The route requires permission to bind loopback WSS. The raw arm receipts retain their source revisions. The budget reads committed receipts and emits deterministic JSON.

```sh
npm run build
node --import tsx scripts/dec026-publication-watch-route.ts
node --import tsx scripts/dec026-publication-watch-lifetime.ts
node --import tsx scripts/dec026-publication-watch-capacity.ts
python3 -B scripts/dec026-routed-registration-budget.py
python3 -B scripts/dec026-publication-bundle-budget.py
python3 -B -m unittest discover -s scripts -p 'test_dec026*.py'
```

## Comparison fixed before measurement

The previous bounded one-origin recovery model exceeded 1.5 MiB/good by 8,184,308 B across 997 good operations. Retain the five independently authorized fronts, original deadlines and complete accounting for failed work. Test whether a funded sender watch can travel with its original deposit and remove a separate protected transaction. A successful offer needs a durable exact deposit, an independently funded, current, exact active grant and a sender-verified fresh confirmation. The recipient's signed ACK must still be obtained separately. Compare the same ordinary deposit plus an independently funded standalone watch against the combined route. Count encrypted stream traffic on both hops, successful and failed calls, before/after durable state, timing and genuine admissions. Explicitly record any differences from ordinary discovery, shaping, workload sizes or wall-clock coverage.

Also measure the separate publication watch that remains in the workload. Bind the watch to one real signed leased index and one front, to an independently verified coupon and a maximum of 16 signals. Reopen its durable state between logical arrivals over the 6,300,105 ms source cohort floor. Reject expiry, withdrawal, wrong authority and the seventeenth emission. Keep owner spending at or below 128 across the five-front lifetime. The injected application clock measures expiry and spend behavior; no elapsed-time or idle-resource pass can follow from it.

Feed observations back into the existing 1,670-sender and 1,910-publication workload. Keep the 997-good denominator, older evidence, token budgets, baseline dwell and native packet gate. Use paired ordinary-deposit marginal bytes against the previous ordinary-deposit term; keep the two historical standalone allowances separately identifiable. Include cases with incomplete replacement, extra retries, and further missing origins. A finite route can supply prices and expose failure modes. Whole-workload latency, source policy, independent native accounting and privacy acceptance remain required for a prototype GO.

The owner allocation applies to a single owner. The forecast needs 382 independent publication grants retained per origin (334 offers plus two initial publications for 24 pairs). Exercise that full population at one origin, including overlapping leases, without charging one owner's wallet for all clients. Use a single real blind issuer for the origin, the same finite encrypted registry and its byte bound, fresh signed publication authority per grant, replay and overflow refusals, retirement only at signed expiry and retained spent-coupon bindings. Record physical snapshot size and time. This is a local capacity control, separate from the five measured WSS installation prices.

# Service time and headroom at 1.5 MiB/good

DEC-026 remains **NO-GO**. A static schema dictionary removes recurring roster downloads and puts the modeled healthy core below the revised byte limit. In the tightest scenario it leaves 23,399,632 bytes across 997 good operations. Charging only the characters of the tokens that would have to enter the managed wallets leaves **9,057,440 bytes**, about 0.58% of the budget. The native guarded comparator measured 4.721 MiB/good and completed three of four content exchanges. The static carrier has only been exercised on isolated paid lookups. [Decision](../../../../delivery/decisions/DEC-026.md) · [Native runs](../dec026-revised-budget/README.md) · [Reproducible calculation](result.json)

## Wall clock and the cost of a periodically refreshed roster

The previous 30-minute sensitivity understated the elapsed time required to service these RPC counts. Each accepted operation consumes three entry units and two destination units. The relay limits each backend source address to 60 units per window. Every worker entering a given loopback relay shares the proxy’s source address. The three entries together can serve 180 units per window. Each relay needs at least 60,001 ms between consecutive window starts. To allow favorable phases we credit two entire windows at the boundaries for free. With R healthy RPCs, the conservative entry span in milliseconds is `60,001 × max(0, ceil(3R / 180) − 2)`. The five-destination bound is weaker. These bounds apply to the existing fixture topology with cold discovery on every request. [Proxy](../../../../packages/eval/src/client-held-integrated-network.ts) · [Workload placement](../../../../packages/eval/src/client-held-integrated-resources.ts) · [Relay source key](../../../../packages/relay/src/server.ts) · [Limiter](../../../../packages/relay/src/rate-limiter.ts)

If each live process periodically downloads a full roster every 30 seconds, the healthy burst exceeds the budget even with zero additional target searches at the observed 14,161-byte price per download. The 30-second choice describes that roster distribution design. Each operation still independently challenges its chosen relays. [Roster trial](../dec026-public-roster-control/README.md) · [Paid lookup with matched roster](../dec026-joint-preflight/README.md)

| Placement | Additional target searches | Healthy RPCs | Minimum entry span, minutes¹ | Minimum downloads at 30 s | Budget remaining at observed roster price |
| --- | --- | ---: | ---: | ---: | ---: |
| Burst | None | 26,974 | 448 | 20,832 | −48,402,114 B |
| Burst | All 334 | 28,644 | 476 | 22,208 | −142,712,000 B |
| Nominal, equal speed | None | 28,234 | 469 | 9,232 | +59,411,186 B |
| Nominal, equal speed | All 334 | 29,904 | 497 | 9,848 | −24,136,340 B |

¹ Rounded down to whole minutes. The estimate counts the eight relays during the full span. Each requester/owner pair contributes only during its supported lifetime. For burst, all 16 desktops are known to be present between the end of each rollover batch and the end of the last batch of that lifetime. The reducer takes the larger of that bound and the sum of per-pair desktop bounds. It counts only refresh completions strictly inside each interval. Bootstrap, unsuccessful refreshes, target faults and background work are excluded. At this sample price, the smallest integer periods that escape the count-based rejection are 36, 55, 21 and 37 seconds respectively. Passing this calculation cannot establish a full traffic budget or a deadline. [Reducer](../../../../scripts/dec026-roster-service-time.py) · [Boundary tests](../../../../scripts/test_dec026_roster_service_time.py)

## Static schema with fresh authorization

A 931-byte compiled dictionary contains public protocol vocabulary. It carries no current relay identities, keys or permissions. Across five destinations, paid lookups with fresh signed metadata and compact DATA used 47,867–47,870 encrypted TCP bytes for a whole exchange. Every passing operation retained independent entry/destination eligibility, all three entry and two destination charges, and one genuine application admission. The reducer checks both proxy sides through natural closure and charges the largest paired marginal of 6,314 bytes on each RPC across the initial static capture and an independent 655-assertion extended-carrier repeat. It retains the higher sampled setup allowance per method and the measured descriptor-length adjustment. The control includes 15 completed arms and five rejected fault arms. [Independent repeat](extended-repeat.json) · [Static carrier and receipt](../../../evals/dec026-static-metadata/README.md)

| Placement | Additional target searches | Projected core MiB/good | Bytes available for everything else |
| --- | --- | ---: | ---: |
| Burst | None | 1.343 | 163,685,102 |
| Burst | All 334 | 1.420 | 83,727,172 |
| Nominal, equal speed | None | 1.401 | 103,357,562 |
| Nominal, equal speed | All 334 | 1.478 | 23,399,632 |

The desktop API is a separate network edge. Every imported genuine token contributes 472 ASCII bytes in its HTTP request body. Each fresh owner initially imports 128 and each requester 256. For each identity we take the larger of that initial import and its necessary distinct admissions. We exclude recipient ACK writes from the paid count. This assumes sufficient per-identity issuance for the modeled work and charges neither JSON framing nor unused later top-ups. The minimum token bytes for the four rows are 13,065,904, 13,854,144, 13,553,952 and 14,342,192. Including them raises the four subtotals to **1.356, 1.433, 1.414 and 1.491 MiB/good** respectively. The last row has about 8.87 KiB per good left for every remaining cost. [Initial and subsequent HTTP imports](../../../../packages/eval/src/client-held-integrated-resources.ts) · [Refill sizes](../../../../packages/eval/src/client-held-integrated-fixtures.ts) · [Token format](../../../../packages/node/src/blind-admission-wallet.ts)

These four figures use 997 good operations and zero roster transfers. They still require measurements of background and failed operations, content, process and policy traffic, and any larger metadata classes. The original fixed-slot control rejected a valid oversized signed response. Five destinations with the configured descriptors give a measured price for those shapes only. A follow-up selects an extended raw slot solely by phase and original length. The previous oversized signed response completed in 69,393 TCP bytes. Two equally long valid small responses compressed to 848 and 3,910 bytes, and only the former fit its fixed slot. Shape-dependent availability and the frequency of extended responses still need pricing. [Extended carrier](../../../evals/dec026-extended-metadata/README.md)

## Why the requester still runs out

Ordinary status checks all live requester publications at five independent fronts. On a 48-offer lifetime, setup, publication, search and deposit already spend 415 authorizations. Sixteen inbox rounds cost another 680 or 760, followed by 80 for one sender-ACK round per mailbox. That totals **1,175 or 1,255 against 1,024 issued**, before any additional search, content, retry or background work. The full owner baseline uses 95 of its 128 authorizations. Even waiving all 17 initial five-front publication reconciliations would save only 85 and violate the current conflict and tombstone checks. A successful sender ACK can avoid subsequent polling rounds. The counts here already assume just one round. [Funding and placement](../dec026-joint-preflight/README.md) · [Publication ordering](../../../evals/v04-dec026-publication-readback-model-2026-12-05.md)

In a separate real-store test the requester exhausted a genuinely configured wallet. Its separately funded outgoing ACK became durable, the public runtime reported zero errors, and a valid unsolicited deposit at the fifth front remained unread. Refilling the original inbox wallet with five real tokens revealed the deposit and produced one durable incoming receipt and ACK. Restart and another funded scan produced no duplicate. That distinguishes the authorization failure from transport loss and from a remote store that never received the deposit. [Control, assumptions and receipt](../dec026-paid-inbox-coverage/README.md)

## Content response ordering

In the guarded native run, the owner retried 442 ms before the requester's reverse poll reached the destination. An eight-arm WSS control reproduced a first-attempt refusal when the client sent the original request before registration. Waiting for the exact poll registration let the first grant deliver the original content and become durably used before the ten-second deadline. Current product clients cannot observe that registration. A prospective signed readiness marker achieved the ordering in the fixture, and cancellation immediately after the initial request was acknowledged reproduced the refusal. The receiver must keep its reverse poll alive for the grant. Missing, expired, withdrawn and cancelled markers prevented the initial send. [Ordering, cleanup and evidence](../../../evals/dec026-requester-prearm/README.md)

The marker costs 22,426 additional DATA bytes across the two hops per marked poll and saves zero admissions. Timing and the extra reply are visible. This control uses an independently configured wallet and isolated prospective transport handlers. It establishes a cause and a possible repair. Adoption still requires pricing and privacy review, and the last native result remains three of four content exchanges.

## Requester issuance decision

An owner-approved comparison at **1,536 genuinely issued requester authorizations per full lifetime** would preserve the five independent scoped fetches. The highest modeled lifetime needs 1,255 before extra target searches, and 1,335 if all sixteen target lookups miss. A 1,280 inventory would run short by 55 in the latter case. A 1,536 inventory would leave 201 for content, background and retries. Those costs still require measurement. The current issuer already works in increments of 256 with at most 256 available in the wallet at once. Such a comparison would change the lifetime issuance formula, charge additional issuance/import work and retain the independent relay rate limits and 128 owner allowance. It requires a separate owner decision. [Inventory formula](../../../../packages/eval/src/client-held-integrated-fixtures.ts) · [Issuer and wallet initialization](../../../../packages/eval/src/client-held-integrated-resources.ts) · [Wallet capacity](../../../../packages/node/src/blind-admission-wallet.ts)

The counter replay also tests whether a funded requester can finish in time. A 17-publication mailbox needs 101–106 cold RPCs. The most favorable historical starting state had room for 84 in the baseline and 81 in the guarded run. An ideal limiter-only control admitted all 106 by preserving capacity before overlapping resets. [Deadline and pacing evidence](../dec026-mailbox-deadline/README.md)

## Reproduction

From the checkout root, replay the numeric receipts and check the boundary tests:

```sh
python3 -B scripts/dec026-roster-service-time.py | cmp - docs/handover/2026-12-06/dec026-roster-service-time/result.json
python3 -B scripts/dec026-joint-preflight.py | cmp - docs/handover/2026-12-06/dec026-joint-preflight/forecast.json
python3 -B -m unittest discover -s scripts -p 'test_dec026*.py'
```

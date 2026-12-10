# DEC-026 foreground delivery during an unrelated outage

## Decision

**December 8 decision. The controlled repair passed the ten-second foreground check at 7.764 s. DEC-026 remains NO-GO.** A cache receipt was late in both arms. With the old adapter the recipient saw a signed wake and its paid read returned zero records. With the repair, the relay exposed the already committed deposit to its authenticated read handler before sending the wake. That same paid read returned the exact original. The fourth source's placement receipt stayed unavailable. Three distinct placement receipts, all four reachable recipient ACKs, the independently funded sender proof and the reopened local stores were verified. The six-second warm target was missed by 1.764 s. The repaired singleton had zero receipts or recipient inbox items at the original deadline. After the same origin returned, its requester verified the exact ACK at 19.001 s and reopened state at 19.051 s. [Old control](route-visibility-old-reachable.json) · [Repaired control](route-visibility-repaired-reachable.json) · [Singleton control](route-visibility-repaired-singleton.json)

The earlier full-feed and public-reanchor runs both delivered when four placements were reachable. The request whose only paid copy was on the stopped origin missed its original deadline in both. The repairs below are preflight candidates. The original owner budget is 128 authorizations and the byte limit is 1.5 MiB per good primary operation.

| From original offer | Four reachable placements | Only placement on stopped origin |
| --- | ---: | ---: |
| Full feed, exact sender proof | 7.717 s | 17.980 s |
| Full feed, both client stores reopened | 7.803 s | 18.051 s |
| Compact feed with public anchors, exact sender proof | 7.798 s | 17.683 s |
| Compact feed with public anchors, both client stores reopened | 7.887 s | 17.752 s |
| Placement receipts at original ten-second deadline | 4 | 0 |

An origin went offline before the reachable offer. In the singleton case the origin stopped just after its durable deposit, before it could return placement evidence or trigger the owner. Its four peers expressly refused new deposits under the fixture's owner limits. It stayed offline for another ten seconds. These are different failure mechanisms and the two pairs supply no p95 estimate. Each ran five genuine target lookups, charged failed contacts and used the original eligible owner and requester for protected reads. The requester verified the real recipient's ACK. The full-frame arms consumed 2,249,568 B and 1,802,434 B across both private RPC hops and the full common-feed lifecycle through recovery. The public-anchor repeats consumed 2,254,716 B and 1,779,466 B. Neither pair contributes goods to the frozen workload. The controlled negative approach to the missing origin was one explicitly paid scope probe, independent of successful delivery. [Methods, timestamps and per-hop receipts](route-method.md)

### Why it happened

1. **One missing source held up every mailbox.** Each entry's old five-source queue waited for a valid row from every origin. The diagnostic now flushes each public round after 150 ms, on a one-second cadence. Four valid rows can wake the correct clients. An empty fifth slot reports a lack of local evidence. All 16 clients kept its historical gap after the source returned. Five consecutive late arrivals on the designated custody link also left exactly five rows missing there without blocking the next genuine receipt. [Late-source control](feed-late.json)
2. **The notification could disappear after a durable deposit.** A process killed after the original commit lost its volatile callback. Retrying the paid deposit returned its duplicate without scheduling that callback again. A candidate rebuilt the obligation from the original paid journal, preserved the earned ordinal across a second interruption, and emitted the signed row once. Reopening gave one inbox item and one original ACK. Withdrawal, wrong epoch, altered history and missing-record controls refused. A 256-byte signed commitment bound the archive page to 600 actual signed rows. The interval used controlled time and one source. The separate routed restart reopened the known publication and read its journal. [Source evidence](source.json) · [Retained public archive](source-archive.json)
3. **A valid late receipt could undo displayed delivery.** Replaying a genuine placement receipt on the original encrypted outbox changed its state from `acknowledged` to `queued`, although the exact ACK survived. A candidate store repair retains placement evidence and derives the latest generation's terminal state from its authenticated ACK. It also recovers a previously regressed snapshot on reopen. Both stock and patched disposable copies passed the 14 original tests and three distinguishing cases with their expected outcomes. Stock application code on this branch retains the defect. [A/B results](receipt-candidate.json) · [Candidate patch](receipt-state.patch)

### What the feed costs

The full-frame control resumed a missing-at-start source at round 2. Sending a full anchor only every 32 rounds delayed that same source until round 33. The revised feed publishes a full source anchor on initial publication, return from silence and every fourth round. An entry sends its desktops a new full five-slot batch when it learns a new source epoch. In the measured case this restored verification on round 2. Normal healthy ticks cost 19,506 B and a periodic source anchor tick costs 19,746 B, averaging 19,566 B/s. The four-origin cover and positive ticks both cost 18,760 B. These are encrypted socket-stream bytes on loopback. Independent entries can observe different holes under asymmetric delay. [Full arm](feed-full.json) · [Periodic-anchor arm](feed-compact.json) · [Revised arm](feed-reanchor.json)

At historical dwell, reserving 36 archive commitments to three caches and 16 readers, one extra interval reread, and two additional desktop anchor announcements leaves the two-unusable-origin, one-hit case **69,256,185 B over**. At the favorable service floor that case has **7,455 B left**. A second hit leaves the favorable case 162,153 B over. The model exposes full-history reread sensitivity separately. The original owner-lifetime control used 100 of 128. No authorization or foreground-success allowance was increased. [Workload and assumptions](workload.json)

### Smaller public hints and fewer cache replies

Each origin publishes four fixed-size hints per tick. The five origins send them to three entries, and all 16 desktops receive all five rows. That makes **95 transmitted copies of an origin row per second**. Going from a 32-byte wake HMAC to a 20-byte public prefix saves 48 bytes per row and **4,560 encrypted bytes every ordinary healthy tick**. Both widths kept the original signer's full 64-byte Ed25519 signature on the applicable versioned row, the four-slot cover geometry and the one-second cadence. Genuine signed rows, absent sources and deliberate prefix collisions were tested. An ambiguous prefix stays pending. Eligibility, a separately funded private read and the exact recipient ACK still determine delivery. This is a new public record format and needs independent privacy review. [Matched 31-link observation](selector-first.json)

A second experiment returned one 65-byte cache receipt for two scheduled ticks on each of the five designated links. The receipt binds the epoch, both ordinals, a two-bit presence mask and the hashes of the exact signed rows actually stored. The source also needs its private full 32-byte obligation, scope, ordinal, slot and signed row digest. The eight-tick comparison measured **3,680 B versus 1,860 B** of return traffic on the same links. The observed saving is **227.5 B/s**. A delayed duplicate cost another 93 B and missed its deadline. A first-position member of a pair may wait an additional second for custody. [Method and fault controls](selector-custody-method.md) · [Measured returns](selector-custody-pair.json)

Together the two measured changes project **14,778.5 B/s** for the healthy common feed including periodic source anchors. The following margins use the original 997-good workload, charge one additional late receipt, and retain each row's priced private recovery. Positive numbers are bytes under the approved limit.

| Same private workload | At its historical feed duration | With feed active all six hours |
| --- | ---: | ---: |
| Healthy, before reconnect | +61,414,451 | +6,453,622 |
| Both archives verified, one original hit | +43,419,554 | −11,541,275 |
| One archive pending, one covered hit | +30,122,000 | −22,178,699 |
| Both archives unusable, two original hits | **+17,615,419** | **−32,911,860** |

The earlier six-hour sensitivity **before private reconciliation** has 3,071,381 B left after the same late receipt. Its numerator differs from the fully charged outage rows above. With two unusable archives and two true hits, the same paid work fits through 19,372 active feed seconds (5 h 22 min 52 s). Running it for all six hours would require saving another 1,524 B/s on average. The host measured each component on loopback. A long mixed run, churn frequency and physical packet overhead are unverified. [Reproducible forecast and six-hour sensitivities](selector-workload.json)

### First paid run with both changes

The first reachable offer using both the 20-byte selectors and paired custody receipts **failed the prespecified foreground check**. Four destinations committed the deposit. Three supplied signed placement receipts. The requester verified the exact recipient ACK at 7.491 s. At ten seconds, the recipient still had a pending ACK and the driver had not verified the required reopened state. Its foreground RPCs cost 1,588,664 B, its recovery RPCs another 147,741 B, and the full feed lifetime cost 330,605 B. The singleton also failed its original deadline. Its first verified sender proof arrived at 17.797 s after reopening the stopped origin. [Reachable receipt](route-selector-pair-reachable.json) · [Singleton receipt](route-selector-pair-singleton.json)

The recipient saw origin 2's signed tick 3 through entry 0. Its designated cache at entry 2 confirmed only tick 4 in that pair. The source correctly withheld its placement reply. The stock private read handler in this fixture used a separate in-memory mailbox view, which the adapter refreshed only when the placement handler returned. The recipient could see the genuine notification before that read handler could see the durable deposit. The owner read completed on the wire, then failed the caller's exact-content check. An opaque successful RPC did not establish delivery. The initial trace did not record the arrival instant on the designated edge and cannot distinguish network delay from local scheduling.

The frozen comparative driver waits for all four reachable ACK replies before it clears the recipient's pending ACK. The stock runtime clears that pending entry after the first validated ACK response with the right reference. The stronger fixture rule explains why three placements and a real sender proof can coexist with a failed comparative result. The first run earned no retroactive foreground credit. [Stock recipient behavior](../../../../packages/node/src/client-held-runtime.ts#L1504) · [Timed route driver](../../../../scripts/dec026-outage-route.ts)

### Where the six seconds went

The same origin supplied the first verified sender proof in both reachable runs. The following times are measured from the original offer.

| Stage on that origin | Full feed | Public reanchor |
| --- | ---: | ---: |
| Five selected target results settled | 1.713 s | 1.686 s |
| Paid deposit durable | 2.846 s | 2.808 s |
| Owner received the public hint | 3.256 s | 3.223 s |
| Owner received the exact private deposit | 4.858 s | 4.870 s |
| Recipient ACK durable on this relay | 5.850 s | 5.826 s |
| Requester received the public hint | 6.242 s | 6.209 s |
| Requester verified the paid ACK proof | 7.717 s | 7.798 s |

The final replica ACK replies had already arrived by 6.411 s and 7.237 s respectively. Removing that join would have saved zero time on either observed path. Even eliminating both waits for a public notification on the winning origin would have left roughly 7.000 s and 7.088 s. Faster feed delivery alone cannot explain or close this warm gap. The next latency lever is duplicate route setup between protected actions, subject to current identity, expiry, consent and per-action cryptographic checks. [Full trace](route-reachable.json) · [Reanchor trace](route-reanchor-reachable.json)

### Qualification still required

The positive routes exceeded six seconds by 1.803 and 1.887 seconds. The stock three-placement condition and durable signed ACK are independent. Treat a successful scoped delivery, current scoped reads, source history completeness, and the desktop evaluator's local HTTP visible result as distinct measurements. The paired fixture did not exercise the desktop HTTP endpoints. If both archives lose their history, 290–292 original scoped recovery calls still require 870–876 discovery units, while the three entries can supply at most 360 over ten seconds. Signed history or later background repair can resolve pending obligations. The original foreground deadline stays fixed. Immediate recovery of every client scope is a different service requirement from delivering an authenticated positive for this request. A permanent loss of the singleton's data cannot be recovered from an availability hint. [Previous two-origin recovery](../dec026-two-origin/README.md)

### Independent stock desktop check

The earlier GitHub test job expected HTTP 200 from channel creation with just one storage destination, although the desktop requires receipts from three distinct destinations. Two private entry relays cannot sign destination placement receipts. An isolated run reproduced the same HTTP 503. On a disposable copy we changed only the fixture topology to three independently funded destinations. Publication, search and initial offline delivery passed. Channel creation then returned three discovery rate-limit refusals, with retry delays of 24.36–24.42 seconds. The logs do not identify which hop exhausted its per-transport-IP quota. These were stock desktop runs. The disposable receipt-state repair and the experimental feed were outside both runs. [Focused receipts and fixture patch](ci-desktop-lifecycle.json) · [Original CI job](https://github.com/Planetary-e/resonance/actions/runs/47801815184/job/146569800205)

### Reproduce the comparisons

Use the repository's Node 24 setup and fixture CA. The wire controls use local TLS sockets and temporary keys. The following commands print fresh measurements or recompute the saved arithmetic. The first selector runs retain their input hashes for exact-checkout comparisons.

```sh
npm run build
node --import tsx scripts/dec026-outage-route.ts reachable --selector-pair-loss-old
node --import tsx scripts/dec026-outage-route.ts reachable --selector-pair-loss-visible
node --import tsx scripts/dec026-outage-route.ts singleton --selector-pair-loss-visible
node --import tsx scripts/dec026-outage-source-audit.ts
python3 -B scripts/dec026-outage-receipt-candidate.py
python3 -B scripts/dec026-selector-budget.py
```

## Paired diagnostic fixed before measurement

Keep the original ten-second operation deadline, the six-second warm target, 1.5 MiB/good, 128 authorizations per owner and original individual funding. Compare an actual foreground request with reachable eligible copies and an unrelated unavailable origin against an original request whose only committed copy is on the origin that stops. Record exact offer time, accepted placements and returned custody separately, original recipient and sender ACKs, durable client state, local visibility, all protected calls and transfer phases through later repair. An authenticated positive can trigger per-request service while any missing interval remains independently pending. Recovery after deadline never converts a failed foreground offer into a good one. Do not add these two offers to the frozen 997 denominator.

The existing common-feed assembler waits for every source before forwarding to any desktop. Exercise a per-entry fixed public flush deadline, independent of tickets and wallets. Each desktop receives all five fixed-width slots on each tick. An unavailable source emits nothing; the entry supplies an explicitly unverified missing slot. It conveys no assertion about absence. Charge all cover, all links and resumed operations. Sources may return with a fresh current record while the earlier gap still requires independently authenticated history. Cover and hit wire lengths within each arm must match. First use the original full 208-byte signed records for the independent slots. Then compare a compact representation with the exact same authentic record, predeclared full anchors and an explicit gap-aware receiver. Price either representation separately. Keep source commit, per-origin coverage and global evaluator qualification separate.

Also check that the original durable deposit journal can reconstruct an outstanding notification obligation after a real process stop before scheduling or volatile queues; require exact retry, withdrawal and expiry handling. Keep implementation and measurements in diagnostic fixtures. All failures and spend remain visible.

### Follow-up fixed after the periodic-anchor control

An origin missing the first full anchor stayed unverifiable on compact rounds 2–32. Compare a third encoding under the same absence schedule. On each of the 15 source links, send a full signed anchor on first publication, after source silence, and every fourth public tick thereafter. Each entry reconstructs the original signed records. On the 16 desktop links send a full five-slot batch only on the first tick or when the entry acquires a previously unknown source epoch. All other batches retain five compact slots. Every decision uses public source and connection state only. The first current record verified after recovery may trigger service. Earlier missing records remain unresolved. Test a late burst on the designated custody edge as well as clean source silence. Count its missing records, late bytes and all resumed custody traffic.

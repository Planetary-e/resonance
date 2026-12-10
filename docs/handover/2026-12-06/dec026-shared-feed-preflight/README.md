# DEC-026 shared-feed preflight

The follow-up paid sender-read comparison is complete. Median confirmation fell by 916.5 ms and all four early deliveries finished within six seconds. The five recipient ACK replies now account for nearly the entire healthy completion time. [Early receipt timing, recovery and budget](../dec026-early-receipt/README.md)

**Keep the two-slot push feed. DEC-026 remains NO-GO for the private-session prototype.** All eight requests reached durable sender confirmation through the original relay client. The slowest took 126.566 seconds from offer, including its wait for discovery capacity. The signed feed comparison kept the original 1.5 MiB/good limit, 128 authorizations per owner, original requester inventory, and ten-second active deadline. The client continues to verify its own publications periodically. Incoming delivery and sender receipts each have a relay-initiated wake and an independently authorized data path.

## What the two batch sizes bought

Eight pairs offered work together. Each request was stored on five independent fronts. Each recipient durably received it and issued the original ACK to every front. Receipt wakes then competed for slots on the same feed. The sender read one exact ACK from a front that signaled and committed it to the original encrypted outbox. All five receipt notifications still occupied feed capacity. Completion below means both sender confirmation and the last of the five relay ACKs, timed from the common offer.

| Per destination per second | Steady encrypted TCP bytes/s across 31 links | Completion range | Completions within 6 s | Completions within 10 s |
| --- | ---: | ---: | ---: | ---: |
| Two 64-byte cells, one sealed wake per cell | 20,566 | 5.072–8.107 s | 5/16 | 16/16 |
| Four 64-byte cells, one sealed wake per cell | 32,726 | 3.542–4.221 s | 16/16 | 16/16 |
| Two 64-byte cells, two 32-byte tickets per cell | 20,566 | 4.123–4.315 s | 16/16 | 16/16 |

Each row covers two independent eight-pair runs. All 31 loopback TLS streams closed naturally in each run. Each entry forwarded all five destination signatures and public headers to every connected client. All sixteen desktops verified byte-identical batches and tested a 165-watch workload. The healthy wave used 40 paid deposits, 40 paid inbox fetches and eight paid sender receipt reads. All 40 exact relay ACKs and all eight sender outboxes were verified after reopening storage in every run. The ordinary data operations in this full-geometry comparison used the real stores and configured admission in process. WSS carried the feed itself. The 6 s column is a descriptive warm-latency comparison; the integrated workload has its own percentile gate. [Signed run data](wave-runs.json) · [Cross-checks](result.json)

A payload-free ticket is a 32-byte HMAC under a distinct secret for one grant, front, generation and direction. The receiver precomputes the grant's sixteen possible tickets and checks incoming slots locally. A match can schedule one targeted reconcile. An unknown ticket, an expired scope or a consumed ordinal cannot authorize a read. Each retry consumes a new emission ordinal. The receiver persists pending reconciliation before handling a matched ticket. In the two runs, precomputing 42,240 tickets across sixteen simulated desktops took 414–423 ms and increased the single process's sampled RSS by about 5.1 MB. This stress population assigns 165 watches to every desktop; the budget model uses the actual owner/requester mix. The cost of deployed key distribution, multi-writer spending, mobile power, crash-safe cap renewal and full application memory remains open. Disclosure of a grant key would allow recognition of tickets in retained batches. [Ticket and signature controls](ticket-guards.json)

## Actual private RPCs and source capacity

A separate one-front control routed recipient fetches and original ACKs through the existing relay client and real two-hop relay servers. For eight deposits, the slowest commit-to-durable-relay-ACK time was **4.101 s with two cells and 2.311 s with four**. Adding the sender's private ACK fetch on that same entry exposed a real refusal: the entry accepted 60 discovery units, and four sender outboxes stayed pending despite having available authorizations. With two fixed entries, all eight recipient inboxes and all eight sender outboxes completed, with the last sender confirmation 4.058 s after deposit commit. Each entry used 37 discovery units including its charged setup proof. Preserving the negative arm matters: increasing feed throughput cannot restore exhausted discovery capacity. [Receiver paths](../dec026-feed-wire/README.md) · [One-entry refusal](../dec026-feed-wire/tickets/README.md) · [Two-entry completion](../dec026-feed-wire/two-entry/README.md)

An eight-pair wave with five independently serviced fronts requires at least 128 fresh private RPCs under the current transport: five deposits, five targeted reads, five ACK writes and one sender confirmation per pair. This needs 384 entry discovery units. Three entries can supply at most 360 over a common ten-second interval even across favorable window resets. Reserving capacity before admitting work can spread the wave over time. Waiting belongs in elapsed throughput, and the original deadline still runs throughout active work. This cut applies to the all-five simultaneous cold wave. The original qualification mix includes publication and search offers. Its scheduler also distinguishes waiting for a permit from active latency and charges elapsed time across both. [Window assumptions and calculation](result.json)

### Five-front test through the original relay client

Sixteen desktops held the signed feed while eight pairs offered work at once. Three preassigned entries carried all 128 fresh private RPCs to five real destination relay servers. Each pair made five deposits, five recipient fetches, five signed ACK writes and one sender receipt fetch. All eight recipient inboxes and exact sender receipts survived reopening. The source gates recorded zero refusals. Two entries spent 169 and 145 discovery units across successive windows. The third spent 73. These totals include one setup probe per entry. The allocator reserved enough discovery capacity for an entire accepted operation. Every wait counted towards elapsed time.

| Clock or cost | Observed |
| --- | ---: |
| Active service once admitted | 2.281–3.338 s |
| Longest wait before admission | 123.632 s |
| Last durable completion from the common offer | 126.566 s |
| Completions within 10 s of the common offer | 4/8 |
| Signed feed during the wave, including closing | 126 ticks, 2,747,215 B |
| All ordinary RPC traffic after offer, excluding feed and setup | 14,787,291 B |
| Setup through final feed close | 185.807 s |

The feed continued transmitting while requests waited. All 31 feed streams closed naturally. All 648 short RPC connections closed, and three failed the stricter byte-accounting check. The protected data operations and the charge on every fresh route were real. The fixture preinstalled publications and wake grants, disabled entry and reply mixing, and used a single host with fixed entry choices. The scheduler conservatively held a full reservation while each operation ran, including units it had already spent. The measured queue time applies to this implementation and wave. The 384-unit calculation above explains why even perfect scheduling could not put all eight inside ten seconds with these cold calls. [Full path, corrections and reproduction](../dec026-paced-feed-path/README.md)

### What ordinary privacy timing changes

The original relay entry and reply mixes each use a 500 ms window. The ordinary client schedules private traffic with a 250 ms window and up to 250 ms of jitter. Restoring those settings changed the raw one-pair active time from 2.136 to **6.550 s**. With two simultaneous pairs it took **6.410 and 6.504 s**. All three exact sender receipts survived reopening and all protected calls succeeded. In the one-pair trace the last deposit reply arrived at 1.878 s, recipient fetches finished by 3.611 s, relay ACK writes by 5.175 s and the sender's paid receipt read by 6.536 s. Some front operations overlapped. These timings show where the active time went. These observations do not establish the mixed workload's warm p95. [Default-timing receipts](../dec026-feed-ordinary-timing/README.md)

A matched two-pair run combined the compact DATA representation with those ordinary settings. Both exact sender confirmations and all ten relay ACKs survived reopening. Active times were **7.462 and 7.337 s**. All five relay ACK replies had already arrived by **5.712 and 5.598 s** respectively. The remaining **1.750 and 1.739 s** were on the path through sender confirmation. All 160 offered compact RPC connections passed strict closure. Four raw comparator connections failed the strict check. [Combined compact and ordinary-timing A/B](../dec026-paid-rsc1/ordinary/README.md)

The next architectural comparison should move the paid sender receipt read earlier. Once the original request exists and a front confirms its deposit, the sender could lodge one authorized, expiring read for that exact receipt. That front would release the original recipient-signed ACK when it becomes durable. The other fronts would continue their independent fetches and ACKs. A trial must count the wait from the original offer, all held resources, misses if that front disappears, fresh funding for fallback, and the timing link visible to observers. The current relay answers a pending read immediately. A deferred reply is a proposed change to the protocol. None of the observed timings assumes that it works.

## What fits the byte budget

Each signed destination record contains a 16-byte public header and a 64-byte signature. Propagating the five signed origins through 15 inter-relay links and 16 desktop links costs **7,600 bytes per second** beyond the earlier cell-only model. Entry aggregation preserves those signatures. At the favorable all-cold service floor, after charging the compact RPC references and the signed feed, the remaining workload bytes are:

| Signed format | One paid sender receipt per mailbox offer | Five paid receipts per mailbox offer |
| --- | ---: | ---: |
| Two slots, including the packed ticket format | 217,455,592 B | 124,478,912 B |
| Four single-wake slots | 22,632 B | 109,734,848 B over budget |

The one-read and five-read references require at least 17,881 and 19,261 whole seconds respectively in the modeled burst. The four-slot, one-read case leaves less than the cost of one additional feed tick. The two-slot estimate still depends on grants lasting until the original lease expiry and on the chosen RPC representation. The one-front test observed about 186.4 kB per ordinary routed fetch/ACK pair, versus the 112,140-byte compact reference. Substituting that observed pair price for 1,670 pairs alone leaves **93.5 MB** in the two-slot, one-receipt case and **0.50 MB** in the five-receipt case. This is a sensitivity calculation across different carriers. All omitted operations, additional dwell, replay, failures and setup costs must fit before claiming the 997-good workload passes. Several ordinary RPC streams failed strict natural-close accounting. Feed-only stream measurements cannot qualify the complete physical numerator. [Signed workload forecast](../dec026-feed-budget/README.md) · [Substitution calculation](result.json)

### Repricing the whole mailbox path

The eight-pair run measured **1,848,411 B of ordinary RPC traffic per mailbox request on average**. For the same sixteen calls, the compact workload reference had charged 1,104,288 B. In the two-slot, one-sender-receipt comparison, the average sixteen-call mailbox chain must cost at most **1,755,353 B** at the modeled service floor. The budget denominator remains 997 good operations across publication, search and mailbox work.

A second matched test compacted the fixed Base64 ciphertext prefix on each private DATA transmission. Every original request, signed forward and reply was restored byte for byte before its ordinary parser, at both hops. Sixteen protected RPCs and 64 DATA transmissions per mailbox still took place. All deposits, paid reads, signed ACKs and durable outbox checks succeeded. In the one-pair test the ordinary TCP payload fell from 1,848,397 to 1,674,193 B, with one strict close failure in each arm. With two simultaneous pairs, all 160 offered-phase connections per arm passed the close check. Traffic fell from 3,696,867 to 3,348,435 B for the pair. The codec saved exactly **174,208 DATA bytes per mailbox** in both tests. The two-pair compact run needed four feed ticks versus three in the raw run. Including setup and feed, its observed saving was **163,933 B per mailbox**. This A/B demonstrates a byte reduction. The compact arm took longer. [Matched paid-path A/B and receipts](../dec026-paid-rsc1/README.md)

| Two-slot projections, with the other operations at reference prices | One paid sender receipt | Five paid sender receipts |
| --- | ---: | ---: |
| Original sixteen-call mailbox transport | 31.08 MB over | 124.06 MB over |
| Fixed-prefix mailbox transport | 27.10 MB remaining | 65.88 MB over |

Each substitution prices the sixteen-call chain for all 334 mailbox offers once. The compact row uses the highest measured mean across the three matched comparisons, 1,674,217.5 B. The four additional sender reads in the five-receipt case retain their old reference price. The 27.10 MB is about 1.7% of the budget. At 20,566 B/s the feed alone would consume it in about 22 more minutes. A modeled gap requiring 720 scoped reads across eight mature pairs would overspend by **22.50 MB**, even with the compact mailbox price. That scenario includes its wallet bytes and added feed dwell. These are conditional projections. No full mixed workload, independent packet reconciliation, or rollout/privacy qualification was executed. [Prices, denominator and calculations](result.json)

The next DATA representation with measured headroom is a nested envelope that removed 451,888 B across the same sixteen *payload shapes* in an isolated wire fixture. Its combined paid-handler control exercised lookup only. The results here use the simpler fixed-prefix carrier on actual mailbox operations. [Nested DATA shapes and paid lookup](../dec026-joint-preflight/README.md)

## Recovery and lifetime

For a client returning within a retained interval, the entry can replay the signed public batches to it. In a bounded test, each of three entries held **124,800 B** for 120 contiguous ticks. Sixteen desktops reconnected over fresh verified WSS and each verified all 600 origin records. The sixteen connections used **2,082,096 B** including all requests, replay data and natural closure. Six negative controls rejected a cursor outside the retained range, missing records, tampering and an epoch change. The 120 ticks represent two minutes of feed history generated on an accelerated clock.

Adding one such replay to the compact healthy projection leaves **25.02 MB** before additional dwell, authorized reads for matched tickets and other unmeasured work. This covers the transfer of the retained public interval. Production recovery still needs a trustworthy current head, crash-safe cursor updates and independently authorized reconciliation of actual matches. A longer outage can still require the expensive scoped recovery. [Replay measurement and failure controls](../dec026-public-replay/README.md)

An independent durable producer recovered a fifth-front singleton stored before its wake could be emitted. A reconnecting receiver replayed retained public batches. When its cursor was outside the retained range it performed five individually charged, authorized catch-up reads for its one known publication, including a deposit arriving during recovery. Withdrawal and expiry correctly left two requests incomplete. A separate 16-emission grant remained bound to an original 12-hour signed lease after six hours of simulated inactivity, then delivered a newly admitted deposit. The owner used one genuine fixture coupon; the request-specific sender permission used a different coupon after its original request existed. Continuous six-hour connectivity and a production wake authority have yet to be demonstrated. [Durable recovery](../dec026-feed-recovery/README.md) · [Lifetime and funding](../dec026-feed-recovery/authority.md)

The original mailbox store can reuse sequence numbers after compaction. This experiment saved cursor 3, compacted expired records, reopened the actual store, and committed a new live deposit at sequence 2. Resuming from 3 yielded zero events. The isolated repair also saves a private digest of the event at the checkpoint. The missing checkpoint event triggered bounded replay from zero. A separate assertion detected different contents at a reused sequence number. An independently increasing grant ordinal allowed the client to accept the new wake. Both original requests reached acknowledged state. This covers the demonstrated local compaction case. A fork, replaced data directory, legacy cursor without an anchor, or untrusted source still needs explicit gap handling. [Reproduced false-empty result and repair](source-cursor.json)

## Reproduction

Run from the checkout root with installed dependencies. Each geometry invocation runs one eight-pair wave with a new set of test credentials. For the frozen comparison the order was two, four, packed, packed, four, two.

```sh
node --import tsx scripts/dec026-feed-geometry.ts 2 --signed
node --import tsx scripts/dec026-feed-geometry.ts 4 --signed
node --import tsx scripts/dec026-feed-geometry.ts 2 --tickets --signed
node --import tsx scripts/dec026-feed-ticket-control.ts
node --import tsx scripts/dec026-feed-source-cursor.ts
python3 -B scripts/dec026-feed-preflight-summary.py
```

The timing and resource measurements are specific to their checkout, host and run. The reducer reproduces the numeric comparisons directly from the frozen JSON files. No product defaults, rate thresholds, or quotas were edited for this preflight.

# DEC-026 shared-feed preflight

**Advance the two-slot format carrying four single-use wake tickets per destination per second to the next qualification step. DEC-026 remains NO-GO for the private-session prototype.** The signed feed comparison kept the original 1.5 MiB/good limit, 128 authorizations per owner, original requester inventory, and ten-second active deadline. The client continues to verify its own publications periodically. Incoming delivery and sender receipts each have a relay-initiated wake and an independently authorized data path.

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

An eight-pair wave with five independently serviced fronts requires at least 128 fresh private RPCs under the current transport: five deposits, five targeted reads, five ACK writes and one sender confirmation per pair. This needs 384 entry discovery units. Three entries can supply at most 360 over a common ten-second interval even across favorable window resets. Reserving capacity before admitting work can spread the wave over time. Waiting belongs in elapsed throughput, and the original deadline still runs throughout active work. This cut applies to the all-five simultaneous cold wave. The original qualification mix includes publication and search offers. [Window assumptions and calculation](result.json)

## What fits the byte budget

Each signed destination record contains a 16-byte public header and a 64-byte signature. Propagating the five signed origins through 15 inter-relay links and 16 desktop links costs **7,600 bytes per second** beyond the earlier cell-only model. Entry aggregation preserves those signatures. At the favorable all-cold service floor, after charging the compact RPC references and the signed feed, the remaining workload bytes are:

| Signed format | One paid sender receipt per mailbox offer | Five paid receipts per mailbox offer |
| --- | ---: | ---: |
| Two slots, including the packed ticket format | 217,455,592 B | 124,478,912 B |
| Four single-wake slots | 22,632 B | 109,734,848 B over budget |

The one-read and five-read references require at least 17,881 and 19,261 whole seconds respectively in the modeled burst. The four-slot, one-read case leaves less than the cost of one additional feed tick. The two-slot estimate still depends on grants lasting until the original lease expiry and on the chosen RPC representation. The one-front test observed about 186.4 kB per ordinary routed fetch/ACK pair, versus the 112,140-byte compact reference. Substituting that observed pair price for 1,670 pairs alone leaves **93.5 MB** in the two-slot, one-receipt case and **0.50 MB** in the five-receipt case. This is a sensitivity calculation across different carriers. All omitted operations, additional dwell, replay, failures and setup costs must fit before claiming the 997-good workload passes. Several ordinary RPC streams failed strict natural-close accounting. Feed-only stream measurements cannot qualify the complete physical numerator. [Signed workload forecast](../dec026-feed-budget/README.md) · [Substitution calculation](result.json)

## Recovery and lifetime

An independent durable producer recovered a fifth-front singleton stored before its wake could be emitted. A reconnecting receiver replayed retained public batches. When its cursor was outside the retained range it performed five individually charged, authorized catch-up reads for its one known publication, including a deposit arriving during recovery. Withdrawal and expiry correctly left two requests incomplete. A separate 16-emission grant remained bound to an original 12-hour signed lease after six hours of simulated inactivity, then delivered a newly admitted deposit. The owner used one genuine fixture coupon; the request-specific sender permission used a different coupon after its original request existed. Continuous six-hour connectivity and a production wake authority have yet to be demonstrated. [Durable recovery](../dec026-feed-recovery/README.md) · [Lifetime and funding](../dec026-feed-recovery/authority.md)

The original mailbox store can reuse sequence numbers after compaction. This experiment saved cursor 3, compacted expired records, reopened the actual store, and committed a new live deposit at sequence 2. Resuming from 3 yielded zero events. The isolated repair also saves a private digest of the event at the checkpoint. A missing or changed event caused bounded replay from zero; an independently increasing grant ordinal allowed the client to accept the new wake. Both original requests reached acknowledged state. This covers the demonstrated local compaction case. A fork, replaced data directory, legacy cursor without an anchor, or untrusted source still needs explicit gap handling. [Reproduced false-empty result and repair](source-cursor.json)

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

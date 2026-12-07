# Partial outage foreground comparison

Measure one reachable-placement arm and one inaccessible-singleton arm. Use one original requester, one recipient, one current target lease, three private entries, five stable destination identities with independent funding, genuine owner publication watches, sender watches, independent durable feed custody and a fixed five-slot subscription for sixteen clients. Start the original ten-second clock before signing the request, reserving five deposit authorizations and sending the requester’s external target lookups. Preserve all failed contacts and reserved/spent counts. No test-only copy may stand in for an original mailbox result.

In the reachable arm, physically stop front 4 before the offer, try all five origins, preserve valid reachable placements, and react independently to each source-verified positive. One actual requester-funded read must return the exact committed owner ACK. Require at least three signed original placement receipts and reopen both local stores. In the singleton arm, healthy fronts 0–3 enforce their owner limit for new deposit work. Cut front 4 immediately after its one genuinely funded original durable commit, before activation, signal or positive write response; keep it stopped for an additional full ten seconds. An inaccessible-only request remains failed at the original deadline. Preserve the difference between these two fault start times.

On a common missing-slot observation, measure one independent attempt to reconcile the authorized missing publication while that origin stays down. A live positive can advance only its proven request. Keep each client’s gap history until an explicit signed scoped repair, and keep global historical continuity unknown. After the deadline, restore the same origin identity and original data under a separately timed background operation. Pay for exact owner read and, where required, ACK and requester proof on the real protected path. Count all attempted foreground and recovery RPCs, actual both-hop socket traffic and the common feed until the background work finishes. Report original outcomes separately from late recovery. This bounded comparison supplies no desktop HTTP, packet-capture or population percentile result.

## First routed observations

| Measurement | Four reachable placements | Inaccessible singleton |
| --- | ---: | ---: |
| Five selected target lookups settled | 1.713 s | 1.688 s |
| Actual front-4 outage relative to offer | −0.008 to 10.040 s | 2.880 to 12.911 s |
| Durable deposits at the original 10 s deadline | 4 healthy fronts | 1 on front 4 |
| Original signed placement receipts at requester | 4 | 0 |
| First original owner ACK on a relay | 5.763 s | missing at deadline |
| Exact requester-funded original ACK proof | 7.717 s | missing at deadline |
| Original acknowledged inbox/outbox reopened | 7.803 s | original deadline missed |
| Post-return scoped recovery completed | 13.005 s since offer | 18.051 s since offer |
| Foreground RPC attempts and both-hop TCP bytes | 20 / 1,701,556 B | 11 / 1,053,553 B |
| Later RPC attempts and both-hop TCP bytes | 2 / 147,739 B | 3 / 243,483 B |
| Common feed, including setup and close through recovery | 12 ticks / 400,273 B | 17 ticks / 505,398 B |
| Strict RPC close flags | 4 / 104 | 3 / 68 |

The reachable owner received all four matching funded tickets at 3.256 s and paid to read each indicated original. Four independent front ACKs committed. The requester matched its first sender ticket at 6.242 s and used its own authorization for the verified ACK lookup. All 16 clients retained front 4 as historically unresolved throughout both arms. Origin 4 returned a current empty owner scope and `not_found` for the reachable request after restart. An earlier gap in that origin’s history still requires independent authenticated evidence. The first reachable sample exceeded the 6 s warm threshold and met the original 10 s window; it supplies no percentile.

The singleton's four healthy destinations refused new deposits under their configured capacity limit. Independent journal inspection found the original only on front 4. A single missing-origin probe could not contact it. At original expiry, the requester had no receipt or exact proof and the owner had no copy. After restoration, the startup fixture scanned the genuine source journal, confirmed its current pending original, repaired its independently funded reserved sender grant and submitted its genuine pending deposit to the funded publication-watch service. The recipient then fetched the original and returned the signed ACK. The receiver’s current scope and sender’s immutable ACK were independently verified under a second ten-second deadline. General startup scheduling and every-scope enumeration are outside this fixture.

The source contexts used genuine pre-existing paid owner grants at all five fronts. Grant setup was local before the offer. All five requester deposit allowances were reserved during the original window in each arm. The reachable arm spent four original deposit authorizations, four funded target lookups, four owner reads and one requester proof; the returned origin subsequently charged one owner read and one requester lookup. The singleton arm spent five original target lookups and one deposit. It later charged one owner read and one requester proof. Each stock recipient ACK retained its normal signature and rate checks. Failed calls, remaining wallets and proxy traffic stay visible in the receipts, including transport errors. All measured RPC sockets independently closed on both sides. The full five-slot common feed cost 21,026 B per available five-origin tick and 20,232 B per four-origin tick in both samples.

The reachable arm also exposed a stock outbox state regression. A separately reopened copy of the exact acknowledged outbox accepted a byte-identical valid placement receipt and changed its top-level state from `acknowledged` to `queued`. Its signed replica count and exact original generation ACK stayed intact. Late placement should preserve terminal delivery state. This cloned-state diagnostic ran after the original result, with no extra network traffic.

At source `14787f3a` with Node 24 and built workspace packages, run `node --import tsx scripts/dec026-outage-route.ts reachable` or `node --import tsx scripts/dec026-outage-route.ts singleton`. The two JSON receipts include original and background scopes, verified target identity, per-round missing flags, source journals, wallet movement, grant and custody counts, socket measurements and module hashes. These are isolated loopback RPC and storage observations with a pre-existing public lease, configured admission and standing watches. They omit desktop HTTP, transport-level packets, population variance and measured mixed-workload authorization exhaustion. An earlier fixture passphrase refusal was retained separately; it sent zero foreground RPCs.

## Public reanchoring repeat

Run each original case once using the public reanchor encoding at `e8fcd26`. Keep both first receipts irrespective of end-to-end timing. All scope ownership, target checks, five-way paid attempts, independent custody, outage timing, original and recovery clocks, ACK verification and duplicate-receipt diagnostics are unchanged. Each source sends a full anchor at its first available round after a gap and every fourth round. Other available rounds can omit the reconstructible header. Record each actual tick and the offer outcomes separately.

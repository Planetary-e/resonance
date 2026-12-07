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

| Public reanchor measurement | Four reachable placements | Inaccessible singleton |
| --- | ---: | ---: |
| Five selected target lookups settled | 1.686 s | 1.743 s |
| Signed placement receipts at original deadline | 4 | 0 |
| Original requester proof / local stores reopened | 7.798 / 7.887 s | missed |
| Post-return scoped recovery completed since original offer | 13.350 s | 17.752 s |
| Foreground / recovery RPC bytes | 1,701,538 / 147,741 B | 1,053,539 / 243,505 B |
| Feed lifecycle | 405,437 B over 13 ticks | 482,422 B over 17 ticks |
| Total encrypted TCP bytes across all participating links | 2,254,716 B | 1,779,466 B |
| Strict RPC close flags | 5 / 104 | 3 / 68 |

The reachable owner received its first three tickets at 3.223 s and the fourth at 4.199 s. Real requester proof followed the first matching sender ticket at 6.209 s. The reopened acknowledged state exceeded the 6 s warm threshold and met the original 10 s deadline. The duplicate stock receipt again regressed top-level `acknowledged` to `queued` in the independent clone. All 16 clients retained front 4 as historically unresolved. No custody receipt expired or remained outstanding.

The singleton request had no owner delivery or requester proof during its original window. Its original durable deposit at front 4 preceded a 10.033 s outage. The recipient’s first genuine matching ticket arrived at 13.258 s and the requester’s at 16.270 s. The separately funded late proof completed at 17.683 s. All 16 clients retained the gap even after verifying the later positives. No custody receipt expired or remained outstanding.

The ordinary four-origin tick used 18,760 B, compared with 20,232 B using full rows. The reachable reanchor trial included one additional tick through the end of recovery; its complete feed lifecycle cost 5,164 B more. Both singleton trials lasted 17 ticks and the reanchor trial’s feed lifecycle cost 22,976 B less. Neither pair establishes a latency distribution or an unconditional whole-operation saving. Both receipts include all socket errors and record independent closure of every measured RPC connection.

At source `95c19f6`, pass `--public-reanchor` after the original route argument to reproduce the joined encoding. The two shared feed/custody files have the exact bytes from `e8fcd26`.

## Stock route reuse feasibility

Neither proposed overlap has a stock mailbox caller that accepts retained route metadata. The private client creates a fresh route map for each operation and deletes it when that operation ends. The nested policy observation and its own admitted request may share that operation-local route. Calling `discoverPrivateDestinationId` returns the destination DID alone. Keeping the same client alive across RPCs therefore does not prepare a reusable mailbox route. [Operation lifetime](../../../../packages/node/src/private-relay-client.ts#L184) · [Discovery and revalidation](../../../../packages/node/src/private-relay-client.ts#L370) · [Public discovery result](../../../../packages/node/src/private-relay-client.ts#L698)

| Proposed overlap | Stock boundary |
| --- | --- |
| Requester target lookup → exact funded deposit | A leased-index lookup accepts an experimental publication contact scope. The reserved mailbox deposit accepts its exact deposit, destination-bound reservation and validity callback. It has no contact-scope parameter. The bundled fixture creates its own private client for each call. The published lookup’s validated contact has no supported path into either mailbox operation. [Caller signatures](../../../../packages/node/src/relay-client.ts#L242) · [Bundled RPC adapter](../../../../scripts/dec026-routed-watch-modules.ts#L114) |
| Signalled owner fetch → signed recipient ACK | Both mailbox methods start independent private operations. The fetch checks its own funded request, and the ACK separately validates the maintenance destination and exact ACK reference. Neither caller accepts the preceding operation’s route. [Owner fetch](../../../../packages/node/src/private-relay-client.ts#L867) · [Recipient acknowledgement](../../../../packages/node/src/private-relay-client.ts#L902) |

The experimental publication scope keys contacts by client identity, destination and entry, binds them to a publication and ten-second lifetime, and saves each contact after validating the final application response. The optional fixed publication dispatch plan accepts an initial absent lookup, write and exact readback. A requester’s positive target lookup followed by a mailbox deposit, or an owner fetch followed by an ACK, does not fit that plan. The fixture therefore grants no discovery, socket, timing or authorization credit to either overlap. A generic retained contact injected into the private client would change the protocol under test. A future mailbox-specific contract would have to bind the original offer deadline, actor and exact request/generation, retain each independent entry draw, revalidate endpoints, active transport keys and consent, preserve each payment or maintenance check, and create fresh HPKE and response challenges for each action. [Publication contact scope](../../../../packages/node/src/experimental-publication-contact-scope.ts#L18) · [Publication phase checks](../../../../packages/node/src/experimental-publication-dispatch-plan.ts#L63)

The timing limit comes from front 0, which returned the verified sender proof in both reachable traces. Full rows and public reanchoring respectively took 7.803 and 7.887 s to durable completion. Their last healthy ACK responses arrived at 6.411 and 7.237 s, before the exact sender proof at 7.717 and 7.798 s. Removing the final all-ACK result join saves zero time on these observed paths. Eliminating both measured commit-to-ticket intervals on the proof origin would recover about 0.802 and 0.799 s, leaving approximately 7.000 and 7.088 s with the other measured spans held fixed. Neither bound meets 6 s. Removing the entire target stage as well would produce approximately 5.287 and 5.403 s, but that counterfactual includes the mandated target decision and its paid work. It is not a forecast of the savings from discovery overlap. The feasibility check made no additional network calls. [Full rows](route-reachable.json) · [Public reanchoring](route-reanchor-reachable.json)

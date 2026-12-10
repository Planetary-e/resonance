# Six-operation private transport diagnostic at 73f433a

Two mailbox operations met the ten-second deadline, taking 3.08 and 4.72 seconds. Both searches were inconclusive and both publishes returned uncertain. No measured publication reached five verified commits, so the exact retry had no eligible publication. The owner received HTTP 503 while creating the content channel. All four content attempts count as failed at setup. **DEC-026 remains NO-GO.** [Original result](result.json) · [Operation outcomes and original checksums](summary.json)

This was the single 12-publication, six-operation Linux diagnostic with both development controls enabled. The installed ws version was 8.23.1. The isolated fixture used real desktop processes, trusted WSS, real configured admission and fixed normalized embeddings. The independent two-hop instrumentation control reconciled all 20 directions across 294 packets with zero drops before the run. [Control](two-hop-wss-control.json.gz)

## Which work failed

The two senders each had only four selected relay identities. Each search observed four replies and reported zero rejected routes. One publish produced four verified commits and the other produced three. Source inspection showed that discovery marked any nonempty result as complete. A temporary bootstrap miss could therefore remove a configured destination for the lifetime of the cache, including after desktop restart. The capture cannot identify which initial discovery exception occurred. The repair in a1ea904 retries missing configured endpoints with backoff and shares concurrent discovery, using authenticated private routes.

Both mailbox operations reached durable sender acknowledgement. The reverse channel deposit subsequently failed with a generic missing-receipt error. Its precise relay status was lost. A separate five-store control reproduces that error when some replicas lack the target generation while others have already durably accepted it. This demonstrates a possible cause for the observed 503. It does not identify the original refusal.

With two of five stores missing the target generation, the unfixed runtime persisted three valid receipts but threw the same generic error. It also threw at four valid receipts. The correction returns queued when three selected replicas have durably signed the exact current deposit and every refusal is specifically verification_unavailable. Two receipts remain stored without a queued result. An explicit withdrawal from one replica still fails the call even with four valid receipts. Both the three- and four-receipt cases reached a separate recipient-signed acknowledgement in the regression. A token refusal, conflicting request, transport exception or invalid signature cannot satisfy the exception. The root build and 71 affected runtime and store tests passed.

## Socket and packet boundaries

The socket API measured 16,565,251 relay bytes plus 332,692 local HTTP bytes, or 8,448,971.5 B per good operation. Lower-layer capture recorded 56,582 packets with zero kernel drops. The original strict gate rejected post-close payload. Independent offline review of the unchanged capture subsequently matched all 3,642 directions using native clock samples and packet sequence evidence. It measured **18,602,990 workload IP bytes**, including 363,408 local HTTP bytes. The artificial proxy-back legs add 18,305,818 B and are excluded from the workload numerator. The repaired physical audit alone gives 9,301,495 IP bytes per good operation in this diagnostic. [Packet audit and controls](../dec026-smoke-physical-audit/README.md)

The separate semantic ledger failed with 12 ambiguous event associations, eight unmatched or duplicate frames and two connections without semantic DATA. The four desktop observer errors also remain failures. A real-socket regression proved that proxy shutdown rewrote the timestamp of every already-closed connection. This made a closed TCP tuple appear active when it was reused more than two minutes later. Commit e4c7ac8 preserves the first close. The run did not record a definitive pre-upgrade protocol outcome for the two remaining sockets. Physical closure cannot supply that evidence.

## Frozen workload cost

The desktop recorded ordinary request/return frames of 15,495 and 11,213 B at the desktop entry in the earlier frozen control. The deposit entry request was **59,183 B**. A populated fetch returned **22,137 B**. The offline serializer reproduces both observed entry frame sizes for every included successful single exchange. With the control's signed forward descriptor, the modeled both-hop totals are 50,026 B for an ordinary RPC, 126,482 B for a deposit, and 71,874 B for a populated fetch. [Inputs, counts and serialized sizes](mailbox-mix-cost.json)

| Frozen placement scenario | Current modeled DATA | Fixed-prefix carrier DATA | Excess over 997-good budget with carrier |
| --- | ---: | ---: | ---: |
| Nominal, equal-speed two-worker assignment | 1,576,601,764 B | 1,269,189,972 B | 223,759,700 B |
| Burst, fixed eight-worker assignment | 1,513,569,004 B | 1,219,876,092 B | 174,445,820 B |

These scenarios include two initial publications per pair, 334 operations of each type, one requester status per mailbox operation and independently measured resident-publication growth. They exclude discovery, TLS setup, local HTTP, content, failed attempts, replica drains and any extra target lookup. The cutoff at 997 good operations is 1,045,430,272 B. Connection reuse alone cannot make either of these existing-format scenarios fit. [Placement measurements](../../../evals/v04-dec026-resident-mailbox-growth-2026-12-05.md)

A single deposit returned by the independent stores was 12,416 B. At that actual payload size, the modeled full-payload shared page costs 577,810 B across five relays at one slot, 1,014,730 B at two slots and 1,888,530 B at four slots. Sixteen slots exceed the existing 194,560 B single-response plaintext limit. The earlier 256 B and 1,024 B payload examples do not represent this deposit. [Sealed page measurements](shared-page-deposit-size.json)

## Memory

The observed aggregate peak of 2,078,445,568 B left 65.84 MiB below the 2 GiB limit. In the separate same-version Linux WSS stress control, peak loaded increments were 28.4 MiB at four open pairs with two active, 48.9 MiB at six pairs with two active and 67.2 MiB at eight pairs with two active. Twelve pairs with two active happened to measure 65.3 MiB. Allocator behavior varies, so these points do not establish a monotonic upper bound. The stress fixture hosts both endpoints in one process. It cannot establish the aggregate of independent desktop and relay heaps in a future private-session implementation. [Small-pool control](../dec026-memory/linux-ws-8.23.1-small-pool.json)

## Reproduction

The original runner command, commit and module digest are in result.json. The two compressed inputs contain byte-exact native socket summaries and header-only packet metadata from isolated loopback. The evaluator's signed payloads, local wallet state and raw logs stay outside this receipt. Reproduce the offline results from repository root with:

```sh
python3 packages/eval/scripts/native_edge_repaired_audit.py docs/handover/2026-12-05/dec026-native-six-73f433a
python3 -m unittest discover -s packages/eval/scripts -p 'test_native_edge*py'
node --import tsx scripts/dec026-mailbox-mix-cost.ts
node --import tsx scripts/dec026-shared-sealed-page-review.ts --resident-deposits
node scripts/dec026-wss-memory-control.mjs --small-pool
```

## Observed backend working set

The retained evaluator recorded 186 private entry requests. Exactly 181 had an entry request, a destination request, a destination response and an entry response with the same run-scoped exchange digest. Five had only the entry request. All 15 combinations of the three entries and five destinations occurred. The 529 observed discovery requests peaked at 38, 42 and 36 in a 60-second sliding window at the three entries and between 6 and 14 at the destinations. These are receive events on this run. They do not prove capacity under the full workload. [Sanitized relative times and fixture slots](pair-demand.json)

The rate limiter also charges the private forward itself, even with cached discovery. The trace contained 367 inbound private request frames. Combining those with discovery gives maximum sliding-window receive demand of 63, 66 and 59 at the three entries, and 30, 29, 27, 26 and 14 at the destinations. Counting only the observed private requests gives 25, 24 and 25 at the entries and at most 16 at a destination. The latter is a counterfactual for perfect contact reuse on exactly these arrivals. Receipt of a frame is distinct from permission to serve it.

The replay holds each pair busy from entry receive to entry reply on that entry's own clock. Each entry has a separate least-recently-used pool. It preserves the observed entry and destination for every joined exchange. The table uses two in-flight exchanges per pair, a ten-second idle limit and a 60-second maximum lifetime. Queueing preserves arrival order per entry and shifts completion by the delay, holding the measured service time fixed. The five unmatched requests remain outside every row.

| Slots per entry | Opened, immediate policy | Requests refused | Opened with queue | Requests delayed | Largest added delay |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 118 | 37 | 161 | 51 | 308.650 ms |
| 2 | 114 | 6 | 122 | 9 | 84.555 ms |
| 3 | 79 | 0 | 79 | 0 | 0 |
| 4 | 58 | 0 | 58 | 0 | 0 |
| 5 | 49 | 0 | 49 | 0 | 0 |

Two slots per entry plus a bounded wait merits a memory and deadline comparison with three. It trades 43 extra backend opens for three fewer maximum resident pairs across the fixture. The replay does not include newly changed operation arrival times, frontend session occupancy, cold handshake delay, per-scope authorization, unidentified exchange destinations or application deadline slack. Its backend pool has no client partition. The results are conditional on that scope being independently acceptable. They do not establish end-to-end goodput or memory feasibility. Run all 120 combinations with:

```sh
python3 packages/eval/scripts/replay_dec026_pair_demand.py --replay docs/handover/2026-12-05/dec026-native-six-73f433a/pair-demand.json
python3 -m unittest discover -s packages/eval/scripts -p 'test_dec026_pair_demand.py'
```

The normal native preflight now records the original strict verdict and separately applies the native-bracket and FIN/ACK/reset proof. A regression replays the original six-operation capture through that entry point. An independent two-hop WSS control on 744d426 matched all 20 capture directions across five proxy connections, with 294 packets and zero kernel drops. Both physical checks passed. [Control result](prospective-wss-control.json)

## Fixed full-deposit page with exact signed bytes

A separate offline control replaces the ciphertext's canonical Base64 text in the signed deposit with the exact underlying bytes. It packs a 12,416 B ordinary deposit into 9,692 B and a 12,603 B linked replacement into 9,879 B. The fixed 10,240 B slot accommodates the canonical linked form even at the maximum supported integer widths. Each relay independently seals each slot to the recipient with a fresh ephemeral key and nonce. A cover slot has the same width. An authenticated page includes its capacity, epoch interval, expiry and overflow flag. No publication identifier is sent as a page selector in this model. [Reproduction and numerical receipt](full-deposit-page.json)

The reader reopened both original signed deposits byte for byte, verified their admission bindings, then used the existing encrypted recipient store to commit one inbox record across both generations. Both generation-specific ACKs verified and were identical after reopen. Unknown generation, expiry, withdrawal, corrupt signature, wrong signer, replayed epoch, truncation and overflow controls rejected. Any deployed design would still have to enforce ordinary admission and active-generation rules at each relay. Distribution of recipient-encrypted pages to additional readers changes who can archive ciphertext, including before a later key retirement.

| Fixed slots per relay | Signed page | Current five-relay both-hop DATA | With offline compact carrier |
| ---: | ---: | ---: | ---: |
| 1 | 10,408 B | 359,370 B | 238,835 B |
| 2 | 20,720 B | 577,810 B | 402,675 B |
| 3 | 31,032 B | 577,810 B | 402,675 B |
| 4 | 41,344 B | 1,014,730 B | 730,355 B |
| 8 | 82,592 B | 1,888,530 B | 1,385,715 B |

Three slots cost the same as two because both replies occupy the same padded transport size. Projection uses the existing signed 1 KiB request class for the frozen check's descriptor and directly serializes and decrypts the page response. It excludes new RPC admission, physical setup, faults and relay-side page production. On the local Darwin reader, five three-slot pages with seventeen retained keys required 255 trial opens and five signature checks. Three runs with one owned deposit per page took 129–131 ms each. That interval excludes network, snapshot commit, ACK transmission and new-page construction.

The control has no durable mutation journal, per-front coverage proof, distributed freshness measurement or population privacy test. A cold reader or overflow needs the ordinary independent full scan. In a frozen eight-worker batch schedule, a given requester can see eight global mailbox deposits between consecutive explicit statuses. A three-slot page cannot certify an empty interval in that case. These page sizes justify further coverage and fallback modeling. They cannot establish a passing forecast.

```sh
node --import tsx scripts/dec026-full-deposit-page.ts --reader-cost
```

## Coded reads of independently retained full deposits

A later offline control gives each authenticated front a distinct encoding coordinate derived from its public signing key. Each front can encode its own original deposit independently. Four matching shares reconstruct the complete original bytes. Independently encrypted slots carry the digest and share. The per-front signed header binds the challenge nonce, capacity, previous and ending epochs, and expiry. This comparison assumes the reader already authenticated the five selected signers and endpoints. The experiment contains no relay journal or live page handler. [Coded read result](coded-deposit-page.json)

Each fixed slot occupies 2,760 B. Ten slots produce a 27,728 B signed page, costing 577,810 B in the current serialized format or 402,675 B in the offline compact format across five fronts and both hops. Eleven slots fit the same bucket. In the compact format, ten coded slots cost the same as three separately complete slots. This covers the structural six-to-ten event gap between warm requester status reads in the frozen burst schedule when all fronts have coherent histories. It does not bound unrelated traffic, background delivery or cold-start backlog.

The reader restored both ordinary and linked originals from every four-front combination. A corrupt share among five was excluded from the durable source list. Three genuine shares, a repeated coordinate, and fragments from different deposits did not yield a receipt. The ordinary receiver persisted one inbox item across both generations, retained the union of five authenticated sources, and reopened both exact signed ACKs. Wrong signer, challenge, epoch, expiry and overflow were rejected. A valid reconstruction can deliver that specific message while a missing fifth frontier still leaves other messages unknown. When fewer than four replicas have a valid share, the old complete-deposit read or an explicit incomplete outcome is still necessary. Public ciphertext archival, fresh admission, missing coverage and fallback timing require independent design review.

Run `node --import tsx scripts/dec026-coded-deposit-page.ts`. On the recorded Darwin host, five ten-slot pages with seventeen recipient keys required 850 trial opens. Verification and reconstruction of both deposits took 358–363 ms in three runs. This excludes the network, durable journal commit, acknowledgement transmission and competing work. The original signed deposit remains the unit of storage, validation and acknowledgement.

### First coverage for a newly created publication

A fresh local generation has no eligible deposit before its unpredictable mailbox key exists. Current publication creation durably registers the new key before the first network send. An offline design can use a prior complete per-front journal cut as the starting point for that specific key if its registration records the cut and journal identity atomically. An in-flight page pinned to an earlier resident-key set must check that set and its prior cursor again before advancing. Otherwise a deposit accepted after publication can lie inside an interval the old reader skipped.

The model enumerates all 20 orderings of the reader and publisher sequences, 31 nonempty placement subsets and seven crash/completion cuts. All 4,340 cases recover the deposit with the roster check and a subsequent complete read. Removing the check loses a deposit in 62 cases. A one-to-three-share group requires the ordinary complete-deposit read. The model assumes quiescent recovery and does not measure its deadline. Imported keys, older generations, unknown or missing durable cursors, replaced front signers and journal resets still require a baseline read. Per-front journal identity, a durable roster fence and crash-consistent cursor updates do not yet exist in the live application. [Ordering model and limitations](fresh-publication-cursor.json)

Run `python3 scripts/dec026-fresh-publication-cursor.py`.

Independent review identified duplicate recipient keys across retained generations. A repeated authenticated observation from one front now contributes one share. Conflicting bytes from the same front invalidate the group. The original size receipt remains archived. The extended control restores the original with repeated recipient keys, rejects an incorrect coordinate, and excludes duplicate sources from quorum. The ordering model also rejects stale overlapping-reader commits, replaced front identities, changed journal eras, missing prior cuts and a historical key incorrectly marked fresh. [Reviewed coded read](coded-deposit-page-reviewed.json)

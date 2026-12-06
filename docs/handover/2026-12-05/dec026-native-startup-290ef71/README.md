# Initial desktop publication failure at 290ef71

The single retained 12-publication, six-operation nominal development diagnostic failed during pair startup. Neither publication in the reported failing pair reached `published`: both selected all five destinations, returned HTTP 200 / `pending`, and remained `waiting`. No measured operation completed or became good. **DEC-026 remains NO-GO.** This receipt introduces no new workload, routing change, retry, deadline extension or passing forecast. [Original supervisor result](result.json) · [Sanitized failure summary](summary.json) · [Pre-cleanup interruption](interruption.json) · [Input and source checksums](manifest.json)

The frozen source is `290ef71ee39ac8ec574e7ff58d7418d13ff4028c`, with a clean relevant tree, both experimental publication contacts and content handoff enabled, ws 8.23.1 and the hash-wasm Argon2id backend. Desktop APIs, private WSS, real configured admission and durable stores remained active. Embeddings used the existing fixed quantitative fixture; this is not a learned-model or external-network result.

## What the evidence establishes

The source publication retained five local `Relay discovery capacity cooldown active` errors. These are one client's cooldown short circuits, not five independently recorded destination gate refusals. The target retained two peer `4008 private_request_rejected` errors explicitly classified as outcome unknown. The source prefixes those errors with selected destination identities; that does not identify which randomly chosen entry refused a frame. No per-relay rate/window or gate-decision ledger was retained. The encrypted transport headers and connection counts cannot recover it.

The failing pair's two publication calls began 221 microseconds apart and completed after 2.135 and 2.235 seconds. The failure checkpoint was taken 157.461 seconds into the load phase, with two worker operations in pair startup: one failed and one still current. Publish, search and discovery measured-scheduler grants, completions and known-attempt caches were all zero. The failure preceded measured service admission. This does not imply the relay had no startup/background traffic.

The frozen fixture starts two desktop processes per pair and initializes them concurrently, then concurrently publishes the source and target. Two worker loops can therefore overlap four initial publications without the later measured discovery scheduler. Each first publication may perform five lookup, five submission and five readback RPCs. Without relying on contact reuse, each RPC can consume two discovery exchanges plus one private request at its chosen entry: 45 units for one publication, all possibly charged to the same entry. The normal entry cap is 60 per strict 60-second fixed window. Even with successful per-publication contacts, three waves choosing one entry can consume 25 units per publication at that entry, or 100 for four publications. This is a source-derived overload counterexample, **not an identification of the original refusing entry, its exact count, or the causal timing of this run**. Existing background maintenance and bootstrap discovery also consume capacity.

## Physical and memory audit

The original strict gate rejected `unexplained_post_close_payload`. Replaying the separate native-bracket/FIN/ACK/reset proof against the unchanged inputs still rejects `Unassociated capture direction`. The capture contains 21,672 header-only records, zero reported kernel drops and only isolated loopback endpoints. The 359 exported proxy connections associate 1,436 of 1,478 directions; **42 directions remain unassociated**. The original strict diagnostic also records 129 back-side post-close errors. [Full sanitized strict diagnostic](strict-audit.json.gz)

The native export contains no desktop local HTTP owners. Frozen cleanup exports only successfully returned pairs, while a failed or still-pending `createPair` has not entered that collection. This is a concrete ownership gap and a plausible source of missing local connection evidence. Forty-two directions could represent 21 TCP lifetimes, but this receipt does not assign them to HTTP, allocate their bytes or exempt them from closure. All eight proxy interruption summaries report no open proxy connections; this alone does not close whole-capture coverage. The supervisor ultimately recorded evaluator exit 124 and zero final live process-group members. Those facts do not repair the missing exports or establish timely evaluator cleanup.

The external procfs sampler observed 2,707,316,736 B aggregate RSS, **559,833,088 B over 2 GiB**, 6.801 seconds after its sampling origin, across 19 members. It retained 2,340 samples with zero sampling errors and a maximum start gap of 262.876 ms. The physical denominator is unqualified and good-operation count is zero; no bytes-per-good result is defined. Memory already fails its independent gate.

## Prospective setup contract and reviewed control

Review of the separate `bf9afad` setup-only source accepts it as a bounded falsification control. It retains the original two experimental controls, eight relays, actual twelve-row seed, four real desktop starts, four initial warmup publications and zero measured offers. Each warmup must return ready with five selected destinations and five exact signed-generation commit observations within ten seconds of its API call. It records rate windows independently on all relays and fails if any observed refusal or readiness requirement fails. This is not permission to treat a setup pass as nominal-six or qualification.

The scheduler conservatively reserves `2 × 5 = 10` discovery units per unlock and `9 × 5 = 45` per first publication against **every** possible entry, preserving fresh independent entry selection. Outstanding reservations and actual accepted units share the normal windows; releasing a reservation does not erase spent relay charges. Four unlocks can leave only twenty units in the window, so the first publication may wait until the strict 60.001-second boundary. Four placements can require about four windows, plus real KDF/startup, the existing sixty-second post-ready delay and cleanup. Readiness must remain capped by the supervisor and explicit active ten-second gates; a queued offer does not restart an active deadline.

Remaining assumptions are intentionally falsifiable. The rate snapshot and subsequent work are not atomic against product maintenance or retries. Those can consume additional capacity after admission and must remain visible as failures. The steady measured scheduler still apportions an aggregate cost across entries rather than reserving the worst possible random-entry concentration; passing setup does not validate it. All readiness waits, KDF, idle/background, traffic, memory and cleanup belong to total fixture elapsed and cost. The setup artifact's pair-phase `elapsedMs` starts after relay startup; use the outer lifetime for total elapsed. The measured burst must retain its prescribed concurrency after readiness, rather than borrowing setup serialization to claim burst performance.

All desktops must be owned from creation, pending setup work aborted and joined, and local/relay evidence exported only after cleanup. The separately reviewed worker-lifetime correction in `b485847` addresses that source gap prospectively; it changes no retained outcome here. Per-relay rate decisions should survive failed startup as well as successful runs, without identifiers or payloads. A named setup-only control is appropriate before another six-operation diagnostic; this receipt itself runs neither.

## Privacy and offline reproduction

The gzip inputs preserve the original bytes with deterministic compression and SHA-256 checksums. Packet records contain Ethernet/IP/TCP headers only; payload bytes were removed by the capture exporter and rejected if present by the offline parser. Ephemeral isolated-loopback tuples, sequence/ACK values, timing and native socket counters remain necessary for exact coverage checks. These are synthetic transport metadata, not peer/publication identifiers. Application failure snapshots, signed indices, wallet state, native binary and raw logs stay outside the receipt; only whole-file provenance hashes are retained for the excluded failure snapshot and evaluator log. The summary retains fixed error classifications and counts, never the corresponding identifiers. No source key, digest used for matching application frames, or admission token is exported.

With repository audit sources from `bf9afad` (hashes in the manifest), run from repository root:

```sh
python3 packages/eval/scripts/audit_native_smoke.py docs/handover/2026-12-05/dec026-native-startup-290ef71
python3 packages/eval/scripts/native_edge_repaired_audit.py docs/handover/2026-12-05/dec026-native-startup-290ef71
```

The first command emits a diagnostic with `strictReconciled: false`; it exits normally because it reports failures. The second must exit nonzero with the unassociated-direction assertion. Neither invokes the workload. `scripts/dec026-startup-failure-receipt.py` regenerates this sanitized archive from the private original directory plus those audit sources; it asserts the exact frozen failure and rejects any changed candidate, drops, payload-bearing supposed header, non-loopback endpoint or unexpectedly successful physical proof. The public archive is sufficient to replay both physical failures. Raw excluded application inputs are deliberately unnecessary for that replay.

The archive builder also ran one positive frozen-failure reproduction and four negative controls, each rejected before any publication output. [Archive controls](archive-tests.json) Re-run against retained private originals, without any workload:

```sh
python3 scripts/dec026-startup-failure-receipt.py --self-test RAW_RUN packages/eval/scripts
```

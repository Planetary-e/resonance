# DEC-026 independent offline change-page review

Decision: **REVISE privacy acceptance pending comparison of the full joint observer views.** The selective post-hint model is useful conditional count/size evidence, not an implementation or K6 acceptance. A shared fixed-size sealed-payload read is a plausible read-plane alternative under a bounded global workload; it can preserve existing targeted durable ACKs. It is not yet a complete viable protocol. No session code, handler, stopped workload, packet capture or live run was added.

This owner-authorized review addresses K6 observer privacy and K7 complete costs without changing admission, latency, trust or resource limits. The physical smoke is owned by the parent and is separate. Author: inherited GPT-6 agent; precise account usage unavailable. This is one independent review and one offline model, not a new qualification campaign.

## Reviewed evidence and reproduction

Capacity worktree: `/Users/marcos/.codex/worktrees/dec026-capacity-model/resonance`, branch `codex/dec026-resident-mailbox-growth`, base `a7a11f9`, then-uncommitted `scripts/dec026-change-page-model.ts`. The frozen v4 output is `reviewed-capacity-model.json`; its `source` section contains the exact reviewed script hash. Twenty assertions were reported. Independent source inspection found missing-replica and stale owned-slot checks absent in v2; capacity added exact expected-count, mixed-version and owned-slot epoch/expiry checks in v3/v4. These original defects are **addressed in the offline model**, not evidence of an implemented handler.

Run from this repository root:

```sh
node_modules/.bin/tsx scripts/dec026-shared-sealed-page-review.ts
```

The retained `model.json` has eighteen checks, exact source hashes, current private-envelope serialized sizes and explicit limits. Nine checks compare real/cover serialized lengths using actual randomized authenticated boxes; nine are abstract transcript/cursor counterexamples. These are deliberately **not** a privacy classifier, delivery implementation, CPU benchmark or empirical K6 result. No network APIs are used. Random bytes are not retained; exact ciphertext values are irrelevant to the deterministic sizes.

## What the actual prior observer could see

The existing `ClientHeldRuntime.receiveOffline` sends an ordinary authenticated fetch for each live retained publication generation to each selected replica. The current request exposes publication/generation/mailbox identifiers to its destination. The source-facing entry sees source IP, destination routing, counts, timing and lengths; cooperating hops can correlate these. A destination receiving a cluster of requests can already learn the corresponding resident read set, and baseline response sizes/following ACKs can already reveal additional activity. We do not assume baseline privacy is accepted.

The proposed five public unfiltered page requests omit the reader's publication list. This genuinely removes publication-specific request fields **from that page phase**. Trial opening is local. After opening, the model fetches only the union of matching publications, individually at all five replicas. A destination then sees the selected mailbox identifiers and timing. A cooperating entry can associate that subset with the reader. A sender/relay with chosen-arrival capability can trigger a particular encrypted slot and observe the resulting selective read. However, the existing reader already emits an exact signed targeted ACK only after durable receipt, and the sender already polls the request ID. When a real arrival is delivered, that baseline joint view already identifies the positive. The added selected fetch may be redundant with the ACK. Fresh randomized ciphertext does not remove selection, but selection alone does not demonstrate incremental leakage over that joint baseline.

| View | Existing all-resident scan | Hint then selective read | Fixed shared payload read, conditional |
| --- | --- | --- | --- |
| Destination request membership | All resident publication IDs/generations | Public page, then positive subset IDs | Public profile/page coordinates only |
| Arrival changes request subset | Not in the scan phase | Yes | No, if the full read schedule is fixed |
| Source-facing counts/timing | Resident-count/status dependent | Positive/fallback dependent | Fixed only within a declared active schedule |
| ACK/retirement phase | Per-message/source dependent | Existing contract retained | May retain existing contract |

This establishes changed read-phase observables, not a demonstrably new target fact in the full joint view, a measured privacy AUC, or a claim that the design is worse. The independent model explicitly includes baseline and selective ACK transcripts: both distinguish arrival targets. It cannot infer incremental classifier advantage. Compare read/ACK timing, failures before durable receive, false-positive or replayed hints without a new ACK, repeated statuses, and colluding response tagging jointly. Some changes may strengthen an observer while others remove the baseline full resident-set disclosure; neither conclusion follows from request counts alone. Full K6 still needs busy/sparse/cooperating/Sybil/cross-session games with auxiliary knowledge and budgets frozen together. An on-demand shared read alone also does not hide whether a client is active; current zero idle privacy traffic remains a separate limitation.

## Budget and admission consequences

Retained capacity v4 uses actual current-format response serialization with a **hypothetical 1024-byte page request**, not a defined action. Five-relay page DATA is 250,130 B at C16, 359,370 B at C64 and 1,014,730 B at C256. C256 leaves 33,846 B of the entire 1 MiB/completion allowance before setup, discovery, writes, ACKs, background or failures. These are envelope sizes, not independently reconciled packets or a certified future-protocol physical lower bound.

One positive candidate adds 250,130 B in the current small-response scenario. At N17, full fallback or covering every resident adds 4,252,210 B, giving 4,502,340 / 4,611,580 / 5,266,940 B respectively. Thus padding away selective follow-ups by simply doing all N ordinary fetches preserves the original growth and adds page cost. The C16 no-positive case merely ties the N1 baseline DATA cost. False-positive hints can induce all N fetches without causing data acceptance; capacity must fund this adversarial case.

Five page reads plus 85 N17 fallback reads demand 90 private RPCs. Under the existing fresh-contact scenario's three-entry topology, aggregate entry discovery charges are 270, exceeding its empty 3×60 window capacity180; some entry must face at least90. This is a **conditional admission impossibility within one unchanged window**, not a physical packet claim or a statement about all cached-contact configurations. No ten-second operation may silently wait a minute or obtain a renewed budget. Main's optional contact-reuse experiment changes the charge scenario, not the requirement to fund all work.

The new page action/admission binding, quota, maximum response and replay/issuer rules remain undefined. Existing mailbox fetches are admitted individually; a batch must not bypass rights or multiply quota. Policy observation, issuance/proof transfer, failed attempts, reconnect/discovery, expiry, full fallback and current sender-ACK fetches must be charged. Two complete page attempts alone double page DATA. Merely choosing an admission token shape is not proof of available quota or finishing within the original deadline.

All capacities are **global mutations retained over the coverage interval at each relay**, not the reader's resident count. Without a global arrival/retention bound, a finite C cannot promise no overflow. Five relays is the bounded model topology; real publications may select different relay sets. Their union can exceed five. Group/relay selection, total pages and profile changes must not depend on which local keys opened a slot.

## Correctness with independent replicas and versions

A positive from any complete honest holding replica contributes to the candidate union. An empty page from a different partial replica is not a negative certificate for that publication. Require every expected relay result (or explicitly return incomplete/fail under the existing availability policy); a missing/unsupported/invalid response cannot become a successful empty inbox. V3's exact five-position count is adequate only inside its fixed identity/index fixture; a real handler must bind expected relay identity and reject duplicates/substitution.

Signed nonce, asOf after request start, expiry, configured capacity and monotonic epoch checks prevent some stale/replayed inputs. They do not prove journal completeness, absence, honesty or atomicity with durable deposits. This is not a demand for a new Byzantine completeness proof: baseline malicious omission remains possible. The new, necessary **honest implementation** obligation is that every durable accepted mutation appears in the retained complete page interval, including crash/restart, late replication, generation change, expiry, deletion and ACK/retirement races.

Use per-relay coverage/cursors or a defined shared epoch protocol; independent local epoch numbers cannot silently become one global watermark. Advance durable coverage only after all required pages/payloads are authenticated and committed locally. A delayed replica-only item must not be discarded because another replica advanced a cursor or a page was evicted. Cold/restart and known-outstanding paths need explicit bounded full recovery; page read success is not a durable delivery ACK. Verify owned decrypted slot length, generation/epoch and expiry in addition to page metadata. V3 adds representative owned-slot epoch/expiry tests; production generation/message binding remains unspecified.

Mixed versions and capacity migrations require authenticated supported versions and retained old/new coverage until caught up; unknown versions return unsupported/fallback, never empty. The fallback itself may fail resource/deadline limits. Overflow must be explicit, cannot truncate silently, and cannot be relabeled complete. Publishing overflow/coverage already exposes coarse global churn; an attacker can also force these states to consume readers' fallback capacity.

## Alternative: shared sealed payloads, with no target-dependent read

Every reader of a public scope fetches the same bounded page sequence from a predeclared relay set. Each slot contains an entire fixed-tier padded authenticated end-to-end payload, not a pointer that demands a recipient-specific network fetch. All slots, including cover, use an independently reviewed key-private/key-anonymous encryption construction; this model's NaCl boxes **do not establish** those properties. Readers trial-open locally, verify sender/message/generation/expiry/authentication, deduplicate and durably commit before delivery. No mailbox key or selected candidate list is sent during the read.

The independent model reserves 64 plaintext header bytes and adds actual NaCl framing (32-byte ephemeral key, 24-byte nonce, 16-byte tag). Slot length is payload+136 bytes before base64/JSON and the existing outer private envelope. Current single-response plaintext limit is 190 KiB; the model rejects larger pages instead of silently inventing chunking.

| Fixed slots | Payload tier | Five-relay modeled DATA | Remaining from entire 1 MiB budget |
| --- | --- | ---: | ---: |
| 16 | 256 B | 359,370 B | 689,206 B |
| 16 | 1,024 B | 577,810 B | 470,766 B |
| 16 | 4,096 B | 1,888,530 B | −839,954 B |
| 64 | 256 B | 1,014,730 B | 33,846 B |
| 64 | 1,024 B | 1,888,530 B | −839,954 B |
| 256 | 256 B | 3,636,170 B | −2,587,594 B |

These tier values are design scenarios, not measurements of actual application payload distributions. No inference that 256 B or 1024 B fits current deposits follows. C64/P4096 and C256/P1024/P4096 exceed the current single-response limit. Chunking would require a fixed public schedule, budget and authenticated complete manifest; fetching only the useful chunks recreates selection.

The alternative can preserve the existing **outbound** contract. `submitPendingOfflineAcks` already sends a per-target exact signed ACK only after durable receipt, and senders already fetch per-request ACKs. Retaining those operations is not automatically a new K6 blocker. The precise claim is therefore “no target-dependent follow-up **read**,” not “no target-dependent network follow-up.” No incremental ACK leakage or requirement for cover ACKs is established by this offline model. Compare their joint timing and correlations against the actual baseline before changing them. If a separate stronger goal is to mask the existing ACK signal, fixed-size scheduled ACK/receipt cover would be a possible design direction requiring admission, resource and correctness review; it is not a gate introduced here. Omitting current ACKs would break durable sender success and retirement.

Overflow recovery cannot initiate a target-specific fetch. Use a public bounded continuation/retention schedule read identically by all readers, or report incomplete while maintaining the fixed schedule. Size tiers, page counts, retries, invalid-page handling and recovery must be public and target independent. Target-dependent retry/error timing remains observable; ACK timing is already baseline-observable and needs joint comparison rather than automatic rejection. Per-reader on-demand page signatures may bind freshness but do not by themselves establish equal contents or remove malicious tagging. If global load exceeds the funded fixed schedule/retention, fail availability honestly; no finite cover budget hides arbitrary traffic.

Before implementation GO, freeze: actual payload distribution/maximum and global mutation envelope; complete read/write/failure schedule and baseline-compatible durable ACK behavior; relay placement and coverage/crash semantics; reviewed key privacy and admission contract; and a full cost model including idle/cold/recovery. Then evaluate K6 and K7 jointly against the existing full read/ACK observer distribution. Do not require masking an original signal unless the accepted privacy goal demands it or the candidate demonstrably strengthens it. The present result supports **design exploration only**, not a session implementation, transport forecast or qualification claim.

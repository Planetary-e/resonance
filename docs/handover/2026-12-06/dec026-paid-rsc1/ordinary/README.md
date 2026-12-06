# RSC1 with ordinary relay mixing and SDK timing

Separate bounded comparison, not a replacement for the frozen [non-mixed A/B](../README.md). Only the wrapper changes: explicit `--timing ordinary` passes `--ordinary-timing` to the external shared driver, requires its ordinary result/profile, pins the entry-mix and SDK scheduler source files, and rejects cross-profile A/B. Omitting the option preserves the previous frozen driver invocation. No product file or driver copy is added.

Shared source is Measurement commit `730340a`, `scripts/dec026-paced-feed-path.ts`, SHA256 `545a875f1c082d54b94730f0d3afaf719aa8c9adae424b351365891259c0bffa`. Ordinary mode omits relay entry/reply mix overrides and the SDK privateTraffic override. Original defaults therefore apply: server constructs both mixes unless explicitly false; SDK uses250ms batching and up to250ms jitter. Fixed routes, five real accepting fronts, three real entries, genuine configured admission, original rate limits and the original ten-second active deadline remain intact. RSC1 is applied only at actual WS emission/restoration; it does not reduce the schedulers' original logical-byte accounting.

One matched two-pair raw/RSC1 A/B ran sequentially in the coordinated host slot. Both exited0 with empty stderr, strict standalone TypeScript passed, and each arm passed16wrapper checks plus original driver assertions. No active failure occurred, so no additional one-pair trial was run. No eight-pair or privacy campaign ran.

| Observation | Raw ordinary | RSC1 ordinary |
|---|---:|---:|
| Complete original SDK RPCs |32|32|
| Selected original DATA transmissions / actual receives |128 /128|128 /128|
| Actually reconstructed exact original transmissions |0|128|
| Ineligible / fallback / outstanding ledger entries |0 /0 /0|0 /0 /0|
| Original paid admissions accepted |22|22|
| Actual entry/destination discovery + destination search |96 /64 +2|96 /64 +2|
| Original exact reopened inboxes / sender ACK proofs |2 /2|2 /2|
| Active intervals (ms) |6617 /6516|7462 /7337|
| Common offer→completion (ms) |6617 /6629|7462 /7450|
| Common overlapping active interval (ms) |6504|7337|
| Offered RPC encrypted TCP payload |3,696,749B|3,348,433B|
| Strict transient close failures, of160offered streams |4|0|
| Signed held feed ticks / bytes (31streams) |6 /279,300B|7 /299,860B|

All five deposits, five fresh recipient fetches, five signed recipient ACKs and one fresh sender ACK fetch per pair complete. Original encrypted stores reopen with one inbox row/pair, no pending local ACK and exact acknowledged sender outboxes. All actual rate decisions pass; eight setup calibration contacts are separately retained. Every private DATA direction has32actual occurrences. Actual reconstruction compares the original bytes before original listeners/parsers, preserving original crypto and policy checks.

Exact RSC1 DATA saving is348,416B/cohort = **174,208B/mailbox**. Observed offered-RPC TCP reduction is348,316B/cohort =174,158B/mailbox. Raw's four strict-close failures remain red despite all proxy endpoints closing; no paired strict-wire/physical upper bound is established. RSC1's zero failures in this sample do not prove it fixes close behavior. All individual failure counters and states remain in [raw-two.json](raw-two.json).

RSC1 incurred one additional feed tick, adding20,560B of observed held-feed payload. Including **all** RPC streams (setup included) plus the complete feed, observed totals are4,032,064→3,704,305B, a327,759B cohort reduction (163,879.5B/mailbox on average). The93,000B target is exceeded in these bounded observations after charging that extra tick. Do not silently drop feed waiting cost, count setup twice, treat per-mailbox averages as individually joined socket totals, or splice the old frozen arm into this comparison.

Every measured active interval exceeds6seconds. These are successful samples under the original10second active ceiling, not a warm-p95 pass, protected3second pass or latency guarantee. No speed improvement follows: the RSC1 sample takes longer and reaches another feed tick. One sample/representation is not a causal performance distribution. Ordinary mix/jitter and full offer/active/close data remain visible in the receipts.

The stock-source/IID, fairness, independent per-desktop inventory, publication/wake authority, lifetime/recovery, CPU/RSS, physical/native and K6/privacy gates remain open. RSC1 binary/carrier-size observables need independent version/privacy review. This explicit fixture-process monkeypatch never enables product transport or sessions. The fixed shared feed retains locally installed new authority; ordinary private data mixing does not qualify that separate authority.

## Reproduction

Use the unchanged external driver checkout at `730340a`; no duplicate driver is committed here. Its source/dependencies are verified before/after each arm. The wrapper rejects an older driver that silently ignores ordinary mode. Frozen receipts remain immutable and are pinned to their historical wrapper source.

```sh
paid_driver=/absolute/730340a-checkout/scripts/dec026-paced-feed-path.ts
paid_driver_sha=545a875f1c082d54b94730f0d3afaf719aa8c9adae424b351365891259c0bffa
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-paid-rsc1-control.ts
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode raw --timing ordinary > /tmp/ordinary-raw-two.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode rsc1 --timing ordinary --baseline /tmp/ordinary-raw-two.json > /tmp/ordinary-rsc1-two.json
```

[summary.json](summary.json) retains anonymous original method/admission/rate counts, source hashes, offer/active overlap, feed and close accounting. [raw-two.json](raw-two.json) and [rsc1-two.json](rsc1-two.json) retain the complete sanitized driver counters. Independent offline checks verified exact32method multiset,128sent/received shapes,128RSC1restores, all original reopened outcomes, all actual rate decisions, unchanged source/WS hashes, positive overlap and unchanged active deadlines. No raw identifiers, transport fingerprints, keys, capabilities or application logs are exported.

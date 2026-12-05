# DEC-026 bounded Linux desktop run at 0185e9a

**Decision remains NO-GO.** Five of six primary operations passed. Both mailboxes produced durable sender acknowledgements. All four initial publications were ready on five relays. The second measured publication committed on five relays, but all five readback paths reported discovery cooldown and the desktop returned a waiting state. The separate exact replay matched all five original commits with unchanged wallet counts. The invalid-admission probe was rejected. [Operation and gate evidence](operations.json)

The two channel setup windows completed in 1.768 and 1.657 seconds. Of four exchanges, the first two delivered the original content with a durable grant acknowledgement in 1.957 and 1.964 seconds. In the last two the requester retained a pending signed operation and the owner never recorded an inbound request. Each exceeded the original ten-second deadline. Pre-offer waits were 60.009, 0.002, 60.005 and 109.563 seconds.

The owner imported 64 tokens and emitted 64 distinct inner application request frames carrying an admission capability. The counts before creation of the four requests were 50, 52, 62 and 64. Its last two paid frames were mailbox work during the third exchange. Distinct frame counts alone do not prove distinct wallet reservations. This run did not retain the owner's wallet balance at failure. The reported funding totals count each pair once. The historical evaluator repeated the same two pair records during final serialization.

Independent packet reconciliation covered all 8,996 directions and 42,060,703 workload IP bytes. The capture namespace census remained incomplete. Three destination responses had no corresponding receipt at the entry. A local HTTP body-based occurrence identity also collided across requests. The semantic gate failed. Lifetime sampling recorded a 1,343,287,296-byte peak across the 13 processes, zero sampling errors and zero live processes at the end. This run used four desktops. The burst design requires sixteen.

## Reproduction

Use the clean source at `0185e9a6f9d46ebccb88ff285c6e329ace974cdb` and the existing Linux capture base image specified in the launcher. The supervisor grants the collector the local capabilities in the launcher and disables external networking. The evaluator exited with code 1. The source manifest and raw diagnostic data are produced within the local receipt directory.

```sh
bash scripts/run-dec026-native-preflight.sh --execute --bundled-native --publication-contacts --content-handoff
```

The measured control used 12 seed publications, two separately funded pairs and eight relays. It supplied no release or prototype authorization.

## Independent evidence

| Boundary | Result |
| --- | --- |
| Six original offers | Five good, one uncertain publish; two searches and two mailbox operations good |
| Separate exact retry | One retained retry row; never added to the six-offer good denominator |
| Content | Two good / four submitted; two failures retained |
| Exact placement / replay / failed admission | Four ready exact-five warmups; exact replay and failed-admission controls passed |
| Native physical capture | 8,996 / 8,996 directions; zero unmatched directions under the native proof |
| Original strict check | Failed; its diagnostic reports eighty unconsumed directions separately from native closure |
| Relay semantic ledger | Failed: three unmatched response directions |
| Local HTTP semantic ledger | One failed with conflicting terminal outcomes; other three valid; all four physical HTTP byte coverages exact |
| Independent sampled aggregate RSS | 1,343,287,296 B peak in setup; thirteen members; zero sampling errors; zero final live members |
| Ownership brackets | **Incomplete**: both censuses list supervisor plus collector but report three cgroup tasks rather than two |
| Original evaluator exit / artifact pass | Exit one; artifact pass false |

The native numerator is **42,060,703 workload IP bytes**: 41,408,750 across real relay front edges plus 651,953 local HTTP IP bytes. Artificial proxy-back legs add 41,564,792 B and remain excluded. All observed IP bytes including those artificial legs are 83,625,495 B. The complete original/private and projected/public strict diagnostics and native results compare equal, including per-connection counters. No byte tolerance, residual allocation or problematic-row omission is used. [Native audit](physical/native-audit.json.gz) · [Original strict diagnostic](physical/strict-audit.json.gz)

The independent high-water is attributed to 111,509,504 B parent, 594,432,000 B desktop and 637,345,792 B relay RSS at the same observed setup scan; zero unknown/unallocated bytes at that scan. Attribution did not overflow and accepted its phase journal. It remains sampled evidence and cannot bound processes or peaks between scans. The ownership task-counter failure is retained despite zero observed final live process members; it cannot support the prospective supplemental classifier.

## Grounded semantic diagnosis

Three destination-zero connections, fixture-local IDs 153, 159 and 165, carry a paired 12,127 B request. On each, the destination's complete independent wire oracle records one 11,213 B response and the entry's outbound complete wire oracle records **zero responses received**. Raw observer counts agree with those independent oracles. The request frame, exchange value and length match between endpoints in memory. The directly observed inner operation class is content. No content-request subtype or specific timeout cause is inferred from size or timing. These are actual asymmetric application receipt observations, rather than a missing observer callback. The strict semantic failures remain red and every physical byte remains charged. [Safe reduction](semantic-failures.json)

One local HTTP ledger failure is a distinct, reproducible observer identity defect. Four terminal events have accepted / accepted / rejected / rejected outcomes, on three observed HTTP sockets and three observer groups; one group contains two separate requests. Their captured request frame values, lengths and run-scoped exchange values are equal. `IntegratedLocalHttpTelemetry.observeMessage` derives its exchange identity only from the request body/application request identifier. Consequently separate real local HTTP requests, including repeated calls on keepalive, can share one terminal-outcome key and falsely conflict.

The bounded candidate correction is to assign a fresh process-local HTTP request occurrence inside each actual `observeMessage` invocation and key the request, response and terminal diagnostics to it. The on-wire request, frame digest, user data and application request identity remain unchanged. The conflicting-terminal check must still reject contradictory outcomes within one actual HTTP request. This receipt does not apply the correction or relabel the historical ledger; it is recorded separately before the prospective fix.

## Reproduction and privacy

The seven files under `physical/` are sufficient to reproduce both physical audits. They contain typed native counters, header-only isolated-loopback packet metadata, a sanitized capture input, fixed outcome/count fields, recipe hashes and full private-input SHA-256 provenance. The original 27.4 MB raw edge/event file, 33.4 MB application artifact, raw logs, observer digests, signed identities, payloads, wallet state and credentials are not published. Process PIDs are omitted from the public summary. Header tuples/sequence metadata are retained only for exact physical replay.

```sh
python3 scripts/dec026-public-physical-receipt.py verify docs/handover/2026-12-05/dec026-bundled-six-0185e9a/physical
```

To regenerate the safe semantic reduction from retained private originals, without sockets or workload:

```sh
python3 scripts/dec026-six-semantic-forensics.py PRIVATE_RUN SAFE_REDUCTION.json
```

The reduction exports counts, fixed roles, fixture-local ordinals, booleans and whole-file provenance hashes. All equality matching uses existing run-scoped values only in memory; no value, key, payload or external identifier is written. Positive physical closure remains separate from the original application/semantic failures and incomplete ownership bounds.

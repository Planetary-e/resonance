# DEC-026 under the 1.5 MiB budget

The objective remains 1,572,864 bytes per good primary operation and 128 authorizations per owner lifetime. The requester retains its existing allocation. The stronger envelope saves 37.3% on a small two-hop exchange. With the existing relay-discovery path, the projected burst still costs **1.721 MiB/good** before extra work. Independently, 16 burst requester lifetimes exceed their own available authorizations on the healthy full-read path. DEC-026 remains **NO-GO** for the session prototype. [Decision](../../../../delivery/decisions/DEC-026.md)

## Actual wire measurements

The control sent 23 matched numeric payload shapes in the original and compact formats and one additional compact signed application case. All **47** arms opened a fresh verified TLS connection on each hop. Each receiver checked the exact frame bytes, including the reply the entry forwarded from the destination. The same fixture validated the recovered application bytes, cryptography and, in the signed case, the original signature and admission binding. The fixture generated fresh envelopes locally. The paired formats carry identical application data but encrypt it in separate domains. No historical private payload was reconstructed. [Numeric WSS receipt](nested-wire.json) · [Wire harness](../../../../scripts/dec026-nested-wire.ts)

| Two-hop DATA for one completed exchange | Original | Compact | Saved |
| --- | ---: | ---: | ---: |
| Small lookup or empty mailbox | 50,026 B | 31,383 B | 18,643 B |
| Deposit | 126,482 B | 82,583 B | 43,899 B |
| Populated mailbox read | 71,874 B | 47,767 B | 24,107 B |

The conversion removes redundant Base64 inside and outside the encrypted envelope and keeps lengths tied to the original padding class. Its canonical input restriction, changed absolute sizes, mixed-peer behavior and joint timing still require protocol and privacy review. It exercised the application signature locally and transferred byte-identical prevalidated frames. Native handlers and admission redemption are outside this wire control. Encrypted stream counts include proxy-observed bytes through WebSocket closure and fixture cleanup. The proxy can close remaining sockets. Natural TLS drainage and IP traffic are unmeasured. [Codec checks and format boundaries](../../../evals/v04-dec026-offline-envelope-representation-2026-12-05.md)

## Two native runs, repriced without a rerun

The protected captures retain frame lengths. The reducer matches them to measured original size classes and charges each physical transmission once. In both runs the signed-forward descriptor is 22 bytes longer than the wire fixture. The compact forward length is a fixed offset from its old serialized length, so these 22 bytes are fully charged in both formats. All discovery, local API traffic, failures, retries, setup and other captured costs stay charged. This estimates the isolated effect of replacing eligible DATA. [Public length histograms](native-spectrum.json) · [Reproducible forecast](forecast.json)

| Full six-offer measurement | Good primary | Actual measured | Projected with stronger envelope | Projected MiB/good |
| --- | ---: | ---: | ---: | ---: |
| Budget only | 5 | 29,123,337 B | 22,657,720 B | 4.322 |
| Guarded | 6 | 29,700,897 B | 23,152,506 B | 3.680 |

The guarded run's observed value remains **4.721 MiB/good**, with three of four content exchanges completed on time. No revised DATA format or discovery treatment has been run through that workload. [Native results and deadline failure](../dec026-revised-budget/README.md)

## Full workload with current discovery

The reducer uses the larger per-method sampled transport residual from the stronger and previous codec controls and adds the least expensive measured current discovery bundle, 24,430 bytes, with optimistic publication-only contact reuse. The table gives scenarios with zero target-index cache misses and with all 334 mailboxes needing an extra five-front search. Every projection uses 997 good operations in the denominator. The nominal row assumes equal-speed placement. The burst allocation follows the evaluator's worker assignments. Missing policy, background, content and failure costs remain additive. [Calculation](../../../../scripts/dec026-joint-preflight.py) · [Discovery samples](../dec026-fixed-prefix-measured/forecast-strict-three.json)

| Source placement | Core RPCs | MiB/good with current discovery | Including all target misses | Excess with zero target misses |
| --- | ---: | ---: | ---: | ---: |
| Burst | 26,974 | 1.721 | 1.826 | 230,535,592 B |
| Nominal scenario | 28,234 | 1.801 | 1.906 | 314,609,852 B |

## Why a byte saving cannot fund the entire requester lifecycle

The evaluator issues **1,024 requester authorizations** for each full 48-offer lifecycle. That comes from the existing estimator for 16 publishes, 16 searches and 16 mailbox offers, rounded up to its next 256-token batch. A healthy balanced lifetime consumes 415 for its own setup publication, 16 foreground publications, 16 searches and 16 five-replica deposits. Its global inbox reads then require 680 or 760. A single five-front durable sender ACK read per mailbox adds another 80. The healthy demand is therefore **1,175 or 1,255**, before target lookups, content, background and retries. The corresponding owner's basic setup and inbox demand is 95 of 128. Owner and requester inventories belong to different identities. [Per-lifetime results](requester-funding.json) · [Wallet reservation](../../../../packages/node/src/blind-admission-wallet.ts)

The repeated real-store test used the original signed requester-fetch constructor and the real admission binding function. Two independent scans of 1, 5 and 17 resident publications produced **10, 50 and 170 distinct destination/action/request bindings**, respectively. The transport fixture uses synthetic admission. Its unsolicited-deposit control showed that suppressing the unrelated scans omits a valid new match and that restoring them finds it. A fresh publication independently creates a pre-write and post-write lookup, each with a new signed request ID at all five fronts. Exact retries still reuse their original binding. [Real-store test and source hashes](resident-bindings.json) · [Test](../../../../packages/node/src/__tests__/resident-mailbox-growth.control.test.ts)

At burst placement, 16 full requesters run short even before the sender ACK reads. Charging one ACK pass gives a sum of **3,376 missing authorizations across the underfunded identities**, although the aggregate across all 24 requester inventories is short by only 34. Unused tokens in short lifetimes cannot pay another identity's reservations. In the equal-speed nominal scenario the corresponding sum is 4,620. A dynamic program also gives failed offers zero cost and removes all later residency for failed publishes. Even with this advantage the burst needs 28 missed offers before counting sender ACKs, or 44 with them, against five tolerated. These are counts for **complete healthy work**. An HTTP 200 or an observed positive match can survive unrelated partial inbox failures. The model makes no unconditional claim about the grader's good counter. [Funding calculation](../../../../scripts/dec026-requester-funding.py) · [Exhaustive small-trace cross-check](../../../../scripts/test_dec026_requester_funding.py)

Reducing requester funding demand while preserving global freshness requires a way to prove coverage of independent resident mailboxes within the existing authorization rules. A sender-only ACK endpoint could serve a narrower product need, but cannot supply that global view. Increasing requester issuance or rotating pairs sooner would change the experiment. Increasing owner issuance would leave this deficit intact.

## Reproduction

From the repository root, write new measurements to fresh files:

```sh
node --import tsx scripts/dec026-offline-envelope-representation.ts --measure-wire > /tmp/dec026-new-nested-wire.json
npx vitest run --config scripts/dec026-resident-mailbox.config.ts
python3 -m unittest discover -s scripts -p test_dec026_requester_funding.py
python3 scripts/dec026-requester-funding.py
python3 scripts/dec026-joint-preflight.py
```

The two Python reports replay the committed public inputs. For maintainers with the original protected captures, pass both run directories to `scripts/dec026-canonical-frame-spectrum.py` to regenerate the two public histograms. No identities, application payloads or tokens are exported.

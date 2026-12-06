# DEC-026 under the 1.5 MiB budget

**Service-time correction.** Under the fixture’s shared source limits, the complete healthy burst requires at least 448 minutes with fresh discovery on every RPC. The 30-minute roster sensitivity below cannot represent that run. Static schema compression removes roster downloads and yields a projected core of 1.343–1.478 MiB/good across the four modeled cases. Full qualification still fails requester funding. [Reconciled service time, bytes and funding](../dec026-roster-service-time/README.md)

The agreed budget is **1.5 MiB per good primary operation and 128 authorizations per owner**. A paid lookup with the stronger envelope and fresh relay discovery together used **44,795–44,798 encrypted TCP bytes** across two hops. Applying the measured components to the workload gives **1.264 MiB/good for burst and 1.318 for the nominal placement scenario** before additional target searches, roster refreshes, background and failed work. The native guarded run still measured **4.721 MiB/good**. Sixteen full requesters run short of authorizations on the healthy path. DEC-026 remains **NO-GO** for the session prototype. [Decision](../../../../delivery/decisions/DEC-026.md) · [Combined measurements](combined-wire.json) · [Forecast](forecast.json)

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

## Fresh discovery and DATA on one pair of connections

The client opened one verified WSS connection to its independently chosen entry, and the entry opened one to the selected destination. The entry and destination answered the original fresh signed challenges. The client verified the entry, destination key and address separation before using the returned keys to send DATA. Both sockets closed after that operation. A common dictionary encoded public relay metadata in six fixed 512-byte frames. The roster supplied compression input only. Reading it as evidence of current permission failed the separate storage-change and key-rotation control. [Public-roster test](../dec026-public-roster-control/README.md) · [Isolated protocol boundaries](../../../evals/dec026-operation-contact-collapse/README.md)

Across five independent destinations the combined trial spent a genuine configured authorization for each successful lookup and preserved the three entry and two destination rate charges. Each of the five dictionary-encoded operations carried 34,471 DATA bytes, including 3,072 metadata bytes. The paired complete operations with ordinary metadata used 51,024–51,025 encrypted TCP bytes versus **44,795–44,798 B** with the dictionary. All fifteen successful arms (including five DATA cost references) verified a fresh TLS handshake, both FINs and both closes at each proxy, matching byte counters in both directions and zero errors or buffered residue. Five separate fault arms exercised a dictionary mismatch, overflow after a descriptor change, withdrawn permission, cancellation and deadline expiry. They remained incomplete, spent zero application authorizations and retained 6,004–6,547 B of proxy traffic per failure. Natural drain is attested for the successful arms. These are isolated loopback TCP payload measurements. [Combined receipt](combined-wire.json)

The joint forecast charges fresh discovery on **every** RPC, both DATA sockets once and the largest sampled incremental dictionary cost (3,242 B). It carries forward the larger observed setup allowances across the fixtures. The 997-good budget is 1,568,145,408 B. The table excludes the roster, background, failures, retries, content and local HTTP. Only the signed lookup was run with the two changes combined. Other methods use their individually measured payload classes and transport-cost scenarios. [Reducer and assumptions](../../../../scripts/dec026-joint-preflight.py)

| Placement | Core subtotal | With all 334 target searches missing cache | Remaining in that case |
| --- | ---: | ---: | ---: |
| Burst | 1.264 MiB/good | 1.336 MiB/good | 171,775,488 B |
| Nominal, equal speeds | 1.318 MiB/good | 1.390 MiB/good | 115,321,188 B |

A whole eight-relay roster download cost **14,161 B** on a separately measured fresh TLS connection. At a hypothetical 30-second independent refresh cadence, charging one cold start per relay and desktop lifetime plus 30 minutes at peak concurrency consumes 21,184,856 B burst or 10,932,292 B nominal. With all target misses this leaves **150,590,632 B burst and 104,388,896 B nominal** for other unpriced work. At 4.5 hours of the same peak refresh traffic the burst subtotal is already **12,544,088 B over** while the nominal subtotal leaves 22,821,536 B. The fixture supplied all participants a matching dictionary. These sensitivities price downloads separately. Neither run duration, update frequency nor dictionary availability in the full workload has been established. [Closed roster stream](../dec026-public-roster-control/result-tls-stream.json) · [Full sensitivity rows](forecast.json)

## Why a byte saving cannot fund the entire requester lifecycle

The evaluator issues **1,024 requester authorizations** for each full 48-offer lifecycle. That comes from the existing estimator for 16 publishes, 16 searches and 16 mailbox offers, rounded up to its next 256-token batch. A healthy balanced lifetime consumes 415 for its own setup publication, 16 foreground publications, 16 searches and 16 five-replica deposits. Its global inbox reads then require 680 or 760. A single five-front durable sender ACK read per mailbox adds another 80. The healthy demand is therefore **1,175 or 1,255**, before target lookups, content, background and retries. The corresponding owner's basic setup and inbox demand is 95 of 128. Owner and requester inventories belong to different identities. [Per-lifetime results](requester-funding.json) · [Wallet reservation](../../../../packages/node/src/blind-admission-wallet.ts)

The repeated real-store test used the original signed requester-fetch constructor and the real admission binding function. Two independent scans of 1, 5 and 17 resident publications produced **10, 50 and 170 distinct destination/action/request bindings**, respectively. The transport fixture uses synthetic admission. Its unsolicited-deposit control showed that suppressing the unrelated scans omits a valid new match and that restoring them finds it. A fresh publication independently creates a pre-write and post-write lookup, each with a new signed request ID at all five fronts. Exact retries still reuse their original binding. [Real-store test and source hashes](resident-bindings.json) · [Test](../../../../packages/node/src/__tests__/resident-mailbox-growth.control.test.ts)

At burst placement, 16 full requesters run short even before the sender ACK reads. Charging one ACK pass gives a sum of **3,376 missing authorizations across the underfunded identities**, although the aggregate across all 24 requester inventories is short by only 34. Unused tokens in short lifetimes cannot pay another identity's reservations. In the equal-speed nominal scenario the corresponding sum is 4,620. A dynamic program also gives failed offers zero cost and removes all later residency for failed publishes. Even with this advantage the burst needs 28 missed offers before counting sender ACKs, or 44 with them, against five tolerated. These are counts for **complete healthy work**. An HTTP 200 or an observed positive match can survive unrelated partial inbox failures. The model makes no unconditional claim about the grader's good counter. [Funding calculation](../../../../scripts/dec026-requester-funding.py) · [Exhaustive small-trace cross-check](../../../../scripts/test_dec026_requester_funding.py)

Rate limits are independently binding. With 13 residents, a fresh five-front inbox scan alone needs 195 entry units. Three empty entry windows have an aggregate capacity of 180. Under the original placement, **76 of 334 burst statuses** and 100 nominal-scenario statuses exceed that aggregate before a sender ACK read. Charging that ACK pass raises the counts to 92 and 120. A favorable reset can occur during the ten seconds. These counts establish pressure on an unchanged window, not a measured deadline failure rate. [Rate limiter](../../../../packages/relay/src/rate-limiter.ts) · [Per-placement counts](requester-funding.json)

The independent coded-page experiment tested a potential reader redesign. Four compatible fragments can recover the original deposit, but one to three accepted copies require paid fallback. One paid query at each front for a global page would need an expressly defined read scope. An existing single-publication token does not establish that authority. With attempted pages and sender ACKs charged, a full requester would need at least **four or five of 16** favorably placed rounds to cover its wallet deficit. A real design needs to establish fresh coverage, partial-placement behavior, and equivalent authorization and privacy before it can earn those savings. [Coded-page funding frontier](../dec026-c11-funding/README.md)

Reducing requester funding demand while preserving global freshness requires a way to prove coverage of independent resident mailboxes within the existing authorization rules. A sender-only ACK endpoint could serve a narrower product need, but cannot supply that global view. Increasing requester issuance or rotating pairs sooner would change the experiment. Increasing owner issuance would leave this deficit intact.

## Reproduction

From the repository root, write new measurements to fresh files:

```sh
node --import tsx scripts/dec026-offline-envelope-representation.ts --measure-wire > /tmp/dec026-new-nested-wire.json
node --import tsx scripts/dec026-operation-contact-collapse.ts --nested-data > /tmp/dec026-new-combined.json
npx vitest run --config scripts/dec026-resident-mailbox.config.ts
python3 -m unittest discover -s scripts -p test_dec026_requester_funding.py
python3 scripts/dec026-requester-funding.py
python3 scripts/dec026-joint-preflight.py
```

The two Python reports replay the committed public inputs. For maintainers with the original protected captures, pass both run directories to `scripts/dec026-canonical-frame-spectrum.py` to regenerate the two public histograms. No identities, application payloads or tokens are exported.

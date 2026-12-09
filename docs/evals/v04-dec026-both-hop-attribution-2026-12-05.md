# DEC-026 bounded both-hop attribution — December 5, 2026

Experiment contract: distinguish connection setup from retained matched non-discovery DATA
using retained actual desktop receipts and current-source envelope construction.
No workload rerun, session prototype, rate/threshold change or production edit.
Parent: DEC-026/K1/K7. Preserve per-message privacy padding, signatures, independent
route verification and replay rules. Acceptance: reproducible arithmetic, source
serialization/decryption checks, explicit per-hop known/unknown bounds and no
forecast acceptance from invalid historical ledgers. The offline source control
uses synthetic 64/4096/7000-byte inputs, existing real cryptography and fixed keys
across independent requests; it does not open a socket. Historical full-lifecycle
measurements and this representation control must never be summed or conflated.

## Finding

The retained matched non-discovery DATA plus local API bytes exceeds the budget
under a specific **unchanged message count, body and local-traffic counterfactual**:
assign zero cost to every discovery exchange and every unallocated relay byte,
but preserve the observed private-entry, destination-forward and response DATA.
That calculation fails the byte budget in both historical profiles. It does not
establish inevitable or steady-state traffic: these DATA include setup,
maintenance, retries and failed work, and one profile lacks a terminal lifecycle.
The ledgers remain invalid, so this is not a certified physical lower bound.

The current-source representation control separately verifies per-message costs
on both hops. Keeping the same message format while reusing relay keys retains
padding, encoding and cryptographic envelopes. That result does not determine
how many such messages an alternative would need. Evidence does not select
connection reuse, fewer semantic operations, or a representation change as a
feasible design, and the historical format must not be substituted for current
source. It only rules out budget passage under the stated unchanged-count/body/
local counterfactual, taking the partial attribution as given.

## Retained actual traffic attribution

Inputs are the portable `dec026-peer-run/result.json` and
`dec026-desktop-finalization/result.json` under `docs/handover/2026-12-04`, SHA-256
pinned by the generated [analysis](dec026-both-hop-attribution-2026-12-05.json).
`python3 scripts/dec026-both-hop-attribution.py` reproduces it with standard
Python only. No raw application material or keys are copied.

| Retained run | Peer, six good | Finalization, four good |
| --- | ---: | ---: |
| Relay socket-stream bytes | 30,057,156 | 25,187,147 |
| Matched DATA bytes | 20,947,076 (69.69%) | 17,432,539 (69.21%) |
| Unallocated relay stream bytes | 9,110,080 | 7,754,608 |
| Entry private request DATA | 9,595,396 | 8,009,563 |
| Entry indirect discovery DATA | 794,520 | 651,213 |
| Destination forwarding request DATA | 4,311,525 | 3,620,286 |
| Contact discovery DATA, hop split unavailable | 2,418,909 | 1,996,379 |
| Response DATA, hop split unavailable | 3,826,726 | 3,155,098 |
| Local API socket-stream bytes | 373,357 | 424,481 |

`reconcileIntegratedSemanticLedger` pairs raw frames by connection, direction,
ordered occurrence and digest; each matched raw frame adds once. Inner cost
records add zero raw bytes. The table therefore never adds nested semantic costs
to physical frames. Source phases identify entry requests and destination forwards;
contact discovery and response aggregates span hops. The retained matched per-hop DATA sums are **10,389,916 entry / 4,311,525 destination** for peer, and **8,660,776 /
3,620,286** for finalization. Same-run per-hop physical denominators were not
retained in these summaries; per-hop coverage percentages cannot be computed.
The 69% figures are aggregate paired DATA/relay-stream fractions, not complete
semantic-coverage or physical-packet pass rates.

Peer has 20 missing-semantic connections and one missing terminal lifecycle;
finalization has 20 missing-semantic connections. The peer packet mapping also
failed. These defects remain disqualifying. The table describes retained paired
observations, not a certified lower bound against every possible instrumentation
error. Prior paired-omission/duplicate counterexamples and later packet failures
are not reset by this calculation.

## Unchanged-count/body/local counterfactual

For the peer run let R=17,733,647 B be retained matched private-entry request +
destination-forward request + response DATA, including setup/maintenance/retry/
failed work. Let L=373,357 B be unchanged local API. Assign every other byte
(including all discovery, not just TLS setup) to A=12,323,509 B. This is a
counterfactual assignment, not measured amortizable overhead. The algebraic
model `R + L + A/n` leaves **18,107,004 B** even at `n → infinity`, provided all
retained DATA counts/bodies and local bytes remain unchanged:

| Peer-run denominator scenario | Allowed total | Counterfactual remaining bytes/good | Retained DATA reduction needed with local fixed |
| --- | ---: | ---: | ---: |
| Four good, counterfactual | 4,194,304 B | 4.317 MiB/good | 78.45% |
| Six good, observed | 6,291,456 B | 2.878 MiB/good | 66.63% |

No finite n in this model can meet either budget while retaining those counts,
bodies and local bytes. The
maximum removed fraction under this intentionally generous assumption is 40.50%
of the peer total. Finalization corroborates the shape: its retained matched non-discovery DATA plus
local API is 15,209,428 B, **3.626 MiB/good at observed four**, or **2.417 at ideal
six**. Its optimistic removable fraction is 40.62%. These are separate runs,
not samples to combine into one forecast.

For context, the earlier DEC-025 historical run (36,055,286 B) requires 88.37%
total savings at four good or 82.55% at six. Its entry/destination/local partition
is separate and cannot be used to assign the peer-run unknown bytes. Even free
entry in that older run leaves 11,437,036 B; destination+local must still shrink
63.33% at four good or 44.99% at six. This necessary budget arithmetic does not
establish any design's attainable savings.

## Current-source representation control

`node --import tsx scripts/dec026-envelope-attribution.ts` calls the actual current
crypto, envelope, descriptor and signed-forward functions. It constructs and
opens three independent exchanges with the same relay keys, verifies exact
request and response plaintext, and serializes both hops. No socket is created;
there is no protocol acceptance, durable publication, admission or desktop runtime.
The inputs are explicitly synthetic representation boundary probes, not claimed
workload samples. Existing dependencies were reused locally without installation.
The [result](dec026-envelope-attribution-2026-12-05.json) pins source hashes.

| Plaintext request and reply size each | Entry request | Destination forward | Response each hop | Both-hop DATA |
| --- | ---: | ---: | ---: | ---: |
| 64 B | 15,495 B | 12,105 B | 11,213 B | 50,026 B |
| 4,096 B | 15,495 B | 12,105 B | 11,213 B | 50,026 B |
| 7,000 B | 30,059 B | 23,029 B | 11,213 B | 75,514 B |

At the lower bucket, entry DATA is **26,708 B** and destination DATA **23,318 B**.
These are per-message serialized payload bytes after excluding connection setup
entirely. Reusing the relay keys does not eliminate them. The 64-byte and 4096-byte
cases have identical transport-format sizes; shrinking semantic content inside
that bucket alone produces no DATA saving. The 7000-byte case crosses the
request's padded inner JSON bucket and increases both request layers.

Current `sealLayer` already leaves the outer entry plaintext unpadded; it is
11,373 B in the first two cases. Destination plaintext pads to 8,192 B, with
16-byte AEAD expansion; response plaintext also pads to 8,192 B. The historical
aggregate cannot be rescaled to this source format without retained per-exchange
inputs/counts. Removing padding is not proposed: its privacy purpose remains an
invariant. This control measures per-message format cost, not required message counts or
permission to change privacy protections.

## Known versus unknown and stopping conclusion

- Known: phase-attributed historical DATA, exact source-format DATA in the three
  probes, historical total bytes, failed gates and arithmetic savings bounds.
- Unknown: TLS handshake/record versus WebSocket framing/control/close byte split;
  per-hop response/contact totals in historical summaries; complete physical
  occurrence validation; per-outcome and background physical byte partitions.
  Unallocated residual is **not** labeled setup or retransmission.
- Setup, retries, failed work, initial pair warm-up and maintenance are included
  in the historical full-lifecycle totals. The retained cost-by-traffic-class
  fields contain nested measurements; they cannot supply an additive physical
  byte split. This report does not remove failures/background from the budget.
- A fresh bounded lifecycle role/phase capture may classify its own retained demand,
  but plaintext TLS lifecycle counters do not measure encrypted handshake bytes.
  Its measurements belong to its own workload and source identity.

Supported conclusion: **the unchanged-count/body/local counterfactual does not
fit either retained profile's byte budget**, even assigning all discovery and
unallocated relay bytes zero cost. This does not establish that the retained
message counts are inevitable or must recur in a corrected design. Session reuse
may also alter discovery, setup, polling, retries and failed work; the calculation
does not model those effects. A positive design decision requires a validated
message-count/body model and independent physical closure. Exact connection setup
cost remains unmeasured, and neither a complete forecast nor a preferred feasible
architecture is established. DEC-026 remains NO-GO; no workload, protocol or gate
change follows.

Checks: source construction/decryption assertions passed; retained arithmetic
assertions passed; no network connections from these new controls. No quota or
per-agent monetary usage figure is available.

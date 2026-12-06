# Frozen burst8 DATA geometry and representation-conditioned bound

The existing JSON envelope format cannot fit the healthy complete frozen burst8
operation geometry within **1 MiB per good operation**, even granting free
connections, discovery, policy observation, local HTTP, content and background.
This conclusion is conditional on the specified complete fresh five-front work;
it is not a lower bound for every run the current partial-success grader might
label good, and not an impossibility result for other representations.

## Counts from the serialized source schedule

The frozen evaluator assigns sequence `i` to worker `i % 8`, operation kind
`i % 3` (publish/search/mailbox), and rolls each worker's pair after 48 offers.
For 1,002 offers this creates 24 pairs (16 complete 48-offer pairs and eight
partial pairs). There are 334 offers of each kind. Each requester begins with one
resident publication; successful publishes add one; each mailbox outcome forces
its own requester `/api/matches`. Summing the resident count at these 334 statuses
gives **2,846**, hence **14,230** independent requester inbox fetches. The
source's sequential sender submission → owner GET → sender GET/ACK chain does not
permit sharing a past scan with the next mailbox offer's future deposit.

| Counted completed private exchanges | Count |
| --- | ---: |
| Lookup/write/readback for 334 foreground + 48 initial publications | 5,730 |
| Five-front search | 1,670 |
| Mailbox deposit, owner fetch, sender ACK fetch: 5 each × 334 | 5,010 |
| Owner ACK maintenance: one × 334 | 334 |
| Requester global resident inbox reads | 14,230 |
| **Total** | **26,974** |

This independently reproduces the existing [placement model](../../../../scripts/dec026-resident-mailbox-forecast.py)
and [73f433a mix](../../2026-12-05/dec026-native-six-73f433a/mailbox-mix-cost.json).
The source geometry is exact; successful live residency and completed calls are
conditions, not observations of a full run. Resident publication leases outlive
the modeled run. Nominal next-free-worker placement is a separate scenario.

## A current-format lower bound without measured body or descriptor sizes

Let `b64(n) = 4*ceil(n/3)`. Source `private-envelope.ts` uses minimum 8,192-byte
padded destination plaintext and response plaintext, with 16-byte AEAD tags.
Their ciphertext Base64 fields alone therefore cost `b64(8192+16)=10944` bytes.
The entry plaintext contains at least that destination ciphertext string, so its
own encrypted Base64 field costs at least `b64(10944+16)=14616` bytes. Count the
entry request, forwarded destination request and the encrypted response on both
physical hops:

```
F = 14616 + 10944 + 10944 + 10944 = 47448 B/completed RPC
26974 * F = 1279862352 B
1002 * 1048576 = 1050673152 B  (ideal all-good budget)
 997 * 1048576 = 1045430272 B  (minimum-good budget at 99.5%)
```

Thus **1.218136 MiB/1002 good**, or 1.224245 MiB/997 good, before every other wire
field, signature carrier, large-body bucket, setup, policy exchange, failure,
background or content byte. This is a rigorous floor for this four-field JSON
layout and these completed-call counts. It is not a binary information minimum,
packet measurement, or minimum for a redesigned codec. Independent authorizations
remain unchanged; this arithmetic gives them free transport, not waived rights.

A generous five-failure sensitivity still exceeds the gate. Forgive every byte
of each failed offer. A failed publish can remove at most 15 own calls + 16 later
mailbox statuses × 5 resident fetches = 95 calls; a failed mailbox at at most 17
residents removes at most `5*17+16=101`; a failed search removes five. Subtracting
505 calls (allowing overlapping savings twice, conservatively) leaves
**1,255,901,112 B**, 1.201325 MiB/997 good. This sensitivity still requires all
remaining good work to complete its mandated fresh-front calls; it is not a bound
on arbitrary partial/failing-front execution.

The current mailbox grader requires at least three deposit receipts, one fetched
occurrence and an ACK, not five complete successful inbox replies. Runtime
`allSettled` paths can return partial results. A failed route may send fewer
fields/hops, and a publication failure may alter residency. Therefore the exact
healthy count must not be presented as an unconditional lower bound on every
accepted transcript. Conversely, partial coverage cannot establish the stipulated
fresh global semantics. No efficacy or perfect-repair assumption is hidden here.

## Existing report cross-check and representation-only sensitivities

All rows use the same 26,974 calls and the frozen asymmetric body sizes; they omit
all uncounted work above. MiB/good uses 997 good and the original 1 MiB gate.

| Representation or relaxation | Counted DATA B | MiB/good | Scope |
| --- | ---: | ---: | --- |
| Published original JSON mix | 1,513,569,004 | 1.447795 | Existing per-method serialized-size scenario |
| Published fixed-prefix carrier | 1,219,876,092 | 1.166865 | Exact 73f433a figure; subtract 2,722 B from each of four frames |
| Published nested packing, original payload buckets | 1,076,521,790 | 1.029740 | Existing offline reversible cohort; no 6,211-byte bucket change |
| Full ciphertext Base64 removal, all legacy metadata retained | 1,061,168,762 | 1.015055 | Unimplemented arithmetic sensitivity; zero new header cost |
| Crypto-only, other metadata charged zero | 1,007,706,294 | 0.963915 | Information-only relaxation, **not a format or pass** |

The first three rows reproduce existing results; no codecs were executed or
modified. The fixed-prefix total is exactly
`1513569004 - 26974*(4*2722) = 1219876092`.

The fourth row removes Base64 expansion of the four wire ciphertexts and the
nested destination ciphertext before entry encryption. It retains **every byte
of other legacy JSON metadata**, all signatures, exact signed application and
admission bodies, all original payload bucket sizes and all tags. It assumes zero
new framing overhead. Per-method totals are 35,283 B for small exchanges, 84,435 B
for deposits and 51,667 B for populated fetches. It still exceeds the 997-good
budget by **15,738,490 B**. This only removes a defined subset of Base64/JSON
representation overhead; it is not an optimum for arbitrary lossless encoding.

The last row additionally charges zero for all noncryptographic metadata and
framing. It retains the frozen destination/response padded bodies, five 65-byte
KEM encapsulations and five 16-byte tags across nested/wire copies, plus the two
64-byte descriptor/forward signatures. Application/admission signatures remain
inside their unchanged padded bodies. Small exchanges then cost
`4*8192 + 5*65 + 5*16 + 2*64 = 33301` B. The larger frozen buckets remain charged.
The apparent 37,723,978 B margin must cover missing authenticated IDs, endpoints,
expiries, metadata/framing and **all** other work. Zero-cost metadata is not
reconstructible wire encoding; this relaxation cannot justify a passing design.

The [existing size-equivalence analysis](../../../evals/v04-dec026-offline-envelope-representation-2026-12-05.md)
is binding to interpreting these rows: full forward ciphertext packing can turn
two equal old-size frames (different ciphertext/descriptor proportions) into
different new sizes. Fixed-prefix packing avoids that demonstrated distinction
within its stated cohort. The arithmetic full-binary row supplies no such proof.
Likewise, removing plaintext JSON/Base64 and selecting a smaller bucket for a
sample deposit could split an old padded equivalence class. Original bucket
assignments (minimum 8 KiB, larger buckets for the frozen deposit/fetch bodies)
are retained here; no sample-specific re-padding, smaller minimum padding,
selective codec, protocol/session implementation or privacy approval is inferred.

No representation row changes independent per-destination debits, the owner64
comparison, issuer rights, rate limits, physical gates or freshness. In
particular, fresh reads remain five independently authorized actions; byte savings
do not resolve the separately established funding deficit. Additional target
lookups, policy queries, failures, repair and maintenance must still be paid and
counted. No native evaluator or heavy host work was run.

## Reproduction

Run the small standard-library arithmetic script into a fresh candidate file:

```sh
candidate=$(mktemp /tmp/dec026-burst-data-bound.XXXXXX)
python3 scripts/dec026-burst-data-bound.py > "$candidate"
cmp "$candidate" docs/handover/2026-12-06/dec026-burst-data-bound/result.json
```

The script asserts the source-derived placement/counts and published fixed-prefix
cross-check, derives per-method sensitivities from retained numeric partitions,
and records input hashes. It performs no cryptography, network, protocol or
workload execution. The archived result is never overwritten by reproduction.

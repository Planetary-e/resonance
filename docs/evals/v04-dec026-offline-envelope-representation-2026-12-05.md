# DEC-026 offline private-envelope representation — December 5, 2026

The largest tested reversible candidate reduces a small completed private
exchange from **50,026 to 31,383 DATA bytes across both hops (37.27%)**.
The candidate alone does **not** fit the supplied nominal mailbox-growth mix:
its 998,932,902 counted DATA bytes leave 46,497,370 bytes at 997 good operations,
but the separate five-target lookup costs 52,409,610 bytes. That produces a
5,912,240-byte deficit before discovery, transport setup, failures, local HTTP,
content and other background traffic. No threshold, workload, retry, routing or
session changes were made. This is an offline representation and conditional
cost control, not a deployable protocol or K6 qualification.

## Four transmissions and asymmetric measured sizes

Each transmission is counted once at its physical hop. Responses happen once
on each hop; relay-outbound corroboration is not counted again. Values below
are serialized DATA, excluding WebSocket/TLS/IP setup and overhead.

| Application request / signed response bytes | Entry request old → compact | Destination forward old → compact | Destination response old → compact | Entry response old → compact | Both-hop total old → compact |
| --- | ---: | ---: | ---: | ---: | ---: |
| 64 / 64 probe | 15,495 → 7,003 | 12,105 → 7,402 | 11,213 → 8,489 | 11,213 → 8,489 | 50,026 → 31,383 |
| Ordinary 1,150 / 1,378 | 15,495 → 7,003 | 12,105 → 7,402 | 11,213 → 8,489 | 11,213 → 8,489 | 50,026 → 31,383 |
| Deposit 13,485 / 1,090 | 59,183 → 25,435 | 44,873 → 40,170 | 11,213 → 8,489 | 11,213 → 8,489 | 126,482 → 82,583 |
| Populated fetch 1,355 / 13,052 | 15,495 → 7,003 | 12,105 → 7,402 | 22,137 → 16,681 | 22,137 → 16,681 | 71,874 → 47,767 |
| 7,000 / 7,000 probe | 30,059 → 13,147 | 23,029 → 18,326 | 11,213 → 8,489 | 11,213 → 8,489 | 75,514 → 48,451 |

The 64-byte probes are format boundaries, not complete valid RPCs. The ordinary,
deposit and fetch sizes come from the frozen composed desktop record. Every
included successful request and response frame in that record was regenerated
from its exact sizes and matched its observed entry-frame bytes. The destination
forward uses the existing control descriptor; actual deployed descriptor sizes
can differ. Input hashes and the reduced numeric input are retained separately.

## Where the bytes come from

For the 64-byte original request, Base64 makes the application bytes 88 bytes.
The private payload's JSON and return key add 216 bytes at a 13-digit expiry,
so its plaintext is 304 bytes. A four-byte length plus 7,884 random bytes fills
the 8,192-byte request bucket. AEAD adds 16 bytes, producing 8,208 ciphertext
bytes; Base64 makes those 10,944 bytes. The forward instruction adds 429 bytes,
so the entry plaintext is 11,373 bytes. It is already **unpadded**. Entry AEAD
adds 16 bytes; Base64 makes 11,389 ciphertext bytes 15,188 bytes; its metadata
adds 307, producing the 15,495-byte entry frame. The signed destination forward
adds 1,161 bytes to the inner 10,944-byte string, producing 12,105 bytes.

A response is padded directly from its original signed bytes: 8,192 bytes plus
16-byte AEAD expansion, then 10,944 Base64 bytes and 269 metadata bytes. Each
hop therefore carries 11,213 bytes. The request's wrapped JSON can cross a
bucket before a same-sized raw response; this explains the 7,000-byte asymmetry.
Ciphertexts include incompressible encrypted random padding. A post-encryption
compressor cannot undo the inner Base64 that was encrypted by the entry layer.

The conservative nested alternative retains both original padding buckets and
packs only Base64 before entry AEAD and on the visible carriers. It reaches
35,345 bytes for the small case (29.35% saving). The stronger compact alternative
also represents the application `data` field as its original bytes **inside**
the request encryption, then pads according to the **original** JSON size class.
No content-dependent dictionary or compression ratio controls the output size.

For metadata width M and original bucket B, the largest raw application body is
`3*floor((B-4-M)/4)`. M ranges from 204 through 219 for all supported safe-integer
expiry widths 1 through 16. The compact padded size is the maximum, over those
widths, of `3*floor((B-4-M)/4)+M+12+4`. The 12 bytes describe the reversible
Base64 span; the final four bytes retain the authenticated length prefix.
All widths use the **same** target for a given original bucket:

| Original request bucket | Compact request bucket |
| ---: | ---: |
| 8,192 | 6,211 |
| 16,384 | 12,355 |
| 32,768 | 24,643 |
| 65,536 | 49,219 |
| 131,072 | 98,371 |
| 262,144 | 196,675 |

The original selection thresholds are retained. For a 13-digit expiry, 5,979
raw bytes are the last value in the old first bucket; 5,980 crosses it in both
formats. At 64 bytes, the reversible payload is 292 bytes, plus a four-byte
length and 5,915 random bytes, producing 6,211 bytes. AEAD makes 6,227 bytes.
The entry instruction temporarily has the same JSON shape with an 8,304-byte
ciphertext string; packing it before entry AEAD reduces its 8,733 bytes to 6,668.
The entry ciphertext is 6,684 bytes; packed wire metadata and its header add
319, producing 7,003. The response remains in its old 8,192-byte bucket and
packs to `8,208+269+12 = 8,489` bytes on each hop.

## The forward size oracle and its bound

Packing all visible ciphertext bytes independently is unsafe. Two valid signed
forwards can both be 23,029 bytes: one has a small ciphertext and large signed
descriptor, the other a larger ciphertext and smaller descriptor. Naive packing
makes them 20,305 and 17,573 bytes. This splits a formerly equal size class.
The control demonstrates that failure using real signatures and original parsing.
Legal whitespace can also inflate the small forward to the larger length.

The compact candidate therefore uses a fixed 8,300-character ciphertext prefix
and pads its forward carrier to **L−4,703**, where L is the original serialized
forward length, reconstructed from the compact bucket and unchanged metadata.
An eight-byte prefix header and four-byte carrier length are included. The
first bucket needs no extra class padding; the deposit case needs 8,192 bytes
of it. That is deliberate privacy cost. Descriptor minimum/maximum controls,
including 8×2,048-byte URLs and 64×128-byte fully JSON-escaped group names, retain
the original-length function over every supported bucket.

A larger fixed prefix is not justified by raw L alone over the complete legacy
parser domain: valid JSON whitespace, alternate escapes and equivalent numeric
spellings can change the original wire length without increasing ciphertext.
Descriptor-only bounds must also include escaped strings; assuming 64-byte
ASCII group names would be unsound. A future semantic/schema encoding could
canonicalize these variants and derive a tighter bound, but this experiment
neither implements that general parser nor claims a global codec optimum.

The prototype accepts canonical constructor serializations. A legal legacy
forward with whitespace in its ciphertext marker is parsed by the original
parser and rejected by the prototype extractor; this negative is retained.
Thus this is a uniform, pinned **canonical-constructor cohort** design, not a
transparent adapter for every legacy parser-accepted raw frame. There is no
format probe, conditional fallback or new retry. Mixed-version rollout and
malformed-carrier timing are unqualified. Absolute frame lengths change; old
size equivalence is preserved within the declared supported profile. No new
stable identifier is introduced. Existing timing, traffic counts, sparse/colluding
attacks and prior K6 failures remain unresolved.

## Frozen mailbox-growth cost

The counts are copied numerically, with source hashes, from
`scripts/dec026-mailbox-mix-cost.ts` and its desktop/placement inputs. They retain
334 operations of each type, publication setup, five independent stores, and
the measured empty-fetch growth. No change-page or replica-drain savings are
claimed here.

| Placement scenario | Counted compact DATA | Margin at 997 good | Separate five-target lookup | Margin after lookup | After another 50 MiB reserve |
| --- | ---: | ---: | ---: | ---: | ---: |
| Nominal, 22 pairs | 998,932,902 | 46,497,370 | 52,409,610 | −5,912,240 | −58,341,040 |
| Burst allocation, 24 pairs | 959,390,322 | 86,039,950 | 52,409,610 | 33,630,340 | −18,798,460 |

The nominal placement is a scenario; the burst allocation follows the source
worker allocation. The reserve is sensitivity, not measured overhead. The
receipt also gives 100/200 MiB reserves and the earlier 25/30/35-route scenarios.
The asymmetric mix supersedes the optimistic equal-small-body scenario for
this growth question. The budget remains 997×1,048,576 bytes; no relaxed good
count or denominator is used.

Failures are counted by the frames actually sent. A first-bucket request that
reaches only entry costs 7,003 candidate DATA bytes; both request hops without
a reply cost 14,405; a completed small exchange costs 31,383. An exact retry is
another attempt, not a free logical-operation deduplication. No saving is assigned
to absent frames, discovery, handshake, controls or unchanged errors. The retained
failure-inclusive desktop ledger supports a separate **conditional** minimum
1,511,107-byte format saving if its phase aggregates contain eligible canonical
frames. Aggregates do not retain each original frame, so that is not an exact
re-encoding or a whole-workload forecast.

The small layout-conditioned payload/encapsulation/tag floor is 29,211 bytes
with the candidate's selected buckets, versus 33,173 with the old buckets.
These omit metadata/signatures and are not information-theoretic lower bounds
for every possible representation. Further semantic encoding remains a design
question. The present candidate alone cannot be presented as solving nominal
measured growth.

## Verification and reproducibility

Run from this checkout:

```
node --import tsx scripts/dec026-offline-envelope-representation.ts
node node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext --esModuleInterop --skipLibCheck scripts/dec026-offline-envelope-codec.ts scripts/dec026-offline-envelope-representation.ts
```

Both pass. The offline harness exercises 44 asymmetric/symmetric size pairs
through three variants; every safe expiry width at its old bucket boundary;
near-limit actual timestamps; 96 symbolic entry length classes; 18 descriptor
extreme/bucket combinations; malformed lengths, truncation, caps, metadata,
wrong domains/keys and unsupported legacy parsing. It reconstructs a signed
content poll and opaque admission presentation byte for byte, retains the exact
admission binding, and verifies a signed reply. Cryptographic admission
redemption is not exercised; its original presentation bytes are preserved.

Production source is unchanged. Generated temporary modules add reversible
pre-AEAD/post-AEAD adapters and separate experimental HPKE domains. The original
public entry/destination parser bodies match the source byte for byte; the
original application parser and signed-forward/reply verifiers execute after
reconstruction. The temporary modules are deleted. No socket, routing/session
prototype, desktop or network campaign is run.

[Result](../handover/2026-12-05/dec026-offline-envelope-representation/result.json)
contains numeric partitions and source/dependency hashes, with no keys, digests
of private frames, ciphertexts, endpoints or peer identities. The frozen reduced
mailbox input retains only numeric sizes/counts and source hashes.
`qualifiedCoverage` and default activation remain false. Independent review,
full legacy input handling, bounded allocation/CPU measurements, empirical K6,
physical packet costs and a composed capacity forecast are still required.

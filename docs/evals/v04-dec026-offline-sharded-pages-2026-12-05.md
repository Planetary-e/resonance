# DEC-026 public shards and private-selector alternatives — December 5, 2026

Smaller publication shards do not produce a viable frozen burst forecast in this
bounded study. The best tested seeded public-shard policy still costs a median
**1,263,133,158 DATA-plus-private-stream bytes**, a **217,702,886-byte deficit**,
even assigning discovery, new-key scans, failures, local traffic and background
zero cost. The new coded global read-plane is materially more promising: C11
holds the required healthy ten-deposit interval in the same response bucket as
an uncoded C3 page, without adding recipient selectors or multiplying page calls.
It remains conditional on coverage, original authorization, source evidence,
contact/startup costs and deadlines. No runtime or routing change was made.

Reproduce the deterministic numeric and observer controls with:

```
python3 scripts/dec026-offline-sharded-pages.py
```

[Result](../handover/2026-12-05/dec026-offline-sharded-pages/result.json) and
[coded inputs](../handover/2026-12-05/dec026-offline-sharded-pages/coded-inputs.json)
retain source hashes and numeric quantities. The model uses 64 synthetic honest
key placements, not actual retained publication hashes or observed overflow
frequencies. It charges one original cold seed before using page cursors.
Recovery is assumed to succeed, an optimistic deadline assumption.

## Public prefix design and branch assumptions

The layout is an active-publication-independent public namespace of S prefixes,
with publication IDs mapped by a fixed public hash. Real and cover slots use a
fixed public capacity. A reader never sends a recipient list. Once a fixed
public-resident-count threshold is reached, it requests **all S prefixes** from
every front, trial-opening all old resident keys locally; before that it uses
ordinary reads from the outset. No extra per-reader handle or private-arrival-
dependent page size is introduced. N was already exposed by baseline scan counts;
that fact is an explicit observer-model assumption, not a K6 pass.

The tested S values are 1/2/4/8/16, capacities 1/3, and fixed N thresholds.
The exact source burst assignment and a hypothetical balanced nominal stride2
assignment drive the publication and deposit sequences. Deposits repeatedly
target each pair's original owner publication: they are not independently
reshuffled among shards on every status. This retains persistent hot buckets.
Two recovery policies are compared: whole resident fallback and recovery only
for resident publications in independently gapped shards. The latter is a
cheaper *conditional* branch with additional cadence/membership concerns.

The best burst point is S4/C3, threshold N12, scoped shard recovery:

- Minimum over 64 placements: 1,236,901,848 bytes.
- Median: 1,263,133,158 bytes; median 38 warm fallback visits.
- Maximum: 1,306,435,638 bytes.
- Legal hot-shard placement: 1,472,567,268 bytes, 76 warm fallback visits.

Even the minimum misses the unchanged 997-good budget before all omitted costs.
The nominal best is S1/C3: sharding adds no benefit over the earlier global page.
Legal key selection can concentrate records in one prefix; no proof of uniform
publisher key selection is assumed. To guarantee ten unseen records in any hash
bucket under all legal placements, that bucket needs capacity ten. Querying every
such bucket only multiplies the global-page cost. Epoch striping can balance
records, but requires all stripes to be read and reduces to fixed multi-page
packing, not private recipient selection.

## Selector and false-hint challenges

Deduplicating only a reader's real shards without padding reveals how many
prefixes its formerly equal-N publications occupy. Padding request count does
not automatically hide ownership grouping if one request explicitly aggregates
a selector set. The executable worlds have the same four independent old
publication reads and two reads per client, but different new grouped prefix
sets. This is a noncolluding-role counterexample. A colluding entry/destination
may already map the original targets; that historical failure does not waive the
separate noncolluding game.

Querying all public prefixes avoids a personalized selector. Per-shard fallback
still changes cadence when unrelated or malicious global records overflow a
shard, and can expose a resident hash distribution. An owned false hint with no
valid original produces additional reads and no ACK; the earlier paired joint
ACK negative remains. Fixed page size and real/cover encryption do not establish
incremental timing privacy. No AUC claim follows from these exact abstract views.

Public full pages also broaden access to encrypted historical copies compared
with an ownership-authenticated mailbox API. Existing fresh admission,
eligibility, generation, consent, outbox cutoff and post-retirement semantics
cannot be replaced by saying that the payload is encrypted. No new public
recipient set or stable pseudonym is accepted as free authorization.

## Adaptive global, oblivious and broadcast bounds

A materially different N-only adaptive policy chooses ordinary scans or global
C12 full pages without any recipient selector. It pays a complete old seed scan
plus its page on transition, then uses pages. Optimizing the first transition
per pair gives **1,147,152,888 bytes** for burst, **101,722,616 over budget**, even
with all discovery/fault/new-key/local/background costs zero. Full pairs seed at
N6; short pairs remain ordinary. Thus simply waiting until pages amortize does
not rescue the large global page.

An ideal oblivious, privately authorized own-set selector is also retained as
an explicitly unimplemented lower case. It returns only relevant complete
messages, without revealing the selector or falsely asserting absence. An
uncoded single-owned-slot point has the earlier C1 cost. Two **coded** own slots
would fit the eight-KiB reply tier: 156,915 DATA bytes per five-front status,
27,361,280 fewer over 334 statuses. Even assigning query/proof bytes zero, the
publication-only contact-reuse scenario still misses nominal by **17,346,308
bytes** and burst by **19,647,638 bytes**, before other costs. Query authorization,
PIR/oblivious computation, extra owned messages and CPU are not solved. A request
that leaves the first 5,979-byte bucket adds 17,068 DATA per relay exchange;
query/proof growth cannot be ignored.

Broadcast sharing needs a new cacheable freshness/admission/retirement contract.
Current one-use response keys and per-read challenge nonces cannot be reused.
An impossible ideal of one shared entry per burst batch saves at most 136,623,760
upstream DATA bytes in this global-page scenario. With unchanged independent
random choice among three entries, the expected saving is only 57,656,394 bytes;
prefetching to all three entries adds 28,901,180 upstream bytes. Fresh per-reader
admission RPCs and private transport remain charged. These are lower scenarios,
not an implemented broadcast path or permission to expose the entry to new data.

## Coded global read-plane comparison

Independent source review of **1544bef** accepts its offline representation
controls: four authenticated distinct front coordinates, bounded four-source
trials, field/coefficient/padding/digest validation, exact canonical signatures,
original admission binding and durable ACKs, source union across reopen, expiry
and withdrawal. Stable digest remains inside fresh recipient boxes. Duplicate
signers/coordinates are not extra sources; mixing digest/generation shares is
rejected. Full originals remain independently stored on every accepting front.

Actual C10 and C11 page bodies are 27,728 and 30,488 bytes. Both cost **402,675
compact DATA bytes across five fronts**. C12 crosses the response tier. C11 can
cover the source healthy six-to-ten-deposit intervals without hash-shard hot spots.
For the N1-ordinary upfront policy, the tested canonical point costs:

| Profile | DATA plus private-stream residual | Remaining before all discovery/other costs |
| --- | ---: | ---: |
| Balanced nominal scenario | 871,300,548 | 174,129,724 |
| Burst assignment | 873,156,948 | 172,273,324 |

The earlier broader-reuse conditional frontiers remain relevant; existing
publication-only reuse does not make these margins real. The coded representation
also does not establish journal completeness or prove that four matching shares
exist in independently divergent pages. One-to-three holders remain ordinary-
read/unknown cases; a permanently missing fifth front cannot certify absence
merely because some known message reconstructed from four others.

Recovery must deduplicate identical recipient keys and pieces, reject conflicting
same-source observations, and coalesce incomplete groups into at most one old
read per front/key/attempt epoch. Five C11 pages can otherwise present 55 partial
groups and amplify fallback. Known valid delivery/ACK can complete independently
while other absence scopes stay unknown. All recovery remains in the original
budget and uses original authorization and exact ACK rules.

The restricted fresh-key birth proof at **10fe644** can remove the additional
334×5 seed sensitivity only after durable pre-admission key/cursor registration
and resident-roster CAS are established. Current source generates and registers
fresh keys synchronously before remote publication, and registry writes fsync
file and directory. No reader callback can interleave that synchronous section.
The registry still needs the actual durable cursor field/identity binding and
CAS implementation. Restore/import/old generations, missing cuts, journal-era
changes and rebound fronts still need seed/unknown handling. The offline ordering
model is not live protocol acceptance.

No network campaign, persistent session, changed routing or weakened gate was
used. All positive quantities retain their explicit counterfactual assumptions;
K6, capacity, physical costs and release qualification remain open.

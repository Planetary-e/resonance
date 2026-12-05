# DEC-026 resident-publication mailbox growth

The constant mailbox-route forecast was incomplete. A fresh requester status reads
all of its resident publication inboxes, even when it only needs an outgoing ACK.
The existing global GET contract cannot safely suppress those unrelated inboxes
without a new source of fresh change information. The bounded controls below change
neither production code nor evaluator operations.

Base `a7a11f9`; exact source hashes accompany the three sanitized receipts in
[`resident-mailbox-growth`](../handover/2026-12-05/resident-mailbox-growth/).
The control invokes actual public runtime methods over five independent real relay
stores and encrypted local stores, with in-memory transport, synthetic admission
and a fixed clock. It does not measure HTTP, sockets, packets, deadlines or RSS.
Actual desktop request encoding and match projection helpers validate the negative
freshness case; no HTTP handler is substituted or claimed to have run.

## Observed work

Each case creates one owner publication and N independently keyed requester
publications. It calls requester `requestOfflineDiscovery`, owner
`refreshMailboxes`, then requester `refreshMailboxes`. Publications are live and
not due for renewal. No automatic scheduling runs.

| Resident requester publications | Requester empty inbox fetches | Sender ACK fetches | Total requester first ACK status | Already ACKed status |
|---:|---:|---:|---:|---:|
| 1 | 5 | 5 | 10 | 5 |
| 5 | 25 | 5 | 30 | 25 |
| 17 | 85 | 5 | 90 | 85 |

Separately, initial sender deposit is five calls; first owner receive is five
nonempty fetches and one ACK write. No requester target lookup occurs after the
newly durable ACK. Thus this runtime portion is **5N + 16** calls. Adding one
five-replica application target lookup would be **5N + 21**, a separate source
scenario rather than a measured HTTP count. Setup publication work is retained in
the receipt separately. Four subsequent owner drain passes each retain their five
fetches and one exact ACK write, rather than hiding that maintenance cost.

The synthetic full fetch frame is 855 B before private wrapping, including its
fixed-test capability; this is not the configured wallet's observed frame size.
Real returned deposit bytes and per-method counts are recorded independently. No
small plaintext count is substituted for physical traffic.

`GET /api/matches` invokes `refreshClientHeldMailboxes`; the runtime forces inbox
work over every local publication. The canonical evaluator creates a fresh
requester publication for each publish, retains it until pair rollover at 48
operations, and issues requester matches GETs in each mailbox operation. Repeated
GETs and background/renewal can only add work to this bounded successful case.

## Placements, not an invented typical trace

For a 48-operation pair containing exactly 16 publishes, 16 searches and 16 mailbox
operations, with one initial requester publication and one requester status per
mailbox:

| Conditional operation order | Empty requester fetches |
|---|---:|
| All mailbox operations before publishes | 80 |
| Uniform random permutation expectation | 720 |
| Publish/search/mailbox repeated | 760 |
| All publishes before mailbox operations | 1,360 |

These are combinatorial orders/expectation, not measurements or claims about nominal
scheduler timing. If a pair's mix is unconstrained within 48 slots, the maximum is
3,000 fetches (24 publishes before 24 mailboxes, or the adjacent equivalent mix).
The first pair's starting phase and dynamic worker availability constrain actual
placements; the generic extrema do not assert that every phase is realized.

The executable forecast follows source worker allocation and rollover:

| Profile / allocation | Pairs | Empty requester fetches | Existing small-format DATA scenario |
|---|---:|---:|---:|
| Nominal, equal-speed stride-2 scenario | 22 | 15,550 | 778,184,200 B |
| Burst8, actual fixed batch/worker assignment | 24 | 14,230 | 712,126,120 B |

Both rows condition on all publishes succeeding and remaining live, one requester
status per mailbox, and no retry/background work. Nominal uses next-free assignment
in source: stride-2 is explicitly a scenario. Burst8's sequence assignment is fixed
by source, but this full profile was not run. The byte scenario uses 50,044 B per
both-hop small exchange from the retained v3 format; no TLS/setup/discovery/local
API/body growth is included.

Adding source 15-route publishes, five-route searches, and the measured 16-route
runtime mailbox core yields DATA scenarios 1,379,913,256 B (nominal stride) and
1,313,855,176 B (burst). Those exceed both the 997-good budget 1,045,430,272 B and
ideal 1,002-good budget 1,050,673,152 B before cold work, larger deposit/reply bodies,
setup, content or background. These remain source/format scenarios, not a certified
physical lower bound or qualification result; actual failures and placement must
be accounted separately.

At N=17 the requester first ACK status alone demands 90 private RPCs. Fresh route
discovery requires 270 entry units across three 60-unit caller buckets. It cannot
fit one otherwise empty unchanged fixed window of total capacity 180. Crossing a
reset can change that arithmetic; it does not provide a general ten-second
completion guarantee. Publication-only contact reuse does not remove inbox work.

## Tested reduction and semantic counterexample

The test-only candidate suppresses the requester's unrelated inbox fetches while
observing the sender ACK. With five resident publications it avoids 25 reads.
An independently signed, valid desktop discovery request is then deposited on a
different resident publication after the previous scan. Candidate status misses
it; unchanged global status finds it, and the actual desktop parser/similarity
projection accepts it. The candidate is rejected, not wired into production.

With the current per-mailbox protocol, two otherwise identical worlds can differ
only by a new deposit in an unqueried mailbox. Suppressing that query produces the
same transcript in both worlds and cannot return fresh global results correctly
in both. An already known outgoing ACK says nothing about unrelated incoming work.
Concurrent-pass coalescing already exists; it cannot remove the single-pass 5N
term. Parallel scans could change latency, but not route/byte demand.

A production targeted outbox-status API could intentionally have narrower semantics.
It is a separate API/workload decision and cannot replace the evaluator's global
GET just to obtain a pass. A signed coarse relay change hint is likewise a new
contract; a global changed bit falls back to all publications whenever any mailbox
changes. It is not assumed to solve busy global traffic.

## Offline encrypted change-page design control

[`dec026-change-page-model.ts`](../../scripts/dec026-change-page-model.ts) is an
isolated forecast/control, not a wire handler or protocol implementation. It models
five common, unfiltered relay snapshots with nonce binding, freshness/expiry,
configured fixed capacity, cover and randomized 128-byte encrypted slots. Actual
NaCl trial openings exercise candidate selection; **key privacy and indistinguishable
cover are assumptions requiring separate review**, not properties proven here.
No publication-ID list is sent by the modeled reader.

Candidate indices are unioned across independent replica snapshots. Each candidate
still receives the ordinary independent per-publication fetch at all five replicas.
Cold state, known outstanding inbound work, missing/mixed peers, invalid signature
or nonce, lagging coverage, rollback, stale snapshot, expired owned slot, stale
owned-slot epoch or overflow requires full independent fallback. Missing pages
cannot certify an empty union. The fallback is required demand, not a promise that
it finishes within the original request budget; uncertainty must not return a
successful empty result. Independent review caught missing-page and owned-slot
validation gaps in the initial model; the retained version adds explicit negative
controls for both.

A page must cover state at/after this request begins. An on-demand unfiltered
snapshot can satisfy that condition without periodic idle refresh. Fixed-cadence
common pages instead must wait for a fresh epoch inside the same deadline or fall
back. Creating a page read action, admission rules, atomic mutation journal and
cursor persistence remains undefined and unimplemented.

| Slots per relay | Five-page DATA | Fresh-contact encrypted-stream scenario | Trial opens, N=17 | DATA with one candidate |
|---:|---:|---:|---:|---:|
| 16 | 250,130 B | 411,220 B | 1,360 | 500,260 B |
| 64 | 359,370 B | 520,460 B | 5,440 | 609,500 B |
| 256 | 1,014,730 B | 1,175,820 B | 21,760 | 1,264,860 B |

Page response lengths are serialized through the current private envelope with a
1,024-byte hypothetical request. The fresh-contact columns splice separate measured
empty-search setup/discovery/residual onto modeled page DATA; larger TLS/WS residual
cost is unknown. This offline descriptor produces the earlier 50,026-byte small
format, 18 B less than the v3 descriptor used in the placement table. No new RPC's
wire/admission shape is claimed to exist.

At N=1 even an empty 64-slot page is more costly than the ordinary five fetches.
For larger resident sets 16/64 slots can save empty work if coverage is valid and
few candidates match. However, capacity must cover **global** mailbox mutations
between reader cursors, not only this client's publications. No such global rate
bound has been established. Overflow or gaps restore the original 5N term plus
five page reads. At N=17, 64-slot full fallback is 4,611,580 B of modeled DATA and
90 RPCs (270 entry units) before sender ACK reads. Malicious false-positive hints
can also induce baseline-size independent reads; no data is accepted from a hint.

Default topology is three entries and five destination relays. The constant five
page reads applies only to that shared configured set: production publications may
select different replica sets, whose union R can grow to 5N. Coverage must query
every relevant relay (or fall back); it cannot silently assume all resident
publications share five replicas. Independent review identified this limitation.
On-demand 64-slot
pages require 320 slot encryptions per global status and 106,880 for 334 requester
statuses, before owner/background readers. A one-second periodic cadence instead
requires 576,000 slot encryptions over 1,800 seconds, materializing 73,728,000 raw
slot bytes. A 100 ms cadence multiplies those figures by ten, including idle time.
At 256 slots/one second this becomes 2,304,000 encryptions and 294,912,000 raw bytes.
These are computation/materialization counts: actual disk or publication-network
writes depend on whether full pages are persisted/published. Mutation journal I/O,
snapshot signing, client CPU/RSS and policy/witness traffic are unmeasured. An
on-demand design has no periodic page-refresh work but pays per reader instead.

## Trust, privacy and decision

Authenticated baseline mailbox fetches already cannot prove that a malicious relay
honestly returned stored messages. A freshly signed empty hint page has the same
availability limitation; no new cryptographic storage-honesty proof is imposed as
a gate. The control demonstrates that a signer can omit and re-sign current state,
while one honest complete replica exposes a candidate through union. The added
correctness surface is atomic mutation coverage plus safe cursor/overflow handling,
not automatic trust in an absence signature. Local persisted watermarks detect
simple rollback; cold clients can use ordinary fallback without witnesses. Stronger
witnessed state would be a separately priced/reviewed proposal.

Comparative K6 work remains: baseline destination reads already expose mailbox
addresses to that relay, whereas selective post-page reads add arrival-correlated
selection/cadence. Fixed-size cover does not by itself prove equivalent observations.
Public overflow/coverage gaps reveal coarse global churn even if exact counts are
hidden. Re-randomization, timing, shared versus per-reader pages, and any cover real
fetches must be assessed against the existing observer model, not granted privacy
approval by assumption.

The earned candidate is a **separate bounded design review of small on-demand,
unfiltered encrypted pages with conservative fallback**, not default activation.
It can remove successful empty-scan growth under explicit coverage conditions;
worst-case growth remains and fresh full fallback at N=17 is already over an empty
entry window. A passing design forecast still needs global mutation/reader rates,
coverage-gap frequency, realistic client trial-decryption cost, same-budget fallback
behavior and comparative K6 acceptance. This control provides neither a passing
forecast nor permission to alter the evaluator.

## Reproduction

Three real-store cases pass; the Python placement assertions and twenty offline
hint assertions pass; root build passes. Outputs are numeric/sanitized with exact
source hashes. Use fresh destinations rather than replacing retained receipts:

```sh
candidate_dir=$(mktemp -d /tmp/dec026-resident.XXXXXX)
DEC026_RESIDENT_OUTPUT="$candidate_dir/control.json" \
  npx vitest run --config scripts/dec026-resident-mailbox.config.ts
python3 scripts/dec026-resident-mailbox-forecast.py > "$candidate_dir/placements.json"
node --import tsx scripts/dec026-change-page-model.ts > "$candidate_dir/pages.json"
npm run build
```

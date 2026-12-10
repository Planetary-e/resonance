# Fresh global inboxes: entry-global transport contender and its limits

**No passing design is established.** A downstream connection shared by an entire
public entry relay is a more defensible grouping candidate than a pool or batch
partitioned by private requester. It can remove repeated relay-to-relay setup
without caching away fresh authorization. But transport-only sharing cannot fix
the requester authorization deficit, and its optimistic byte frontier has almost
no room even when combined with the separate fixed-prefix representation and
same-operation first-hop collapse proposals. No protocol, session runtime,
evaluator operation, quota, freshness rule or production default was changed.

This receipt contains offline distinguishing models plus exact numeric reductions
of stopped native captures. It does **not** implement a pool, encrypt fixture
requests, open sockets, or claim a privacy/availability proof for live transport.

## What cannot be removed under the existing global-read contract

The existing [resident mailbox control](../../../evals/v04-dec026-resident-mailbox-growth-2026-12-05.md)
measured 5, 25 and 85 requester inbox reads for 1, 5 and 17 resident independent
publications. A successful current `GET /api/matches` must discover a new eligible
record at an older publication too. An honest front can accept a singleton write
that the other four have not received; neither local knowledge nor a quorum of
other fronts proves that mailbox empty.

The offline control exhaustively omits each of the 115 publication/front queries
in those three cases. For every omitted query, an empty world and a world with a
fresh singleton deposit at that pair return **identical queried replies** but
different complete results. This proves a query-coverage requirement for the
current independent per-mailbox interface, without assuming a Byzantine relay or
inventing a cryptographic proof-of-storage gate. It does not prove one network
roundtrip per query: a redesigned carrier can scatter many **still independent**
queries, but their original signed requests, destination-bound capabilities,
fresh responses and failure handling must remain. Public change pages, write-time
barriers and targeted status APIs are different contracts, not counterexamples.

Existing [hint/page studies](../../../evals/v04-dec026-offline-hint-checkpoint-2026-12-05.md)
already expose discovery/fallback/capacity and observation costs. This experiment
does not duplicate a page protocol or assume its global completeness.

## Concrete transport candidate and distinguishing observer test

Candidate downstream grouping key: the **already public entry identity and exact
destination**, never upstream client/socket, publication, mailbox, token, consent
channel or private operation group. Every operation retains its independent
nonce, current signed key/descriptor validation, active-key possession, admission
and original deadline. A shared connection is not authority, current liveness or
permission to reuse a protected presentation. No new stable client identifier is
introduced by the proposed grouping key.

For four fixed public observations, the model varies all 16 hidden assignments
to two origins. Independent connections and entry-global grouping each produce
one connection-label view; origin-partitioned grouping produces **eight**. Thus
client-specific downstream batching (and analogous first-hop pooling that
separates users behind the same NAT) can reveal a relationship not determined by
the original public transcript. Merely saying "the remote IP was already known"
does not justify an origin-specific pool.

This limited noninterference test is **not K6**: arrival times, lengths, delays,
flow control, packetization, colluding observers and selective failures remain
unmodeled. Current product state machines are one-shot and do not support this
candidate. A reset control also distinguishes a real cost: one shared connection
failure affects three unrelated outstanding operations where independent sockets
affect one. No successful completion, automatic replay or cross-destination
cancellation is allowed by that model. A real design would need bounded routing
state, independent deadline/consent checks, exact-response demultiplexing, fairness
and explicit partial/unknown outcomes before any integration.

## Actual remaining body and connection costs

[Numeric result](result.json) reduces HG0sO7, x6Pm22 and DyeoUB through the existing
strict oriented address/port/closed-lifetime matcher. Both raw directions must
join the same connection. Client samples require an accepted terminal. Destination
contact samples have two opposite raw frames but no terminal acceptance claim.
No unknown lifetime or private payload is assigned/exported.

Across the three current configured captures, complete metadata DATA bodies are:

| Physical connection class | DATA bytes per observed complete pair |
| --- | ---: |
| Client → entry contact | 5,070 |
| Client → entry indirect contact | 2,383 |
| Entry → destination contact | 1,895 |
| **Cold route bundle DATA** | **9,348** |

These are current measured templates, not a universal lower bound. In particular,
they differ from the older 6,788-byte fixture's descriptor/peer-list geometry.
Do not replace the current full response by a smaller peer list silently.
Metadata bodies do not include their transport residual. Fresh DATA-socket costs
are a separate category, so no handshake/body is credited twice.

Frozen healthy burst geometry retains 26,974 RPCs and at least 23,154 cold bundles
under **publication-only** contact reuse. Every non-publication operation is still
cold; independent entry draws can require more contacts. The original JSON DATA
scenario plus current metadata DATA alone is **1,730,012,596 B**, already
**161,867,188 B over** the separately named 997-good × 1.5 MiB budget even if
**every connection and all other work were free**. This is a conditional
source/template negative result, not an arbitrary-representation impossibility.

Now grant the separately proposed fixed-prefix representation and, additionally,
all downstream transport costs free, all first-hop metadata connection setup
free (as if collapsed into that operation), and all other work free:

| Charged category | Bytes |
| --- | ---: |
| Existing conservative fixed-prefix private DATA | 1,220,037,936 |
| 23,154 fresh metadata DATA bundles × 9,348 | 216,443,592 |
| **Fixed body subtotal** | **1,436,481,528** |
| Revised 997-good budget | 1,568,145,408 |
| Remaining for first-hop transport **and everything else** | 131,663,880 |

At one fresh first-hop connection per RPC, the necessary affordability ceiling
is therefore **4,881.140357 B per connection**, before every other omitted cost.
The original 1 MiB budget is already overrun by 391,051,256 B at this body subtotal.
Current **unmodified JSON** first-hop DATA connections have measured residuals
5,030–5,200 B across the accepted samples. Substituting the observed minimum gives
1,572,160,748 B, 4,015,340 B over the revised budget. That last substitution is
**only a sensitivity**: compact transport was not measured in these captures,
TLS records/WS framing may change, and an observed minimum is not a universal
transport floor. The clear falsifying input is actual compact first-hop residual
under the same TLS settings; it must fit below 4,881 B and still leave room for
all failures, policy, content, local HTTP, packet overhead and longer-run work.
No saved downstream byte is claimed as a measured end-to-end implementation gain.

## Independent authorization bottleneck

For each healthy full 48-offer requester lifetime, a deliberately incomplete paid
subset is 15 initial-publication + 240 foreground-publication + 80 search + 80
deposit authorizations = **415**, before inbox, outgoing ACK fetches, content,
retry or maintenance. The actual frozen burst allocation has:

| Full requester lifetimes | Fresh inbox authorizations each | Paid subset each | Excess over individual 1,024 |
| --- | ---: | ---: | ---: |
| 4 | 680 | 1,095 | 71 |
| 12 | 760 | 1,175 | 151 |

That is **2,096 missing units** over these 16 lifetimes from this subset alone.
The exact schedule model also reproduces 24 total pairs and 14,230 requester
inbox fetches. Transport grouping does not change any of these independent debits;
units belonging to another identity cannot be borrowed. No quota was changed.

A separately named operation-specific outgoing delivery-status read can preserve
an independently fresh global inbox API as another operation. Replacing the
frozen global GET with that narrower operation, however, requires an explicit
workload/contract decision. It is not a transparent transport optimization and
is not performed here.

## Reproduction and decision

Eight offline tests cover origin reassignment, exact pair separation, all 115
missing-query witnesses, reset coupling, funding geometry and affordability
arithmetic, plus accepted/ambiguous/reused-lifetime pair controls. From repository root:

```sh
python3 -m unittest discover -s scripts -p test_dec026_shared_downstream.py
candidate=$(mktemp /tmp/dec026-shared-downstream.XXXXXX)
python3 scripts/dec026-shared-downstream-forecast.py \
  --capture /tmp/dec026-native-control.HG0sO7 \
  --capture /tmp/dec026-native-control.x6Pm22 \
  --capture /tmp/dec026-native-control.DyeoUB > "$candidate"
cmp "$candidate" docs/handover/2026-12-06/dec026-shared-downstream-frontier/result.json
```

Source/input hashes accompany numeric results. Private captures remain private;
modules export only counts, sizes and fixed labels. The existing tuple matcher is
reused, and no new observation tolerance is introduced. Original failed verdicts
remain unchanged. No WSS control, model inference, full campaign or session
runtime was run.

**Decision:** do not pursue transport sharing as a complete solution for the
frozen global-inbox workload. Entry-global sharing is a narrower future transport
candidate than origin-specific pooling, but needs separate joint-observer and
failure-lifecycle review, and cannot repair the proven requester funding subset.
The decisive next contract choice is whether operation-specific status can be
explicitly authorized while retaining genuinely fresh global inbox reads when
those are requested. Byte-only changes cannot silently make that choice.

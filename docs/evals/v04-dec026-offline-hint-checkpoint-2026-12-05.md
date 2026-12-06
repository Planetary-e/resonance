# DEC-026 bounded hint/checkpoint schedule — December 5, 2026

The numerical model finds conditional byte headroom for encrypted hints and
small full-deposit pages, but **no qualification-ready schedule** under the
current contact scopes and both frozen workload profiles. It preserves all
five independent stores, unsolicited older-key discovery, original admission,
original receive/ACK validation, and the original deadline. No protocol, runtime,
network campaign, threshold or default was changed.

Reproduce the numeric tests and receipt with:

```
python3 scripts/dec026-offline-hint-checkpoint.py
```

The [result](../handover/2026-12-05/dec026-offline-hint-checkpoint/result.json)
contains the frozen reduced inputs, source hashes, per-front recoveries,
conditional setup/failure frontiers, paired observer views and gate/deadline
limits. It is not a measured physical workload forecast. Zero sockets open.

## Candidate schedule and actual representation

For one resident publication, retain ordinary five-front reads from the outset.
The canonical owner has one publication in this source scenario. For multiple
resident publications, request one fixed-capacity page from each of five fronts;
trial-open every resident key, including older publications. Do not select only
the newest key. Page capacity is public and pinned, with fresh cover slots; it
is never adjusted to the observed arrival count. Idle unsolicited polling is not
added or silently removed.

The earlier C64 hint control has an 11,471-byte signed page and costs **238,835
compact DATA bytes across five fronts**. Hints contain no complete deposit;
positive scopes retain ordinary independent fetches. A missing/stale/invalid,
coverage-gap or cold view requires old reads or explicit bounded failure, not
successful empty. A fresh signed page is not a proof of honest completeness;
malicious omission remains the baseline availability weakness.

The independently reviewed offline full-page serializer at **366d7ce** preserves
canonical signed deposits of 12,416 and 12,603 bytes, reversibly packs them to
9,692 and 9,879, and adds independent recipient sealing around fixed 10,240-byte
slot plaintexts. Its original durable store/replay/withdrawal and exact original
ACK controls pass. Its fixed signed page bodies and compact costs are:

| Full slots per front | Signed page body | Compact five-front DATA |
| ---: | ---: | ---: |
| 1 | 10,408 | 238,835 |
| 2 | 20,720 | 402,675 |
| 3 | 31,032 | 402,675 |
| 4 | 41,344 | 730,355 |
| 8 | 82,592 | 1,385,715 |

C3 is free relative to C2 within the existing response bucket. Full pages carry
all fixed slots unconditionally and can deliver a valid original without a
subsequent targeted fetch. That is different from treating an owned hint as a
valid message. Exact replica duplicates may share original ACK work; a linked or
refreshed canonical deposit retains its distinct original ACK binding even if
its logical inbox request is deduplicated.

The serializer is representation evidence only. Its header does not bind a new
read nonce/as-of point; the fixture signer is not yet a selected-destination
identity binding, and the store control does not retain authenticated holding-
front sources. Actual integration would need those contracts, original source
and ACK routing, and same fresh admission. Noncanonical/oversize deposits cannot
be silently omitted. Independently signed/divergent fronts are not collapsed
into a quorum. One verified message can become durable and receive its exact ACK
while other absence scopes remain unknown.

## Byte margins and uncertainty envelope

The efficient source scenario keeps the N1 owner on ordinary reads and uses pages
only for the requester's multiple resident keys. The baseline codec-only mix,
owner nonempty fetches and recipient ACK remain authoritative. Cold first-pair
page reads seed coverage before a complete old requester scan; that paid scan is
included. Five-target lookup is retained. The model also retains the more costly
all-reader-page alternative rather than counting 334 requester visits as all
traffic. Other maintenance visits are unmeasured, not free.

The following margins include the compact DATA mix, **10,254 stream bytes per
private RPC** from the separate two-WSS setup/residual control, a **100 MiB other
reserve**, and the indicated cold-discovery scenario. A three-discovery-connection
bundle costs 21,948 measured stream bytes. Those controls are spliced size
scenarios, not measurements of page TLS/IP traffic.

| Scenario | Counted DATA | Margin with one cold bundle/context | At 19/9 distinct-entry factor | At three bundles/context |
| --- | ---: | ---: | ---: | ---: |
| Nominal, C64 hints or C1 full pages | 650,012,012 | 80,098,684 | 31,308,280 | −7,693,316 |
| Nominal, C3 full pages | 704,734,572 | 25,376,124 | −23,414,280 | −62,415,876 |
| Burst placement, C64/C1 | 651,581,162 | 77,358,394 | 27,843,706 | −11,750,486 |
| Burst placement, C3 | 706,303,722 | 22,635,834 | −26,878,854 | −66,473,046 |

The one-bundle scenario is **not the existing implementation**. Publication
contact reuse is scoped to one `processPublication` call, exact destination and
independently drawn entry. Three waves use between one and three distinct
entries (19/9 expected under independent uniform draws). Unique publications do
not bound scheduled/manual/retry calls. New page/maintenance RPCs do not inherit
that scope. Even assuming just one publication call each, nominal C3 under
publication-only reuse has at least **12,464 cold bundles** and a **99,430,148-byte
deficit before any other reserve**. General warm reuse is an unimplemented,
separately reviewable counterfactual, not an omitted cost.

At nominal C3's optimistic one-bundle/100-MiB row, only **3,156 total cold bundles**
can be afforded. The row actually charges 2,000. It can afford at most **7**
additional worst-resident full five-front requester fallback statuses, or **221**
extra complete deposit retries with fresh discovery, one frontier at a time.
A retry keeps the original bytes/binding and never gains a new time budget.
The model gives individual discovery-open bounds as well; those allowances
cannot be added together.

If only one front lacks independently authenticated coverage, recover that
front's N original mailboxes, preserving the other fronts' proven scopes. At
N17, C3 plus one-front recovery costs **22 RPCs and 936,186 DATA bytes**, compared
with **90 RPCs and 3,070,230 DATA bytes** for full recovery. Under the same optimistic
nominal C3 row, 1/2/3/4/5 bad fronts tolerate **36/17/11/8/7** extra worst-resident
requester recovery statuses. Permanently missing fronts remain unknown. This
saves traffic in a partial failure but does not fix a gap on all five fronts.

New publications/keys/rebound destinations cannot inherit a cursor beyond unseen
admission. Unless atomic durable birth-key registration and per-key cursor
serialization are established, the separate conservative **five small RPCs per
new publication** sensitivity adds **52,409,610 DATA +17,124,180 private-stream
bytes** for 334 publications, before any extra discovery. It turns the optimistic
nominal C3 margin into **−44,157,666 bytes**. This is a separate sensitivity, not
a historically observed seed-scan count or a claim that atomic registration is
impossible.

## Capacity and coverage counterexamples

A fixed 32-byte global root does not identify a requester's relevant changes.
Every successful canonical mailbox deposit changes all five global roots,
including writes unrelated to the requester's empty resident inboxes. Reading
that root before an unchanged full scan adds five small RPCs per status without
removing the known empty scans. Nominal DATA is then **1,103,752,122 bytes**, already
58,321,850 over the budget before setup.

A full snapshot of *all unacknowledged* global deposits also cannot assume one or
two active messages. The baseline successful recipient ACK settles one replica.
Without later drains/expiry/withdrawal, j deposits leave at least 4j pending
copies across five stores. A capacity-C snapshot must overflow some store when
`4j>5C`: C1 from deposit 2, C2 from 3, C3 from 4. All-replica ACK maintenance is a
separate counterfactual: four extra ACK RPCs per mailbox cost 41,927,688 DATA,
13,699,344 private-stream and up to 29,322,528 fresh-discovery bytes across 334
mailboxes. Baseline success does not guarantee all those ACKs succeed promptly.

A bounded mutation journal avoids permanent pending accumulation only with real
coverage cursors. The exact burst source assigns one job per worker per batch,
with operation kind `sequence % 3`, and an explicit requester status only after
each mailbox operation. There are 24 cold and 310 warm requester visits. Between
same-worker status visits, two complete intervening batches already contain five
or six new deposits. Including the current operation's own deposit, the gap is
**at least 6 and at most 10**, independent of within-batch ordering, in the
canonical successful five-replica scenario with only the explicit visits.
Thus **all 310 warm intervals exceed C3**, not just batches containing three
simultaneous mailboxes. If every batch is read at its end, the exact gaps are
309×8 and 1×6. C8 covers that point schedule but not every permitted ordering;
C10/C12 cover the upper bound, within the same 128-KiB reply bucket as C8.
Failed coverage can leave an older cursor and worsen these gaps.

C8 already costs **1,033,069,932 nominal DATA bytes** even with the N1 owner using
ordinary reads; private setup alone exceeds the remaining budget. Three fixed
C3 pages per front cover nine slots, cost 1,208,025 DATA per requester status,
and add ten private RPCs relative to one C8 page; they do not recover sufficient
margin. Extra background page reads can reduce journal gaps only when charged.
The real nominal next-free timing and actual per-front epoch traces are not
retained. A hypothetical balanced nominal stride2 schedule has 22 cold and 312
warm visits with gap2, but it is not an observed nominal overflow rate.

## Deadline and observer controls

At N17, full requester recovery needs 18 sequential waves in the current
per-publication structure: 555.6 ms mean service per wave is the necessary
10-second ceiling, before other mailbox stages or local crypto. One-front
recovery reduces bytes/RPCs but still visits 17 publications unless a separately
bounded concurrent scheduler is introduced. Five-request concurrency could
reduce that part to five waves including the page; that is a counterfactual,
not a measured latency guarantee.

Fresh full requester fallback at N17 charges 270 entry discovery units against
three unchanged 60-unit windows (180 aggregate), so it cannot fit one empty
window without reset. Scoped recovery with one bad front charges 66 and can fit
the necessary aggregate bound; combined foreground work and concurrent callers
still matter. With a saturated window at the start, a 60,001 ms reset cannot fit
the unchanged 10-second deadline. A separate retained desktop gate refusal had
49,550 ms retryAfter, also too long; that was requester offline-ACK-fetch, not a
new page failure. Waiting, retries and failure handling never reset the budget
or produce empty/ACK success on unknown data.

The executable paired local views include ACKs. A valid positive already changes
the baseline reply bucket and targeted ACK. Full pages keep valid quiet/positive
read schedules equal and retain the original ACK difference. But an owned false
hint without a valid deposit induces extra reads with **no ACK**; its baseline
empty view has the same reads/ACKs as quiet. Full-page misses/invalid coverage can
also change fallback cadence. These are explicit abstract observer counterexamples,
not an empirical K6 AUC pass or proof of extra target knowledge. Historical
whole-system K6 failure remains separate. Stock size/timing partition preservation,
key privacy and cover indistinguishability are not established by fixed page size.

Finally, active generation/eligibility, fresh admission, outbox cutoff and consent
must be checked before processing and ACK. Durability precedes ACK. Retired keys
must not process later cached pages. Public encrypted pages cached by unrelated
readers can change post-retirement retrievability; mailbox encryption alone does
not settle that authorization/privacy question. No GO follows from this model.

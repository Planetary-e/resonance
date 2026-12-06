# Evaluation-only early paid deferred ACK read

**Three healthy pairs completed; no product implementation or qualification is claimed.** One pair ran first, then two concurrent pairs, using the original private client/relay routing, configured admission, source gates, ordinary entry/reply mixing and SDK scheduling. [One-pair result](one.json), [two-pair result](two.json) and [validated summary](summary.json) are source-pinned to `7376eba`; the driver digest is `5229b3dcf44aa002bbe5ff9b53d5decd383eccfe4d7045ab1fd019c32cfbf013`.

This is a distinct, explicitly opted-in fixture behavior. Existing stock pending reads remain immediate when `--receipt-wait early` is absent. No product file, target, original receipt or raw/RSC1 evidence is changed.

## What the actual routed path does

The shared driver starts exactly one original signed sender ACK-fetch query **after the first actual SDK deposit reply validates a signed stored receipt and the real sender outbox records it**. It chooses that confirmed destination once; no backend-commit oracle, reroll or speculative unknown-front wait substitutes for confirmation. Each query uses the exact original retained request/generation/sender key and the unchanged remaining ten-second operation deadline.

A temporary evaluation server module changes two narrowly guarded semantic sites; the repository server is never written. First, the existing ACK-fetch handler completes its **original admission verifier and original search gate** before entering the wait seam. The original signed query is then passed to the stock `MailboxGenerationStore.fetchAck` at the current real time. Only an explicitly registered, exact, valid `pending` query can be held. `not_found` and already-durable history remain stock immediate results; an arbitrary paid query does not acquire a wait by merely being pending.

The controller installs its close/deadline state, then re-reads synchronously to close the arrival race. A notification after the actual original ACK journal mutation re-runs the same exact stock read; it never manufactures an ACK from a notification or redeems the capability again. Both original durable ACK paths—direct `acknowledge()` and authorized `applySyncEvent({kind:'ack'})`—notify after the original method returns. A real withdrawal mutation triggers a recheck. Waiting eligibility uses the original **currentByLease**, active exact generation and quarantine state. Stock existing historical proof is checked first and remains readable under its original semantics, including later lifecycle changes; this is not a blanket denial of late/historical ACK evidence.

The second temporary-module seam rechecks signed-query time, socket activity and the exact durable ACK again **immediately before destination WebSocket send after asynchronous response encryption**. Entry/reply mixing remains unchanged. The SDK and driver still reject late completion against the original active deadline. No repeated read RPC, fresh deadline, background ACK poll or post-wake extra query is added in the healthy early arm. The original sender tickets still traverse the same fixed signed feed; they are verified and journaled, but do not trigger another read while early mode is active.

Every in-flight deposit receipt writer is joined with `allSettled` before sender ACK success is persisted. This prevents a late `recordReceipt` from overwriting an already saved acknowledged outbox state. The barrier joins writers, not the five owner ACKs. Exact signed ACK possession is kept separate from full replica coverage: a real ACK may still be recorded for an incomplete offer, while the healthy five-front grade fails. `finalOutboxes` independently reopens every offered sender, including incomplete/pending cases; the original healthy `reopened` field is preserved.

## Measured outcomes

| Arm | Fully healthy pairs | Active completion (ms) | Paid destination hold (ms) | Peak held queries | Feed ticks / naturally closed TCP bytes | Offered original RPC bytes | Strict RPC close attrition |
| --- | ---: | --- | --- | ---: | --- | ---: | --- |
| Early one pair | 1 | 5,211 | 1,619 | 1 | 5 / 258,730 | 1,848,393 | 1 / 80 |
| Early two pairs | 2 | 5,208 / 5,101 | 1,489 / 1,471 | 2 | 5 / 258,723 | 3,696,791 | 2 / 160 |

All 16/32 original RPCs succeed: five routed deposits, five fresh protected recipient reads, five original relay ACKs and one sender ACK fetch per pair. All owner stores reopen with one inbox item/zero pending ACKs, and all sender stores reopen acknowledged with the exact original generation ACK and five recorded receipts. Actual query holds are paid and pending **before** the selected front's ACK is present; they are not delayed already-pending replies or uncharged in-process reads. Final controller permits, held entries and observer errors are all zero. The fixture cap is eight exact permits/held queries globally, two held per front and at most ten seconds; it is a bounded diagnostic limit, not a proposed production entitlement or capacity setting.

For one pair the observed order is: first confirmed SDK receipt 10,591 ms → early dispatch 10,593 → paid pending installation 11,609 → exact ACK release 13,228 → durable sender success 13,759. All five recipient ACK replies complete by 14,175; the healthy operation began at 8,964 and ends in 5,211 ms. The two-pair result retains the same per-pair stages, actual first/last deposit/receive/relay-ACK commit timestamps, last recipient ACK reply and sender proof times.

Historical ordinary late-read controls completed in 6,550 ms for one pair and 6,504/6,410 ms for two, versus 5,211 and 5,208/5,101 here. Those are different RNG/host samples, **not the prespecified matched A/B decision**. Forward owns the separately frozen compact ordinary ABBA comparison. No statistical improvement, six-second attainment rate, p99 guarantee or full-workload pass is inferred from these three raw pairs.

## Calls, funding and observer-visible intervals

The healthy method counts and aggregate original charges are unchanged: **48 entry +32 destination discovery units per pair**, plus eight explicit calibration contacts per process, and one destination search charge per sender ACK fetch. Early selection follows the first genuine SDK receipt, so the particular entry/front carrying the sender query differs from the late sample; there is no claimed fixed per-front match. Observed entry discovery vectors including calibration are `[19,22,10]` and `[37,43,19]`. Destination vectors are `[7,7,7,7,9]` and `[13,15,13,13,15]`; search counts are one/two. No gate refuses. Exactly five deposit plus six fetch admissions are accepted per pair, **11 distinct paid admissions**, with no replay/refill. Internal same-query guard rechecks are not independent free RPCs or additional paid redemptions.

The transparent RPC proxy now records a monotonic **accepted TCP connection → both endpoints closed** interval for every connection, tagged only by existing role/phase. These are observer-visible socket lifetimes; SDK `rpcRows` additionally include private metadata and client scheduling and must not be substituted for them. The largest offered C→E interval was 2,667.42 ms for the one-pair arm and 2,619.44 ms for two; the largest destination interval was 1,649.35 / 1,577.30 ms. Exact per-role maxima and all per-connection endpoints/close/counter facts are retained. Historical ordinary receipts lack these new interval fields, so no historical socket-span comparison is fabricated; both arms of the new ABBA use the same proxy source.

All 31 held signed-feed streams per arm pass the original natural-close audit, including TLS/upgrade/teardown, both FIN/end observations and close events, zero error/residue/forced cleanup and independent bidirectional API/data equality. The feed continues on its fixed cadence and queued original receipt wakes drain even if the early exact proof already arrived; newly appended lifecycle jobs are joined after drainage. No wake tick is suppressed to earn the apparent completion improvement.

Original transient RPC failures remain explicit. All proxy endpoints close before sampling, but the strict failures above mean the observed totals are **not a lossless physical upper bound or a native/packet reconciliation pass**. Setup/calibration remains charged separately in the summary. Socket retention itself is a new timing/presence observable; no privacy acceptance follows from retaining original signed/encrypted bytes and ordinary mixing.

## Explicit scope, failures and lifecycle seam

The temporary module uses an explicit ESM package and original ESM export conditions. Before startup it asserts reference equality for the original RateLimiter, MailboxGenerationStore, WebSocket constructor and exact controller registry. An initial pre-offer attempt failed calibration because an earlier temporary CommonJS module split these identities. That truthful [startup diagnostic](startup-diagnostic.json) is retained; no offers or durable proof were graded, no TCP-byte cost was exported, and no zero-cost assumption is made. The failure was repaired through module identity, never an observer/gate bypass.

Independent controls cover original signed-query scope, wrong request/generation/key, expiry and delayed timer, cancellation/closure, arrival races, duplicate/retry cleanup, observer exceptions, inline close, current withdrawal versus readable history, actual direct/replicated ACK persistence/reopen and the central notification adapter. Capacity owns their separate receipt and source; those are component/store tests, not extra timed network arms. A stock entry-mix capacity counterexample also remains separate: sufficiently many held forwards can block the work that would release them. The healthy one/two-pair sample does not settle full concurrency/resource qualification.

A process-local `Symbol.for('resonance.dec026.early-ack-evaluation')` hook is available **only for separate fault controls**. `installed({pair,front,atMs,closeConnection,closeFront})` distinguishes interrupting just the selected paid connection from stopping a whole destination. `onVerifiedSenderWake({pair,front,atMs,alreadyAcknowledged})` exposes already-authenticated alternate signals even if they predate a primary failure. Optional `afterPrimaryReadFailure({pair,front,error,originalMonotonicDeadlineMs})` may select one distinct existing front; the driver constructs/charges a new signed query and rechecks the unchanged deadline. Absent hooks mean no interruption or fallback. No hook was installed in these healthy arms. Root owns actual loss/alternate producer controls and their additional accounting; no fallback success is claimed here.

Remote opt-in/version negotiation, wait-resource permission, key/grant provisioning, baseline fixture publication setup and issuer wire remain unpriced/unimplemented. This is a fixed-route, one-host, preinstalled-publication/grant evaluation, not a multiplexed runtime, production pending-read contract, random-route qualification, full privacy campaign or whole workload. Original admitted pending-read semantics are deliberately changed only for the explicit exact fixture permits; this cannot be silently enabled for old peers.

## Reproduction

Use installed dependencies and a quiet host, fresh output files only:

```sh
node --import tsx scripts/dec026-paced-feed-path.ts 1 --ordinary-timing --receipt-wait early > /tmp/early-one.json
node --import tsx scripts/dec026-paced-feed-path.ts 2 --ordinary-timing --receipt-wait early > /tmp/early-two.json
# Same source and counters, original immediate/late behavior:
node --import tsx scripts/dec026-paced-feed-path.ts 2 --ordinary-timing > /tmp/late-two.json
```

Source chain from `a50d19c`: `bc1bb8a`, `09d3e16`, `7cb7238`, `7376eba`. No product files changed. The evidence-only commit adds this receipt without changing the source frozen for ABBA. Exact retired-query handles are identity-fenced so a delayed cleanup cannot cancel a later exact retry.

## Final source validation

The frozen final driver, controller, temporary-server adapter, store-notification adapter and RPC proxy all pass standalone strict TypeScript (`tsc --noEmit`, ES2022/NodeNext, strict). Capacity's independent **26** controller/real-store/stock-mix controls are committed separately at `a5d5d1f`, with receipt `docs/handover/2026-12-06/dec026-early-receipt-review/README.md`. These checks do not add another timed network sample or convert the stock-mix saturation counterexample into a workload claim. Source hashes remained unchanged through Forward's separately owned ABBA execution.

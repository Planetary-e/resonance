# Live-clock catch-up preflight — frozen work record

**Final prefix and pending-work handoff.** The integrated control now persists the authenticated head, the exact buffered records beyond it and the existing scoped obligations together. It verifies the expected grant inventory, reopens the checkpoint and routes the successor records into the ordinary local matcher. A client-scoped ticket in the forced post-head tick was claimed exactly once. Its new protected obligation stays pending. All sixteen clients completed within 4.192 seconds and all 48 streams closed strictly. The ticket-owning client spent 75.21 ms waiting for one naturally scheduled post-head tick. Its 3,101-byte checkpoint reopened with the cursor at the signed head. No other client was forced to wait. [Complete measured run](handoff-run.json) · [24 deterministic scope, file, deadline and crash-ordering controls](handoff-controls.json)

The receipt prices client-facing public streams. The head service held all five fixture signing keys, and reopening used the original pinned keys and local scope inventory. Across-client equivocation, remote key rotation, machine power loss, paid delivery, memory limits and a continuous production live subscription are outside this result. Reproduce the final fixtures with `node --import tsx scripts/dec026-live-catchup-handoff-control.ts` and `node --import tsx scripts/dec026-live-catchup-control.ts`. Preserve the historical observations below.


**Integrated final-cursor check.** One run of the corrected source completed 12 of 16 public catch-ups. Four clients received a fourth valid live tick while closing after a head that certified three. Each kept its old cursor. All 48 streams closed strictly. The fourth tick establishes an actual ordering race; permitting cursor advancement past unverified or discarded work would be incorrect. This run supersedes the earlier unmeasured status of the corrected source. [All 16 outcomes](finalize-run.json)


Blocker: the separately measured719tick replay took3.96s, exceeding a2s head-freshness ceiling. Parent authorizes one distinct finite overlap control, not a product/session implementation or whole workload. Sixteen clients subscribe before719tick replay, buffer at most8signed ticks, acquire one separately priced fresh nonce-bound head each, and must verify the unbroken suffix through that head within the same original10s clock. No deadline reset or retry. A legitimate existing live wake ticket in the first buffered tick must be claimed in the ordinary local ticket journal exactly once before advancing. Missing/duplicated boundary tick, wrong challenge, stale head, backlog and expired deadline must fail. Protected read/ACK/funding is not implemented here.

This prospectively adds a new origin-signed challenge response and assumes a current trusted fixture publisher with the original live signing keys. It is not current production authority or an untrusted cache current-head proof. The public subscription request contains only the common cut; each head nonce is fresh. Wire/observer behavior requires independent review. Clock, scheduler, source→cache cadence, summary-to-live cut binding, durable publisher completeness and original grants remain unqualified. Actual stream counters and failures will be retained. No six-hour live wait, no campaign, no changes to product.

Resource entry: shared account ordinary usage allowed at71% used in a seven-day window; no per-agent cost inference. One executor. Timing slot is after Measurement's joined journal/WSS control; authoring only until release.

## Observed finite result

The corrected single live-clock arm exited0 with empty stderr. All16clients completed within4,002.25–4,024.11ms from the one original admission/start clock. Each replayed719existing signed ticks, received three continuously numbered live ticks, and independently verified a fresh five-origin challenge head through that suffix. Finish head ages were22–41ms, within the2,000ms test bound. Actual publisher scheduling lateness peaked5.42ms; no publisher overflow. No timer/deadline was reset.

| Separately measured client phase | Fresh TLS streams | Encrypted TCP up B | Down B | Total B |
| --- | ---: | ---: | ---: | ---: |
|719tick replay |16|30,992|12,306,531|12,337,523|
| Live subscription, initial marker +3ticks |16|30,736|111,491|142,227|
| Finish-time head acquisition |16|31,392|60,323|91,715|

All48streams passed the original strict natural-FIN, independent read/write/data counter and zero-residue checks. Total client-facing encrypted TCP payload was12,571,465B, including233,942B for subscription and head acquisition. Those are actual local stream payloads, not a physical packet bound. Signature verification happened on every replay, live and head origin record. This is one sample and does not establish a latency quantile or six-hour service availability.

The first live tick after the replay boundary carried an actual `wakeTicket` for one registered local scope. The unchanged `FixtureTicketIndex` matched it, the unchanged `FixtureTicketJournal.claim` persisted its pending scoped obligation, and only then was it consumed before the in-memory public cursor advanced. It matched exactly once; a repeated lookup was ineligible. Other fifteen clients did not match it. The pending obligation remains true: no protected read, paid ACK or full inbox completion is claimed. Journal atomic rename is the original fixture behavior, not fsync/power-loss qualification.

Twelve named assertions cover the positive challenge and actual ticket, withdrawn authority, wrong challenge, stale/future head, missing first boundary tick, duplicate boundary tick, backlog beyond head, queue cap and original expired deadline. Strict standalone TypeScript passed. A first invocation failed at startup because `AbortSignal.timeout` was given fractional milliseconds. Its sanitized `startup-failure.json` is retained; TLS setup bytes were not measured and remain unknown. The integer conversion was corrected without moving the absolute deadline; no sample was retried for jitter.

## Explicit authority and remaining limits

The fixture head server owns **all five origin signing keys**. Its fresh response is nonce-bound and signed with those keys, but this is a new fixture authority and wire operation. The91,715B measures client-facing head sockets only. Independent cache→origin requests, signers' present-time agreement, dissemination, admission and infrastructure costs are unmeasured. An ordinary untrusted cache cannot generate this proof from old signed bytes. No production authorization or privacy-equivalence conclusion follows.

Before replay, each live connection first receives and verifies the exact signed initial cut. The test deliberately waits for the first real live tick before requesting the finish head, within the same10s clock. This makes the boundary-ticket control meaningful and is disclosed as `firstLiveTickBarrier:true`. The fixture signs real clock-driven ticks from a common in-process publisher; the preinstalled719tick history and signing-key context are synthetic. It has no summary→tail checkpoint binding, paid-chain join, current grant validation or multi-machine/skew proof. All source→cache live distribution is additional/charged elsewhere.

At measured commit `c0443a6`, the frozen implementation validates the full suffix and consumes the pending ticket before assigning an **in-memory** cursor, then closes the live socket. All actual rows retained exactly three ticks through the authenticated head, with no trailing backlog. The prospective reuse review identified that a fourth tick arriving during socket close needs a final queue/freshness/deadline recheck before cursor advancement. This is an open implementation qualification for future use; the positive sample does not close it. No durable public cursor transaction was implemented here.

## Reproduction

```sh
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-live-catchup-control.ts
node --import tsx scripts/dec026-live-catchup-control.ts > result.json
```

The result pins the tested main, unchanged carrier/proxy, original signed live codec and original ticket helper sources. No signed records, keys, tickets, protocol digests, identities or private scope strings are exported. Source hashes are public provenance. Resource exit: ordinary usage remains allowed; shared seven-day primary usedPercent73 versus71 at entry. This shared window includes other agents; no per-agent or monetary delta is inferred. No subagents, product changes or whole evaluator were run; host released immediately after the bounded arm.


## Corrected final-commit ordering (no additional network sample)

The follow-up source stops live ingestion at the observed WebSocket close, waits for strict natural TCP closure, copies and revalidates the stopped queue, and only then checks the unchanged monotonic deadline, signed-head wall age and exact continuous cut before assigning the cursor. A late extra tick or close failure leaves the public cursor at its previous cut. Existing claimed ticket work stays pending, so rejecting advancement does not erase the obligation. No durable public cursor transaction is claimed.

Ten deterministic no-network controls pass, including late extra tick during close, missing/duplicate first boundary, head aging, deadline equality, failed close, late error, future proof time and over-cap queue. Strict standalone TypeScript passes. See `finalize-controls.json` and source-bound `finalize-source.json`. This corrected source has **not** been measured over WSS; `result.json` stays immutable and bound to `c0443a6`. Reproduce the original numeric sample at that commit; reproduce the correction tests with:

```sh
node --import tsx scripts/dec026-live-catchup-finalize-control.ts
```

This closes the concrete source ordering defect under deterministic controls; it does not upgrade the original observed sample into a measurement of the corrected implementation or close its authority/cost gaps.

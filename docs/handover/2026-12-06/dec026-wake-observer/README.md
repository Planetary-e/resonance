# Wake observer distinguishing control

Standalone deterministic **offline synthetic trace control**, not a protocol, network experiment, statistical privacy test or K6 result. No production files or defaults change. Run `python3 scripts/dec026-wake-observer-control.py` to reproduce the 34 assertions and sanitized synthetic traces. Optimized Python is refused. Receipt source hashes bind the control and selected source constraints; no identities, keys or real trace contents are used.

## Observer and matched pull baseline

The observer is one destination. It sees public scope labels, request/response/ACK timing and entry-to-destination connection identity. It does not get client IPs, hidden owner labels, issuer issuance linkage or another relay's observations. Two ownership worlds are `{0,1}/{2,3}` and `{0,2}/{1,3}`. Scope0 belongs to the same owner in both worlds; the question is which other scope belongs to that owner. Truth labels never enter an observer event.

The baseline respects the existing runtime's serial loop across publications and its final recipient-ACK submission. Owner starts at abstract ticks0/10 and a read takes10 ticks. Its merged destination trace is `scope0@0, scope1@10, scope2@10, scope3@20` in BOTH worlds. The original signed ACK for scope0 is also identical. This is a feasible overlap counterexample to unconditional passive identification, not a claim that real native timing has this distribution. Ticks are model ordering units, not measured milliseconds or deadline evidence.

Two baseline negatives prevent overstating a wake-specific leak. Separated owner polling already distinguishes the worlds. A malicious destination delaying scope0's response also shifts that owner's next publication read and already distinguishes them. Existing serial pull is therefore not a universal privacy reference. A chosen wake can trigger work when no pull was pending, but chosen wake timing is not automatically a new ownership-identification capability if equivalent response-delay probing was already available. Original signed ACK visibility is retained; no cover-ACK requirement is invented.

## Results

| Observer view | Two ownership worlds distinguishable? |
| --- | --- |
| Overlapping serial pull, including original ACK | No, in this matched example |
| Separated pull | Yes, already in baseline |
| Baseline active response delay | Yes, already in baseline |
| One owner-shared downstream stream | **Yes, directly from stream grouping** |
| Independent scope streams, targeted follow-up only | No, for this modelled signal |
| Common multi-owner ingress pool, targeted only | No, for this modelled signal |
| Per-scope streams followed by owner-global refresh | Yes |
| Common pool followed by owner-global refresh | Yes |
| Common pool followed by owner-correlated refill/re-registration | Yes |
| Ideal genuinely funded fixed slots | No, under the explicit oracle assumptions |

The shared-stream observer recovers scope0's partner as scope1 versus scope2 without any hidden owner tag. Pooling alone is insufficient if one wake starts a global owner scan, or if funding completion causes all that owner's scopes to resume together. Conversely, a model with independent targeted actions does not exhibit those cross-scope signals; this is evidence against claiming an inherent impossibility from wake traffic alone. Equal traces here establish equality only for these selected traces and observer fields, not equality of real distributions, absolute traffic classes, mixed versions, global timing, latency, buffer failures or all adversaries.

## A conditional design route, not an available transport

A candidate worth protocol review keeps owner authorization/durable cursors per scope, and separates those from transport identity. A shared operator entry-to-destination channel would carry independently authenticated scopes from multiple owners, with no owner/account bundle, owner-wide request identifier, stable refill tag or owner-synchronous scheduling. The entry may know client IP, while only the destination decrypts the mailbox scope. Non-collusion remains necessary; colluding hops are outside this control. Each useful fetch still requires its own current original authorization; a new bounded wake permission cannot silently become fetch authority.

Actual multi-owner ingress pooling, fixed scheduling, per-scope queues, cancellation and authorization isolation are **not implemented**. Current private clients deliberately create short operation connections; repeated grouped ingress would require a separately reviewed transport, accounting and privacy design. A globally pooled stream is not automatically an anonymity set. In a sparse population with only one real owner, population knowledge leaves one candidate; operator dummies must be indistinguishable and paid rather than asserted. The population-size sensitivity assumes such side information explicitly; the destination does not learn a real owner count merely from a field in these traces.

Shared owner wallets can also couple scopes when a registration or hinted read consumes remaining inventory. Scheduling or refill triggered by a chosen wake may expose that coupling. Any isolation proposal must bound per-scope reservations and queueing, preserve exact retry, consent, expiry and current-policy fences, and price stalled/failed/refill work. It cannot borrow rights between independently authorized users, mint cover identities or claim absence from a quiet scope after a cursor gap. Offline/restart and missed hints still require explicit durable recovery and unknown coverage when proof is absent.

## Explicit cover/refill sensitivities

The ideal fixed-slot row deliberately assumes an oracle providing genuinely authorized indistinguishable work in every slot, and private refills/stalls that do not alter the observer view. The experiment does not supply that oracle. Two separate cost sensitivities show why it cannot be free:

1. Hypothetical 1,024-byte duplex slots per owner on **both** hops cost `4 * owners * ticks * 1024` DATA bytes. These slots are not an encoding of the existing padded authenticated fetch. At eight owners, one-second slots for1,800 seconds cost **58,982,400 DATA / 59,328,000 WS bytes**, before TLS, registration, packets, failures and queueing. At10/30 seconds those WS sensitivities are5,932,800 /1,977,600 bytes. Longer periods change responsiveness; this is not a ten-second delivery guarantee.
2. If cover instead uses even **one genuine existing empty fetch per owner per tick at one front**, the unchanged operation needs a fresh authorization. One-second cadence requires **1,800 tokens per owner**, exceeding128 by1,672 before useful work; ten-second cadence needs180, exceeding128 by52. Thirty-second cadence needs60, leaving68 before any useful work. Full five-front/multiple-publication coverage costs more. A refill does not create issuance permission. At one-second cadence/eight owners, token characters alone cost at least6,796,800 local HTTP bytes if legitimately funded; original cold cover requests additionally need43,200 entry and28,800 destination units. The small hypothetical slot price cannot replace the existing request's much larger measured wire price or waive these gates.

These are labelled design sensitivities, not a new cover protocol, permitted quota increase, measured stream or positive full-workload forecast. Source/accounting and sparse-user questions remain blockers to claiming integrated qualification, rather than proof that all independently scoped wake architectures must fail.

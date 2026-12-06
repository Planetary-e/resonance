# Conserved recipient sweep: offline defensive control

No design in this control satisfies every requested condition under the current funding and policy. A structurally different sponsored sweep can reduce **recipient** expenditure from five units to one while conserving five protected enumerations, but it transfers the other four units to an explicitly funded operator. It does not create four free credits, reduce network work, or prove the required privacy equivalence. Notices piggybacked in existing ACKs cannot by themselves provide a complete cheap baseline for new unsolicited arrivals.

This is an offline proposed-design control only. It opens no sockets, alters no production/evaluator code, creates no session and neither copies nor redeems any existing admission capability. The original signed fetch/receipt primitives are used only with newly generated fixture keys. Reproduce with `npx tsx scripts/dec026-conserved-sweep-control.ts > NEW_RESULT`. Fifteen defensive assertions/groups passed, including wrong audience, independent policy refusal, overspend, exact replay, pending interruption and the missing-front hint counterexample.

## Existing authorization boundary

Read-only source inspection establishes the properties that a proposal must preserve:

- `packages/core/src/admission-v2.ts`: the current request binding hashes action and canonical request. It does not itself commit a destination audience.
- `packages/node/src/blind-admission-wallet.ts`: the wallet independently reserves inventory for the tuple `(relayUrl, action, binding)`. That separate reservation is not an audience proof inside the common request binding.
- `packages/relay/src/blind-admission-verifier.ts`: a destination consults its own spend history and independently checks current issuer policy. A local spend/replay decision is not a globally conserved five-front authorization.
- `packages/relay/src/server.ts`: a mailbox fetch independently checks signed request, active exact generation and quarantine before admission and reading the local mailbox. Generic payment is not permission to read a different caller's mailbox, another generation, writes or an expired request.

Consequently, a proposed group authorization must explicitly authenticate its audience, action, original caller, exact request/generation, original deadline and bounded replay disposition, and must have independently enforced finite allotments. No existing bearer presentation is treated as a group voucher, and no bypass or reproduction is part of this work.

## Strongest modeled alternative: sponsored direct sweep

The recipient buys its ordinary fresh read at one front. A separately authorized operator allocates four read-only units, one per other destination. The recipient then performs four independent private direct reads using those units. Each destination still checks the owner's original signature, exact publication/lease/mailbox/generation, its own current eligibility/quarantine/consent, and the original deadline. There is no operator proxy fetching protected payload or collector holding all five response plaintexts. All five complete fresh local results are needed for a complete sweep; offline, denied, overflowed or unavailable remains partial/unknown.

The synthetic fixed grant body is 224 bytes plus a 64-byte signature. It commits the audience, caller public key, generation, request binding, fresh nonce, issue/expiry, policy epoch, read-only work type and finite budget slot. An independently pinned per-destination operator allotment bounds the valid slots. This is stronger than trusting the operator to stop signing: even another operator-signed nonce for an already allocated slot is rejected. A valid-looking grant cannot invent a new slot or another audience's allotment.

The issuer's synthetic grant ledger durably debits four units before release using write/fsync/rename/directory-fsync. Reopening/repeating the original binding returns exactly the same grant bytes and does not reset or refund inventory. A different valid owner request requires another funded allotment. Cancellation, timeout or lost receipt burns the allocation; a reclaim protocol is not silently assumed.

A destination marks a slot pending before enumeration. Exact replay of a completed slot returns the original retained snapshot and does not enumerate again. It cannot be called a new fresh read. Interruption after pending remains unknown and cannot authorize repeated work. The model tests that case under a separate explicitly authorized one-slot fixture, not a fifth release from the main four-unit pool. Destination spend tables are model state; no crash-safe distributed implementation is claimed. Production would need durable replay/results, bounded retention, fail-closed recovery and a policy-owned safe retirement horizon. Evicting a live slot or automatically renewing a policy epoch would break conservation.

The proposed delegation domain is unsupported by the current verifier. Enabling it requires explicit independent destination policy and a real source of operator allotments. Legacy peers use the existing path from the outset or report bounded unsupported status. The model does not add a permissive fallback or reinterpret an old token.

## Gain and cost

| Cost | Current five-front sweep | Proposed sponsored direct sweep |
| --- | ---: | ---: |
| Owner paid read units | 5 | 1 |
| Additional operator read units | 0 | 4 |
| Conserved read units | 5 | 5 |
| Protected local enumerations | 5 | 5 |
| Independent private fetch RPCs | 5 | 5 |
| Canonical compact both-hop DATA | 304,930 B | 304,930 B |

For sixteen mailbox operations, the owner pays 15 warmup + 16 = 31 units rather than 95, but the operator pays 64 additional read units. For 334 mailbox operations, sponsorship needs **1,336 operator units**. The unchanged original source has no such operator funding or delegated policy. Borrowing requester tokens or silently minting a new operator pool changes the original allocation. With the original owner-only pools, even total redistribution is insufficient in the healthy full-sweep shape: 22 owners hold 1,408 units versus 330 warmup + 1,670 reads = 2,000; 24 hold 1,536 versus 360 + 1,670 = 2,030, before other owner work. These are source-shape bounds, not retained wallet balances or historical failure attribution.

Actual model serialization is 288 bytes per unit, 1,556 JSON bytes for four units piggybacked in the first response and 407 JSON bytes for one follow-up unit. Using the frozen populated-fetch request/reply sizes 1,355/13,052, both the first response and conservative additive follow-up request remain in the old padding buckets. All five canonical exchanges therefore remain 60,986 DATA bytes each: no byte saving. These sizes do not prove bucket equivalence for all legal messages, especially those near a padding boundary.

A separate size sensitivity adds four 259-byte blind-request inputs to the first read and four 256-byte replies to its response; those canonical sizes also remain in the same padding class. This **does not implement blind issuance or establish audience binding**. The existing PrivacyPass challenge and verifier cannot simply be called this proposed voucher. Four blind signatures, issuer eligibility/proofs, durable allocation and any remote issuer RPC are real work. If the issuer is not local to the first front, those network calls must be charged. Allocations replicated across purchase fronts must be disjoint or use a charged consistent authority; a partition cannot produce free duplicate allotments.

Keeping five direct reads preserves separate destination enforcement and independently drawn entry choices, but not a proven observer-equivalent schedule. First purchase followed by four reads adds a causal stage and another failure dependency. All stages must share the original ten-second active budget and owner epoch/cancellation. Lost first response allows only bounded exact recovery under that budget; it cannot start a second ten seconds. An unsupported or denied first front cannot make the remaining reads funded. A full fallback can increase owner units and bytes and still fail.

No network rate work disappears: five ordinary cold RPCs still need the same five destination contacts/forwards and selected-entry charges. Source-correct stage enumeration and policy observations remain necessary. Funding changes do not repair saturated discovery/search gates, and no 600-second campaign, four-content-exchange, memory or K6 result follows from these controls.

## Privacy and policy barriers

Plain signed units have authenticated short-lived audiences, but signatures alone do not prove unlinkability. Their issuer knows issuance and unit values. A stronger issuer-oblivious design would require a reviewed blind audience-bound read-only construction and a finite allocation protocol. The issuer must not be able to mint unbounded destinations/slots; the recipient must not turn a read credit into a write or an unrelated scope; the destination must enforce its own policy after asynchronous work. Exact replay must not become a fresh-read amplifier.

The current inner fetch already contains the caller's scoped public key; that does not license a new issuer to learn every selected front or join redemptions. A canonical public five-front roster may reduce one topology distinction but does not prove equivalence of the joint issuer/entry/front timing and failure views. No new stable observer-visible identifier, conditional downgrade or fallback class is approved here. Keeping a proof inside encryption also does not by itself establish the required partition.

## Authenticated write notices and the complete-baseline counterexample

The control constructs an actual newly signed replica storage receipt and verifies it against the exact original deposit. Its JSON serialization is 735 bytes. It proves that particular positive storage event. It does not attest silence, future writes, other senders, all intervening arrivals or a complete fresh frontier.

Consider two worlds. In the first, no new deposit exists. In the second, a valid unsolicited deposit exists only at an unread front; its writer has the authentic receipt. The recipient has seen the same first-front empty result and no new owner ACK in both worlds. Its observations are identical. An algorithm declaring complete empty from those observations is wrong in the second world. The control checks this directly without issuing any live reads or using any existing capability.

A notice inside a deposit ACK goes back to the writer, not automatically to an idle recipient. A notice in a delivery ACK follows the recipient's durable discovery; it cannot cause that first discovery. Piggybacking can accelerate a known positive or a later reconciliation but cannot close the unsolicited-arrival gap. No ACK, an old ACK, a false-owned hint, withheld notice or a malicious/missing front must remain unknown until the necessary fresh scope is read or independently attested. Invalid/denied hints never justify an ACK.

Moving notices between fronts or into a recipient-visible global page requires paid delivery/storage and authenticated complete cursor/baseline history. It also introduces linking, omission, expiry, generation, withdrawal and overflow questions. Those costs and authorization changes cannot be hidden as free gossip or inferred from existing ACK bytes.

The positive result is a conserved **payer transfer** with a precise defensive contract. The negative result is that it is not an unchanged-global-funding fix, and ACK hints do not supply the missing complete cheap baseline. Neither is recommended for integration on this evidence.

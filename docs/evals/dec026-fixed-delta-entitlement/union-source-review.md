# Pre-authorized infrastructure union: source review only

This distinct variant could remove four receiver reads only if a chosen front already holds the complete, currently eligible union and can certify a genuinely fresh all-origin cutoff. It does not expose four individual memberships to the client. Existing peer APIs are relevant building blocks, not evidence that the measured fixture maintains such a union. No new protocol/runtime, active test or source change is made by this review.

## Existing authority is narrower than the proposed conclusion

`OfflineDiscoveryDepositBodyV1` in `packages/core/src/offline-discovery-mailbox-v1.ts` does not contain a five-front roster. It signs publication, lease, generation, mailbox, envelope, sender, link and time fields. Individual replica receipts name one relay. The client's five destination reservations are not a signed group-storage grant inside the deposit. A deployment may explicitly pre-authorize a fixed infrastructure group, but that is separate policy/configuration evidence and cannot be inferred from this wire object.

The `OFFLINE_SYNC_FRAME_TYPE` handler in `packages/relay/src/server.ts` requires the exact target relay, a sender in `inboundReplicaTargetIds`, valid time and the authenticated signed request parser. That is explicit infrastructure authorization. It is not a blanket authorization for any discovered relay, a private client route or an arbitrary substitute destination. The private destination operation allowlist excludes this sync/repair operation; the private client deliberately refuses it.

A successful peer request is not enough to prove the union:

- For every non-withdrawal event, the target serializes the original deposit and calls `preflightDeposit(..., replicated=true)`. If admission is required, the target independently calls `authorizeAdmission(..., mailbox-deposit, event.deposit)`. Approval of the source peer does not waive target deposit admission.
- An already held exact deposit is a duplicate and need not newly spend. A genuinely absent target deposit, including evidence carried in an unknown ACK event, can require target admission. A new scheme must provide independently valid per-target evidence and account for its funding. This review does not copy/redeem an existing capability or assume audience-safe delegation from a source presentation.
- Production constructs `MailboxGenerationStore` with `verifyAdmission: () => true` because the outer handler performs the configured gate. Calling `applySyncEvent` by itself is not a production admission test.
- Each applied event also needs a known valid leased generation/index, matching immutable signed bytes, quota, link and withdrawal/conflict conditions. `replicated=true` permits historical generation repair beyond the ordinary current-index preflight, but it does not confer current read eligibility on a client.
- The handler discards individual `applySyncEvent` result statuses. The reply returns the target's own `syncEvents(request.cursor, 8)` page. `nextCursor` is not an authenticated durable acknowledgement that the target applied the input source frontier. A successful RPC cannot be called a complete input repair.

The core event type carries a full deposit plus admission evidence both for `deposit` and for `ack`; an ACK additionally carries the owner's signed ACK. It is not an ACK-only or digest-only wire delta. The ACK authenticates one exact request/generation/envelope and can clear matching copies; it is not permission for unrelated future records or a general group read.

## Local read and observed-remove semantics

`MailboxGenerationStore.fetch` suppresses acknowledged, expired, withdrawn and conflicted data. A mirrored ACK must therefore be an observed removal of its exact signed deposit, not removal of all rows in a mailbox. It may arrive before the full write: `applySyncEvent` then validates ACK/deposit/index correspondence, admission and quota, journals the evidence/ACK and creates an acknowledged generation. Later exact deposit replay must not resurrect it. Conflicting signed deposits, linked replacement generations and withdrawal proofs cannot be collapsed into a bare grow-only set.

All union bodies must be locally durable before an eligible read returns them. The read still checks the current original caller signature, exact active generation, quarantine and fresh local admission. A group certificate never authorizes release after current denial/withdrawal/expiry. A target that cannot admit or retain an origin's otherwise valid write cannot claim complete union coverage; that origin stays unknown or requires the ordinary independently authorized path.

## Missing continuous mechanism and cursor proof

The source exposes `syncOfflineDiscovery` in the direct client SDK and tests. No production loop calling it to maintain generation-mailbox union was found in the app, evaluator or relay. The relay's 30-second replica repair timer concerns its existing publication/relationship infrastructure; its presence is not proof of this new mailbox loop. The measured fixture does not establish an approved mailbox-sync group.

The store journal has durable event sequences, but compaction can remove the tail or every record; `append` derives its next sequence from the last **retained** record. Sequence numbers can consequently be reused after compaction. There is no source incarnation, retained-floor/gap proof or durable independent high-watermark in the current sync cursor. A receiver must not advance or preserve a complete union certificate across an unproven compaction/restart gap.

A real cutoff protocol would need, at minimum, authenticated per-origin durable frontiers, positive applied-disposition evidence at the chosen replica, history/compaction incarnation and gap handling, bounded retention/quota outcomes and a complete initial baseline. It must include all accepted writes and observed ACK/conflict/withdrawal events through a cutoff after the client's refresh start. Sender-controlled creation timestamps do not close an infrastructure journal. Ordinary wall-clock epochs alone do not prove this boundary.

## One-front-only write counterexample

Suppose a valid write was admitted only at one origin, which then becomes unreachable before mirroring. The other four can have identical quiet histories and locally complete storage while the union is incomplete. Neither three/four signatures, a previous healthy epoch nor absence of a notice permits complete empty. The absent origin's fresh frontier or an already durable proof that its accepted prefix was fully mirrored is necessary. A prior signoff cannot cover later accepted writes.

Similarly, a new ACK/withdrawal at a partitioned origin cannot be ignored while returning data under an asserted all-origin fresh cutoff. The local current read gate remains mandatory even when historical replication was authorized. Whether a group's prior storage grant permits availability during an origin's present-time policy denial is an explicit policy question, not implied by all-five placement. This review assumes no such exception.

## Cost obligations

A healthy write already admitted at all five replicas can be deduplicated without extra target admission, but the infrastructure still transports event identifiers/bodies and verifies durability. An admitted write held at only one origin may require four newly admitted target repairs and the corresponding valid funding/evidence; this is additional work, not an already completed five-copy write. Unknown ACK repair has the same deposit-evidence gate.

For one recipient ACK, the source wire format carries the original full signed deposit plus admission and ACK to each of four peers if all need its observed removal. For 334 ACKs that is 1,336 full ACK-event deliveries before request/reply wrappers, paging, signatures, transport or retries. Existing exact duplicates do not make those bytes disappear. A compact ACK-reference format would be a separate change and still requires complete local original/history or charged missing-body repair.

An all-to-all loop has twenty directed links; a collector fan-in/fan-out topology has at least eight directed transfers per fixed epoch before full cut acknowledgements. Fixed-rate and fixed-size cover must be priced for empty epochs as well as workload epochs. The existing sync parser permits up to eight events and a bounded RPC frame; fixed slots must accommodate the full event shape or report overflow. Variable event counts/large repair bursts are not automatically observer-equivalent to the original client paths.

If all five already have the exact union, one ordinary N1 owner populated read would cost 60,986 compact DATA bytes instead of 304,930 for five, a conditional 243,944-byte saving (81,477,296 over 334). This is only the ceiling available to pay for every operator transfer, cold catch-up, certificate, eligibility barrier, failure and extra byte of the client's certificate. It is not a passing cost forecast. Actual signed sync serializer sizes remain to be verified after host release.

Operator-facing hiding attestations can avoid exposing per-replica memberships to the client, but raw public hashes/counters can reveal emptiness, dictionary candidates or activity. A pre-authorized group that learns the union changes which operators see bodies/history. Exact policy scope and the joint observer partition need review. An encrypted operator channel or a valid signature does not establish that new trust was already granted by the deposit.

## Post-release serializer verification

The authored no-network serializer subsequently passed. See `offline-union-wire-result.json` and the main README for exact current signed-frame sizes and bounded fixed-transfer scenarios. It verifies source-format signatures/parsing with newly generated fixture keys and syntactic representative admission widths only. It never redeems admission or executes repair/sync. The authority/application/cursor/freshness blockers above remain source-review findings, not newly passing runtime properties.

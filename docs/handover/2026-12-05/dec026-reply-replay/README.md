# DEC-026 responder application reply replay repair

The responder's initial send used the requester's original signed index and the minimum requester/responder expiry. Maintenance incorrectly used `channel.replyIndex`, which is the responder's own signed index. A restart after channel save but before outbox creation could therefore encrypt the reply to self. A retained request found only by match ID/payload could also hide a wrong target, and `stored` (<3 receipts) was incorrectly promoted to `replySent`.

This owner-authorized correction is responder-specific. The initial requester API's documented retained/stored behavior is preserved, including returning a two-replica `stored` request. No integrated six-operation smoke or qualification campaign ran.

## Resulting behavior

- The persisted original `partnerIndex` is the frozen signed recipient; `replyIndex` remains our own signed responder index and is cross-checked against the reply payload. New creation expires at the minimum of the two original signed expiries. It cannot replace an expired original target with a newly discovered publication/generation.
- A single application flight serializes concurrent reply dispatch for a match. A retained outbox is adopted only if exactly one exists and its original signed target/generation, payload, reply capability, original expiry and any already-bound request ID match. Optional `replyRequestId` is backward-compatible with historical channel records and is persisted after exact adoption. A crash before this write can adopt the one exact retained request later.
- A dedicated retry API operates on that retained logical request. Responder policy freezes the original generation, ciphertext/reservations and original lifetime. Generic requester generation-aware redeposit remains unchanged. If a successor makes the original generation ineligible, the reply remains pending; no fresh encryption, request ID or admission reservation is silently substituted.
- `replySent` requires at least three actual verified replica receipts for the exact validated original generation. A receiver ACK alone is not a third receipt. Historical local sent flags are untrusted: two-replica and wrong/ambiguous retained replies cannot return ordinary channel-send success. Proven past queue delivery remains a fact after expiry, even when the summary state becomes `expired`; no new network is needed to restore a lost local marker.
- New channel saves cannot replace an established original reply intent or bound outbox ID. Healthy repeated delivery checks avoid rewriting an unchanged request binding or sent marker.

## Startup, consent and transport checks

The application installs an opt-in local `offlineReplayGuard` for **desktop reply payloads only**. It validates retained identities before automatic startup/maintenance replay, rejects duplicate matching outboxes, and asks the runtime to enforce the actual persisted channel consent. Non-desktop requests and the original requester payload path are unaffected. No wire field, signature, request ID, expiry, ciphertext or existing reservation is rewritten.

Both app channel activity and runtime consent are checked before new/retry application dispatch and local success marking. The existing session abort/epoch fences remain. A narrow optional callback travels through direct and private reserved-deposit transports to their actual socket-open write check, so closure during queued connection preparation cannot initiate a later application DATA write. The controlled owner-close race retains its exact zero-receipt outbox/reservations and sends no deposit. Already transmitted or accepted bytes cannot be recalled; accepted deposits are not withdrawn, retargeted or deleted by this repair.

Expired requests skip replay policy/transport work before network. A previously valid three-receipt past-delivery proof is still checked locally by the app. A closed relationship is not reopened to send a new reply. This does not grant consent for original-content delivery or change content request/grant rules.

## Distinguishing evidence

The ordinary-boundary controls call public session APIs (`initiateChannel`, mailbox refresh, requester offline request and channel close), with actual encrypted session/runtime stores, actual signed/encrypted protocol messages, and five real leased-index/mailbox protocol stores behind a memory transport. Model initialization is mocked; this is not desktop inference, network/resource or admission qualification.

They distinguish: save-before-outbox restart; exact partial outbox recovery; a wrong historical sent flag; receiver-ACK-with-only-two-receipts; wrong self target; wrong expiry; duplicate outboxes; closed-before-first-send; persisted runtime/app consent mismatch; delayed connection preparation then close; original expiry; lost local marker after five receipts; concurrent reply calls; unchanged requester stored-two behavior; immutable bound identity; genuine delivered reply after expiry/restart; missing historical outbox proof; and historical successor redeposits.

A separate real WSS control exercises **both actual direct and two-hop private transports**. With the guard active, one application DATA write reaches the fixture's explicit `verification_unavailable` result (there is no configured admission verifier). Revocation immediately before the final WebSocket `open` dispatch results in zero application DATA writes in each transport. Discovery/TLS may already have occurred. These are send-boundary positives/negatives, not accepted-deposit or configured-admission results.

Validation commands:

```sh
node_modules/.bin/vitest run packages/node/src/__tests__/client-held-runtime.test.ts packages/node/src/__tests__/offline-reservation-send-guard.integration.test.ts packages/app/src/server/__tests__/client-held-session.test.ts packages/app/src/server/__tests__/client-held-reply-replay.integration.test.ts packages/app/src/server/__tests__/dec026-partial-bootstrap-lifecycle.test.ts
npm run build
node_modules/.bin/tsc -b packages/app/tsconfig.server.json
```

The final affected composition passed **86/86 tests** in29.28s, including18 public ordinary reply controls and both real WSS guards. Root and server TypeScript builds pass. Exact source and validation-log hashes are recorded in `validation.json`; logs themselves are not committed. The runtime queue and normal requester paths are otherwise unchanged. The real WSS positive fixture initially expected a thrown error; the actual explicit `verification_unavailable` response was correctly treated as a nonaccepted transmission control. No admission acceptance claim was made from it.

Independent read-only review by `/root/capacity` found and distinguished two material issues: delayed transport consent checks, and successful past delivery being undone at expiry. Both were corrected with public ordinary-boundary controls and actual WSS send checks. No remaining blocking source finding was reported in that review scope.

## Historical recovery limits

1. A previously self-targeted, wrong-expiry, conflicting-ID or duplicate reply is **blocked**, not repaired by silently replacing its reservations. Existing accepted deposits and exact outbox bytes remain retained. Starting a separately authorized new logical exchange or resolving historical state requires an explicit recovery decision; this patch does not refund spends or recall accepted data.
2. A missing original signed index in a legacy outbox cannot prove the original target. A sent flag without retained outbox proof cannot mint a replacement. A bound ID whose outbox disappeared fails closed. Current outboxes have no retirement API; future retirement must retain an independently verifiable delivery proof before deleting the evidence this repair uses.
3. Historical replies already redeposited to successor generations remain retained but are not silently adopted as the original signed reply. They require separate recovery analysis. New replies deliberately refuse such retargeting; an original generation superseded before three receipts may remain pending until its fixed expiry.
4. A verified recipient ACK with fewer than three stored replica receipts proves recipient receipt, not three-copy queueing. It never sets the reply's three-receipt success marker. Normal protocol state may cease deposit retry after that ACK; the app does not invent the missing receipt or create a second logical request.
5. A legacy incorrect sent flag with a demonstrably wrong or under-replicated retained outbox is invalidated on ordinary reply processing. A missing-proof historical flag is preserved as an untrusted legacy hint while ordinary send success is refused; erasing that last hint and recreating an outbox would risk duplicating an accepted request.
6. A valid expired three-receipt record remains proof of past queue delivery, not proof of present retention, delivery after expiry or active consent. No larger expiry, automatic new generation or new receipt is inferred.

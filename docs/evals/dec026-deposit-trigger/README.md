# Committed-deposit trigger store control

Isolated store-level control; no product/runtime files, push protocol, socket or periodic inbox scanner are added. Five independent real `LeasedIndexStore` and durable `MailboxGenerationStore` instances hold one recipient's signed publication. Original encrypted deposits, signed scoped fetch requests, configured blind admission, encrypted `OfflineRequestStore` receive, and original signed durable ACK guards remain in use. Thresholds and quotas are unchanged.

`deposit()` invokes `wake()` only after the original preauthorized deposit returns `stored`. Reopening its real journal must recover those exact bytes before a wake can be emitted. `wake()` delivers a signed process-local hint to `acceptHint()`, which checks the front signer, exact currently installed registration, signed scope digest/expiry, online state and local consent. An accepted hint consumes that listener once and performs a **new freshly paid authenticated targeted fetch**, durable owner receive, original relay ACK and durable owner ACK confirmation. Duplicate deposits, denied admission and repeated/old hints do not create another delivery.

`register()` inserts its listener and then synchronously checks the durable pending mailbox. No await separates those two steps in the single-process fixture. A deposit committed while registration admission is awaiting or before installation is therefore recovered by that pending check. Reconnect repeats this scoped registration plus check; it does not rely on replaying an ephemeral hint. A dropped wake by itself supplies no liveness guarantee: the real deposit remains pending until explicit reconnect/rearm. Repeated idle ticks issue no repeated queries. Store reopen/snapshot inspections are white-box test assertions, not owner network reads or hidden periodic client scans.

The control distinguishes normal delivery; an otherwise unreplicated deposit only on the fifth front; a missed wake and reconnect; commit-before-listener-install; durable receive followed by a lost ACK, actual owner-store restart and exact replay; expiry equality; an obsolete but still signed generation after a real signed revision; signed withdrawal; wrong signer; replaced-listener late replay; local consent withdrawal; and original admission denial/duplicate quota guards. Five original inbox records and completed ACKs survive final restart. No other resident publication or inbox is queried as part of the client flow.

## Authorization and cost limits

Every registration is conservatively **charged as one fresh scoped mailbox-fetch read** in this fixture, and every triggered fetch consumes a separate fresh read. That is a cost assumption using existing admission primitives, **not an existing permission to disclose protected mailbox membership through a subscription**. The process-local hint is a fixture seam; it does not establish a secure public push transport, current entitlement protocol, observer privacy, or deployment eligibility. Eight tokens per role per independent front are bounded fixture inventory, not a full-workload funding result. No capability is copied or redeemed across destinations. Denied synthetic admission has a separately reserved token; reservations and accepted spends are distinct in the receipt.

Listeners are one-use, at most five, on one publication generation, with a 10,000 ms signed lifetime checked at registration, emission and receipt. Explicit cancel/rearm and generation changes matter. Expired entries can remain in the bounded map until cancellation/replacement but cannot emit or authorize reads. There is no automatic idle renewal, durable wake outbox, disconnected transport delivery, global completeness guarantee, pagination/overflow proof, new-key registration protocol or proof that every future arrival is covered. Extending this to all resident publications, prolonged offline time, crashes between wake consumption and fetch, races across processes or a real subscription requires a separately reviewed bounded protocol. Existing mailbox persistence is reused; no new payload storage is introduced.

## Reproduction

```sh
npx tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck scripts/dec026-deposit-trigger-control.ts
npx tsx scripts/dec026-deposit-trigger-control.ts > /tmp/dec026-deposit-trigger.json
```

The script uses a controlled store clock for expiry/refresh cases. Its receipt exports anonymous counts, event ordinals and source hashes; no identities, keys, signed scopes, messages, ciphertext or private digests. Network/setup bytes, latency, physical ledgers and whole-workload funding are not measured. No evaluator, native workload, model or public network is used.

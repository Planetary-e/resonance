# Durable shared-feed recovery control

Fixture-only component PASS: 164 assertions on source based on `364e56f`. No product changes, subscription permission, native campaign, physical-wire or privacy qualification. `qualified:false` stays explicit.

The producer consumes **real MailboxGenerationStore journal events**, using `syncEvents(cursor,1)` to obtain each source sequence. An original encrypted, atomic, flushed snapshot retains both the source checkpoints and two signed fixed-size public pages. Each page has five fronts × 2 or 4 shuffled 64-byte encrypted cells, including cover. The bounded producer walks at most128events/front/tick and permits at most16emissions/scope. No client periodically scans its inbox. The receiver persists its common cursor only after its selected original reads, durable inbox commits and original durable ACKs finish.

| Actual work per scenario suite | 2 slots/front | 4 slots/front |
|---|---:|---:|
| Original deposits admitted and committed |10|10|
| Complete original inbox records / exact sender outbox ACKs |8 /8|8 /8|
| Intentionally incomplete withdrawn / expired requests |2|2|
| Fresh paid owner reads (including initial5) |15|14|
| Paid scoped gap reads, included above |5|5|
| Empty owner reads, included above |10|9|
| Fresh paid sender ACK reads / original search debits |8 /8|8 /8|
| Actual sender wallet reservations (10deposits +8ACK reads) |18|18|
| Shared public pages / duplicate page refused without fresh work |13 /1|13 /1|
| Periodic global client inbox scans |0|0|

Each role is funded independently with8original managed-wallet units per front (40owner,40sender). No capability crosses audiences. Actual configured-verifier acceptances and durable wallet reservations equal all service work. The original signed index is locally preinstalled: publication setup admissions are **not executed or priced** here. The five initial paid scope checks are an explicit registration **cost assumption**, accompanied by a distinct new owner-signed feed-key permission. An ordinary paid read does not already grant this subscription authority.

The tests distinguish:

- A fifth-front-only deposit durably committed before any signal, then producer/store restart. It is recovered from the real mailbox journal, not an ephemeral callback queue. Another restart after page persistence recovers the identical shared page before the receiver signal.
- Receiver restart from its original encrypted inbox and persisted shared cursor; retained shared replay; duplicate public page and duplicate deposit/ACK idempotence.
- A pruned interval is a gap, never empty success. Reconciliation performs five genuine fresh scoped reads for **one known publication**. Its cursor stays pinned to the preceding public head. A real deposit committed after the first front was read is recovered by the next retained shared interval.
- Four real deposits at one front: capacity2 leaves two source events for the next page; capacity4 includes all four. Fetching one scope can coalesce its pending deposits. The second2-slot page therefore causes one honest, paid empty read. This is not a four-distinct-recipient throughput benchmark.
- Fresh correctly signed wrong-front/wrong-generation permission, key substitution, withdrawal, real expiry between publication and opening, local consent withdrawal, malformed signed page, future cursor, missing/corrupt recovery state.
- Two empty idle ticks generate no repeated client query. Revoked/expired negatives do not create an inbox record or false sender ACK.

The receipt retains actual monotonic phase times from each offer through relay deposit commit, exact source-event page publication, original owner durable receive, relay ACK commit and original sender durable ACK. Maximum complete local E2E is4048.386ms /3966.327ms. This includes deliberately disconnected and pruned-gap waits and local cryptography/storage. Feed transport is **in-process**, with at least1s between public ticks after the initial tick; no TCP/TLS or network E2E claim. `operatorJournalChecks` is the producer's counter **since its last reopen**, not total operator CPU/I/O or a complete byte price.

Limits remain decisive. A retained former key **still decrypts a historical membership cell** after withdrawal; compliant receiver/current protected-read guards reject delivery, but this is not cryptographic membership revocation. No proof covers current entitlement to every membership bit, source/entry partition, unsolicited discovery or cover-traffic privacy. The original mailbox journal exposes no retention/rotation low-water attestation; this closed run uses owned noncompacted journals below automatic-compaction threshold. Production source continuity, new-key seeding, multiwriter/crash/power-loss and full global completeness are unqualified. The test reopens closed snapshots/stores; it does not kill a process during an fsync.

Reproduce from repository root:

```sh
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-feed-recovery-control.ts scripts/dec026-feed-recovery-journal.ts
node --import tsx scripts/dec026-feed-recovery-control.ts > /tmp/dec026-feed-recovery.json
```

[control.json](control.json) contains anonymous counts, relative timing and source SHA256 only. No raw IDs, operation bytes, permission hashes, keys, tickets or parties are exported. Source hashes were independently recomputed after the passing final invocation. Reopened ACK presence checks are white-box proof checks, not uncharged public service reads.

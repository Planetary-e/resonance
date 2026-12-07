# Signed recovery-summary fixture (bounded work record)

Parent blocker: DEC-026 fresh, complete recovery without recurring mailbox polling; K2/K3 crash recovery and K6 observer constraints remain open. Owner authorized this isolated fixture from `263285d`; no product/session code or stopped campaign is authorized by the helper result.

Observable acceptance: a legitimate deposit only at front five, process loss after original journal persistence but before sealing, durable reopen, independently verifiable fixed pages, local scope matching, an original configured paid read, durable recipient ACK and sender proof. Overflow, missing/tampered/stale/incomplete pages and compaction must retain explicit per-origin recovery, never empty success. No checkpoint advances before each required original scoped reconciliation succeeds; a full 64-row read remains incomplete unless separately drained.

Frozen dimensions: five independently signed origins, 600-second intervals, 36 retained intervals over six logical hours, 1,024-byte list page (128-byte header, 26 independent 32-byte recovery-domain tickets, 64-byte signature). Earlier 60-second/360-page geometry is an **analytic NO-GO only**: `360×5×1024×16=29,491,200` download bytes exceed the 27,102,312-byte healthy margin before framing/distribution. It was not run. Candidate download payload is `36×5×1024×16=2,949,120` bytes; this is arithmetic, not measured wire or permission.

Separate recovery HMAC domain binds front, direction, interval and ordinal. Never publish live feed tags or their public hashes. Overflow/status and source-epoch changes still expose coarse maintenance/activity; a source signature cannot disprove malicious omission. Grant/key provisioning, fresh authority, retention availability, issuer/wire work and host-independent behavior remain explicit assumptions. Resource checkpoint: bounded source journal, grant table, 36 immutable page files per origin and small encrypted producer checkpoint. Actual model/effort and account usage were not exposed to this agent; no invented usage delta is recorded. Forward owns independent transfer pricing/reconnect controls; this work owns journal/store correctness and encoded pages.

## Reproduction and interfaces

Run from the repository root with installed repository dependencies:

```sh
node --import tsx scripts/dec026-recovery-summary-control.ts > /tmp/recovery-summary.json
node_modules/.bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck --strict scripts/dec026-recovery-summary.ts scripts/dec026-recovery-witness.ts scripts/dec026-recovery-summary-control.ts scripts/dec026-recovery-summary-crash-child.ts
```

The store control creates disposable local files and genuine configured blind admission wallets, kills one disposable child after original durable deposit persistence, then removes all private fixture files. It does not open a relay socket. The protected service path explicitly completes the configured verifier, parses the original signed frame, invokes the original store, receives into an encrypted `OfflineRequestStore`, and commits the original signed ACK. It does not test the real WSS handler, route selection, ingress limiter or wire deadline. Controlled logical time advances between intervals; the original foreground offer is explicitly expired before the later sender recovery. No expiry/deadline is reset or reclassified as original on-time success.

`scripts/dec026-recovery-summary.ts` exposes:

- `encodeSummaryPage(meta + {identity, tickets}) -> Buffer(1024)` and `decodeSummaryPage(bytes, expectedSignerDID) -> SummaryPage`. Expected signers are five independently pinned DID strings. Returned `body`, `bytes`, `epoch`, and `previousDigest` are Buffers; `summaryDigest` hashes the entire 1,024-byte page.
- `recoveryTicket(key32, {front: signerDID, direction: 'inbox' | 'sender-ack', interval: sequence, ordinal: 1..16})`. This is a new domain distinct from live tickets; a client derives possible values locally for its authorized grant inventory. The ordinal is bounded per grant across its persisted producer lifetime. Exhaustion produces an unusable page, not implicit key renewal.
- `buildSummaryLookup(scopes)` returns a local lookup `(front, token32, sequence)` with `.stats()`. Eligibility uses the actual matched scope/front and a fresh callback; duplicate same-front aliases refuse. It retains only one interval table per front. Grant provisioning, authorization and fresh actual dispatch checks are not supplied by the lookup.
- `matchSummaryRange({pages, expected, lookup, fallbackScopes})` validates each origin independently. `expected` contains `signers[5]`, `checkpoints[5]`, `afterSequence`, `throughSequence`, `originMs`, and `nowMs`. A checkpoint is `{sequence,digest:Buffer32,epoch:Buffer16}`. A missing/invalid origin needs all of that origin's known pending scopes, including sender receipt scopes where pending. Healthy origins retain independent coverage.
- `SummaryRecoveryProgress` advances a checkpoint only after all of its obligations are satisfied by the caller's original authorized, current, complete reconciliation. Its boolean proof object is an integration abstraction, not independently authenticated evidence. The control connects it to actual configured protected service; a caller must freshly check consent/current generation at actual dispatch and after asynchronous preparation. A full 64-row stock page remains incomplete here: this control does not implement a draining/pagination protocol.
- `openSummaryPublisher` consumes the actual validated store journal without mailbox fetches. Its encrypted checkpoint retains keys/bindings, counters, source position and one exact pending page. Pending state and an already-published page recover idempotently; immutable byte conflicts reject. Thirty-six page files are retained. The source is bounded to 16 MiB before allocation and scanning is bounded to 1,024 events/seal. Bound exhaustion fails closed.
- `signSummaryBody` / `openSignedSummaryBody` accept authenticated version 2 (`DRS2`) only as a separate opaque-body interface for the parent's independent filter experiment. List-page decoding/matching never accepts that version. This fixture's actual source/store/density pages use version 1 (`DRS1`), not a filter.

The header is exactly 128 bytes: magic/version/status/reserved (8), five uint64 values (40: sequence/from/to/issued/expiry), original signer key (32), previous full-page digest (32), and source epoch (16). Body is 832 bytes, signature is 64 bytes. All list bodies have 26 slots with random padding and shuffled real values. Unusable pages reveal no partial membership but their public status leaks coarse overflow/maintenance.

The optional `runRecoverySummaryControl({transfer})` callback round-trips the actual five first sealed pages before local matching. It receives copies and public `{signers,sequence,originMs,nowMs}`, must return exact byte-identical pages, and cannot change negative cases. CLI callers may install the same function at `Symbol.for('resonance.dec026.recovery-summary-transfer')` before importing the control. The primary receipt has no transfer callback; independent transfer measurements must remain separately attributed.

## Recovery and authority limits

The original journal alone cannot distinguish an empty history from a committed unsealed event removed by compaction back to the exact old prefix. A separate write-ahead witness is committed before the original mutation and updated after it. The control contrasts those histories and refuses absence for the committed-then-compacted one. A pending intent can be completed only by finding its exact matching original validated append after the old cursor. This is a fixture-only compaction policy/instrument: every mutating path must participate, one writer is assumed, and both journal and witness must survive. Simultaneous rollback of both, a malicious origin, or an incomplete grant inventory remains outside its authority. Inconsistent source/witness state stays unusable until explicit source repair (not implemented); it cannot be silently reinitialized to empty.

Each healthy original deposit or ACK adds **two witness snapshot writes, two file fsyncs and two directory fsyncs**, apart from the original journal's own persistence. Persisted counters report actual witness JSON bytes written. Pending-intent recovery also adds a witness write. The complete 272-key cohort (144 inbox + 128 sender metadata watches) is encrypted and reopened, but this is not 272 paid registrations or a heap/CPU bound. Joint write-amplification latency with the prior healthy path is unmeasured; the old 5.61-second median cannot be credited unchanged.

A summary's latest requested cutoff must be within 120 seconds of the client's current time. At 600-second cadence this deliberately leaves 480/600 seconds of arbitrary reconnect phases unserved by page-only matching; even a fresh closed cutoff does not cover the current unsealed tail. The control runs at accepted boundaries. A separately costed, independently pinned live-tail bridge or fresh scoped reconciliation is necessary; the original 10-second offer cannot wait for the next page. Parent owns that bridge. No page-only arbitrary-phase, whole-workload, privacy or availability qualification follows.

Original paid reads, signed request/lease/generation/expiry, current index, and original signed ACK remain required. Already durable historical ACK semantics remain those of the original store; pages do not create or withdraw delivery proof. Honest signatures cannot exclude deliberate event omission by their signer. A public page service adds an observer/dependency, fixed schedule does not remove source-IP timing, and current grant authority/retention/fresh anchor discovery are not free or established by these signatures.


## Retained result

`control.json` records **71 assertion events / 41 distinct labels**, plus the original store/verifier/parser assertions, and exact source SHA-256 values. Strict TypeScript validation passed. The fixture confirms:

| Observation | Result |
| --- | ---: |
| Main original deposits / durable receives and ACKs | 15 / 15 |
| Short-lived extra original deposits for compaction negatives | 2 |
| Original configured paid deposit acceptances | 17 |
| Owner protected reads / sender protected ACK reads | 4 / 1 |
| Scoped fallback owner reads (included above) | 2 |
| Mailbox queries by local summary matching | 0 |
| Real dense eligible events / list slots | 27 / 26 → unusable |
| Mature persisted encrypted checkpoint | 94,041 B for 272 grant records |
| Client lookup peak / derivations in this control | 96 entries / 320 derivations |

Funding is independently reported per front: front0 accepted one deposit and one fetch; front4 accepted sixteen deposits and four fetches; other fronts none. This is a controlled five-origin store fixture, not five remote paths. The `counts.deposits` field counts the fifteen main requests; funding additionally counts the two unrelated short-lived deposits. No claimed original quorum or majority is inferred from this fifth-only deposit: the exact signed ACK is the original recipient proof.

The main fifth-front crash occurs after the actual journal commit and before witness completion or any sealing. Recovery reopens the original journal and exact pending intent, matches only the fifth-front owner, and persists one durable inbox record plus original ACK. Later sender receipt recovery is beyond the original 10-second foreground budget and explicitly labeled late recovery. Final durable owner state contains fifteen rows and zero pending ACKs.

The two simulated producer transaction interruptions recover the same signed page from durable pending state or an already written immutable file; the independent original journal crash uses actual SIGKILL. Missing, tampered, wrong-interval and stale pages, full64 reads, scoped aliases/withdrawal, overflow, and source compaction refuse the corresponding coverage. Unaffected origins remain independently covered, and idempotent/mixed restart checkpoints do not lose previously established coverage.

Witness totals include initialization and crash-intent recovery: front4 wrote 63 snapshots / 17,803 JSON bytes with 63 file + 63 directory fsyncs; front0 wrote 3 / 774 bytes; each untouched front wrote 1 / 221 bytes. These are witness-only counters, not total filesystem traffic or latency. Healthy original mutations each paid two writes and four explicit flush calls. The primary control includes no WSS/packet/physical reconciliation. The exported actual public signed pages enable independent byte-exact transfer attribution without exposing private fixture capability/key material.

## Joined actual-source WSS/cache control

`joined.json` is the separately executed `scripts/dec026-recovery-summary-joined.ts` result. Run:

```sh
node --import tsx scripts/dec026-recovery-summary-joined.ts > /tmp/recovery-summary-joined.json
```

This invokes the same real journal/control with its optional transfer callback. **After actual source reopen and sealing**, each of the five origin endpoints sends its actual signed 1,024-byte page over a fresh, CA-verified WSS connection to an independently instantiated public cache. The cache verifies each original pinned signer and interval and retains only public page bytes; it has no protected store, grant key, admission, or client lookup. A sixth fresh WSS connection carries all five pages in fixed public origin order to the client. The client verifies original signatures/context and exact bytes again. Only then does the callback return and the original local matcher, configured funded in-process service, original ACK and durable reopen controls proceed.

| Actual public transfer boundary | Bytes |
| --- | ---: |
| Original five signed pages | 5,120 |
| Page payload across both source→cache and cache→client | 10,240 |
| Public range request JSON across six connections | 138 |
| Measured encrypted TCP stream, upstream | 11,574 |
| Measured encrypted TCP stream, downstream | 26,728 |
| Total encrypted TCP stream with joined natural teardown | **38,302** |

All six streams passed the existing transparent proxy's strict natural-close, both-direction counter checks; no cleanup-forced closure substitutes for that evidence. Per-stream counters and lifetimes are retained. The source→cache five streams total 28,419 bytes; cache→client is 9,883 bytes. This includes actual TLS/WS stream bytes and natural teardown at those proxies, excluding IP headers, retransmissions, native audit, protected-service network traffic, recurring updates and any other clients. It is one measured geometry, not a universal upper bound.

The joined run again passed 71 assertion events / 41 distinct labels and final TypeScript validation. All source hashes in both nested control and joined receipt were verified against retained files. Monotonic ordering records pages ready, cache verification, client verification before matching, and eventual control completion. These elapsed values include genuine wallet provisioning and later negative cases; **they are not an application timing grade**. Protected authorization/service in this fixture uses controlled logical time (including later 600-second jumps), whereas WSS streams and their durations are real wall-clock work. It does not show a real current-wall-clock protected handler or an on-time original offer. `originalForegroundOnTime` remains false.

The unmodified shared-page carrier belongs to Forward's `d6a22b6`; it was brought into this isolated branch as dependency `de7eb64`. Integrate only the new joined driver/receipt commit after the existing helper/API/control commits, avoiding a duplicate carrier cherry-pick. No original receipt was overwritten. Independent Capacity source review of `e354851` found no blocker within the finite in-process scope; it did not endorse remote grant authority, historical ACK eligibility as new watch permission, arbitrary-phase freshness, current-tail coverage or a full workload.

## Focused original-deadline grading correction

The original `SummaryRecoveryProgress.record` constrains only the caller's **current query** window; its `operationDeadline <= queryCreatedAt + 10000` check cannot establish a previously started foreground deadline. Its source and the actual measured store/WSS receipts remain byte-for-byte unchanged. Their existing `originalForegroundOnTime:false` classification remains correct; they must never be cited as enforcement of an original foreground window.

The fixture-only `DeadlineBoundSummaryRecoveryProgress` in `scripts/dec026-recovery-progress-deadline.ts` wraps that helper with a constructor-pinned, private copy of the original start/deadline. For foreground use, every proof must carry exactly that deadline, begin within the original window and complete strictly before its cutoff. Later new queries cannot substitute a later deadline. Window mutation by the caller after construction has no effect. Scope-recorded reasons are separate from completed-operation reasons; only `completion(timestamp)` after a complete frontier within the pinned foreground window returns `originalSuccess:true`. Final completion cannot precede its latest accepted scope proof.

Explicit later use requires constructor mode `background-recovery`, preserving the original start/deadline alongside a separately bounded recovery start/deadline. This mode begins at or after the original deadline, remains at most ten seconds, and **always** returns `originalSuccess:false`, including successful completed recovery. Exact cutoff rejects in both modes. Background recovery does not reset or replace the original result, prove an original entitlement, or activate a new watch.

`deadline.json` retains **19 deterministic local controls** and source hashes. The distinguishing baseline first demonstrates that the unwrapped helper accepts a new late query under its own later ten-second deadline; the wrapper refuses it and prevents coverage advancement. Other controls cover late completion with the original deadline echoed, exact cutoff, timely proof/completion, caller window mutation, backdated final completion, no-obligation late frontier, oversized original window and explicit later background classification. Reproduce:

```sh
node --import tsx scripts/dec026-recovery-progress-deadline-control.ts
node_modules/.bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck --strict scripts/dec026-recovery-progress-deadline-control.ts
```

This is an evidence-grading fence, not a query dispatcher or socket cancellation implementation. The caller must pin the genuine original window and supply trustworthy observed same-clock timestamps and original authorization/durable-service evidence. No network, fresh funding, protected-store rerun or product code was exercised by this focused correction. All previously retained store/joined receipt source hashes were reverified, with no rewritten history or new native run.

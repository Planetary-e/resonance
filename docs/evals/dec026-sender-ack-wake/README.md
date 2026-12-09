# Sender acknowledgment wake component control

Frozen base 86f3898; separate standalone fixture, no product changes. The control completes the original sender-side receipt path after recipient delivery: real encrypted sender outbox and exact destination reservation → original deposit/admission → original recipient scoped fetch and durable receive → original recipient-signed durable relay ACK → signed wake over actual client-initiated local WSS → newly paid, original sender-key-signed ACK fetch → original `recordGenerationAck` → sender-store reopen proving exact ACK bytes.

A wake is advisory. It never directly writes acknowledged state. The original ACK-fetch parser, archived per-request sender key, current request expiry, configured blind admission, original search rate limiter, real `MailboxGenerationStore.fetchAck` and exact retained-index/deposit ACK validation remain independent. Quotas and thresholds are unchanged. Two exact original generations complete; a third stays honestly pending.

The controls distinguish:

- A paid read and registration before the owner ACK remain `pending`, emit no wake and make no acknowledged claim.
- A valid ACK for another request cannot complete the pending generation. Wrong hint binding/signer and a duplicate consumed hint dispatch no new ACK read. The original relay refuses an independently signed foreign sender key with `not_found` after a fresh paid read.
- Duplicate owner ACK and exact sender ACK commit remain idempotent under original store guards. Already-settled registration starts no new connection/read.
- A wake deliberately dropped before socket transmission leaves the sender pending. Sender and relay-store restart preserve that state. Reconnect installs its listener then checks durable ACK state and recovers the exact original receipt. No global inbox scan or periodic query is used.
- Expired scope refuses before fresh funding. Idle observation includes 200 ms real wait and 100 logical ticks without repeated reads/messages. All sockets join shutdown.

## Authority and coverage limits

This covers **one known ACK-holding front**. It does not show how a sender finds that front in a five-front deployment, eliminate any existing five-front status reads, prove absence elsewhere, or qualify cross-front conflicts/partitions. A historical receipt does not prove current target placement, current owner consent or future delivery readiness.

Registration is conservatively charged as one fresh scoped ACK read. That is a fixture cost assumption using existing admission primitives, **not an existing permission to subscribe to future protected ACK membership**. Registration/admission/fetch/ACK calls execute in process; only signed wakes cross real trusted loopback WSS. The TLS link is established by the client, the wake is verified against the independent front signer and exact current registration, and the original sender key is checked by the actual ACK store. Subscription binding is supplied by the fixture, not an implemented wire handshake. New push authority, protected metadata exposure, reconnect negotiation, fixed timing/cover, observer privacy, multi-client isolation and network rate accounting need separate review. No private session or production protocol is added.

One listener is one-use and checked against its original 10 s signed expiry. The test funds each role with 16 tokens and does not change workload funding. Accepted results are component evidence, not a DEC-026 or deployment PASS. Routing/discovery, read/ACK network traffic, TLS physical bytes, full workload, owner inbox coverage, prolonged offline time, overflow and process races are unmeasured. The lost-wake arm suppresses transmission; an actually emitted and lost frame would retain its additional bytes.

## Reproduction

```sh
npx tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck scripts/dec026-sender-ack-wake-control.ts
npx tsx scripts/dec026-sender-ack-wake-control.ts > /tmp/dec026-sender-ack-wake.json
```

The receipt exports counts, event ordinals and source hashes only. No raw hints, ACKs, operations, keys, parties, destinations, fingerprints or private digests are published. Store expiry uses a controlled clock. The initial draft passed the behavioral checks but failed strict typing and attempted duplicate socket-server cleanup; final verification corrects both and reports only the clean final run.

Frozen verification: strict standalone TypeScript and **37 controls passed**. Four client-initiated WSS connections carried five signed wake frames (two accepted, three rejected), 1,770 payload bytes, zero client application frames and one peak open scope. Two original sender ACKs survive reopen; one unacknowledged request remains pending. Four registration reads plus four ACK-fetch reads preserve eight original search-gate debits. Including two recipient scoped fetches, the verifier accepts ten read admissions and three independent deposit admissions. Sender reserves 11 tokens and recipient reserves 2; these totals include defensive pending/wrong-key work and are not an optimized per-good forecast. There is no global scan, periodic query or claimed five-front reduction.

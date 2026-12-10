# Paid inbox coverage versus a positive sender ACK

This isolated real-store control adds no production code or entitlement. It distinguishes complete fresh inbox coverage from a valid original sender ACK and an error-free public runtime status report. It replaces the prior test-only `return []` suppression with **actual managed-wallet exhaustion before protected fetch admission**. No request/deposit/ACK bytes or identifiers are published.

## Observed control

Five independent real `LeasedIndexStore` and `MailboxGenerationStore` instances retain valid signed publications and encrypted mailbox deposits. The public requester and owner runtimes use encrypted local stores with automatic scheduling disabled. A genuinely issued **one-token** inbox wallet first authorizes one valid empty fetch, confirmed by its independently configured verifier. Its four sibling attempts fail locally with the actual `no unreserved tokens` error. Wallet state is then zero available, one reserved, one total.

The requester sends an ordinary outgoing offline request to the owner; the owner durably receives and signs its ACK. Separately, the owner creates an independent valid unsolicited desktop request targeting the requester's live publication, stored only on the fifth front. The deposit has one genuine store-issued signed receipt. This public runtime API allows one selected destination, but this is **not** a three-receipt queued-sender success claim. The requester still selects all five fronts for inbox reads.

The next ordinary requester `refreshMailboxes()` obtains five genuinely paid sender-ACK fetch responses using a separately funded wallet; one contains the exact signed ACK, which the encrypted outbox durably commits. Every new inbox fetch fails with actual wallet exhaustion before store access. The method nevertheless returns `errors: []`. The incoming deposit remains resident, unread and unACKed. No fake empty result or transport outage is injected.

| Phase | Inbox attempts | Accepted paid inbox reads | Wallet-exhausted inbox attempts | Returned incoming deposits |
| --- | ---: | ---: | ---: | ---: |
| Spend the original one token | 5 | 1 | 4 | 0 |
| Positive outgoing ACK, unfunded inbox | 5 | 0 | 5 | 0 |
| Explicit five-token restoration | 5 | 5 | 0 | 1 |
| Restart before additional funding | 5 | 0 | 5 | 0 |
| Explicit five-token repeat | 5 | 5 | 0 | 0 |

The positive-ACK phase additionally has **five accepted paid ACK-fetch admissions and one returned signed ACK**. Its durable positive concerns the original outgoing request, not the independent incoming request. All fourteen exhaustion failures across these phases are retained and checked against the actual wallet error; no unexpected admission failure is accepted as exhaustion.

Restoration explicitly issues and imports five fresh tokens into the **same inbox wallet and unchanged issuer/policy**. All five fronts then accept new request-bound capabilities. The fifth returns the exact valid deposit; the actual desktop payload parser and match-similarity helper recognize it. One durable inbox row and one exact signed recipient ACK are created; the sole resident front is drained. After a real requester runtime stop/restart, the incoming row and outgoing ACK remain durable. A further five genuinely issued/imported tokens fund a complete repeat scan; it returns no deposit, creates no new row and emits no additional recipient ACK. Total inbox issuance/reservation is eleven, plus five separately issued sender-ACK tokens. None is silently reused or replenished.

The restart itself performs five unfunded reads before the final refill; these are deliberately retained as their own phase rather than hidden in recovery cost. This is an observed startup behavior in the source under test, not a claim that every restart must issue exactly this work.

## Scope and conclusion

Requester inbox and sender-ACK fetches pass through original signed frame parsing, genuine configured managed-wallet capabilities and independent configured admission verifiers. Inbox requests also check their current generation, signed lifetime and quarantine status before the real store fetch. Sender ACKs and recipient ACKs use the real mailbox store/runtime verification and durability paths.

Transport is in memory. Publication setup, deposits and owner reads use the existing synthetic admission fixture; their cryptographic store validation remains real. This is **not** a real relay handler, HTTP 200 response, WSS, native packet, ingress limiter, latency, resource, policy-observer-network or full-workload measurement. The error-free observation is specifically the public runtime report. Real application projection helpers parse the restored payload, but no HTTP application handler runs. The five successful sender-ACK fetches use a separate legitimate five-token wallet; this fixture does not establish that a single exhausted product wallet could fund that additional work.

The result supplies a concrete counterexample to treating either a positive outgoing ACK or `errors: []` as proof of complete fresh inbox coverage. The deposit stayed reachable at the same store and was revealed by restored paid authorization. Selective recovery must preserve this distinction; this control grants no authority to skip unknown inboxes, claim absent unsolicited work, synthesize success, borrow another user's inventory or weaken freshness.

## Reproduction and validation

The final focused test passed in 5.11 seconds (6.14 seconds total Vitest duration), and standalone strict TypeScript checking passed. Initial strict checking caught an optional-capability type; the final source explicitly requires its presence. A later receipt inspection exposed additional startup refusals, now separately asserted and retained. No full build or evaluator/native workload ran. `result.json` includes only whitelisted counts, booleans and selected source hashes. Its test source is the final executed source; raw credentials, payloads, identifiers and local stores are removed after the test.

```sh
./node_modules/.bin/tsc --noEmit --strict --module NodeNext --moduleResolution NodeNext \
  --target ES2022 --esModuleInterop --skipLibCheck \
  packages/node/src/__tests__/paid-inbox-coverage.control.test.ts
DEC026_PAID_COVERAGE_OUTPUT=/tmp/NEW-paid-coverage.json ./node_modules/.bin/vitest run \
  packages/node/src/__tests__/paid-inbox-coverage.control.test.ts
```

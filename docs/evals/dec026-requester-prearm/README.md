# Requester reverse-poll pre-arm control

This standalone host-WSS control changes no product/runtime files. It asks whether an already admitted requester reverse content poll can receive an immediately consented owner response when that exact poll is registered before M1 is sent. It does not reduce inbox scope, fund the owner workload, implement a session, or qualify DEC-026.

Reproduce from repository root:

```sh
npx tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck scripts/dec026-requester-prearm-control.ts
npx tsx scripts/dec026-requester-prearm-control.ts > /tmp/dec026-requester-prearm.json
```

The JSON is numeric/boolean/anonymous stage evidence with source hashes. Ordinary relay logs are discarded inside this standalone process; no message, signature, key, address, party identifier, request/grant identifier or private binding digest is exported. `DEC026_PREARM_ARM` may select one exact named arm for debugging; the full receipt uses all eight arms.

## What the two comparisons establish

The unchanged-wire pair uses the real private client, two actual relay servers, their original HPKE/forwarding/discovery code, a configured blind admission verifier, independent durable managed wallets, and encrypted `ContentGrantStore` instances. A fixture-only `Map.set` observer detects insertion of the **exact fresh reverse poll** into the destination's pending map. The original implementation delegates to `Map.set` unchanged. The callback observes actual registration after admission; local dispatch, GET completion, TLS open, and signed public metadata are not substituted for that event.

An ordinary client has no such registration observable: its private poll replies only on content delivery or terminal failure. The original entry accepts its first private reply, closes the downstream operation and forwards that one reply. The oracle-positive case therefore proves a conditional ordering result, not a deployable no-wire-change solution. The earlier 250 ms rendezvous/handoff controls already expose this general ordering requirement; this control separately tests **the requester's reverse direction before M1**, including an immediate explicitly consented original grant.

The prospective fixture adds one authenticated registration marker on that same poll operation, followed by at most one final original content reply. The marker is signed by the destination and binds the exact fresh poll identifier, signed expiry and SHA256 of its full canonical admission request binding. Its signed plaintext occupies exactly 1,024 bytes including signed padding. Each response uses a fresh original HPKE sender context and is bound by the original private request identifier and destination identity. The receiver validates markers sequentially, at most once, retains the poll after the marker, and permits final-response cryptographic validation to finish when a close follows a received frame. A marker never counts as content receipt or grant use.

This prospective arm has **fixture-only destination/entry/client state machines**. It uses original content/forward parsers, signatures, HPKE and real admission, but injects authenticated current fixture transport keys and omits route discovery. The entry permits at most two replies and keeps forwarding until final teardown. It cannot run on the unchanged product private transport. Byte/latency subtraction between the original and prospective whole arms is invalid because their route setup differs. The marker's actual emitted payload alone is separately counted on each hop; no avoided route setup or DATA codec credit is taken.

## Bounds, authority and outcomes

Each arm creates one owner poll and one independently paid requester reverse poll. Each attempted M1 and owner response independently redeems its own `mailbox-deposit` capability. Recipient delivery ACKs remain signed maintenance, without another admission token. Eight tokens per role are fixture funding, equal across arms; this is not a full-workload 64-token or 128-token funding result. Healthy owner and requester each reserve two tokens. Offline rejection after admission still counts as a paid attempted send. No automatic replay, extra poll, route reroll, new grant, sponsor or token transfer is performed.

The original M1 is durable before its signed ACK, and the requester stores and verifies the exact signed/encrypted response and original content before its ACK. Owner grant use follows validated delivery ACK. Successful states are independently reopened from encrypted stores. A shared active ten-second ceiling begins after fixture credential setup and installs cancellation of all fixture-owned transports at expiry. M1 and response dispatch callbacks check current consent, exact pending bytes and the common ceiling before and after asynchronous preparation; receiver polls retain their signed expiry. This is a JavaScript timer and monotonic checks, not preemption of a stalled event loop. Reverse polls additionally keep their original four-second signed expiry; a marker does not extend it. No send is stored when no matching receiver exists. The prospective fixture caps pending polls and deliveries at 16, with one use per poll and at most two replies per private operation. It is not production capacity or restart recovery coverage.

The baseline deliberately holds reverse admission through the first owner's response rejection, then releases it 442 ms later. No response retry is made. The oracle and marker cases hold the same admission for 442 ms but wait for actual registration before M1. The fixture explicitly authorizes the owner to grant immediately after durable M1 ACK; it does not automate product consent.

Lost marker, expiry, requester consent withdrawal and cancellation refuse M1. A separate negative cancels the reverse receiver immediately after M1 succeeds and holds the owner's grant until that cancellation has propagated: the owner response then fails offline. Thus M1 completion must not release ownership of the still-needed reverse poll. Pure marker negatives reject another fresh poll, a different destination, expiry equality and signature tampering. The marker does not reserve the poll for a particular future grant: another authorized operation, transport loss, expiry or withdrawal after marker verification can invalidate readiness. The successful cases are conditional, not a general delivery guarantee.

## Cost and privacy limits

The current envelope makes one 1,024-byte signed marker into an 11,213-byte private response on each hop: **22,426 additional DATA bytes per marked reverse poll**, plus two unmasked WebSocket headers (8 bytes overall) and TLS records. It adds no socket, paid capability or inbound application request. The uniform prospective fixture marks both admitted owner and requester polls, so a healthy exchange incurs 44,852 marker DATA bytes overall. Actual per-hop counters and admission/inventory counts are retained in `control.json`. Original-arm DATA includes metadata and other original private traffic; prospective-arm DATA omits route discovery. Neither is a physical/native/IP or TLS-ciphertext audit.

A successful registration marker introduces an extra observer-visible reply and a registration-time event. It can expose admission success and tighter cross-flow timing; fixed plaintext size and protected poll bindings do not prove the old joint-observer partition. Rejected, missing, expired and old-peer cases, fixed cadence/cover, traffic mixing and protocol negotiation require independent wire/privacy review. No conditional legacy downgrade is attempted. The common pilot cohort could select the new transport from the outset, but that is not rollout authorization.

This control can conditionally remove the historical 442 ms send-before-registration race. It saves **zero paid operations** in the successful two-poll/two-send exchange and leaves owner funding, global mailbox coverage, contention, availability and whole-workload deadlines independently unresolved. It must not be added as a passing forecast or full content solution.

The historical counterexample remains [the guarded third timing receipt](../dec026-guarded-third-timing/README.md): its retry preceded response-poll arrival by 442.046 ms. This controlled scheduling comparison does not establish that the changed traffic, deadlines and admission order would rescue that frozen run.

## Frozen result

The complete source-bound control passed **73 assertions across eight WSS arms**, and strict standalone TypeScript passed. The oracle-positive application completed in 955.232 ms; the prospective-marker application completed in 726.975 ms. These are separate controlled fixtures, not a speed comparison. Both used two independently admitted polls and two independently admitted sends. The unarmed race and cancel-on-M1-completion cases paid the same four admissions but failed offline. The other four negatives paid two polls and sent no M1. Joined cleanup removed the exact observed original reverse poll and left zero prospective sockets, pending polls or retained payloads.

In the machine receipt, each row's `qualified` means only that this controlled application exchange met its own original ceiling and durable state checks; the top-level `qualified:false` preserves the absence of protocol/privacy/DEC-026 qualification. `sendCount` counts M1 dispatches; the separately paid owner response is accounted in `responseStatus` and the admission counters.

`lost-marker` deliberately withholds the destination's registration-marker emission. It tests a missing marker at the caller; it does not inject packet loss after emission. A marker emitted and then withheld downstream would add its actual upstream bytes, and those bytes cannot be removed using this failure arm. Pre-cleanup `pendingPolls` is an earlier snapshot; only the separately joined `cleanup` fields attest removal.

Earlier setup attempts exposed and corrected an unsupported 1 ms scheduling option, a reverse poll created before slow credential setup, oversized canonical-binding marker input, and fixture asynchronous final-response/close and cleanup ownership. Those attempts are not passing receipts. No private diagnostic logs are published.

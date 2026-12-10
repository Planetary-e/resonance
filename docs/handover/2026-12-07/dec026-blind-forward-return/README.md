# Message-blind forward/return scheduling feasibility

Pre-run record: blocker is held sender queries retaining all sixteen entry dispatch slots (K7/deadline availability), despite low computation. This isolated alternative separates a successful transport write from its eventual response, without inspecting operation type or sender identity. Original request and reply mixers retain their default randomized 500 ms batches, sixteen active slots, three-second queue wait and original absolute expiry. A shared admission ledger retains each exchange through response write; capacity remains 64 and 8 MiB, with a separate 48-live-transport ceiling. No session/product file is edited.

Two uniform response classes are tested: 128 KiB for a finite small-frame fixture, and the original downstream 1 MiB maximum. Reserve request bytes plus the entire selected response class before dispatch. The small class rejects otherwise-valid larger frames and is not a general product replacement. The full class admits at most seven 11,257-byte requests under 8 MiB, and must leave further headroom if a releasing request itself needs admission. All byte counts are declared/reserved transport payloads, not measured heap/TLS/process memory. No cryptographic authorization, spend, RPC, wire traffic or real close is simulated as successful here.

Acceptance: reproduce stock 16-slot blockage; demonstrate bounded separated progress with sufficient admission headroom; distinguish unknown/unrelated transport saturation, byte exhaustion, full-class busiest admissible occupancy, expiry/cancel, stalled forward/return and early response. Record failures as failures, not retries or relaxed limits. No universal fairness/privacy/GO claim follows. Source callbacks model transport milestones; no actual WSS control is authorized by this record.

## Observed finite controls

Seventeen checks pass and strict TypeScript checking passes. Timings are single-host timer observations, not network/CPU benchmarks or full-path deadlines.

| Occupancy and policy | Releasing dispatch wait | Outcome |
| --- | ---: | --- |
| Stock, sixteen remote response holds | 3,005 ms | Original queue expires; releasing work never starts |
| Split, sixteen holds, 128 KiB uniform response class | 503 ms | All 17 exchanges complete; releasing exchange completes in 1,511 ms |
| Split, six holds, full 1 MiB response class | 503 ms | All 7 exchanges complete; releasing exchange completes in 1,006 ms |
| Split, seven holds, full 1 MiB response class | <1 ms | Eighth reservation refused before modeled dispatch |
| Split, 48 unrelated parked exchanges | No dispatch | Live-transport cap refuses the next exchange |
| Split, sixteen unrelated stalled writes | 3,002 ms | Original forward queue expires; separation does not help |

The small positive peaks at 17 live exchanges and 2,419,593 declared bytes. The full-class positive peaks at 7 live exchanges and 7,418,831 declared bytes. Every request is 11,257 bytes in these comparisons. Eight full-class reservations require 8,478,664 bytes, exceeding 8,388,608 by 90,056 bytes. Thus seven total full-class exchanges fit, but **six held plus one releasing exchange** is the busiest demonstrated arrangement that protects a release path. Seven opaque holds leave no advance-reserved capacity for a new release, regardless of available CPU. Larger requests reduce the admissible count further: `floor(8 MiB / (requestBytes + responseClassBytes))`.

A proposed source-side admission policy could leave one full-class reservation available, but this fixture cannot recognize which new operation will release a hold. Unknown unrelated traffic may occupy that reservation instead. Making it exclusive to ACKs/known senders would violate this experiment's message-blind premise. The finite positive is conditional on both available reservation headroom and the absence of sixteen stalled transport writes. Arbitrary unrelated traffic defeats unconditional progress. Rejection here precedes modeled dispatch; in a real client it might occur after wallet allocation or other paid work. No early-refusal token refund or zero-cost retry is claimed.

All logical lifetimes retain the original absolute expiry. A near-expiry queued request never dispatches, parked cancellation releases its reservations, stalled forward/return stages fail at their supplied 2,300 ms deadline, and a response arriving before the modeled write callback is returned exactly once. A 64-job queue control demonstrates the unchanged total ceiling. The small class rejects a 128 KiB + 1 response even though it remains below the stock 1 MiB transport maximum. A separate 1 MiB response succeeds with its full advance reservation. The declared ledger counts request and reserved response simultaneously and keeps that charge until completion, intentionally conservative.

## Residual constraints

The fixture calls the real stock randomized mixer independently in each direction and preserves its 500 ms window, 16-operation batch/concurrency, 3-second queue wait and 1-second pre-expiry dispatch margin. It supplies **opaque transport milestone callbacks**, not real sockets. Live exchanges could each require two TCP legs: 48 live exchanges imply up to 96 TCP connections / 192 distributed endpoint states; the 17-exchange positive corresponds to 34 / 68. These are structural counts, not measured allocations. An actual implementation must enforce the response class before unbounded buffering and prove cancellation closes its sockets; this model proves neither. It never silently classifies an application operation, waives an authorization, resets a deadline, increases mixer limits or suppresses other work.

Keeping the shuffle does not establish privacy equivalence. Separating write-completion and response-completion changes dispatch occupancy, downstream connection overlap and return timing, especially under sparse, delayed or chosen unrelated traffic. TLS/HTTP handshake cost, request-rate limits, operator permission for parked work, duration/byte costs and actual observer attacks remain unresolved. No all-input service, K6, K7 or DEC-026 GO follows. This is a feasibility alternative with explicit capacity counterexamples, not a production scheduler proposal ready to enable.

## Reproduction and identities

```sh
candidate=$(mktemp /tmp/dec026-blind-forward-return.XXXXXX)
node --import tsx scripts/dec026-blind-forward-return-control.ts "$candidate"
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-blind-forward-return.ts scripts/dec026-blind-forward-return-control.ts
```

Base 263285d; only new fixture/report files are committed. The result hashes both fixture sources and the unchanged stock mixer. No network or cryptography runs occur. The initial 13-case run was refined to verify cancellation after parking and add the stalled-write counterexample. Parent review then required a non-cooperative teardown counterexample and exact deadline checks after both async writes; the retained result is the final 17-case run. No failures were erased or thresholds changed. Parent read-only review findings are addressed by the explicit limits and three distinguishing controls; a separate independent read-only review is pending. Model/effort are inherited from this agent; no per-agent usage counter is available, so no cost estimate is invented.

## Teardown and delayed-timer counterexamples

Cancellation only returns **logical** capacity in this model. The explicit non-cooperative transport control leaves its modeled connection open after logical total/live/bytes reach zero; its receipt says `physicalCapacityReusable:false`. Thus the current fixture does not establish a hard bound on actual parked connections through cancellation or on repeated admissions during lingering close. A real implementation must retain the charge until joined teardown (or a bounded charged quarantine) and include WS/TLS/kernel buffers. This is a material missing condition, not evidence that aborting an unresolved promise releases a socket.

Both asynchronous write completions now recheck the original absolute expiry directly. Separate deterministic clock-injection controls advance to exactly that expiry before the timer callback executes and reject completion in both directions. No extended deadline or timer-grace success is accepted. These controls cover scheduling semantics only, not a measured event-loop stall or actual transport disposal.

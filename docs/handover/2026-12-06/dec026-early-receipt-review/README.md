# Independent deferred sender-receipt review

Evaluation-only component review from `a50d19c`, with waiter/source-adapter changes `bc1bb8a`, `7cb7238` and notification adapter/driver `09d3e16`. Final frozen source is `7376eba`. **26 distinct controls pass:** final17controller +7signed-store cases, and2unchangedstockmix cases. The earlier seven-case output repeats five store cases; those are not counted twice. Product sources are untouched. These are isolated controller, real signed-store and stock queue tests, not another timed relay run or acceptance result.

```sh
node --import tsx --test scripts/dec026-deferred-ack-review.test.ts scripts/dec026-deferred-ack-store-review.test.ts scripts/dec026-held-entry-review.test.ts
```

## Authorization and lifecycle

The temporary server seam is after the unchanged application admission verifier and search-rate charge. It calls the original exact `fetchAck` at current time, holds only a pending exact signed query with a previously registered bounded permit, and returns existing ACK/not-found results immediately. The permit itself is an out-of-band evaluation opt-in, not new production authority. The additional response guard rechecks query expiry and exact durable ACK after asynchronous encryption, immediately before the destination send. The original private client and entry-forward deadlines remain independent fences.

Controller tests cover initial durable proof, unregistered/not-found behavior, installation-arrival race, exact signed expiry before a late timeout, actual timer expiry, cancellation and closed transport, wrong notification front/request/generation, duplicate ACK and duplicate waiter, altered signed query, pending withdrawal, global/per-front caps, observer exceptions, inline close during listener registration, and stale-retire ABA across an exact-query retry. Observer exceptions must not strand authoritative completion. An old retire closure must not delete a newer permit for the same still-valid signed query.

The real-store tests use the repository's existing **fixed-test admission fixture boundary**. They exercise actual signed indexes, requests, deposits, ACKs, withdrawals, persistence/reopen and the committed notification adapter; they do not prove configured token verification/payment. Both direct `acknowledge` and `applySyncEvent({kind:'ack'})` must notify only after their original durable mutation succeeds. Actual signed wrong-sender/request/generation and expired queries remain not-found. The signed index tests distinguish current eligibility from historical authorization after withdrawal/conflict.

Withdrawal has deliberately distinct cases:

- A still-pending wait loses current-generation eligibility and releases pending after the real withdrawal hook.
- An already durable exact ACK remains readable under the stock history semantics.
- A valid late ACK for an **already retained generation** can still become durable after withdrawal; the store preserves that independent proof. Do not invent a blanket post-withdrawal ACK prohibition.
- Unknown-generation replica ACK evidence after withdrawal is rejected.

A true signed sender ACK is not evidence that every sibling deposit succeeded. The driver joins all five outcomes and separately rejects incomplete all-five offers; retaining an independently true ACK is not an all-five success grade. No controller test exercises a fresh paid alternate-front fallback. The driver exposes an explicit external alternate-selection hook, but its actual verifier spend, original deadline and delivery outcome belong to the separately measured loss control. No free retry, transferred presentation or renewed deadline is inferred here.

## Held entry slots and bounded resources

The stock entry mix keeps a running slot until `forwardPrivateRequest` resolves, so a held destination ACK query retains its entry slot. Defaults are **16 running**, **64 total**, **8 MiB charged bytes**, **500 ms batching**, and **3,000 ms queued wait**. The unchanged byte/rate gate alone is not a reservation for those running slots.

Two source-level queue controls distinguish the contention boundary:

- Eight early holds alone leave capacity for a releasing ACK operation to run.
- Eight early holds plus eight other live forwards fill all sixteen slots. A newly queued releasing operation never starts and expires at the existing three-second queue wait. The test passes by detecting that failure; it is not a measured failure of the original workload.

This component counterexample requires any larger-scale promise to account for simultaneous ordinary/background holders and release work, not merely discovery units. It does not justify increasing slots, changing deadlines or removing normal mixing. Controller defaults (eight global/two per front) bound its own state but cannot reserve the shared entry pool against unrelated work.

Eight concurrently held one-front private queries mean at most sixteen additional live TCP connections/thirty-two endpoint states while held, alongside the31 common-feed connections. They are the same already-priced sender-query RPCs, not sixteen additional cold exchanges; no byte or token saving follows solely from holding them. The original full-profile recipient workload, issuer and fallback prices are owned by the combined projection, not recomputed here.

For context only, retained `dec026-resident-tls-state/result.json` eight-scope rows measured2,506,752–4,276,224 B incremental RSS for sixteen TLS connections in a GC-assisted shared-process warm fixture. That is neither an upper bound nor a transferable full-workload headroom claim. Actual useful-work buffers, server processes, allocator history, source occupancy and CPU remain separate. The current callback/permit guards are bounded, but a full-profile memory/availability guarantee has not been run.

# Default-off fresh publication vector: bounded diagnostic candidate

This candidate exercises one **ordinary desktop HTTP publication**, not a scheduler-only forecast. It preserves five initial lookups, five exact signed writes and five exact readbacks through actual private WSS and configured blind admission. No full control, VM, workload, packet qualification or 64-token/600-second completion claim was performed. No product default or ingress limiter changed.

## Boundary and use

The existing resource desktop fixture accepts local IPC `prepare-publication-vector` with the exact normal publication input, then `arm-publication-vector`; the actual publication remains ordinary `POST /api/items` with its original body/authentication. Preparation requires the explicit `RESONANCE_EXPERIMENTAL_PUBLICATION_VECTOR=1`, diagnostics, publication-contact-reuse and private-route switches, five already authenticated configured destinations, no refresh/discovery flight and the same unlocked runtime epoch. Preparation performs no discovery. There is one pending plan per unlocked owner; changing input, roster, session, epoch or route refuses use. There is no new HTTP endpoint, wire identifier, credential or shared identity.

At actual private route selection, the plan substitutes fifteen pre-drawn independent uniform entry choices for fifteen ordinary independent uniform draws. It neither sorts nor conditions/rerolls choices while waiting. The aggregate cold maximum is three discovery units on the selected entry per RPC and two on the destination: **45 entry units distributed by the frozen choices and 6 on each destination**. Authenticated contact reuse may lower actual cost; the reservation does not assume that saving. No sockets, policy/admission decisions or capabilities are reused.

The local caller first feeds this exact heterogeneous vector into `FixedWindowOfferScheduler.scheduleVector`, then arms the plan, then submits ordinary HTTP. Its atomic FIFO reservation preserves held units, background authoritative charges, expiry handling and cancellation. The existing scalar scheduler delegates to the same machinery; `capacityDelayMs` is unchanged. Integration into the named-six evaluator CLI is deliberately not automatic. The trusted local fixture must supply offered admission; `arm` is not a cryptographic proof of a scheduler grant.

Claim starts a single monotonic ten-second plan window **before embedding**, with no renewal by phase/RPC. Its abort signal closes the contact scope and real private operations; the original HTTP disconnect also closes it. Existing private-operation deadlines, DNS/actual connected-address checks, authenticated descriptor/key checks, token policy, admission and ingress three-second boundary remain. The five-step phase barrier requires every previous step to complete; initial lookup must be absent, writes must be the exact original signed subject and all final reads must equal those exact bytes. Extra contact fallback, policy DATA or application DATA cannot borrow a ticket. A changed/unknown result does not settle by residual: it remains unknown and prevents the next phase. Failed planned foreground work records its existing errors and defers automatic destination recovery, rather than launching an unreserved five-destination bootstrap.

**The vector bounds only this fresh foreground publication.** Ordinary background maintenance, inbox fetches, status, retries, recovery, policy changes and other users remain real independent work. They must be separately offered/charged and can still cause backend refusal after a grant. They were not disabled to obtain the successful foreground result. The candidate does not grant all-session capacity or a generic lower publication/content weight. A timed-out pending plan needs explicit owner recovery/lock, not a silent reroll.

## Retained controls

On 2026-12-06 the focused command below passed **42/42** controls in 27.93s. It includes the four actual desktop WSS arms, five deterministic plan/vector controls, existing metadata/contact controls and original scheduler controls. The normal publication returned published, committed all five stores, used exactly two accepted search capabilities and one accepted write capability at each front, and completed 15/15 planned dispatches with zero unknown. Sanitized snapshots retain actual application latency, original backend limiter discovery debits per relay and both-hop TCP stream counts/bytes. These are encrypted socket stream bytes, not packet counters.

- Foreign ordinary HTTP input was rejected before any new socket, and did not steal the intended plan.
- Authenticated lookup responses containing resident signed bytes caused all five initial steps to fail the absence fuse: zero writes, five unknown, ten unused.
- Aborting HTTP while a genuine configured verifier held a lookup closed the plan, prohibited writes and subsequent phase dispatch, and allowed owned cleanup. This arm is an asserted test result, not a separate raw receipt.
- A real, correctly signed peer-discovery response omitted the optional transport key. Exactly five entry contacts occurred, zero destination contacts/writes, and no post-plan bootstrap was launched; the ordinary error remained visible.
- Deterministic controls reject a foreign signed subject, reordered roster, extra contact, extra/policy DATA, missing dispatch, late completion/send, withdrawn owner and excess/duplicate vector buckets.

The limiter instrumentation subclasses the original implementation and calls its unchanged `checkMany`; it counts actual accepted discovery units, not inferred bytes. The real positive and failure arms assert each entry/destination's actual delta is no larger than that exact frozen vector. The retained JSON sanitizes endpoint names to roles, so the two entry slots' exact reserved-vector correspondence is enforced by the test assertions but is not independently reconstructible from the receipt alone. Raw logs, ports, credentials, signing keys and tokens are excluded. The initial focused build passed before the final cancellation/recovery corrections and test additions; a final build is pending host release and must not be inferred from these tests.

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
DEC026_PUBLICATION_VECTOR_RECEIPT=/tmp/dec026-publication-vector \
npx vitest run \
 packages/eval/src/__tests__/publication-vector-wss.integration.test.ts \
 packages/node/src/__tests__/publication-dispatch-plan.test.ts \
 packages/eval/src/__tests__/publication-vector-scheduler.test.ts \
 packages/node/src/__tests__/publication-contact-reuse.integration.test.ts \
 packages/eval/src/__tests__/client-held-retry-capacity.test.ts --maxWorkers=1
```

## Privacy and remaining qualification

Drawing IID choices before an offered wait preserves draw probabilities, but offer timing now depends on the selected-source vector. This can change the joint timing/entry-observer distribution and requires independent privacy review. Local diagnostic vector access is not an operator protocol or privacy credit. No cross-owner cache/coordination authority, cover traffic credit, route conditioning, ingress queue or reduced authorization is introduced.

This is a selectable diagnostic instrument, not permission to change nominal/burst campaign configuration or declare a funding/deadline/privacy GO. Wider policy-query paths fail closed and need their own offered envelope. Background-after-offer pressure remains a held-out qualification requirement; earlier original-rate controls demonstrate that a real backend can still refuse such a race. No active channel is paused by this candidate.


## Validated follow-up to 478f5fa

Independent source review found two further gaps after the original 42 passing controls. The follow-up checks the plan immediately after embedding and local publication persistence, binds the already authenticated saved roster directly, and never enters ordinary bootstrap from this planned path. Preparation and every subsequent plan guard now also require ClientHeldRuntime mode and all diagnostic opt-ins; legacy/off mode cannot escape into the unplanned legacy publication API. These are diagnostic-only fuses; ordinary publication keeps its existing bootstrap and recovery paths.

The follow-up passed **11/11** focused controls in 31.27s and **root `npm run build`** on 2026-12-06. Six actual desktop/private-WSS arms include the prior four plus:

- Hold embedding, invalidate authenticated bootstrap state, then release: ordinary HTTP fails before local publication dispatch, zero additional TCP contacts, zero begun plan steps. No discovery is launched to repair the invalidated plan.
- Install a genuine five-member policy-observer configuration through the normal wallet API, then publish: the unplanned policy query is refused by the actual private DATA guard before WebSocket DATA send. All five steps remain unknown; no policy/application DATA or admission spend/write occurs. The real metadata contacts remain charged: entry deltas 4+6 and destination deltas 1 each, all below their exact frozen reservations.

Each real arm also switches ClientHeldRuntime off through fixture-local control, verifies preparation refuses the unsupported mode, then restores it before normal publication. The remaining five controls exercise exact phase/subject/deadline guards and heterogeneous scheduler reservation. The successful follow-up ordinary POST took 2150.17ms, completed all 15 steps, and used actual discovery units [17,18] at entries and [5,5,5,5,5] at destinations; every source was independently asserted below its frozen reservation. Follow-up JSON now retains source indices as well as roles, so the exact correspondence is reconstructible without endpoints.

Test orchestration moved to the evaluator TypeScript project to avoid importing evaluator source across node/app `rootDir` boundaries. `followup-source.json` pins the final tested sources; the original `source.json` and receipts remain historical rather than being rewritten. The previously disclosed final-build and actual-policy-query validation gaps are now closed. This does not close background-after-offer, privacy/timing or campaign qualification, and does not infer a result from the independently running native control.

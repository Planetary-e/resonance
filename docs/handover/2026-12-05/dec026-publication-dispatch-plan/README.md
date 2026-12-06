# Narrow publication dispatch plan: offline feasibility and risks

Authored while the parent measurement runs. No tests, builds, localhost traffic or VM activation. This is a concrete implementation design, **not an implemented or validated shaper**. Existing code remains unchanged.

## Feasible bounded boundary

A genuine fresh five-store publication executes five initial lookups, five exact signed writes and five readbacks. Freeze fifteen independent uniform entry draws locally, one per `(phase, exact configured destination)`, **before** its offered admission. Keep every choice unchanged when capacity requires waiting. A source vector can then replace the one-size45 reservation without averaging or conditioning routes:

- Entry e reserves `3 * number_of_frozen_draws_to_e` discovery units.
- Each of the five destinations reserves6 (`3 calls * 2 units`).
- Aggregate cold upper cost is45 entry plus30 destination units. Publication-only contact reuse may lower actual charges, but is not assumed to reduce the reservation.

This applies to the actual no-witness bounded fixture's ordinary cold path. Extra policy/proof exchanges, fallback, retry or other traffic are not covered by that fifteen-call vector. They must have separate original admission or fail closed before using the plan. Fresh configured admission and all actual relay limiters remain authoritative.

Only the numeric aggregate per-relay vector leaves the desktop. Phase/destination draw mapping, body binding and claim state stay local. There is no exported plan ID, cross-desktop request correlation, observer identity, shared private coordinator, special wire field or operator runtime. No descriptor is trusted merely because it appears in the budget roster; ordinary private discovery, independent routing, key/address/role checks and token admission still run.

## Bind through ordinary desktop HTTP

The bounded fixture can prepare a single process-local pending intent over its already authenticated local control channel after ordinary unlock/bootstrap has established all five exact destinations. Preparation contains the exact normal publication input, authenticated session/runtime epoch, destination/entry roster and fifteen frozen choices. It performs no publication creation, token reservation or transport work. It returns only the capacity vector.

The parent acquires that heterogeneous vector **before** starting the ordinary HTTP POST or its10s active window. The same normal `/api/items` request body and session token are used; no plan field is added to HTTP or private relay frames. After admission, a local one-shot arm allows that exact pending input to be claimed. The claim is synchronously consumed before any asynchronous embedding/publication work. Concurrent duplicate/ambiguous claims are refused by this diagnostic boundary, not silently granted new tickets. If the measured POST is not the one that claims the plan, the operation must fail/inconclusive; another request's work cannot be credited.

Normal HTTP processing creates the publication and keys in their original order. The local plan is then monotonically bound to that actual newly created publication ID before the first planned network call. The capacity admission is bound to the immutable owner/input/roster before the active window; anonymous exact request capabilities remain normally generated/reserved **inside** that window after the signed requests exist. This does not pretend future PrivacyPass request bindings are known before normal key/request creation.

Initial selected-relay binding must see the exact authenticated roster/epoch captured by preparation. Partial bootstrap, a discovery flight, refresh-required state, lock, owner replacement, rebind, endpoint/identity change, or conflicting publication state invalidates the plan. Do not repair those changes by picking new choices or a different target inside the old reservation. Such a case is a visible bounded failure or a separately offered ordinary attempt.

## Explicit scope, not ambient inheritance

Pass the local plan explicitly from the one HTTP publication into `resumePublication(publicationId, plan)` / its existing publication contact scope. Do not use ambient AsyncLocalStorage as the authority: the waiting-publication timer is created during the HTTP work and may inherit that context. A background run must never inherit this cheaper reservation.

At each actual private-client lookup/submit method, require the exact publication, phase and destination ticket. Enforce global phase barriers and one occurrence per destination. Before the selected entry is used, consume its pre-drawn choice rather than calling random again. Cached contacts may be used only under the existing exact publication contact scope; a cached route does not permit a different draw or a broader reuse scope.

Also enforce the internal ordinary path: at most one entry contact, one indirect contact and one application DATA send for each ticket (fewer contacts on an existing authorized cache hit are allowed). A second DATA call, policy query/transfer, entry fallback or unrelated operation cannot quietly reuse the same ticket merely because it occurs in the same private operation. Unsupported protected-policy work must not be disabled to manufacture success. An eligible planned no-witness path may fail closed; an ordinary separately admitted path retains the original3s policy freshness and10s deadline rules.

A diagnostic capacity denial must terminate that immutable chosen path rather than enter the ordinary fallback loop and select another entry. Waits already inside HTTP/private work remain within the original active deadline, with before/after checks. No new10s clock begins for a later phase or recovery.

## Settlement and unknowns

Track tickets locally as unused, completed, or unknown. Unused means the closed one-shot scope proves that call never began and can never be inherited later. Completed requires its matched ordinary validated result; it is not inferred from byte size or aggregate counters. Unknown partial dispatch remains unresolved; never redirect its reservation, reuse the ticket or allocate unrelated background counters to it by residual.

A successful publication requires the original durable publication semantics and all five exact readbacks; source-vector admission alone proves no success. On success, fresh authoritative source snapshots taken after foreground completion retain the actual accepted charges while settling the conservative reservation. On unknown failure, retain the unresolved reservation or abort the bounded control unless independent exact disposition supplies a safe settlement. A local HTTP timeout is not proof that no remote frame will consume a gate later.

All extra/fallback/background work keeps its actual backend charges and independent lifecycle ownership. The capacity check can still lose a race to such work; the unchanged backend limiter may refuse. Do not silently drop background channels, add fixed quiet minutes, or treat a granted vector as an atomic backend reservation.

## Required implementation changes and controls

The parent scheduler needs a heterogeneous atomic vector grant, preserving existing accepted epoch accounting, held reservations, cancellation, FIFO and completion behavior. The child needs a bounded one-pending-intent/one-active-plan state machine and explicit ticket propagation through normal session/runtime/publication client methods. This is considerably narrower than a generic content dispatcher, but those hooks do not yet exist.

After host release, distinguishing controls should cover real normal HTTP with five independently stored/configured WSS destinations: exact fifteen frozen choices actually consumed; all fifteen original operations and receipts/readbacks; an adverse vector held through a real source reset without redraw; extra policy/fallback/background work not inheriting tickets; a partial/unknown response retaining capacity; duplicate body/second claim and different owner/session denied; lock/rebind/roster change during offered wait; original active10s and protected3s preserved; and settled actual counters including failed attempts. Unit tests alone cannot certify these boundaries.

## Benefits and limits

Four initial publications have expected45*4=180 entry units in total, before unlock/background. The old45-on-every-entry reservation serializes much more than that. Balanced frozen vectors could admit multiple publications in a window and shorten warmup. Unlucky concentrated draws still wait; there is no guarantee of600s completion. Primary publications can similarly fit a real vector when a scalar45 would not, but no favorable draw is forced or selected after seeing capacity.

The fifteen anonymous admission operations, eligibility, Genesis/publication identity, all five actual stores and readbacks are unchanged. This provides no owner64 funding improvement, new transport/session/cache authorization, operator runtime or privacy credit. Drawing routes before the offer and conditioning offer time on their vector changes the timing joint distribution even though the unconditional draws remain IID; review that observer delta separately. It is a bounded diagnostic candidate, not an unchanged-production or K6 result.

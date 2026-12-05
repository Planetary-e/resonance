# Per-enqueued-operation diagnostic context

The b61b758 bounded desktop trace contains a misleading method assignment:
owner content-poll scope8 includes both a1,219 B content request and a1,307 B
mailbox ACK-fetch, while the named owner ACK-fetch scope has zero semantic events.
The private scheduler executes multiple queued callbacks from a shared batch
and dispatch timer. Without an explicit capture, callbacks inherit that timer's
async context rather than their own caller. This affects attribution and traffic
classification; it is not evidence that content polling semantically sends ACK
fetches or that the unpopulated scope performed no network work.

Each admitted scheduler entry now captures `AsyncLocalStorage.snapshot()` at
enqueue. Its work, completion handling and cancellation/abort event dispatch run
in that context. Already-aborted and capacity-refused submissions still reject
before allocating an entry; invalid configuration, limits, timers, shuffle,
concurrency, queue expiry and operation deadlines are unchanged. The retained
context lives within the existing bounded queue/active entry lifetime. It is not
a new session or an operation retry. No performance/memory qualification follows.

A shuffled three-caller fake-timer control fails against the old scheduler and
passes with capture, including async continuation and cancellation invoked from
an unrelated context. Existing six scheduler tests also pass, covering queued
expiry, early abort, capacity, no-start cancellation, cleanup and fresh work.

An independent held-out control sends two actual private searches through the
same client and real entry/destination relays. The old scheduler gives the first
caller two signed request observations instead of one; with capture, each caller
has exactly one signed request and one decrypted signed reply observation. This
checks reply observers on the real transport, not only synthetic callback labels.
One focused real integration test and all seven scheduler tests passed; root
build passed. These controls are local WS correctness controls, not physical WSS
cost or privacy qualification.

The original trace remains unchanged. Its global raw inbound totals
(3,148,676 DATA B,3,240,710 socket API B) and54 entry/54 forwarded request frames
remain observations at their original boundary, with one missing socket lifecycle.
The54 signed request samples and47 decrypted response samples can be summarized
globally, but the prior per-method byte grouping is not accepted. Task invocation
ancestry remains separate from scheduler-dispatched semantic attribution. Run a
new bounded corrected trace before claiming per-method savings or fitting the
forecast's body/count distribution. No stopped campaign was run for this fix.

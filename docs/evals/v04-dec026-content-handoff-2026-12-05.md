# DEC-026 bounded content handoff experiment — December 5, 2026

## Frozen interface and invariants

Experimental and disabled by default; no session, deployment or forecast approval.
Parent blocker is the demonstrated recipient poll registration gap. The one-shot
handoff carries an independently signed M1 ACK plus a successor poll and its own
admission. The destination commits the ACK and clears retained M1, admits and
registers a valid successor, then releases the held M1 sender. Registration is
observed directly in real two-relay controls. A refusal/cancellation must still
complete independently committed M1; no readiness is inferred from dispatch.

Sender opt-in adds releaseBy from its measured remaining monotonic budget. It is
a non-extending ceiling, checked against a ten-second hard maximum plus one-second
clock tolerance. Handoff admission is bounded by 500 ms, the poll and delivery
expiries, and releaseBy minus one-second skew and a 100 ms transport margin. These
bounds cannot guarantee timely delivery under arbitrary wall skew or network
transit; the original client deadline is never reset. At most eight actual pending
verifier jobs are retained until settlement, including jobs that time out locally.

One attempt belongs to each existing bounded delivery record. Duplicate pending
ACKs/sends, exact retry, competing polls, expiry and late admission must not create
another readiness promise. No new offline payload buffer, threshold expansion or
default activation is allowed. Unsupported or uncertain handoff can confirm only
the safely idempotent old ACK within the same budget; scalar send downgrade needs
a signed explicit unsupported refusal. Per-channel cancellation and epoch/consent
checks prevent a late local commit or ACK after withdrawal. All started work is
bounded and joined. Resource, byte and qualification gates remain open.

## Review correction and eligible scope

Independent review found that network policy preparation could precede the new
ACK carrier and consume its whole budget before the server-side hold bound began.
The candidate therefore rejects handoff preparation with policy observers before
starting any query and rechecks at serialization for a context-change race. It
confirms only the exact old ACK, under the same operation deadline. No claim is
made for handoff with network-backed policy preparation; full integration remains
open. Default paths retain their existing behavior.

Eligible successor preparation has no asynchronous policy/network step. Numeric
local preparation duration is retained and a 100 ms cutoff refuses the new path.
This check is retrospective: it cannot preempt arbitrary synchronous provider
blocking or a stalled Node event loop. Eligibility therefore requires a trusted,
bounded local provider. Such stalls can exhaust the original budget and yield
bounded failure rather than a timely ACK; no deadline is reset to hide that.

Review also moved local request/capability preparation inside the safe old-ACK
fallback boundary and required returned successor channel/recipient binding at
both transport and runtime before durable effects. Delayed/never-answering policy
fixtures must observe zero preparation/query invocations. Signed wrong-ACK and
wrong-channel replies must never acknowledge M2.

## Real control result

The frozen reviewed candidate passed the root build and 103 tests across seven
affected files (98.66 s). Two additional configured blind-token/durable-wallet
controls passed (15.27 s). The [bounded sanitized result](../handover/2026-12-05/dec026-content-handoff/result.json)
retains 27 real controls, numeric events, observed bytes/charges, local preparation
measurements and source identities. Its size is below 1 MiB and qualification is
explicitly false. The phase-one fixture delta reproduces its exact prior hash;
all production hashes are identical across the two validation phases.

In the first WSS entry/destination delayed-admission control, P1 registered at
923.322 ms and M1 was durably received at 998.488 ms. P2 admission took
1060.117–1312.780 ms. Actual P2 registration occurred at 1312.896 ms, before M1
sender success at 1328.511 ms. One M2 send began at 1328.611 ms; M2 durable receipt
and its ordinary ACK preceded sender success at 1481.359 ms. No sender retry or
poll-lifetime increase was used. This is actual destination ordering, not dispatch
or a timed assumption of readiness.

The controls distinguish:

- Refused, never-answering and late grants: M1 completes independently, no P2 is
  registered, and M2 receives counterparty offline without a new payload buffer.
- Pending duplicate ACK and sender retry: the old ACK can be confirmed, while a
  duplicate sender gets pending rather than an early success before registration.
- Exact handoff retry: no second successor is registered or admission repeated.
- Consent withdrawal and stop: cancellation prevents late registration; M1's
  previously committed receipt still completes independently.
- Busy and expiry: an actually competing poll or expired signed P2 never creates
  a false ready promise.
- Capacity: P2 is consumed at the existing 256-record threshold, using injected
  acknowledged metadata to reach that branch; this is not 256 real admissions or
  a resource campaign.
- A never-answering verifier retains eight actual outstanding job slots. The
  ninth successor is busy while all nine independent M1 receipts complete.
- Lost replies and valid relay-signed wrong ACK/channel replies: only M1's exact
  old ACK is confirmed, with no false M2 acknowledgement or wrong-channel write.
- Malformed successor/admission inputs: a valid independent M1 ACK still commits.
- Valid policy contexts with delayed/never observation handlers and context races:
  zero observation preparations and zero policy queries occur. Handoff is unsupported.
- Slow/failed local preparation: M1 uses the old maintenance ACK under the same
  deadline; no successor readiness is retried.
- Configured blind admission: P1 and P2 spend exactly two fetch capabilities,
  M1/M2 spend two deposit capabilities, and an acknowledged exact M2 replay adds
  no delivery or verifier spend. That explicit known-ACK replay is a separate
  operation, not a reset of an ambiguous original deadline.

## State and deadline walk-through

A valid independent ACK marks the existing delivery acknowledged and clears its
retained operation. One attempt is reserved on that delivery before any await.
An in-progress exact retry cannot register another P2. The ordinary ACK duplicate
path does not release the held sender, and an M1 send duplicate is refused pending.
After admission, current expiry, socket, delivery identity and competing-poll state
are rechecked. Actual registration and sender release share one synchronous turn.

Refusal, cancellation or the short hold deadline makes the attempt terminal before
M1 release. A late verifier can spend its reserved capability, but cannot create a
poll or revive the attempt. Its slot remains occupied until actual settlement;
local timeout does not free capacity for unbounded hung work. A consumed P2 may
reclaim acknowledged M1 metadata at capacity. Missing old evidence after expiry or
reclamation yields bounded uncertainty, never a resurrected readiness promise.

The sender advertises a ceiling derived once from its actual remaining monotonic
budget. The relay treats the wall timestamp only as a checked, non-extending
ceiling with clock and transport margins. Arbitrary wall skew, transport delay,
event-loop stalls or lost sockets can still cause the original client deadline to
fire; no claim of guaranteed timely network delivery is made. Unknown older peers
may fail boundedly; use the existing send from the outset when not opting in.
A scalar downgrade is allowed only after a signed explicit unsupported refusal.
The uncertain handoff fallback sends only the safely deduplicated old ACK within
the same operation and cancellation signal.

The runtime creates at most one successor per selected channel using only spare
units of the existing per-run poll limit. It joins every started handoff, checks
current epoch/consent before writes, and never chains another handoff after P2.
The feature remains disabled by default on relay, sender and runtime. No desktop
integration, workload forecast, persistent session, installer or release is
qualified by these controls.

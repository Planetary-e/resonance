# DEC-026 offline capacity diagnosis — December 5, 2026

Parent blocker: DEC-026 / K1/K7 composed capacity and unreconciled transport.
This bounded analysis tests whether publication lookup removal alone explains the
observed discovery exhaustion, using current source and the retained runtime trace.
It preserves current verification, privacy, admission, rates and deadlines. It
runs no desktop workload or private-session runtime and makes no accepted physical
forecast. Acceptance is reproducible arithmetic with explicit counterfactual and
evidence limits. Resource checkpoint: offline standard-library analysis only;
account quota and per-agent usage are unavailable.

Source base: `0c413dbccc1ab79f1a450aff8fcbf8cb868e9510`.

## Result

Correcting operation success alone cannot rescue the historical network result.
At the retained 36,055,286 bytes, even six good operations yield 5.731 MiB/good,
versus 8.596 at the observed four good. Reaching the unchanged 1 MiB/good ceiling
with six good requires at least an 82.55% byte reduction. This is a discriminating
counterexample to a denominator-only fix, not a forecast of the current candidate:
changing success can also change traffic. The historical source is
[v04-dec025-integrated-resource-qualification-2026-12-04.md](v04-dec025-integrated-resource-qualification-2026-12-04.md).
That run reconciled socket traffic; the later joined packet evidence still has
unresolved physical edges. Neither result qualifies a new session design.

## Source-derived demand

`packages/node/src/private-relay-client.ts` has one `runOperation` scope per
lookup, submission, fetch or poll. `discoverRoute` performs fresh entry contact
and indirect destination discovery. `sendTo` creates a fresh private request
socket. The route cache belongs only to that operation and is disposed afterward.
`packages/relay/src/server.ts` charges discovery for the entry contact, indirect
discovery request, entry private layer, destination contact, and destination
private forward. These are separate relay/IP buckets, not one global allowance.

| Successful fresh operation | Entry discovery charges | Destination discovery charges | Relay-facing sockets across both hops |
| --- | ---: | ---: | ---: |
| Without policy observation | 3 | 2 | 5 |
| With one policy observation | 4 | 4 | 7 |

The second row follows `admittedRequest`: policy query and actual request reuse
the route descriptor only, each still opens a private request and forward. The
query additionally charges destination discovery. It excludes any extra proof
retrieval. Offline ACK maintenance bypasses `admittedRequest` and uses row one.
This counts logical connections, not proxy legs, TCP packets, bytes or monetary
cost. Successful paths are lower bounds for the present implementation, not a
protocol-wide information-theoretic minimum.

`packages/relay/src/rate-limiter.ts` allows 60 discovery units per caller key;
all action counters share the caller's window start, and reset requires strictly
more than 60 seconds. A single shared entry bucket can therefore admit at most
20 ordinary routes or 15 policy-observed routes per window with no other work.
Three distinct entry relays distribute those budgets; they do not increase a
single destination's shared-IP allowance. Moving desktops to separate IPs can
relieve entry contention, but all forwarding from an entry still shares its IP
at the destination. This is why aggregate counts alone cannot diagnose the exact
limiting bucket.

Current `processPublication` / `submitAndVerifyPublication` in
`packages/node/src/client-held-runtime.ts` perform lookup → write → verification
for a successful due renewal: 3 routes per replica, 15 for five replicas. The
aggregate entry demand is 45 units without policy observation, or 60 with it;
each destination receives 6 or 12 respectively. Other maintenance is additional.
Predecessor lookup guards concurrent withdrawal/conflict and post-write lookup
establishes readiness; deleting either is not an authorized capacity fix.

## Trace experiment and limits

The sanitized [operation trace](dec026-capacity-trace-2026-12-05.json) retains all
37 `RUNTIME_TRACE` rows from `/tmp/dec026-renew-desktop.log`, its SHA-256, durations,
process identifiers and result strings. It contains no payloads or wallet keys.
Run `python3 scripts/dec026-capacity-model.py` to reproduce the arithmetic and
embedded counterexample assertions. The offline check passed on December 5.

There are 22 successful traced calls within less than 15 seconds: seven
publication lookups, three submits, three target lookups, three ACK fetches, two
deposits, two inbox fetches and two ACKs. Their minimum aggregate demand is 66
entry / 44 destination units without policy observation, or 86 / 84 if every
admitted call performs an observation. Neither scenario includes failed calls,
untraced work or policy proofs. The source fixture selects the no-observation path (see below); the trace itself
lacks policy-query events, selected entry, transport-IP bucket and window start. Even the short time span
can straddle a fixed window; these numbers do not prove which bucket exhausted.

As a deliberately unsafe upper estimate of lookup-removal savings, deleting all
seven successful publication lookups leaves 45 / 30 units without observation,
or 58 / 56 with it. These fall below 60 in aggregate. Thus the trace alone does
**not** prove saturation would persist after removing all lookups, nor that such
removal would fix it. That counterfactual breaks correctness and is not proposed.
It distinguishes removable duplicate work from required evidence instead of
labeling all lookup demand waste.

The exact late sequence is retained: owner-limited submit, successful lookup,
retry lookup, successful submit, failed verification, then a discovery refusal
with 44,912 ms remaining. The failed verification is not proven to be a rate
refusal. At the trace boundary the retry submit did reach its relay; longer
backoff cannot turn an unavailable verification into readiness before the
remaining 45-second observation. Earlier content polls used 10,003 ms and failed;
this trace cannot establish why those polls timed out.

## Fixture policy-observation check

The actual lifecycle fixture does **not** install policy observers. This conclusion
comes from the setup-to-provider source chain, not inferred traffic counts:

- `client-held-lifecycle.integration.test.ts:150` creates a fresh directory for
  each scenario. `Desktop.initialize` at line 104 posts `{ policy, authority }`
  with no `observers`; its policy is version 1 without protected witnesses.
- `packages/app/src/server/api.ts:229` passes `body.observers` unchanged to
  `installAdmissionPolicy`; `session.ts:1572` forwards it to the managed wallet.
- `managed-admission-wallet.ts:106` initializes `{ version: 1, profile: null }`;
  `stateV2` maps this to empty profiles without freshness. `installPolicy` at
  line 565 enters neither the existing-proof nor observer-install branch.
  With no previous freshness and no observers, line 628 writes version 3
  containing profiles and policy, without freshness. Import and restart do not
  install observer pins.
- The provider at line 487 returns `freshness?.context`, hence `undefined`.
  `private-relay-client.ts:198` consequently skips its policy-query branch.
  The retained failed snapshot also has a wallet policy but no freshness status,
  consistent with this source path (not an independent transport observation).

Therefore **3 entry / 2 destination charges** is the applicable fresh-route
source model for this fixture's successful operations: **66 / 44 aggregate**.
The **4 / 4**, **86 / 84**, and lookup-removal **58 / 56** values are explicitly
counterfactual observer-enabled configurations, not measured demands in this
run. They remain useful for assessing a configuration that actually pins observers;
the fixture does not test that extra work. No source or trace proves the exact
limiting relay/IP window, and the original source-model lower bounds still exclude
failed routes, peer exchange and other untraced work.

## Avoidable demand versus required work

Already corrected: renewal no longer duplicates a complete reconciliation round;
ready publications skip scheduled reconciliation until due; retained offline
receipts prevent resubmission to successful destinations; known discovery
cooldowns suppress immediate network retries. Repeating these optimizations or
only increasing waits does not remove fresh route discovery.

Potential structural savings: amortize independently verified route discovery
across operations, reduce connection setup, or replace polling with a reviewed
notification/session design. Each needs a separate privacy, expiry, cancellation,
crash and replay contract. No such cache or session is implemented here. Existing
per-operation descriptor reuse already removes duplicate discovery for its nested
policy query, so counting that benefit again would overstate future savings.

Required present-contract work includes durable receipt/ACK, authorization and
policy freshness, reconciliation before renewal, verification after write,
independent entry/destination identity checks, and accounting for maintenance and
failed operations. Their exact physical byte minimum is unknown. A route-count
reduction does not establish an 82.55% byte reduction, and a historical byte total
does not allocate costs to fresh handshakes versus payload or retries.

Next decision evidence must establish per-bucket demand and fixed-window starts,
policy/proof work, exact occurrence-to-edge attribution and independent physical
closure before evaluating a structural transport alternative. The current trace
supports a real capacity constraint and a large historical byte deficit; it does
not justify a runtime change, rate/threshold change, workload rerun or GO.

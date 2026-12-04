# DEC-026 private-session preflight no-go — 2026-12-04

## Outcome

**NO-GO before session implementation.** The approved plan required complete semantic/physical occurrence evidence and honest transport-residual inputs. Instrumentation review still demonstrates missing occurrence independence and unsupported residual coverage. No forecast can be accepted and no both-hop prototype is authorized by this evidence.

No private-session protocol/runtime code was added. No DEC-026 development smoke or DEC-025 long campaign was run. Entry-only reuse was already rejected by the measured byte floor.

## Work completed

The experimental branch contains optional diagnostic observers and evaluator support for:

- direct protocol/phase labels and inner private plaintext-cost measurements where plaintext is already available;
- non-overlapping semantic cost fields and per-operation/exchange/phase/destination/outcome/traffic-class totals;
- canonical socket tuples, lifecycle timestamps, real WSS upgrade-time capture, and physical-byte reconciliation;
- observer exception isolation, bounded retention, overhead records, and run-scoped keyed digests without emitted keys/plaintext;
- real Node HTTP semantics, per-request response correlation, final-close barriers, and authoritative local HTTP byte equality;
- validated response outcomes, exact-replay context, fail-closed summary behavior, and separate preflight artifact names.

No production default or transport behavior was intentionally changed. Root TypeScript build and the final affected private/relay/evaluator suites passed **79/79 tests** before the final review; the reviewer's focused run passed 20/20 while still rejecting the evidence model.

## Independent reviews and unresolved defects

### First review: REVISE

Found pre-upgrade socket dereferences, opposite tuple orientation, overlapping semantic costs, incorrect labels, unsupported residual accounting, observer side effects, incorrect HTTP chunk parsing, stable secret-bearing HTTP hashes, and missing forecast totals. These were corrected.

### Second review: REVISE

Found missing inner private admission/policy costs, incorrect terminal outcomes/retry classes, surviving missing/duplicate-frame counterexamples, and shared keep-alive response correlation. Corrections followed.

### Final review: REVISE — no acceptance

Confirmed inner-cost and HTTP correlation corrections, but retained four blocking findings:

1. `transport.frames` is incremented by the same diagnostic emitters it is meant to verify. Both explicit counterexamples still pass: a matched trailing omission produces `valid=true, physical=300, semantic=100, residual=200`; paired duplicate observations produce `valid=true, physical=200, semantic=200, residual=0`. Relay/client close-frame semantics also differ.
2. Fallback attempts receive aggregate final outcomes rather than their own accepted/rejected/cancelled/unknown results. An early unknown attempt followed by success is mislabeled accepted.
3. Runtime traffic classification remains run-global: one retry can mark unrelated fresh/background work as retry.
4. The residual is subtraction, not independent transport decomposition. TCP socket counters do not observe retransmitted packets, IP/TCP headers, or ACK-only packets. Including packet retransmission in that description is unsupported.

These are evidence defects, not a passing forecast. The known counterexamples and review status must survive any later transfer of this branch.

## Stop condition and remaining decision

The approved plan says to stop when required inputs are missing. A future attempt requires all of the following before another smoke or session implementation:

- occurrence evidence obtained independently below the diagnostic emitters, with the two counterexamples and graceful/repeated-close cases failing correctly;
- per-attempt outcome and traffic-class labels;
- an honest transport measurement boundary, with independent packet/transport evidence if retransmission is included;
- a fresh independent instrumentation review followed by the frozen semantic-floor, both-hop overhead, discovery-window, deadline, and memory forecast.

Do not relax the plan's evidence requirements or proceed directly to private sessions. Existing DEC-025 K1/K7 failure, K6 privacy failures, physical power, packet impairment, FEAT-001 recovery, K4 fairness, independent deployment, K8, production routing, and release remain open. The last green application integration remains `feature/client-held-discovery` at `7d4d0e9`.

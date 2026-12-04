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

## Receiving-session evidence correction — contract, 2026-12-04

Owner instruction: read the portable handover first and follow its resume instructions.
Entry identity is `b6fd96c7f6d004eb2b4c2072810da44372b98641`; the extra commit
since `3588a75` is handover documentation only. Tracked tree is clean at entry;
inherited untracked delivery artifacts are preserved. No measurement/test processes
were found at entry. Node 24.19.0; macOS ARM64. Account-wide entry observations:
five-hour usage 12%, weekly usage 2%; these are shared, coarse counters.

- **Parent blocker:** DEC-026 evidence preflight for B-RESOURCE-ENVELOPE/K1/K7;
  this preparatory evidence correction does not qualify the application.
- **Observable result:** missing paired trailing observations and paired duplicate
  observations fail closed against independently collected data-message occurrences;
  fallback attempts keep independent outcomes and per-attempt traffic classes;
  socket subtraction is explicitly an unallocated stream-byte remainder.
- **Invariant:** diagnostic emitters cannot supply their own occurrence oracle.
  Optional instrumentation must not change protocol behavior, expose plaintext/keys,
  or relax deadlines, quotas, admission, privacy or owner controls.
- **Evidence:** distinguishing counterexample regressions, graceful/repeated-close
  controls, fallback and mixed fresh/retry controls, focused instrumentation tests,
  one affected-path composition/build after corrections, and fresh independent review.
- **Exclusions:** no session implementation, DEC-026 smoke/forecast, DEC-025 campaign,
  packet provisioning, stopped recovery work, deployment, merge or release. No K gate
  changes. Independent packet measurements remain unavailable and are not inferred.
- **Resource checkpoint:** keep the existing DEC-026 alternative and cumulative
  history; one coherent evidence repair, no new campaign or budget reset. Stop if
  independent occurrences or a required measurement boundary cannot be established.
  Executor is this Codex parent (runtime model/effort not exposed); independent
  reviewer is GPT-6 Astra/high as requested by AGENTS.md. Record rework and exit usage.

Status at contract entry: **REVISE / NO-GO remains in force**.

### Independent implementation review 1 — REVISE

Candidate1: base `b6fd96c`, 18 changed source/test hashes in
`docs/handover/2026-12-04/dec026-evidence-correction-review-candidate.json`,
manifest SHA-256 `5c6f5e613c43594b128445aba7befd27722645aa124f7f4a38c1aa8cad9dea4f`.
The reviewer verified all hashes. A final focused selection passed 36 tests with
39 skipped, and actual-source TypeScript noEmit exited 0; this is not a full
composed result. No pre-change RED baseline was reconstructed after edits began.

Fresh independent review (configured GPT-6 Astra/high) returned **REVISE**:

1. Actual client emitters put 56 signed-request bytes on both raw and inner
   records. The 14-byte signed response shared the same inner phase key, causing
   `inner_measurement_mismatch`; endpoint phases also prevented deduplication.
2. Generic client-held/mailbox parsing finalized acceptance before the embedded
   ACK binding or mailbox envelope decryption checks. Idempotence preserved the
   incorrect acceptance. Acceptance must follow all attempt-specific validation.
3. Independent wire parsing/HMAC work was omitted by the observer-overhead timer.
   Include diagnostic-only work or label the metric's narrower boundary honestly.

The review otherwise found the independent occurrence design, control separation,
explicit TLS boundary and stable observer metadata correlation sound in scope.
One bounded correction pass addresses these findings with distinguishing tests.
Entry/final-close, tuple orientation, emitter isolation and all no-go limits remain.

The new real WSS/proxy control also preserved an earlier RED result: proxy
ciphertext stream bytes were 6,989 B while each TLS socket plaintext counter was
2,234 B. Lifecycle callbacks occurred after proxy closure. Explicit stream boundary
labels and established-observer metadata association corrected those assumptions;
raw DATA timestamps remain constrained to the physical connection window.
`/tmp/dec026-proxy.log` retains the failure; temporary paths are local provenance,
not guaranteed portable archives. Test-authoring failures and successful focused
runs are retained separately in `/tmp/dec026-*.log`.

Account-wide usage before implementation re-review was 55% five-hour / 9% weekly,
versus entry 12% / 2%. These coarse shared deltas are not per-agent cost. The
implementation executor is configured GPT-6.1 Sol/medium; this parent owns
integration/evidence. Prior cumulative blocker effort remains unknown, not zero.
No DEC-026 smoke, forecast, private sessions or stopped campaign was run.

### Follow-up review and final validation

The independent reviewer accepted the socket-stream instrumentation on the
18-file candidate recorded in `docs/handover/2026-12-04/dec026-evidence-correction-final-candidate.json` (SHA-256
`c3d3ae162781d73ece2b2147c2d853e3a5b40660ab00564c9919ad9965ca1171`).
After the initial REVISE, the reviewer accepted the fixes and verified the final
two-file change, which requires both transport hooks to install before any
occurrence evidence can be valid. The new controls cover paired omissions and
duplicates, ordered-payload substitution, close handshakes, fallback outcomes,
attempt-specific retry labels, a signed unrelated ACK, and an actual two-hop
WSS exchange through both proxies with exact signed application cost totals.
The first two-hop test failure exposed a relay text-decoding discrepancy and
is preserved locally in `/tmp/dec026-two-hop.log`.

Final check on this source, macOS ARM64, Node 24.19.0, Vitest 4.1.11:
**85/85 tests across 8 files passed in 90.07s**. Root TypeScript build and `git diff --check` passed.

```sh
npm run build
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
  ./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/core/src/__tests__/client-held-wire-diagnostics.test.ts \
  packages/eval/src/__tests__/client-held-integrated-resources.test.ts \
  packages/node/src/__tests__/client-held-diagnostic-socket.test.ts \
  packages/node/src/__tests__/client-held-runtime.test.ts \
  packages/node/src/__tests__/private-policy-proof.integration.test.ts \
  packages/node/src/__tests__/private-relay-client.integration.test.ts \
  packages/relay/src/__tests__/client-held-diagnostic-wss.test.ts \
  packages/relay/src/__tests__/private-forward.integration.test.ts
```

All 852 inherited artifacts were checked for original paths, sizes and
timestamps. The 475 readable artifacts also matched their original hashes.
Usage readings are shared account observations. The first window rose from
12% to 90% over five hours and from 2% to 14% weekly. On resumption the tool
reported 5% and 1% in its current windows. These readings cannot establish
a continuous delta or per-agent cost.

**DEC-026 stays NO-GO.** The accepted evidence covers socket streams. The byte
remainder does not measure TCP/IP headers, ACK-only packets or retransmissions.
Independent packet evidence for the transport forecast remains unavailable.
The preflight smoke, forecast, private-session implementation and DEC-025
campaign remain outside this correction. All production and KPI gates are open.

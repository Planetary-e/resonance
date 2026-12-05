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

### Packet capture feasibility — 2026-12-05

Checked at `4f7c48253195f276bd1230cae1c9424de7e61afd` on macOS ARM64.
A synthetic IPv4 TCP exchange on `127.0.0.1:49187` completed and verified
32,768 bytes sent to the server and 4,096 bytes sent back. This is a
socket-level fixture check.

The system `tcpdump` could not open `/dev/bpf0` under the current account.
A non-interactive admin attempt returned `sudo: a password is required`.
Zero packets were collected. No permission, device, or impairment setting
was changed.

For an interactive fixture capture, start the first command in a terminal.
After the collector reports that it is listening, run the second command
in another terminal. Stop the collector with Ctrl-C after the connection
ends. The temporary fixture is `/private/tmp/dec026-loopback-fixture.py`.
The capture prints packet metadata for the fixture port and excludes
payload dumps.

```sh
sudo /usr/sbin/tcpdump -p -i lo0 -nn -S -vv -l 'ip and tcp and src host 127.0.0.1 and dst host 127.0.0.1 and port 49187' > /private/tmp/dec026-loopback-packet-metadata.txt
python3 /private/tmp/dec026-loopback-fixture.py
```

This first capture can check header and ACK accounting and sequence ranges
against known socket totals. A clean loopback trace alone cannot validate
retransmission accounting if no retransmission occurs. Independent packet
evidence remains unavailable. The DEC-026 forecast stays NO-GO.

### Isolated Linux packet fixture — 2026-12-05

A Docker Desktop Linux ARM64 container supplied the independent capture
without macOS packet access. The container used no external network,
published ports or host interfaces. The only added capability was
`NET_RAW` in the container. Run files and aggregate output are under
`docs/handover/2026-12-04/dec026-linux-packet-fixture/`.

The first attempt returned zero delivered records before collector shutdown
and was invalid. Immediate delivery and a short drain before shutdown then
yielded **12 captured packets and zero kernel drops**. The kernel filter
counter was 24, consistent with seeing both directions of the Linux
loopback interface while libpcap delivered one copy. The packet sequence
ranges independently covered the full 32,768-byte request and 4,096-byte
response. The totals reconcile as 37,504 IPv4 bytes = 36,864 TCP payload
bytes + 240 IPv4 header bytes + 400 TCP header bytes. Five ACK-only packets
accounted for 260 of those header bytes. No repeated sequence payload was
observed. These are aggregate counters for this one synthetic connection.

The fixture proves capture access in the isolated Linux environment and
checks the header and ACK counting path. macOS capture and an observed
retransmission remain missing. The product forecast remains NO-GO.

### Controlled Linux retransmission — 2026-12-05

The owner authorized a controlled trace. The same isolated Linux ARM64
environment used one container-local input rule to drop the first matching
client data packet. The rule independently counted one dropped IPv4 packet
of 1,052 bytes. The capture observed two identical client TCP sequence ranges
`[0, 1000)` and the server received exactly 1,000 bytes. It measured
1,000 repeated payload bytes and 1,000 unique client payload bytes. The return
direction delivered 4,096 unique bytes with zero repeats. Across both
directions, 12 captured packets and zero kernel drops account for:

- 6,748 IPv4 bytes, consisting of 5,096 unique TCP payload bytes, 1,000
  repeated TCP payload bytes, 240 IPv4 header bytes and 412 TCP header bytes.
- Five ACK-only packets taking 272 IPv4 bytes, already included in the
  header totals.

The first run produced the same packet and drop counts, but failed a regex
assertion in the drop-counter checker. The corrected run passed all
assertions. The fixture, first result, and corrected result are preserved
under `docs/handover/2026-12-04/dec026-linux-retransmission/`.
The corrected result SHA-256 is
`41f40cb1fe6d94d252fb1d107cef7536c97f4d34d99054daf2b3017a352edf55`.

The packet loss was scoped to the disposable container. This validates
detecting and counting one controlled retransmission on Linux loopback.
Production-path packet costs, macOS capture and representative loss data
remain unmeasured. DEC-026 forecast remains NO-GO.

Independent review **ACCEPTED the bounded synthetic-flow claim**. The capture
snap length supports comparison of TCP sequence ranges, with no assertion
of byte-for-byte payload identity. The rule alternates matching drops and
accepts. Its final counter confirms exactly one drop in this run.

Reproduction from the repository root, using the base fixture image
`dec026-local-capture:fixture` built from the preceding fixture's Dockerfile:

```sh
fixture_dir="$PWD/docs/handover/2026-12-04/dec026-linux-retransmission"
docker build --pull=false -t dec026-local-capture:retransmission "$fixture_dir"
docker run --rm --network none --cap-drop ALL --cap-add NET_RAW --cap-add NET_ADMIN \
  --read-only --tmpfs /tmp:rw,noexec,size=16m \
  --mount "type=bind,src=$fixture_dir,dst=/fixture,readonly" \
  dec026-local-capture:retransmission python3 /fixture/capture.py
```

### Two-hop WSS packet measurement contract

The owner asked to continue through the DEC-026 gates. The next bounded
measurement uses the existing real two-hop WSS test on committed source
`4f7c48253195f276bd1230cae1c9424de7e61afd`, with a test-only export of
closed proxy socket tuples and stream counters. The independent capture
runs inside an isolated Linux ARM64 container with no external network
or host network interfaces. Loopback MTU is 1,500 bytes. Segmentation
and receive coalescing offloads must be disabled and verified.

Predetermined controls are one clean run and one run dropping exactly one
eligible IPv4 data packet. Require a passing application test, zero capture
drops, complete connection closure, full forward and reverse tuple
coverage, exact unique TCP payload agreement with each proxy's socket
ledger, and the expected repeat behavior in both controls. Account for
proxy front and back edges separately. Stop if a discrepancy remains.
This is an instrumentation control for DEC-026/K7. It does not represent
the configured desktop workload, reference impairment, or a full forecast.
The product workload runs only after its required evidence can be supplied.

The Linux build and existing one-shot WSS application test passed. The first
capture that completed recovered 290 packets with zero kernel drops and
failed the preregistered stream comparison. A diagnostic rerun reported the
same result on all five connections. All five front connections matched
the front socket counters exactly in both directions. The back connections
matched the front client-to-relay counters but each carried 24 additional
relay-to-proxy payload bytes. Zero repeated payload bytes were observed.

| Capture leg | IPv4/IPv6 bytes | Unique TCP payload | IP/TCP headers | ACK-only packets |
|---|---:|---:|---:|---:|
| Front | 90,889 | 82,121 | 8,768 | 44 |
| Back | 91,097 | 82,241 | 8,856 | 39 |

Both captures covered the fixture's tuples. The 120-byte difference is
between two separate connections. Its timing and disposition are not yet
independently verified. The baseline, image recipe and analyzer are retained
in `docs/handover/2026-12-04/dec026-wss-packet-control/`. The one-drop WSS
control was held because the clean baseline comparison failed.

Independent review returned **REVISE** for the baseline gate. The original
front counter cannot stand in for the separate backend connection. The
first baseline remains failed. In the follow-up, capture each leg's own
final directional counters and TCP timestamps, sequence/ACK ranges and
close flags. Require exact directional equality at each leg, zero kernel
drops, complete tuple coverage and zero baseline retransmissions. Preserve
any unmatched bytes as a failure. No presumed shutdown-byte allowance.
Use the same existing application close behavior.

The same-boundary closure control passed the application test, covered
all five proxy pairs and captured 290 packets with zero kernel drops.
Every front counter and every back write counter matched its own packet
direction exactly. Each back read counter again ended 24 bytes before the
end of the captured relay-to-proxy payload. The extra range appeared as a
final data segment on each connection. In three traces the proxy half
closed and then sent a reset. In two traces the proxy's TCP stack
acknowledged the range, but the Node read counter did not include it.
No claim is made about the encrypted contents. Both controls and the
relative sequence, ACK, and close-time evidence are preserved separately.

The second strict closure comparison is **failed**. The calibrated
one-drop WSS control and the DEC-026 desktop preflight remain gated.

Independent review confirmed the 120-byte difference is captured
shutdown-associated TCP payload that the proxy did not consume or forward.
Each final 24-byte sequence range begins exactly at the final Node read
count. Review did not classify its encrypted contents. Both failed gates
remain recorded.

**Proposed next measurement contract, pending owner approval.** Use passive
packet capture on the actual endpoint connections as the primary source for
network cost in the separately named DEC-026 desktop smoke. Count IP/TCP
headers, ACK-only packets, retransmitted payload and payload discarded
during shutdown. Charge each workload link once per direction. If a
measurement proxy is required, report its artificial split legs separately
and exclude duplicates from the workload sum only through the predeclared
topology mapping. Independently reconcile captured sequence ranges,
acknowledgments, application reads and proxy forwarding. Require full
tuple coverage, zero capture drops and an evidence-backed classification
for every difference. Do not waive unexplained bytes or subtract a fixed
shutdown allowance.

Before the desktop smoke, validate that contract with the clean and
one-drop WSS controls. Keep the existing workload, deadlines, resource
ceilings and privacy constraints. On a passing smoke, derive the specified
semantic floor, both-hop overhead, discovery-window, deadline and memory
forecast. Stop for missing evidence or a failed projection. A passing
forecast still requires independent protocol/privacy review before any
opt-in private-session implementation.

The owner approved the revised measurement contract. The two WSS controls
were frozen with analyzer SHA-256
`a04b9e90b3bdb53a42355046a353479b5131eb28bb013b00294816c25a4c9fe1`.
The classifier requires a captured final sequence range exactly covering an
unread backend suffix and corresponding FIN/ACK or FIN/RST evidence. Every
captured packet is retained in the per-leg IP totals. Front directions
still match the front socket counters exactly, and opposite proxy read
and write counters must match by direction. There is no fixed byte waiver.

Independent review **ACCEPTED** the two narrowly scoped WSS controls under
the new gate. The clean run captured 290 packets and no repeated data. The
one-drop run captured 291 packets, one rule drop and 1,448 repeated front
payload bytes. Both retained the five packet-evidenced shutdown suffixes in
the observed totals, with no kernel capture drops or unexplained
differences. Earlier failed controls retain their original status.

### Single DEC-026 desktop smoke contract

Run once on base `4f7c48253195f276bd1230cae1c9424de7e61afd`, with observer-only
exports for final backend counters and closed proxy/local HTTP tuples.
Runner SHA-256 `f8dcc50bbb61cf2c6a13701bc2e052d06e575b2decdc2a475f53da124059d293`.
Use the locked build in Linux ARM64 Docker, Node 24.19.0, fixture CA, isolated
IPv4/IPv6 loopback, MTU 1,500 and verified offloads disabled. This nominal
diagnostic has no applied loss. Trace all TCP within the isolated namespace.
The workload uses literal loopback addresses, real WSS and local HTTP.
Admission issuance runs in-process, so it has no separate issuer packet
edge. The container has no external network. This capture does not count
non-TCP traffic or link-layer bytes.

Use the existing session-preflight nominal mode, 12 seed publications and
six submitted operations, run 1. Preserve all evaluator limits and checks.
The analysis charges the independent proxy front packet bytes plus local
HTTP once and reports artificial proxy backend packet bytes separately.
Require closed tuples, complete directional coverage, zero capture drops
and no unexplained differences. One run only, with a 600-second
observational stop and bounded cleanup. Stop if the evaluator, measurement,
or forecast gate fails. This is diagnostic evidence, not the long campaign
or a reference-platform qualification.

### Desktop smoke result — NO-GO

The single authorized desktop smoke reached the predeclared 600-second
observation stop. The harness terminated the process group. The failure
artifact contains a relay SIGTERM from that cleanup and supplies no
evidence of an independently crashing relay. The process returned through
the timeout path (124) and the disposable container exited.

The evaluator produced the seed and an incomplete-run failure record.
It did not produce completed operation counts, final proxy/local HTTP
flow exports, or semantic and resource gate results. The capture reported
123,578 packets and zero kernel drops. Without the closed-flow export,
those packets cannot establish reconciled workload coverage or a cost
per good operation. The wrapper's retained failure summary omitted the
evaluator's internal stage field, so the exact last unfinished stage is
unknown. The result and candidate source hashes are in
`docs/handover/2026-12-04/dec026-desktop-packet-smoke/timeout-result.json`.
Raw local runner log SHA-256:
`1504f7e7939b38c64330be67a02000a2b66e72874914e1b9c9b3b62526d26f8f`.

The controlled WSS packet accounting remains accepted in scope. The one
desktop run failed to supply mandatory forecast inputs. No second smoke
or forecast follows from this authorization. Before considering a new
bounded run, preserve progress at workload, scheduler and cleanup
boundaries and verify that interruption retains phase and partial
coverage evidence. This does not justify extending the time budget,
tuning a stopped design, or equating capture volume with progress.

### Interruption evidence correction contract

After the owner requested publishing the evidence and continuing, work
began from `94fd716` on the experimental branch. This bounded correction
addresses the missing prerequisite for diagnosing the DEC-026 desktop
timeout under B-RESOURCE-ENVELOPE/K7. It must preserve the stage, outstanding
operations, cached scheduler progress and partial stream closure counts if
the evaluator receives an interruption. Preserve the snapshot before
signaling abortion or starting cleanup, since a child exit can otherwise
mask the initiating event. Report stream observations and incompleteness
explicitly and keep private material out of interruption records.

Acceptance requires a distinguishing interruption control: a real process
signal while work is pending and stream connections have both open and
closed states, with a record available before abort effects. Run affected
tests, build and independent review. Preserve existing timeout, workload,
quota, protocol and privacy requirements. No repeat desktop smoke or
forecast is authorized by this correction.

The next-run supervisor sends SIGTERM to the evaluator first, allows up
to ten seconds for checkpoint and teardown, then stops the remaining
group with bounded escalation. It explicitly reports unverified group
cleanup. The timeout remains a failed result even when cleanup succeeds.
The preparer verifies the historical runner hash, refuses to overwrite a
historical or existing candidate, and emits hashes for the generated
runner and supervisor. It also retains the evaluator failure stage and
the separate interruption artifact in the summary.

Independent review accepted the supervisor after cleanup verification and
overwrite refusal were added. Three real subprocess controls passed:
checkpoint-before-relay termination, forced stop of a resistant evaluator,
and cleanup of a resistant relay after its evaluator exits. Both overwrite
controls and syntax validation passed. The historical smoke runner and
timeout result retain their original identities.

### Evaluator interruption checkpoint validation

Independent review accepted the bounded interruption checkpoint. The final
candidate identity is in `docs/handover/2026-12-04/dec026-desktop-packet-smoke/interruption-candidate.json`. The observer-only snapshot captures
stage and substage, active operations, scheduler counters and aggregate
open and closed proxy stream observations. It publishes a complete private
file synchronously before AbortSignal listeners run. A subsequent signal
or failure cannot overwrite the first record. A preflight interrupted
during finalization cannot publish a normal run result.

Final root TypeScript build and **36 tests across three affected suites**
passed. The real SIGTERM control captures pending and queued scheduler
work and both open and closed TCP proxy streams. The three separate
supervisor process controls and overwrite refusals also passed.

The checkpoint contains incomplete socket observations. It does not supply
missing packet or workload results for the already stopped desktop run.
The next diagnostic run requires a separately approved bounded attempt.
DEC-026 remains NO-GO, with no second smoke or forecast run here.

### Instrumented desktop rerun contract

The owner approved one rerun using the interruption correction at
`cd8ef59f92e02f5e29652b85616ead5836fecf8c`. Keep the original nominal
12-publication, six-operation workload and the 600-second observation
stop. Use verified Linux ARM64 loopback packet accounting, MTU 1,500,
offloads disabled, the fixture CA, and no applied loss or external
network. If interrupted, the supervisor signals the evaluator first and
preserves the checkpoint before group cleanup. Run exactly once. Keep
the previous failed run as separate evidence. A failed gate supplies
diagnostic evidence only, without a forecast or a third run.

Source and generated runner hashes are recorded in
`docs/handover/2026-12-04/dec026-desktop-packet-rerun/`. Each run uses a
fresh container filesystem and the evaluator's original internal run
identifier. The rerun record lives in a separate evidence directory.

### Instrumented desktop rerun result — NO-GO

The single authorized rerun reached shutdown before its stop. The
checkpoint recorded six started and six returned operations, four of
them good, with no active operation or outstanding scheduler grants.
These are partial counts, because no final operation, resource, or
semantic report was produced. The evaluator exited with code 1.

The evaluator passed local HTTP observations to the integrated semantic
ledger without the lifecycle metadata it dereferences. The shutdown
report failed on absent `acceptedBytes`. The external packet analyzer
independently stopped after seeing a different SYN sequence for a
previously seen address-and-port tuple. It treated that tuple as one
connection for the entire capture, so it could not account for tuple reuse
without separating connection lifetimes. The recorder had 90,047 packets
and zero kernel drops. Neither failure permits a reconciled total or
forecast. The checkpoint confirms this run did not stall in workload
scheduling and does not establish the earlier timeout's cause.

The summarized failure, partial checkpoint, and exact evaluator source
identity are preserved in `docs/handover/2026-12-04/dec026-desktop-packet-rerun/result.json`. The temporary console log hash is
`3611fa1adb0ca836e525352e1a7fc077af720d4c4f1585416ed3f7048e0d26a8`. The disposable capture container exited. No additional
smoke was started.

A bounded correction would add actual accept and close byte observations
to local HTTP records, fail closed on missing lifecycle data instead of
throwing, and reconcile packet flows by connection lifetime with a
sequential tuple reuse regression. Both issues can be tested without
repeating the workload. Keep the four-good partial result as negative
evidence and preserve all existing forecast gates.

### Finalization correction contract

The owner asked to fix both defects observed in the instrumented rerun.
The bounded DEC-026 evidence correction uses real local HTTP accept and
close counters and fails closed on missing lifecycle data. The packet
analyzer must distinguish sequential TCP connections reusing one tuple,
retain SYN retransmissions within the correct lifetime, and refuse
ambiguous or incomplete association. Validate with real HTTP traffic and
targeted packet regressions, without repeating the desktop workload. The
existing forecast limits, prior failures and NO-GO status remain in force.

### Finalization corrections verified

Local HTTP records now preserve measured accept and close byte counters.
There is no backend-connect lifecycle event for a local HTTP socket.
The ledger returns an invalid result with a missing-lifecycle finding
instead of throwing. A real keepalive and pipelined HTTP fixture exercises
both the complete record and the missing-metadata refusal.

The packet reader separates a reused tuple at a new SYN after verified
closure. Repeated SYNs during the same handshake stay in their lifetime.
The generated analyzer uses actual accept/connect timestamps and requires
one directional match per lifetime. Missing or ambiguous lifetimes fail
closed, including delayed ACKs and RSTs compatible with a previous flow.
The frozen prior runner and failed rerun record remain intact. Conservative
refusal of unsupported TCP patterns is still possible.

Independent review accepted the bounded correction. The root TypeScript
build, 25 affected TypeScript tests, and 11 Python controls passed,
including binary capture reuse and delayed-control cases. Both isolated
two-hop WSS controls passed with zero capture drops or unexplained
differences (290 packets clean, 291 with one drop and 1,448 repeated
front payload bytes). See `docs/handover/2026-12-04/dec026-desktop-packet-smoke/finalization-candidate.json`
for hashes and counts.

No desktop run was repeated. The previous checkpoint's four-good result
is still negative evidence, and DEC-026 remains NO-GO.

### Desktop preflight with corrected finalization

The owner authorized proceeding toward the DEC-026 gate after the two
reviewed finalization corrections. Run the existing 12-publication,
six-operation nominal diagnostic once on `3abe03f`, unchanged 600-second
observation stop and same isolated Linux ARM64 container settings. Keep
the fixture CA, loopback MTU and offload controls, no applied loss or
external network, and unchanged application and packet coverage checks.
Record exact build and generated runner hashes under
`docs/handover/2026-12-04/dec026-desktop-finalization/`.

Independent packet coverage must reconcile before using the result in
the forecast. The evaluator's existing gates apply regardless of coverage.
If required evidence is missing or a gate fails, retain the result and
stop this run with NO-GO. No result from earlier failed runs is replaced.

### Corrected-finalization desktop result — NO-GO

The evaluator completed its report before the 600-second stop and exited
with code 1. Four of six submitted operations were good. Both publishes
and both searches were good. Both mailbox attempts exceeded the ten-second
deadline (10.007 and 10.132 seconds, excluding their separately recorded
offered waits). The exact replay was excluded from the denominator.
Content was 0/4. The disk, admission, exact replay, protected-decision
and RSS checks passed in this development fixture.

Socket accounting reported 25,611,628 B, or 6,402,907 B per good operation.
This is the observed socket-stream result, not a packet total or a
future-session forecast. Relay semantic reconciliation flagged 20
connections with missing semantic events. The independent capture counted
90,048 packets with zero kernel drops, but packet reconciliation stopped
because a proxy leg did not resolve to exactly one captured TCP lifetime.
The retained analyzer output does not distinguish an absent lifetime from
a timestamp/closure mismatch. Do not waive that ambiguity.

Aggregate evaluator evidence, both boundaries, and source identity are
preserved in `docs/handover/2026-12-04/dec026-desktop-finalization/result.json`. Temporary console log SHA-256:
`9d94fd8754f8300ca6e05f8a59c431476840eadda1bf6efe84ac197d0eafadd8`. The disposable container exited. No forecast, private
session implementation, or further smoke followed. Closing the remaining
measurement gap alone could not remove this run's mailbox and content
failures. A further attempt needs a materially different approach to
those failures, with a predeclared test and review, before another
whole-workload observation.

### Foreground mailbox deposit optimization contract

The owner authorized a focused optimization after the corrected preflight.
The proposed change separates initial durable deposit from sender ACK
discovery and generation reconciliation. Only the creation call for a
provably new outbox entry may use the shorter path. Require the existing
durable exact-byte reservation and send barrier, complete ordered recovery
for attempted or uncertain sends, and unchanged scheduled maintenance,
freshness, ACK verification, generation handling and recipient consent.
The foreground response may report queued only on the existing durable
receipt condition. It makes no promise of recipient acknowledgement.

A distinguishing three-destination fixture must see three deposits and
zero ACK-fetch or target-lookup RPCs before the initial call returns.
Maintenance must subsequently observe the recipient ACK. Preserve exact
retry, conflict and generation controls. A focused configured-admission
path should still work. Quantify foreground calls separately from deferred
maintenance. This tests a necessary mailbox improvement and its potential
to free shared capacity. It does not assert a content improvement or
authorize another desktop preflight, private sessions, or changed limits.

### Foreground mailbox deposit optimization verified

The distinguishing three-relay test failed as expected before the change:
three deposits, six ACK probes and three target lookups on the foreground
call. The accepted change sends the fresh durable generation under the
existing lock. The test now observes three deposits and no additional
foreground RPCs, a 75 percent reduction in that fixture. Scheduled
maintenance still collects ACKs and reconciles a later renewal.

Independent architecture and implementation reviews accepted the bounded
change. The root TypeScript build and **43 tests across three suites**
passed. Tests cover configured live admission, exact replay after restart,
concurrent maintenance, partial reservation recovery, rebind fencing,
ACK conflicts, generation drain, scheduled refresh, and refusal of a
generation that was already stale before first deposit.

Candidate hashes and the exact call comparison are in `docs/handover/2026-12-04/dec026-desktop-finalization/mailbox-optimization-candidate.json`.
These counts are foreground relay calls, not full-lifecycle sockets or
packet bytes. Content failure stage and end-to-end effects remain
unmeasured. No desktop preflight or forecast was run. DEC-026 stays NO-GO.

### Content status latency correction contract

Following the owner request to continue, independent architecture review
accepted testing one source-demonstrated dependency. The content status
GET waits for the entire routine maintenance pass even after its parallel
content polls finish. The proposed milestone belongs to the existing run
and epoch. It may release a status read once the selected polls settle,
including durable receive and attempted ACK handling. A pending status
remains possible. Preserve full run ordering, cadence, sharing, retries,
consent and expiry. App follow-up stays session-owned, is fenced across
awaits and is drained during lock or shutdown.

The distinguishing control must hold unrelated relay work while a
content ACK and durable state complete, then show that only the content
waiter can proceed. Concurrent content waiters share one poll. A blocked
ACK must hold them and a stale epoch must refuse. Validate session and
local API fences. This does not establish the cause of the aggregate
0/4 content result. No desktop preflight, forecast or new network mode
is authorized by this correction.

### Content status latency correction verified

Content status now waits for the selected polls from the shared maintenance
pass. It can return its durable snapshot while unrelated publication or
mailbox work continues. Selected polls still wait for durable receipt and
attempted ACK handling. Concurrent reads share the same poll and cadence,
and lock/rebind or a stale API lifetime fence the read. Full completion,
destination recovery and pending replies remain session-owned and drain
before client-held stores close.

Independent architecture and code review accepted the bounded correction.
The root TypeScript build and **51 tests across four affected suites**
passed. A controlled test held an unrelated mailbox fetch and a content
ACK. Both content readers waited for the ACK, then released while the full
pass still waited on the mailbox. Exactly one content poll ran. The real
authenticated endpoint test returned status before full completion,
rejected a stale reader, and verified session drain. Runtime tests also
exercised early and late failure and lock fencing. Candidate hashes are
in `docs/handover/2026-12-04/dec026-desktop-finalization/content-status-candidate.json`.

The test establishes removal of an unrelated wait from status reads.
Cause and rate of the previous aggregate content failures, end-to-end
latency, and full packet/semantic reconciliation remain unresolved.
No desktop rerun or forecast was performed. DEC-026 remains NO-GO.

### Desktop coverage diagnostic after mailbox and content changes — NO-GO

Independent review accepted one same-fixture diagnostic on `a8a8180` with
the mailbox and content-read changes. The first review required sanitizing
error output. The accepted runner exports allowlisted error categories
and omits the raw log. The build, contract, runner hashes, and sanitized
result are in [the coverage receipt](../handover/2026-12-04/dec026-desktop-coverage/).
Eight TCP lifetime tests passed. A mapper control distinguished an absent
tuple from a late observation without emitting socket endpoints.

The first container invocation stopped before the evaluator started because
tcpdump could not set its UID and GID. The successful launch added those
two capabilities to the isolated container. Exactly one workload ran. Its
600-second observation limit fired during the content stage. The
interruption checkpoint recorded six completed operations, one good
operation, and no open proxy connections. The evaluator exited with code
124. It did not retain the per-operation outcomes, content setup and
phase evidence, or finalized semantic ledger needed to establish the
cause of the regression.

The capture recorded 93,878 packets and zero kernel drops. The mapping
pass associated 6,540 of 6,612 captured directions. Of 36 failed socket
legs, 35 had exactly one closed TCP lifetime for the tuple. The userspace
timestamp was after the final packet for 31 of those legs and before the
SYN for four. The remaining leg had two closed lifetimes for a reused
tuple. The timestamp was outside both captured intervals. Separately,
strict reconciliation stopped at a relay front-read versus backend-write
byte-counter check. The failing row was not retained. These findings
establish two measurement failures. They do not establish an accepted
packet total or explain the missing semantic events from the previous run.

The next distinguishing controls are a scoped reproduction of the content
stage with progress through channel setup, scheduling and content phases,
and a short-lived close/reuse control that establishes socket identity
independently of a userspace timestamp falling inside the packet lifetime.
A reconciliation control must retain both proxy counters and independently
captured ranges when bytes read on one side differ from bytes written on
the other. No forecast or session prototype follows from this workload.

### Interruption trace contract

For the DEC-026 content timeout, retain the active wait and attempt number and the last eight finished operations, including outcome and latency. Exercise a checkpoint during a pending wait. Preserve the existing deadlines, bounded artifact size and privacy checks. Use only evaluator-owned labels and numeric measurements. No full workload rerun in this trace change.

The checkpoint now retains elapsed time in the active wait and the last
64 phase durations. The eight most recent completed operations retain
their sequence, kind, worker, substage, outcome category and latency.
Content labels distinguish scheduler capacity, owner match visibility,
channel creation and visibility, outbound persistence, owner receipt and
grant, requester response, failure snapshots, final evidence collection
and sampling. Independent review caught a stale wait label during final
sampling and accepted the correction.

The disposable runner changes are preserved in
`docs/handover/2026-12-04/dec026-desktop-coverage/next-trace.patch`.
Apply the patch to an isolated copy of the archived runner for future
diagnostics. It retains scheduler counters, both proxy byte directions
and captured unique byte counts for each independently matched leg.
A synthetic control preserved a 24-byte front/backend gap when front
mapping failed and the backend leg matched. Six controlled pending waits
exercised the content evaluator through its request POST. The project
build and 26 interruption/integration tests passed with the fixture CA.
These controls establish diagnostic behavior. The workload cause and
DEC-026 forecast remain unresolved.

### Traced desktop result on 1a348d2

The single nominal diagnostic reached its 600-second limit with content
attempt two waiting 42.96 seconds for discovery capacity. The discovery
scheduler recorded one capacity waiter and zero pending operations.
Attempt one waited 60.01 seconds for capacity before its active deadline
began. Its request POST took 0.62 seconds and outbound visibility took
10.01 seconds. The owner-receive step then entered failure handling.
The trace identifies the expensive step but does not distinguish an
HTTP poll from a local state read within that outbound step.

Four of six operations were good. Both searches and both mailboxes
succeeded. One publish was uncertain at 1.67 seconds and the other
exceeded the deadline at 12.49 seconds. The load stage took 417.88
seconds and the subsequent discovery quiet period took 60.01 seconds.

The capture counted 105,079 packets with zero kernel drops. Mapping
failed for 48 legs. The runner retained 39 connections with unequal
proxy counters and stopped on backend bytes read versus front bytes
written. The semantic ledger and packet reconciliation did not finish.
The required forecast remains NO-GO. See the [run evidence](../handover/2026-12-04/dec026-traced-run/result.json).

### Weighted reservation correction

Reproduce a 35-unit offer with 26 known charges against a limit of 60 and no prior completions. Require a wait until the observed window expires and a fresh capacity check. Preserve the completion quiet fence, queue and relay enforcement. Distinguish the two outbound-read branches in the interruption trace.

Before the correction a live scheduler with 26 known units granted a
35-unit offer immediately against a limit of 60. The weighted overflow
check called a delay function that returned zero until existing usage
alone reached 60. With prior completions, a different fence can instead
wait a full minute after completion. The corrected scheduler waits for
expiry of its reconstructed active window and rechecks capacity. A
controlled clock verifies the inclusive boundary and next-millisecond
grant. Build and 38 affected tests passed. Independent review accepted
the narrow fix. Relay enforcement remains authoritative: its per-caller
window starts on any action, whereas evaluator telemetry reconstructs
each action separately. The earlier capture does not retain the exact
limiting bucket or prove that the early grant occurred in that run.

The content driver also serializes two sides of an online exchange.
A new send requires the recipient to have a pending poll. Durable
recipient processing and ACK precede sender success. The driver awaits
the sender POST and outbound visibility before actively polling the owner;
for the response it awaits the grant before driving the requester. It
therefore depends on background polls to overlap the send. The existing
real two-hop control explicitly overlaps them. Two live relay controls
passed, covering two-hop delivery and genuine post-commit ACK. A POST
with a durable ID leads to a local IPC snapshot; a failed POST or one
without an ID drives a GET that can wait on a 10-second inbound poll.
The old trace combined these paths. Future interruption evidence now
distinguishes outbound HTTP from IPC. It still takes a correlated run to
attribute the observed 10.01 seconds to either path. Any redesigned driver
must preserve exact request correlation, the shared deadline, accounting
for both peers' traffic, durable receipt, consent and acknowledgement.

### Concurrent content exchange contract

Drive each recipient while its peer sends. Require a newly created outbound ID, matching owner receipt, exact returned content and an acknowledged owner grant. Retain one ten-second active budget and the existing discovery reservation. Join both started driver promises before releasing the offer. Server-side maintenance can continue. The ten-second limit gates success and cleanup may outlast it. Test a send that cannot complete until its peer polls.

Independent review accepted the concurrent evaluator after rejection and late-completion controls. The build, 41 affected tests and two real relay controls passed. Run one six-operation nominal diagnostic using the archived traced runner and 600-second observation limit. Preserve all gates and record the interruption or final result.

### Concurrent peer desktop result

The six nominal publish, search and mailbox operations all passed. Their
active latencies ranged from 0.56 to 5.75 seconds. The evaluator completed
before the 600-second limit. Content setup waited 50.70 seconds for offered
capacity and then reported a timeout. No content exchange attempt began.
The final artifact gives the setup error category without the last setup
substage, so this run cannot establish which setup call timed out or
validate the concurrent exchange end to end.

Semantic reconciliation reported 20 connections missing semantic events
and one missing terminal lifecycle. The capture counted 106,198 packets
with zero kernel drops. Mapping failed for 38 legs and front-read versus
backend-write reconciliation failed. DEC-026 remains NO-GO.
See [the diagnostic result](../handover/2026-12-04/dec026-peer-run/result.json).

### Private bootstrap discovery correction

All 20 unobserved positive-byte connections in the peer run are the first four on each of five destinations. Source inspection independently confirms an HTTPS descriptor request from the desktop to every private destination at unlock. This exposes the source address. Require private refresh to use the established independently verified entry route, refuse unconfigured destinations, retain cancellation and permit no direct fallback. Exercise verified and refused private discovery before further measurement.

Independent review accepted the private bootstrap correction. A two-desktop integration observed entry connections with zero desktop destination sockets at initialization. A failed-entry fixture independently counted entry connections and zero destination connections. A cached partial forced refresh aborted without persisting stale results. A real two-hop control verified the configured identity and rejected an unconfigured endpoint and an aborted request. Run one bounded nominal preflight to check whether the missing observations persist after the change. The final evidence export also retains the evaluator-owned setup step on failure.

### Proxy half-close and packet association contract

Independent architecture review accepted directional EOF propagation, immediate abort of failed sockets, and final counters after both close. Reproduce a dropped reverse reply after FIN. Keep strict packet byte checks. Group the entire socket export and capture before associating a singleton closed lifetime with a singleton complete socket row. Reject unmatched groups and require a unique time-supported association for every row of reused tuples. Keep this correction separate from the active private bootstrap run.

### Recovery poll ordering contract

The bootstrap run reached request recovery and spent 10.02 seconds there before failure snapshots. After an unsuccessful POST the driver awaited a requester inbound poll before permitting the owner to grant the response awaited by that poll. Preserve the exact durable ID and overlap that same requester GET with owner receipt and grant. Join its promise on all exits. Exercise an intentionally held response poll without adding a retry endpoint.

Private bootstrap workload bb8ef8c timed out during the second offered content wait. Both publishes and mailboxes passed and both searches were inconclusive. The first content attempt finished the POST and spent 10.02 seconds in request recovery and owner receipt. Packet capture recorded 111,487 packets, zero kernel drops and 57 unassociated legs. Full semantic evidence was unavailable. The exact bootstrap runner and result are in dec026-private-bootstrap-run.

A reverse reply after FIN was lost with the old proxy and delivered with the correction. The single-export matcher refused ambiguous reuse, uncovered flows and duplicate associations. The recovery control returned an initial 503 and held the requester poll until the owner grant. All 42 affected TypeScript tests and 14 Python controls passed. Independent review accepted one combined six-operation validation with the unchanged 600-second limit, content deadline, coverage requirements and qualification rules.

### Combined validation on December 5

The [six-operation result](../handover/2026-12-04/dec026-joined-run/result.json) on e4a90d4 records two good outcomes (one search and one mailbox), two uncertain publishes, one inconclusive search and one refused mailbox. The evaluator reached its 600-second limit while waiting for capacity for the second content attempt. The first attempt received counterparty_offline, which the relay emits when a new delivery has no pending poll for that channel and recipient relationship. Recovery and owner receipt consumed 10.024 seconds without reaching a grant. The trace does not establish why the recipient poll was unavailable or why recovery missed the deadline.

All 10,080 observed TCP directions mapped with zero failed legs, all eight proxy exports balanced across their front and backend counters, and capture reported zero kernel drops across 144,630 packets. Packet-to-socket comparison still failed on 162 edges. On 147 backend edges capture exceeded the socket read count by 24 bytes. On 14 front edges capture was 24 bytes below the socket write count and on one it was 44 bytes below. These remain unexplained. The classifier separately identified 823 shutdown cases. DEC-026 stops on the missing reconciled input. There is no accepted both-hop forecast or prototype GO.

### Retrospective packet check on December 5

All 147 unresolved backend edges in the joined run have the same ordering in the retained tails. The local FIN acknowledges exactly the bytes reported read. A 24-byte peer segment starts at that boundary, acknowledges the FIN and appears after the recorded proxy close. A local RST follows with the sequence number acknowledged by the segment. This identifies a shutdown signature and preserves every captured byte. The original qualification result still stands.

On the other 15 edges the proxy's write counter exceeds observed TCP payload by 380 bytes in total. Every peer sent a reset. The export lacks an independent socket-level record of which writes the kernel accepted, queued or discarded at reset. Inferring those byte counts from the size of the discrepancy would make the check circular. The physical-edge reconciliation remains open.

### Desktop lifecycle iteration on December 5

The sender-restart and wallet-exhaustion cases both passed when run without the preceding clock-advance scenario. Giving each scenario its own relays, fixed windows, wallet fixtures and desktop processes reduced three failures to one. The remaining failure reproduced with fresh state.

Candidate 41411ba preserves stored receipts when retrying individual destinations, propagates an entry's discovery retry time, and waits for the discovery cooldown before scheduling another network pass. A due lease now requires current replica evidence before creating its successor. Renewal uses two lookup rounds per replica with a mandatory post-write verification. The build and all 52 runtime and live relay tests passed, including concurrent withdrawal, conflicting writer, verification outage, legacy reservations and crash recovery.

Three of four desktop lifecycle scenarios passed. In the remaining scenario a content exchange including authorization completed before restart. The following trace records the paused publication after the simulated clock advance. Times are milliseconds relative to the first submission attempt, taken at the runtime transport boundary.

| Operation | Start | Duration | Result |
| --- | ---: | ---: | --- |
| Initial submit | 0 | 430 | Relay returned owner_limited while new work was paused |
| Lookup | 432 | 540 | Completed |
| Retry lookup | 2,710 | 425 | Completed |
| Retry submit | 3,144 | 463 | Valid submit acknowledgement |
| Verification lookup | 3,609 | 558 | Private forwarding failed |
| Subsequent offline ACK fetch | 4,168 | 365 | Discovery rate limit with 44,912 ms remaining |

The retry reached the relay. The desktop could not establish readiness without a successful verification lookup. The advertised discovery cooldown extended beyond the remaining 45-second test wait. The trace establishes the forwarding failure and subsequent cooldown separately. It does not expose the underlying reason for the forwarding failure. The six-operation workload was not rerun. DEC-026 remains NO-GO.

### Independent worktree diagnosis on December 5

The three investigations started from 0c413db. DEC-026 asks whether to prototype bounded sessions across both hops. The decision needs a reconciled baseline and a passing forecast for bytes, fixed-window demand, deadlines and memory. A successful desktop lifecycle test alone would answer a narrower question.

The earlier DEC-025 development measurement counted 36,055,286 socket-stream bytes for six submitted operations, four good. At that same traffic volume, even six successful operations would have cost 5.731 MiB each. Meeting 1 MiB per good with all six successful would have required an 82.55% reduction in total bytes. Even deleting every byte on the entry edges leaves 11,437,036 B on the destination edges and local HTTP, or 1.818 MiB for each of six hypothetical successes. These sensitivity calculations hold traffic and workload shape fixed. They do not extrapolate startup amortization to the long campaign. [Measured development result](../../delivery/results/client-held-integrated-development-smoke-nominal-run-1.json)

Capacity also affects how the evaluator finishes. In the interrupted joined run, the 60.01 s quiet window, 50.69 s setup-capacity wait and 115.54 s first-attempt capacity wait alone accounted for 226.25 s of the 600 s observation limit. Offered waits are measured outside the active operation deadline. Once admitted, the first content attempt separately spent 10.02 s in recovery without reaching a grant. Extending the outer observation would leave the active deadline failure intact. [Joined run](../handover/2026-12-04/dec026-joined-run/result.json)

For the observed four good operations, the required historical reduction is 88.37%. Even with free entry traffic and six good operations, at least 5,145,580 B must still come out of the destination and local-HTTP total. Connection counts alone cannot determine whether fewer application messages, fewer discoveries or connection reuse would save that much. A forecast must separate costs that persist on every message from costs paid once per connection or session. It must include setup, failures, retries, and idle and maintenance traffic. [Capacity model and trace](v04-dec026-capacity-diagnosis-2026-12-05.md)

In the retained clock-advance trace, 22 successful fresh-route calls alone required at least 66 aggregate entry and 44 aggregate destination discovery charges. The desktop fixture installs no policy observers. These totals span multiple hops and may cross window boundaries. They explain how legitimate foreground work competes with maintenance for capacity; they cannot identify the exhausted bucket by summation. A successful submit still needs its separate evidence read before the desktop can report ready.

The offline transport audit reproduced the shutdown signature for all 147 backend cases and left 15 front write deficits totaling 380 B unresolved. Those bytes are small relative to the historical resource miss. Their importance is that the current observer cannot distinguish an unsent queued write from an omitted on-wire range. A deciding control must predict the discrepancy using a socket-specific native/kernel observation independent of the capture and the JS write request. Retrospective packet classification leaves the original failed run intact. [Reproducible audit and controls](../handover/2026-12-04/dec026-joined-run/retrospective.md)

### Fixed-window pacing controls on December 5

The evaluator used to reconstruct each relay window from accepted charges for one action. The relay starts one window per caller, and the first action of any kind sets its expiry. Two deterministic controls against the real RateLimiter on base 4a53a9f showed errors in both directions. Times below are milliseconds from the first publish.

| Accepted discovery history after the publish at 0 | Offer | Old evaluator | Relay |
| --- | --- | --- | --- |
| 60 units at 50,000 | 1 unit at 60,001 | Wait another 50,000 ms | Admits immediately |
| 1 unit at 50,000 and 59 at 60,001 | 35 units at 110,001 | Admits immediately | Refuses for another 10,001 ms |

The integrated fixture now exports the relay's actual expiration for charges to its loopback transport caller. The evaluator preserves receipt timestamps for quiet periods and uses the observed expiration to pace new offers. Historical timestamp-only traces retain their inferred windows. An IPv4 and an IPv6 check each forked the actual integrated relay fixture, performed a trusted WSS descriptor lookup, and retrieved one accepted discovery charge with the expected caller and a 60,001 ms expiry offset.

Independent review found a second issue. A weighted offer can remain unfinished while its sibling scheduler is waiting. After a clock reset, the previous evaluator could grant 60 new units while an earlier offer of 59 still awaited completion. The corrected scheduler holds those units through completion and refreshes the observed charges before granting the next offer. The two-window regression exercises that ordering. Production relay admission, limits and operation deadlines retain their existing behavior.

The root build and 27 focused scheduler, interruption and limiter tests passed. The two timing errors were demonstrated with controlled clocks. The retained desktop artifacts cannot establish how much time either error contributed to an earlier run. The standalone desktop lifecycle test has its own admission path and does not use this evaluator scheduler.

### Both-hop cost, destination failure and native socket controls on December 5

**DEC-026 remains NO-GO.** Three independent worktrees measured the WSS byte split, observed a destination capacity refusal in the desktop fixture, and tested a kernel-level explanation of socket counter discrepancies. These controls narrow different parts of the decision. They cannot be combined into one workload denominator or a passing session forecast.

**Bandwidth.** A real empty-result private search made five trusted WSS connections. In the typed harness, entry connections consumed 14,774 B before the first application send, 31,607 B of matched DATA, and a 468 B remainder. Destination connections consumed 9,841 B, 25,223 B and 327 B respectively. Only about 30% of the measured 82,240 B was pre-DATA setup. The earlier capture in the same control reported 82,244 B. These are encrypted TCP-stream observations at a proxy. The controlled search has no configured desktop admission, mailbox or content flow. [Both-hop WSS control and reproduction](v04-dec026-wss-setup-control-2026-12-05.md)

In a separate historical run with six good operations, retaining the observed private DATA counts and bodies and local API bytes leaves 18,107,004 B, or 2.878 MiB per good, even after assigning zero cost to discovery and all other bytes. The historical ledger was incomplete. Its traffic includes initialization, maintenance, retries and failed work, and a redesign can change those counts. The experiment rejects unchanged-message connection reuse under this counterfactual. It does not establish a minimum for every design. [Attribution and source-format controls](v04-dec026-both-hop-attribution-2026-12-05.md)

**Desktop failure.** One destination refused a forward for discovery capacity with 10,900 ms remaining. Full-frame and scoped exchange equality associate it uniquely within the retained observations with an owner content poll. The run missed two socket lifecycles. A subsequent request and durable ACK succeeded. The next requester send, 60.560–60.944 s after the measured refusal, fell entirely between one owner poll ending at 59.993 s and its successor starting at 62.051 s. A new send with no matching pending recipient poll at the relay returns counterparty_offline, even while the recipient process is running. The sender's later attempt encountered a discovery refusal during the next owner poll's runtime scope. The trace does not identify the gate for that later refusal. Client scope times do not establish the exact times of relay poll registration. The second request missed the 15 s inbox assertion and the lifecycle never reached publication renewal. [Destination and desktop observations](v04-dec026-private-destination-attribution-2026-12-05.md)

The same lifecycle recorded 62 private-entry requests and 62 destination forwards in the raw DATA observations, with 48 application responses on each hop. Using each relay-inbound endpoint once, 2,985,372 of the 3,449,752 observed message bytes belonged to private requests, forwards and responses. These counts include maintenance and failed work. They are partial message observations, not a byte cost per successful operation. Three existing real content controls passed on the experimental branch. The live test helper explicitly retries a new send when poll registration races the first attempt. It can therefore verify durable recipient acknowledgement while the desktop still fails a back-to-back send.

**Native socket control.** With a real Node net.Socket under backpressure, bytesWritten stayed at 1,048,576 B after a peer reset. Kernel state accounted for 16,384 B admitted, with 12,288 B still unsent. Independent capture observed 4,096 B. The matched drain case started with the same counts and delivered all 1,048,576 B. The isolated Linux capture saw 549 packets and zero kernel drops. The archived desktop run lacks the corresponding socket samples; its 380 B discrepancy remains unresolved. [Real Node evidence](../handover/2026-12-05/dec026-node-native-socket-control/README.md) and [OS controls](../handover/2026-12-05/dec026-darwin-socket-disposition/README.md)

**Design implication.** Independent architecture review favors a recipient-side control that re-arms the already authorized poll promptly after delivery. Use two consecutive sends on one channel. Place the second send after the relay consumes the first poll and before it registers the second, then allow the second poll after 250 ms. Also check a recipient who never returns, revokes consent or locks during the gap. A passing change must keep the original sender deadline, reject stale authorization and acknowledge only after durable recipient commit. Measure repeated DATA, background charges and exact retry behavior on both hops. A persistent connection alone cannot create a missing authenticated poll. A sender-side readiness mechanism would require a separately reviewed authorization, expiry and cancellation design. Full application byte, deadline, capacity and memory forecasts remain open.

The combined source at 0f3ed11 passed the root build and all 75 tests in eight affected files through the normal Vitest configuration with the trusted fixture CA. The separately selected three live content controls also passed. Offline replay reproduced the historical attribution arithmetic, the source-format byte sizes, the observed desktop aggregates and all nine frozen lifecycle source hashes. The native audits rejected 22 and 8 altered-evidence controls respectively. The failed desktop lifecycle remains part of the decision.

### Recipient poll handoff on December 5

The [real two-hop handoff comparison](v04-dec026-recipient-handoff-2026-12-05.md) exercises the proposed receiver rearm, a single bounded sender replay, and configured admission. It traces both durable receipt and actual destination poll registration. The architectural decision and resource forecast remain open.

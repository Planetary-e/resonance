# Codex handover — Resonance client-held qualification — 2026-12-04

> **Current checkout and pull request.** GitHub merged PR #37 into `development` before the new evidence was published. Resume in `/Users/marcos/.codex/worktrees/dec026-early-receipt-followup/resonance` on `codex/dec026-early-receipt-followup`. [Follow-up draft PR #38](https://github.com/Planetary-e/resonance/pull/38)

> **December 8 checkpoint.** Resume from the [controlled mailbox visibility repair and latest costs](docs/handover/2026-12-07/dec026-partial-outage/README.md). Under the same late cache receipt, the old adapter returned an empty paid read and the repaired adapter delivered the exact original at 7.764 s. The hardest historical-duration byte case fits; keeping the feed active all six hours with that recovery exceeds budget by 32,911,860 B. Independent stock desktop channel creation also failed. DEC-026 remains NO-GO.

> **December 7 partial outage.** Resume from the [paid paired routes, causal diagnosis and revised notification costs](docs/handover/2026-12-07/dec026-partial-outage/README.md). Four reachable placements completed in 7.803 and 7.887 seconds while all 16 clients retained the fifth origin’s gap. The sole unavailable copy missed its deadline both times. A tested disposable patch preserves a verified delivery across duplicate placement replies. DEC-026 remains NO-GO.

> **Two-origin cutoff and live custody.** Resume from the [crash observations, funded live route and repriced decision](docs/handover/2026-12-07/dec026-two-origin/README.md). One signed history survived both writers stopping. The other stayed unknown until its own source returned. The compact wire puts the two-unusable, one-hit forecast 1,784,655 B under at the shortest modeled dwell and 67,266,585 B over at historical dwell. The simultaneous fallback needs 870 discovery units against a maximum of 360. DEC-026 remains NO-GO.

> **Latest December 7 checkpoint.** Resume from the [funded registrations and complete route pricing](docs/handover/2026-12-07/dec026-routed-registration/README.md). Deposits and publication writes each carried a separately authorized watch. The healthy mixed projection is 37,717,536 B over at historical dwell. At the shorter modeled service floor, recovery with one uncertified origin has 1,033,444 B left and two are 13,305,860 B over. DEC-026 remains NO-GO.

> **December 7 recovery checkpoint.** Resume from the [signed recovery, capacity and byte decision](docs/handover/2026-12-07/dec026-gap-preflight/README.md). The fifth-origin crash recovery produced its exact signed ACK. The final live-handoff control preserved later tickets for all 16 clients under the original 10-second limit. With periodic publication, losing authenticated coverage for one origin pushes the late-phase forecast past 1.5 MiB/good. DEC-026 remains NO-GO.

> **Paid receipt checkpoint, December 6.** The early sender read cut median active completion from 6.530 to 5.6135 seconds. All four early offers completed under six seconds, but the improvement missed the prespecified one-second target by 83.5 ms. The new recovery controls distinguish a lost connection, an unavailable alternate and an actual relay outage. Resume at the capacity and privacy findings in the [early receipt report](docs/handover/2026-12-06/dec026-early-receipt/README.md). DEC-026 remains NO-GO.

> **Shared-feed checkpoint, December 6.** Resume from the [signed two-slot/four-slot preflight](docs/handover/2026-12-06/dec026-shared-feed-preflight/README.md) on PR #37. The candidate uses two 64-byte slots containing four scoped single-use wake tickets. Keep owner funding at 128, the existing requester inventory, all original deadlines and the 1.5 MiB/good budget. The full routed eight-offer wave completed all 128 calls, with 126.566 seconds from offer to its last durable completion. Fixed-prefix DATA saved 174,208 bytes per mailbox in separate paid A/B tests. The healthy mixed projection has 27.10 MB left at the favorable service floor. With ordinary privacy timing, compact sender confirmation took 7.337–7.462 s despite all five relay ACK replies arriving by 5.712 s. Sixteen clients replayed 120 signed ticks for 2,082,096 B. Resume at the sender-confirmation experiment in the linked report. Mixed-workload resources, long-gap recovery and independent privacy/transport evidence still determine the verdict.

> **Delivery clarification, December 6.** The owner selected relay-triggered incoming delivery. Periodic verification is for the publishing client’s own request. Resume on the triggered-delivery design under the existing requester inventory. The 1,536-token polling comparison below was a proposal for the previous design. [Clarified contract and checks](docs/handover/2026-12-06/dec026-triggered-delivery/README.md)

> **Resume update, December 6.** PR #37 uses 1.5 MiB/good and 128 owner authorizations. The latest guarded native six-operation run measured 4.721 MiB/good and three of four content exchanges. Static schema compression brings the projected healthy subtotal with minimum local token bytes to 1.356–1.491 MiB/good. The highest modeled requester needs 1,335 distinct authorizations against 1,024 issued. DEC-026 remains NO-GO. The next decision is whether to compare 1,536 authorizations per full requester lifetime. [Current budget, service time and decision](docs/handover/2026-12-06/dec026-roster-service-time/README.md) · [Genuine wallet and unsolicited delivery](docs/handover/2026-12-06/dec026-paid-inbox-coverage/README.md)

> **DEC-026 follow-up:** Independent review accepted the bounded socket-stream
> instrumentation correction. The transport forecast remains NO-GO pending
> independent packet evidence. See [the final correction and checks](docs/evals/v04-dec026-private-session-preflight-no-go-2026-12-04.md#follow-up-review-and-final-validation).
> The original handoff and review findings below describe the earlier candidate.

## Start here

Worktree:

```text
/Users/marcos/Documents/Codex/2026-09-15/i-x20/resonance-v04
```

Current branch and exact commit:

```text
feature/client-held-resource-qualification
3588a75370a700a764118f54368742c388bc62d9
```

Open pull request:

```text
PR #37: https://github.com/Planetary-e/resonance/pull/37
Base: development
Head: feature/client-held-resource-qualification
State at handoff: OPEN, GitHub reports MERGEABLE
```

**The current branch is an experimental evidence branch, not an accepted production candidate.** It preserves failed DEC-025 qualification and the DEC-026 private-session preflight no-go. Do not merge it as a production fix or interpret `MERGEABLE` as acceptance.

The last green real-application integration is separate:

```text
Branch: feature/client-held-discovery
Documentation HEAD: 7d4d0e9
Exact tested implementation: fea6617
```

Choose the base deliberately. Do not silently mix the green integration and rejected experiment or overwrite one with the other.

## Mandatory reading order

From the worktree:

1. `AGENTS.md` — current stop rules and operating constraints.
2. `HANDOVER.md` — existing long-lived handover, now pointing to the current receipts.
3. `docs/developers/v0.4-completion-plan.md` — active no-go checkpoint.
4. `docs/developers/v0.4-acceptance-kpis.md` — binding K1–K8 targets and stop rules.
5. This document's three receipts:
   - `docs/evals/v04-client-held-application-integration-2026-12-03.md`
   - `docs/evals/v04-dec025-integrated-resource-qualification-2026-12-04.md`
   - `docs/evals/v04-dec026-private-session-preflight-no-go-2026-12-04.md`
6. `delivery/state.json`, `delivery/progress.md`, and `delivery/decisions/DEC-023.md` through `DEC-026.md`.

Historical handovers describe older branches and rejected recovery candidates. Preserve them as history, not current instructions to restart those campaigns.

## Immediate state at handoff

- Tracked working tree was clean at `3588a75`.
- Branch is pushed and PR #37 points to that exact commit.
- No client-held measurement, Vitest, desktop, or relay processes remained at the final check.
- Many unrelated inherited untracked `delivery/results/econ-*` and other artifacts exist. Preserve them; do not clean, reset, or sweep them into commits.
- The production-qualification objective remains blocked. There is no autonomous goal to resume unless the owner explicitly resumes it.
- No production, K1–K8, deployment, privacy, or release acceptance is supported.

## What has been achieved

### Real client-held desktop integration — green locally on the separate branch

The application now has a real `ClientHeldRuntime` with:

- encrypted durable publication registry and per-publication leased stores;
- client-held originals and derived signed indexes;
- publish/search/withdraw and writer reconciliation;
- automatic renewal and exact selected-relay replay;
- per-destination managed-wallet admission reservations and resumable allocation;
- offline outbox/inbox, three-receipt quorum, sender-signed ACK retrieval, and generation drain;
- explicit content request/grant/deny and recipient durable-commit ACK before sender success;
- restart recovery, relay rebinding, locally computed match similarity, owner new-work pause, lock fencing, and graceful shutdown;
- real desktop HTTP APIs and UI actions, with legacy records/outboxes/channels retained and an explicit legacy opt-out.

New desktop send operations use the runtime by default. `RESONANCE_CLIENT_HELD=legacy`, `off`, or `0` selects the legacy path. CLI behavior is unchanged.

### Accepted local integration evidence on `fea6617`

- **25/25 test files and 114/114 tests passed** in 716.65 seconds with one worker.
- Root TypeScript and app Vite builds passed.
- Independent protocol, integrated application, and final evidence reviews accepted after distinguishing corrections.
- Trusted WSS with protected four-of-five admission, witness loss/recovery, exact replay, and invalid-token rejection passed locally.
- Real configured desktop SIGKILL coverage passed for publication, offline deposit, inbox, ACK, and content request/response commit barriers.

The complete 25-file command is preserved verbatim in `docs/evals/v04-client-held-application-integration-2026-12-03.md`.

### Real cached-model smoke

The adapted `scripts/eval-v04-real-app.ts` passed:

```sh
npm run eval:v04-real-app -- --tls
```

Final observed duration was about 177 seconds. It used two actual desktop processes, real text, the cached `nomic-ai/nomic-embed-text-v1` FP32 model, configured admission, private WSS, and no downloads. Client-held offline discovery/reply, prepaid ACK behavior, lock/relock persistence, reread deduplication, and token/binding/privacy checks passed.

This remains local smoke evidence, not production qualification.

## DEC-025: integrated K1/K7 qualification failed

Authorization: `delivery/decisions/DEC-025.md`.

The actual-desktop quantitative evaluator uses configured admission/managed wallets, five WSS destinations, three WSS entries, fixed derivation/embedding fixtures, exact replay, invalid-admission probes, disk/RSS/network telemetry, and immutable physical-edge accounting.

The frozen failed development result is preserved in:

```text
delivery/results/client-held-integrated-development-smoke-nominal-run-1.json
```

Key results:

- **4/6 submitted operations good**; two deadline-exceeded.
- One publish reached all five relays but took **13.386 seconds**, exceeding its deadline.
- One mailbox flow timed out at **10.256 seconds**; another passed at 5.753 seconds.
- Content **0/4 good** under discovery rate limiting.
- **3,231 physical connections**, including 2,619 on entry edges.
- **36,055,286 physical bytes / 4 good = 8.596 MiB per good operation**, against unchanged **1 MiB/good**.
- RSS, disk reconciliation, exact replay, invalid admission, and protected-decision timing passed in that small smoke.
- The three-nominal/three-burst/30-minute-idle campaign was **not started**.

### Root cause

A cold private route can require three entry sockets—contact discovery, indirect destination discovery, and private request—plus destination forwarding. Reconciliation, polling, ACKs, pending work, and retries repeat these short-lived connections.

The relay retains a 60-discovery/60-second fixed window per transport IP. Multiple desktop processes and background work on one host share that capacity. Traces reached 60/60 on all entry/destination buckets. Accurate retry metadata does not create capacity; one genuine retry window had 45.406 seconds remaining against an unchanged 45-second observation window.

The final traced composed desktop lifecycle was **1/4 passing**. Focused and isolated passes do not override that composed failure.

### Important arithmetic

Entry edges carried 24,618,250 B; destination edges 10,920,000 B; local HTTP 517,036 B.

Even impossible-free entry-only reuse leaves:

```text
(10,920,000 + 517,036) / 4
= 2,859,259 B/good
= 2.7268 MiB/good
```

Therefore entry-only reuse is rejected as a K7 repair. This negative smoke forecast does not prove what a full 1,002-operation campaign would do, but the campaign is stopped because the development candidate fails correctness, deadline, content, and network gates.

## DEC-026: both-hop private-session preflight is no-go

Authorization: `delivery/decisions/DEC-026.md`.

Independent architecture review rejected entry-only reuse and conditionally accepted a both-hop bounded multiplexed WSS direction **only after semantic-cost/discovery instrumentation and a passing forecast**.

The experimental branch adds optional diagnostic support, including:

- direct protocol/phase labels and inner private plaintext-cost measurements where plaintext is already available;
- semantic cost dimensions and per-operation/exchange/phase/destination/outcome/traffic-class totals;
- canonical socket tuples, lifecycle timestamps, WSS upgrade-time capture, and physical reconciliation;
- observer exception isolation, bounded retention, overhead records, and run-scoped keyed digests;
- real Node HTTP semantics, per-request response correlation, final close, and local physical-byte equality;
- separate `client-held-session-preflight-*` artifact names and fail-closed summaries.

Root build and the affected private/relay/evaluator suites passed **79/79 tests**. That does not override the final independent evidence review.

### Final review remains REVISE

Do not implement private sessions until these are resolved and independently accepted:

1. **Occurrence evidence is not independent.** `transport.frames` is incremented by the same diagnostic emitters it is intended to verify. A matched trailing omission still returns `valid=true, physical=300, semantic=100, residual=200`; paired duplicates return `valid=true, physical=200, semantic=200, residual=0`. Relay/client close-frame semantics also differ.
2. **Fallback attempts lack independent outcomes.** An early unknown attempt followed by a successful fallback can be relabeled accepted. Each attempt needs its own accepted/rejected/cancelled/unknown result.
3. **Traffic classification is run-global.** One retry can mark unrelated fresh/background work as retry. Attach class per actual operation/destination attempt.
4. **Residual coverage is unsupported.** Socket `bytesRead`/`bytesWritten` do not observe retransmitted packets, IP/TCP headers, or ACK-only packets. Do not describe `physical - semantic` as independently measured packet/transport decomposition.

No DEC-026 smoke, accepted forecast, session protocol/runtime implementation, or DEC-025 campaign followed.

## Next safe action

The immediate work is **evidence correction**, not private-session implementation:

1. Obtain occurrence evidence independently below the diagnostic emitters. Add mandatory failing tests for the two known counterexamples and graceful/repeated close behavior.
2. Finalize each fallback attempt independently and attach traffic class per attempt.
3. Define an honest transport measurement boundary. If retransmission is included, supply independent packet/transport instrumentation rather than socket subtraction.
4. Obtain a fresh independent instrumentation review.
5. Only after acceptance, calculate the frozen semantic floor, both-hop overhead, fixed-window demand, deadline feasibility, and session-memory forecast from a separately named preflight smoke.
6. Stop again if any required input or forecast fails. A passing forecast still requires independent protocol/privacy review before an opt-in prototype.

Do not proceed directly to private sessions, change limits, relax deadlines, hide background traffic, or restart the long campaign to search for a passing result.

## Other unresolved production gates

- **FEAT-001 / K2–K3:** authority/policy/witness recovery remains open. RSO3/RSO4 are rejected and implementation is suspended. Do not restart stopped recovery work without a new owner-authorized model and review.
- **K4:** no independently labeled eligibility/fairness corpus or complete 100-identity quota evidence.
- **K5:** existing reconstruction is 86–97%, known-text identification 100%, and 48/50 labeled negatives were accepted. Current fingerprint approach fails; structural decision required.
- **K6:** cooperating hops linked 32/32. Sparse mixing and scheduled-TLS evidence remain negative/unqualified. Persistent sessions are not an anonymity mechanism.
- **K7:** the integrated candidate currently fails operation/content/network qualification. Physical power is unmeasured; thin memory headroom and relay-global capacity remain open.
- **K8:** no ≥5 independent operators, ≥3 networks, 14-day pilot, supported-platform, NAT/churn/TLS-renewal, or independent deployment evidence.
- **Tauri:** `cargo`, `rustc`, and `rustfmt` are unavailable, so the modified Tauri stdin/wait path has not been compiled or tested.
- **Packet impairment:** deferred. Apple's Network Link Conditioner did not apply the configured delay; the native Network Extension remained unsigned/unactivated. Do not resume provisioning or activation without a separate owner request.

## Verification commands and cautions

Use Node >=24 and the existing lockfile/dependencies. The original environment was macOS on an M3 Pro with Node 24.19.0.

```sh
npm run build
npm run build --workspace=@resonance/app
npm run eval:v04-real-app -- --tls
```

For WSS tests, use the test CA without disabling TLS verification:

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
./node_modules/.bin/vitest run --maxWorkers=1 <focused-test-files>
```

Consult the receipts for exact composed suites and results. Do not infer current acceptance from a historical command or run a stopped campaign.

Use `/opt/homebrew/bin/git` in this environment if the default Git binary fails. Commit only coherent reviewed files; never include unrelated economic artifacts. Preserve all red/failed results and record exact source identity, environment, command, and review status.

## Suggested receiving-session instruction

```text
Read /Users/marcos/Documents/Codex/2026-09-15/i-x20/resonance-v04/CODEX-HANDOVER-2026-12-04.md first, then AGENTS.md and the linked current receipts. Preserve every modified/untracked file. The current feature/client-held-resource-qualification branch is experimental and its final DEC-026 review is REVISE. Do not implement private sessions or run the stopped campaign. Start only with the independent occurrence/per-attempt/transport evidence blockers listed in the handover, with distinguishing tests and independent review. The last green application integration is feature/client-held-discovery at 7d4d0e9. No production/K1–K8 acceptance is supported.
```

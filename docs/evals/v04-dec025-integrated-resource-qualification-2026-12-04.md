# DEC-025 integrated client-held K1/K7 qualification — 2026-12-04

## Outcome

**The integrated candidate failed the local development qualification. The three-nominal/three-burst/30-minute-idle campaign was not started.** This is not production acceptance, K1/K7 passage, or a release decision.

Authorization and unchanged limits are in `delivery/decisions/DEC-025.md`. The last green application-integration source remains `fea6617` (documentation HEAD `7d4d0e9`) on `feature/client-held-discovery`. The experimental runtime/evaluator changes made while diagnosing this failure are preserved separately and are not an accepted replacement candidate.

## Evidence added

- A separate quantitative evaluator now drives actual forked desktop processes with default-on `ClientHeldRuntime`, configured blind admission/managed wallets, five WSS destinations, three WSS entries, fixed derivation/embedding fixtures, exact replay, invalid-admission probes, disk/RSS/network telemetry, and immutable per-connection edge accounting.
- The real cached-model desktop smoke passes with real text, private WSS, no downloads, offline discovery/reply, prepaid ACK behavior, lock/relock persistence, and reread deduplication. Fixed fixtures in the quantitative evaluator do not measure model inference, semantic quality, or model RSS.
- Independent reviews found and corrections addressed conflicting concurrent ACKs, null-network summary coercion, removed real-model offline/relock assertions, channel setup sequencing, and indefinite evaluator quiet waits. The final broad review did not complete (timeout followed by connection failure), so no final independent acceptance is claimed.

## Failed development result

Sanitized evidence: `delivery/results/client-held-integrated-development-smoke-nominal-run-1.json`. Its source is the frozen run at `/tmp/resonance-dec025-smoke-evidence-current.3VWZtw`; all 26 recorded source hashes matched that run. Historical failed artifacts remain under `/tmp/resonance-dec025-*` and are not portable evidence.

- **4/6 submitted operations good**, two deadline-exceeded, one exact-replay retry excluded from good count, zero inconclusive results in this run.
- Publish: one good at 1,783.536 ms; one reached ready on all five relays but exceeded its deadline at 13,386.719 ms.
- Search: both good with all five relay calls and no rejected routes.
- Mailbox: one good at 5,753.047 ms; one timed out at 10,256.866 ms. The failed phases were 2,979.677 ms request plus 7,277.084 ms owner receipt.
- Content: **0/4 good**. Channel setup succeeded, but every attempt received `4008 rate_limited`; no owner grant occurred. Earlier partial-search, content-setup, and transport failures remain preserved history rather than being relabeled.
- Network reconciliation passed: 8/8 edges, 3,231/3,231 connections complete, no coverage mismatches. Total physical traffic was **36,055,286 B**, or **9,013,821.5 B/good operation (8.596 MiB)** against the unchanged **1 MiB/good** limit.
- RSS passed in this smoke: application peak 1,027,080,192 B, aggregate/startup peak 1,915,650,048 B, maximum relay peak 175,079,424 B. These smoke values do not replace the full-cardinality campaign.
- Disk reconciliation, exact replay, invalid-admission rejection, and the protected-decision timing check passed.

A later weighted-scheduler smoke timed out after 1,800 seconds with only a seed artifact. The evaluator's quiet-wait defect was corrected and cleanup verified, but that run has no operation/KPI result and was not counted again.

## Capacity diagnosis

Each fresh private route can require three entry sockets—contact discovery, indirect destination discovery, and private request—plus destination forwarding. In the failed six-operation smoke, 2,619 of 3,231 connections were on entry edges. Routine reconciliation, pending ACKs, content polling, and retries repeat these short-lived flows.

The relay enforces 60 discovery operations per transport IP per fixed 60-second window. On one host, multiple desktop processes and background work share that bucket. Traces showed all entry/destination buckets reaching 60/60. Nested private discovery initially discarded downstream retry timing; bounded retry metadata is now propagated, but accurate timing does not create capacity. One isolated vertical reached a genuine 45,406 ms remaining window against an unchanged 45,000 ms recovery observation.

The cumulative desktop lifecycle is **red (1/4 passing in the final traced run)** despite focused runtime/live/WSS suites and isolated cases passing. This demonstrates a real composed-capacity failure under the existing workload/topology. No timeout, rate limit, quota, privacy rule, or background-traffic accounting was relaxed.

## Stop and next decision

Do not start the long campaign on this failing development candidate. Further same-design retry/pacing rounds would not remove the fresh-discovery cost or make a full 60-second window fit a 10-second operation deadline.

A new attempt needs an owner-authorized, independently reviewed architecture decision that reduces discovery connection demand—most obviously an explicit persistent/private-session design with measured privacy and lifecycle semantics—or a separately justified deployment/topology change. Independent hosts could change shared-IP contention but would not by themselves prove behind-NAT production viability or reduce the per-operation network bytes. Existing K1/K7 limits remain unchanged.

Physical power, packet impairment, FEAT-001 recovery, K4 fairness, K5/K6 privacy, relay-global capacity, independent deployment, K8, production routing, and release remain open.

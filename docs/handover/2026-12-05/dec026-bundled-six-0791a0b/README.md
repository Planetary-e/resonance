# Six primary operations completed before the fourth content offer

**DEC-026 remains NO-GO.** At source `0791a0be3b4978581b7794f0bc9ae2d6367af061` all six original primary operations passed for the first time. The 600-second supervisor then interrupted the evaluator during content admission. It exited 124. A synchronous checkpoint captured the six outcomes before cancellation. The final application result, complete content denominator, exact-replay decision and invalid-admission decision are unavailable for this source. The prior source retains its own two successful content exchanges and replay evidence. [Six-operation checkpoint](checkpoint.json) · [Previous run](../dec026-bundled-six-0185e9a/README.md)

| Original offer | Time from active submission |
| --- | ---: |
| 0 · publish | 2.388 s |
| 1 · search | 0.867 s |
| 2 · mailbox | 6.816 s |
| 3 · publish | 2.208 s |
| 4 · search | 0.843 s |
| 5 · mailbox | 6.720 s |

Both publications passed five-store verification. Both mailbox operations passed durable delivery and sender ACK within ten seconds. Each mailbox observation exceeded the six-second warm p95 target. Six observations do not establish profile percentiles.

## Why the content run stopped

Setup and primary work took 374.073 seconds. Replay quiet took another 60.006 seconds. Content spent 135.632 seconds waiting for offered capacity. On the fourth offer, the entry with 29 current admissions could not accept a reservation for 35 more under its 60-unit limit. Its observed window still had about 20.2 seconds to run when the supervisor stopped the measurement. The fourth exchange had yet to begin. The first two reached grant verification. The third received an owner request and entered its failure path after a 14.533-second grant/receive phase. That duration covers multiple operations. [Independent cutoff analysis](../dec026-0791-cutoff/README.md)

The owner had emitted 64 distinct paid application frames by the third grant, matching the 64 tokens issued. The observed categories were 35 mailbox, 14 content, 10 search and five publication. At load completion it had emitted 25. During two waits alone it emitted another ten mailbox and seven content frames. The original run did not persist its wallet balances at interruption. A separate configured-WSS control distinguishes exact funded retries from a fresh grant with zero eligible tokens. A healthy five-destination scan for each mailbox also exceeds the fixed inventory at the frozen workload size before idle work or content. [Configured control](../../../evals/dec026-configured64-content/README.md) · [Full workload calculation](../dec026-owner-funding/README.md)

## Resource and accounting results

Independent native packet replay assigned all 7,316 directions, measuring 35,654,038 workload IP bytes. The original strict audit retained eight unmatched directions. The message ledger reconciled across all eight relays and four desktops over the observed interval. Relay socket accounting measured 31,906,628 bytes including 22,699,844 semantic bytes. Local byte coverage passed for each desktop. Packet and message accounting have different boundaries. [Physical reproduction](physical/README.md) · [Message reconciliation](checkpoint.json)

Aggregate RSS peaked at 1,041,059,840 bytes over 13 sampled processes. The original classifier missed JITless workers. A separate analysis using process creation records estimated 2,055,950,336 bytes at this one sample for 16 desktops, eight relays and the parent. Phase maxima and burst measurements remain open. Three kernel tasks were charged where the original census identified two. A later boot-only control reproduced an adopted esbuild zombie and restored consistency by reaping its verified exited child. The historical third task remains unidentified. [Memory analysis](../../../evals/v04-dec026-memory-0791-2026-12-05.md) · [Boot-only control](../../../evals/v04-dec026-prerequisite-lineage-2026-12-05.md)

## Reproduction

The captured tree was `b37f16cb2d666d5400c724ebcb2c6e611afa9e22`. The control used the isolated patched ws 8.23.1 base, four desktops and eight relays. The original command was:

```sh
bash scripts/run-dec026-native-preflight.sh --execute --bundled-native --publication-contacts --content-handoff --scoped-content-status --jitless-workers --identity-kdf-lane
```

The packet receipt and cutoff analysis have offline verification commands at their respective links. The earlier image build at `036003f` stopped on a dependency-lock mismatch before running the evaluator.

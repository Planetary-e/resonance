# Independent physical receipt: cutoff six

Frozen source: `0791a0be3b4978581b7794f0bc9ae2d6367af061`. The evaluator reached its cutoff and exited 124. This receipt is deliberately nonqualifying; there are no completed operation records here and no inferred denominator or application success. Root maintains the separate operation-level receipt.

The independent native replay closes all 7,316 captured directions with 35,654,038 mapped workload IP bytes. The original strict audit remains red with eight unconsumed directions. Projection replay is identical to the full private original for both complete strict and native audit results. Native physical closure does not repair the strict failure, missing application outcomes, semantic coverage or ownership evidence.

Capture ownership bounds remain incomplete: both namespace censuses report three kernel tasks rather than two. All four desktop roots and eight relay roots report stopped; the final memory census reports zero live members. The observed aggregate RSS peak is 1,041,059,840 bytes over 13 members, but 918,605,824 bytes are attributed to unknown role at that sample. Do not interpret the zero desktop/relay role columns as zero actual memory consumption. The exported partial semantic relay ledger is valid; the absent full application result/local semantic ledger is not promoted to full semantic PASS.

Only whitelisted native/local edge counters, loopback transport tuples and packet headers are retained. The projection omits protocol events, application payloads, wallet material and identifiers. The manifest contains full private input SHA-256 values and public archive hashes. No raw application log or protocol observer stream is published.

Reproduce from repository root:

```sh
python3 scripts/dec026-public-physical-receipt.py verify docs/handover/2026-12-05/dec026-bundled-six-0791a0b/physical
```

The export was built offline with `build PRIVATE_RUN FRESH_OUTPUT`; neither command starts a workload or inspects an active container. `summary.json` retains `overallPass: false`, `qualificationEligible: false`, evaluator exit 124 and incomplete ownership bounds.

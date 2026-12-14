# Resonance evaluation corpus

Start with the capability below, open the historical result, and select the corresponding test or evaluation driver. [The inventory](inventory.tsv) indexes individual versions by Git blob ID. The [20 formal evaluation cases](../delivery/evals/cases.json) define workloads, judges and evidence requirements. The [acceptance KPIs](../docs/developers/v0.4-acceptance-kpis.md) define thresholds. A passing component test establishes only the behavior it exercises.

| Capability | Historical evidence to start with | Comparison to preserve |
| --- | --- | --- |
| K1 · Publication, search, mailbox delivery and consent | [Paid delivery, inaccessible singleton and desktop controls](../docs/handover/2026-12-07/dec026-partial-outage/README.md) | Compare good operations over all original offers, warm and impaired latency, distinct placements and exact recipient ACK. Keep recovery past deadline separate. EVL-001, 016. |
| K2 · Durable recovery and exact retry | [Local fault qualification](../delivery/results/client-held-local-fault-qualification.json), [rejected RSO5 run](../delivery/results/RUN-RSO5-001.json) | Same fault schedule, prior state, durable boundaries, original pins and physical byte caps. Check loss, duplicate spends and resurrected withdrawals. EVL-002–003. |
| K3 · Authority, witness and policy changes | [Witness replacement](../docs/evals/witness-reconfiguration-2026-10-01.json), [policy archive](../docs/evals/v04-policy-archive-integration-2026-10-18.md) | Match transition count and membership model. Record revocation latency, stalled transitions and behavior after restart. EVL-004–005. |
| K4 · Anonymous admission, quotas and fairness | [Three-run protected-admission receipt](../delivery/results/protected-admission-three-run-receipt.json), [review](../docs/evals/v04-dec025-protected-admission-review-2026-11-25.md) | Preserve issued/spent inventory and rate windows. Eligibility error, equal-entitlement fairness and the 100-identity case need separate measurements. EVL-006–007. |
| K5 · Matching, fingerprint privacy and epoch migration | [Real fingerprint results](../docs/evals/scoped-fingerprint-real-2026-10-18.json), [bilingual corpus and provenance](../docs/developers/v0.4-fingerprint-evaluation.md) | Match data hash, model, scope and threshold. Report recall, precision, false positives and disclosure independently. One historical fixture accepted 48 of 50 negatives despite 0.96 Recall@5. EVL-008–010. |
| K6 · Observer privacy and private transport | [Private adversary exercise](../docs/evals/private-adversaries-2026-10-18.md), [mix timing](../docs/evals/private-mix-2026-09-29T14-09-59-545Z.md) | Preserve observer access, busy/sparse conditions, collusion and traffic schedule. Compare linkage and activity detection alongside latency and cover cost. EVL-011, 015. |
| K7 · Device, relay and network cost | [Embedding resources](../docs/evals/embedding-resources-2026-10-18.md), [DEC-026 mixed workload](../docs/handover/2026-12-07/dec026-partial-outage/selector-workload.json) | Freeze hardware, duration, denominator and accounting boundary. Separate measured bytes, modeled recovery, process memory and physical energy. EVL-012–013, 019. |
| K8 · Independent volunteer operation | [Availability feasibility](../docs/evals/service-availability-feasibility-2026-10-18.md), [pilot procedure](../docs/testing/v0.3-beta-pilot.md) | Track operator/network independence, downtime and wall-clock duration. A local feasibility test supplies no 14-day pilot result. EVL-014, 017. |

For original component benchmarks (embedding startup/latency, HNSW, LSH, crypto, store, channel and end-to-end flows), consult the [benchmark implementations](../packages/eval/src/benchmarks) and the [dated reports](../docs/evals). EVL-018 and EVL-020 cover human governance and claims review. Evidence across multiple capabilities can be found under several tags. Entries labeled `shared` include early generic benchmark reports.

## K1, K6 and K8 · consented connectivity

Run the [Linux network lab](connectivity/run.py) separately from smoke tests.
The [lab report](../docs/evals/v06-connectivity-lab-2026-12-14.md) defines the faults,
observed routes and timing boundaries. The [field matrix](../docs/evals/v06-connectivity-2026-12-14.md)
requires independent operators and devices.

```sh
python3 eval-corpus/connectivity/run.py > /tmp/connectivity.jsonl
python3 eval-corpus/connectivity/run.py handover turn-outage > /tmp/subset.jsonl
python3 -B -m unittest discover -s eval-corpus/connectivity
python3 eval-corpus/catalog.py list connectivity --capability K1
```

## Use the harness

With the repository's Node toolchain, installed lockfile dependencies and built workspace packages, run these from the root of the candidate checkout:

```sh
python3 eval-corpus/smoke.py K1 K5
python3 eval-corpus/smoke.py --json /tmp/resonance-smoke-new.json
python3 eval-corpus/catalog.py list --capability K5 --kind report-or-notes
python3 eval-corpus/catalog.py list route-visibility --location checkout
python3 eval-corpus/catalog.py show FULL_BLOB_ID > /tmp/original-receipt.json
```

The smoke panel runs eight bounded existing suites, one per capability. [Baseline at 53bec64f](smoke-baseline.json) records all 56 test outcomes. The [development baseline](development-smoke-baseline.json) records 56 passing cases on development commit `de51a006` with the restored harness. Run heavy campaigns individually using the prerequisites and stop rules in their evidence reports. No historical campaign is automatically replayed.

Compare a new receipt with a compatible saved result. For example, with the same quality schema, record order, units and population:

```sh
python3 eval-corpus/compare.py docs/evals/scoped-fingerprint-real-2026-10-18.json candidate.json \
  /quality/0/recallAt5 /quality/0/falsePositiveRate \
  --match /datasetSha256 --match /model --match /dtype --match /threshold --match /quality/0/scope
```

The output gives both values and their signed difference. Add matching fields for any changed evaluator, seed, hardware, duration or denominator relevant to your comparison. Record incompatible workloads as separate baselines. Preserve raw receipts, failed attempts, source identity, command, workload, units and interpretation beside each new report.

## Inventory and custody

The first collection scans all locally referenced Git history and all linked worktrees. It covers the evidence roots under `delivery/results`, `delivery/evals`, `docs/evals` and `docs/handover`, selected developer methods, testing docs, package tests, evaluation sources and scripts. Rows represent **path/content versions**. A run can produce many rows; code, fixture, plan or forecast rows do not prove execution. The original source controls its verdict. Capability tags are filename-based discovery aids; search by path too. The inventory does not cover discarded temporary files, external CI logs or data absent from these sources.

- **checkout** means the baseline commit contains that version.
- **history** means a reachable historical commit supplies it.
- **local** means a linked worktree supplied an additional readable version.
- **unreadable** records a discovered path whose contents could not be collected. The original v0.4 worktree includes root-owned, owner-read-only receipts. Their results are unknown.

The local portable supplement at `eval-corpus/local/supplement.tar.gz` stores historical and worktree-only content missing from the baseline tree, once per blob. It is intentionally excluded from Git because local evidence can include private diagnostics. Keep a copy with the baseline checkout and inventory when transferring the complete corpus. Git alone can retrieve committed blobs while their history is available. To refresh after retaining new results, run `python3 eval-corpus/catalog.py build` then `python3 eval-corpus/catalog.py verify`. Keep the prior supplement available during refresh.

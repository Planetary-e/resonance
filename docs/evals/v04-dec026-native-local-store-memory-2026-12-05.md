# DEC-026 native in-memory LocalStore diagnostic

Default-off experimental control, not a release default or a resource qualification. Source base c928a37 plus the source hashes retained in each receipt. Same Node 24.19.0 Linux arm64 image/dependency lock as the preceding configured launch controls. The original TSX/WASM four-desktop/eight-relay process tree independently reached 2,776,682,496 bytes during startup; these different reduced candidates do not replace that failure.

## Mechanism and compatibility

`RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE=1` selects Node's `DatabaseSync(':memory:')` with `serialize`/`deserialize`. Missing snapshot APIs fail closed. SQLite never receives a filename. Existing LocalStore field encryption, public metadata, signed publication bytes, schema migrations, transactions and snapshot `writeFileSync` persistence remain authoritative. There is no plaintext temporary database, WAL, extra disk file, or reduced persistence frequency. This preserves existing persistence semantics; it does not add crash atomicity or fsync guarantees absent from the baseline.

The adapter implements only LocalStore's actual SQL surface, not a general sql.js replacement. Both engines use foreign-key enforcement after opening. Default sql.js remains unchanged and is still imported; its WASM memory is instantiated only when selected. Native statement objects are garbage-collected after iterator release; API compatibility alone does not establish a bound on native heap. Node native snapshots are an experimental runtime capability, so compatibility here is limited to the exact tested Node version.

Host tests: 33/33 under native and default selection, including actual encrypted items, embeddings, matches, publication keys/records; both-direction write/read/reopen; unchanged existing ciphertext; wrong keys; real publication transaction rollback; preexisting schema-v1 encrypted item migration to v5 and reopening in the other engine; future schema/corruption rejection without file replacement; unavailable snapshot API. Root build passes. Linux's frozen first control ran the earlier 31/31 suite before the two additional v1 migration cases were added. No claim that every possible historical SQLite file has been certified.

## Isolated stage attribution

[Isolated receipt](../handover/2026-12-05/dec026-native-local-store/isolated.json) runs fresh independent WASM/native/native/WASM processes, all with `--max-old-space-size=64 --max-semi-space-size=1 --optimize-for-size`. It imports actual compiled LocalStore/core, opens a real encrypted-fields file, writes a real item and signed publication, closes/reopens and verifies exact content, then retains a 150ms observation without forced GC. Key and private content stay in memory or existing encrypted fields; receipts contain numeric memory only.

| Stage | WASM arms | Native arms |
| --- | ---: | ---: |
| Open minus imported RSS | 22,368,256–22,827,008 B | 3,313,664–3,330,048 B |
| Settled RSS after write/reopen | 96,006,144–110,407,680 B | 74,788,864–74,813,440 B |
| Full child lifetime | 264–294 ms | 254–264 ms |

The removed external-minus-arrayBuffers increment is about 22.15MB, consistent with the previously identified 338-page sql.js initial WASM memory. This causal engine comparison supports SQL initialization as a substantial contributor; RSS, external memory, private memory and heap are overlapping measures, not additive allocations. Later WASM RSS movement shows collection/allocator effects; do not treat the largest paired difference as a fixed per-process saving.

Parent samples `/proc/PID/smaps` every 10ms; exact child stage snapshots are separately retained. Sampled peaks can miss short activity and can be below a stage snapshot. Child-only attribution excludes app/authentication, KDF, policy/issuer, relays, workload, model and parent. It is not a desktop footprint forecast.

## Reproduction

Use a fresh source archive and matching installed dependency lock; run `npm run build`, then both environment selections with `npx vitest run --config scripts/dec026-native-store.config.ts`. On the pinned Linux runtime, choose a fresh candidate output path (never an archived receipt):

```sh
DEC026_STORE_OUTPUT="$(mktemp /tmp/dec026-store-candidate.XXXXXX.json)" node scripts/dec026-store-memory.mjs
```

The control stages existing compiler output, preserving workspace layout and external dependencies. The recorded stage digest describes copied files, not an independently enumerated deployment proof. Source hashes are retained. The isolated control writes only its explicitly selected fresh output; committed measured rows must not be overwritten on reproduction.

Independent read-only review found no blocking current-interface issue. The final adapter restores the default file-read-after-sql.js-initialization ordering; frozen measured source had read the file immediately before that await. This correction was host build/test verified, and its source delta is not retroactively substituted into the measured receipt. Both measured arms use exclusive store ownership.

## Matched real configured desktop pair

[Configured receipt](../handover/2026-12-05/dec026-native-local-store/configured.json) and [validated conditional forecast](../handover/2026-12-05/dec026-native-local-store/forecast.json) retain two independent desktop processes/stores/keys, a real entry and destination, trusted private WSS, real native identity KDF (unchanged 64MiB/3-pass parameters), real signed policy and 64/256 blind token imports. Both arms use the same minified workspace bundle, external dependency closure, size64 flags and concurrent authentication. Only the explicit LocalStore backend differs. Authentication rejection, policy/import, simultaneous real private searches, lock/token invalidation and unlock of persisted identity all pass. No OOM, observer sampling error or PID reuse. Real model is the original fixture fixed embedding in both arms; no full campaign.

| Stage (smaps RSS) | WASM owner / requester | Native owner / requester |
| --- | ---: | ---: |
| READY | 77,156,352 / 77,393,920 B | 77,565,952 / 77,193,216 B |
| Configured | 106,577,920 / 109,056,000 B | 86,691,840 / 89,907,200 B |
| After real searches | 109,518,848 / 111,403,008 B | 90,804,224 / 93,802,496 B |
| After lock/reunlock | 109,518,848 / 111,988,736 B | 90,804,224 / 92,438,528 B |

Thus SQL replacement saves about 19–20MB at configured stage in this pair, not the whole previous 25–45MiB increment. Native configured anonymous resident memory is 34,471,936/37,695,488B; heap used is 14,462,448/14,825,216B. After actual work anonymous memory grows to 38,576,128/41,590,784B. These overlapping quantities cannot assign the residual to one library. READY already occupies roughly 77MB, so further loaded-code/import-graph attribution is more justified than assuming SQL alone reaches the target.

Before desktop fork to both configured was 78.30s WASM / 77.14s native; first real work completed 78.86s / 77.53s. Entire arm clock including shutdown was 79.26s / 77.87s. Issuance remains the control's sequential per-desktop issuer, not the evaluator's eight-token production batch. Actual search durations were 525/561ms WASM and 371/388ms native, individual observations, not a latency qualification.

Whole reduced observed peak including its variable controller was **651,399,168B WASM versus 678,219,776B native**. This experiment does not demonstrate a lower total peak. Maximum sample gaps were 502.53/276.53ms despite the requested 50ms timer, so no hard transient bound is claimed.

Linear replication of checkpoints to 3 entries + 5 destinations + 8 owners + 8 requesters (not an actual 24-process run) gives native configured 2,017,488,896B before parent, leaving 129,994,752B; after search it gives 2,104,926,208B, leaving only 42,557,440B. That cannot accommodate the separately observed 194–246MiB evaluator parent, even before additional workloads/pools. Under this conditional after-search model, another 10,054,144–13,462,016B per desktop, or equivalent savings elsewhere, is necessary merely to fit that parent. It is not sufficient headroom for missing transients or load.

Configured reproduction uses a fresh source archive and `candidate-source.json` as in the preceding launch controls, then:

```sh
candidate_dir=$(mktemp -d /tmp/dec026-store-configured.XXXXXX)
DEC026_LAUNCH_MODES=bundled-size64,bundled-size64 \
DEC026_KDF_BACKENDS=native,native DEC026_INIT_MODES=concurrent,concurrent \
DEC026_STORE_BACKENDS=wasm,native DEC026_LAUNCH_OUTPUT="$candidate_dir/result.json" \
node scripts/dec026-launch-memory.mjs
python3 scripts/dec026-store-memory-report.py "$candidate_dir/result.json"
```

The retained source hashes identify the measured pre-ordering-correction snapshot. Final source preserves default read ordering as described above; do not overwrite measured hashes with final file hashes. The control is not a production launcher or a default backend change.

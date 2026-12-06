# DEC-026 configured import-graph experiment

Experimental staged build profile only, based on cb448d2. No production source defaults, wire protocol, admission limits, KDF parameters or diagnostic observer are changed. This follows the native LocalStore control; both configured arms select native identity KDF and native in-memory LocalStore with the same size64 flags.

## Candidate build

The existing workspace-only minified bundle leaves third-party packages external. The candidate also bundles the installed JavaScript crypto dependency graph (`@cloudflare/*`, `@hpke/*`, ASN.1/rfc4648/quicvarint/pvutils/pvtsutils/sjcl/tslib). Native modules and asset-bearing packages remain external, including ws, sql.js, hash-wasm and transformers. No package is upgraded or replaced. Original module URLs remain attached to asset-resolution expressions; a Node createRequire banner supports the bundled CommonJS dependency branches.

Two exact staged named-import replacements eliminate unrelated barrel evaluation: the relay fixture's `IntegratedSemanticEventSink` resolves to its original leaf module, and the evaluator parent's `LeasedIndexStore` resolves to its original leaf module. Failure to find the expected source import aborts the build. All sink instances, prototype hooks, authentication and telemetry stay in the entry graph. The production files are not edited. This is a build candidate, not an instruction to change the normal evaluator launch silently.

No unexpected transformer/model initialization was established: the existing core embedding engine already imports transformers lazily. We do not count removal of model weights or actual inference costs as a saving. Likewise, the authorized fixed-embedding fixture remains unchanged.

## Actual evaluator import stage, separately measured

[Parent import receipt](../handover/2026-12-05/dec026-import-graph-memory/parent-imports.json) executes the actual evaluator's static import graph in three fresh independent Linux processes, stopping immediately before its original `parseArgs` call. Original later code remains in the compilation graph, so its dependencies are retained. The probe sends only numeric memory, then exits without arguments/setup, relays, issuer pool or workload. All arms use size64 flags. This isolates module-entry cost; it does not measure a configured parent or justify subtracting a constant from the observed 194–246MiB parent.

| Parent import profile | RSS | Heap used | Fork to probe |
| --- | ---: | ---: | ---: |
| Existing compiled JS | 80,945,152 B | 19,143,800 B | 145.48 ms |
| Existing workspace minified bundle | 71,901,184 B | 11,453,584 B | 68.84 ms |
| Candidate dependency/leaf graph | 61,218,816 B | 7,563,024 B | 44.65 ms |

Candidate versus workspace-bundle RSS is 10,682,368B lower. Anonymous resident memory is 19,144,704 versus 23,293,952B; file-mapping RSS is 42,340,352 versus 48,873,472B. These categories overlap with heap/private accounting and must not be added as independent savings. They are single controlled observations, not population or transient bounds.

The candidate evaluator output is larger (382KB versus175KB), because dependency code moves inside the file, while the actual imported graph is smaller. Bundle file size alone is not a resident-memory predictor.

## Limits and reproduction

The stage manifests describe copied compiler output; runtime identities are supported for the exercised paths, not arbitrary future computed imports. The normal evaluator still has its original fork/tsx defaults. No native packet/semantic qualification or full normal `--session-preflight` workload is established by these reduced controls. No all-path equivalence or release activation is implied.

Use a fresh compiler output/archive and exact dependency lock. On the pinned Linux Node24.19 runtime:

```sh
candidate_dir=$(mktemp -d /tmp/dec026-graph-candidate.XXXXXX)
DEC026_PARENT_IMPORT_OUTPUT="$candidate_dir/parent.json" node scripts/dec026-parent-import-memory.mjs
DEC026_LAUNCH_MODES=bundled-size64,bundled-graph64 \
DEC026_KDF_BACKENDS=native,native DEC026_INIT_MODES=concurrent,concurrent \
DEC026_STORE_BACKENDS=native,native DEC026_LAUNCH_OUTPUT="$candidate_dir/configured.json" \
node scripts/dec026-launch-memory.mjs
python3 scripts/dec026-graph-memory-report.py "$candidate_dir/configured.json"
```

As for preceding launch controls, supply the source archive's `candidate-source.json`. Never replace archived receipts with reproduction output. Parent-import measurement excludes its driving controller; configured reduced observations explicitly include their controller, which is not the actual integrated evaluator.

## Real configured comparison: most READY saving is deferred cost

[Configured receipt](../handover/2026-12-05/dec026-import-graph-memory/configured.json), [validated conditional totals](../handover/2026-12-05/dec026-import-graph-memory/forecast.json), and [source identity](../handover/2026-12-05/dec026-import-graph-memory/source.json) retain the matched independent desktop/relay pair. Root build and all real control categories pass: separate identities/stores, unauthenticated API rejection, unchanged native KDF, real policy and 64/256 token imports, simultaneous private trusted WSS searches/admission, lock/token invalidation and persisted identity unlock. No OOM, sampling error or root-PID identity change.

| smaps RSS stage | Workspace owner / requester | Candidate owner / requester |
| --- | ---: | ---: |
| READY | 77,307,904 / 77,598,720 B | 68,136,960 / 68,022,272 B |
| After actual init | 82,546,688 / 83,238,912 B | 79,904,768 / 79,355,904 B |
| Configured | 87,371,776 / 87,924,736 B | 86,077,440 / 88,391,680 B |
| After real searches | 90,611,712 / 91,058,176 B | 87,425,024 / 90,730,496 B |
| After lock/reunlock | 90,615,808 / 93,769,728 B | 87,425,024 / 89,743,360 B |

The 9.17–9.58MB READY difference does **not** survive actual init/unlock. Configured owner saves 1.29MB and requester is 0.47MB higher; after real work the differences are 3.19MB/0.33MB. Most deferred cost arrives during init/unlock, before policy/import. Native code pages, allocator and JS memory overlap; no exact residual library attribution is claimed. After real search candidate heap-used is 13.87/15.32MB and anonymous resident 35.12/38.49MB; the remaining approximately 52MB consists largely of file-mapped resident pages and other mappings under the gate's per-process RSS accounting.

Relay READY entry/destination RSS is78,626,816/79,609,856B workspace versus76,419,072/77,406,208B candidate. After real searches it is83,902,464/81,489,920B versus78,921,728/79,560,704B. This is a modest measured relay reduction, not removal of authentication, routing or diagnostics.

Before desktop fork to first actual work completion: 76.71s workspace /76.67s candidate; full arm including teardown 77.09s/77.00s. Search API observations were 469/473ms versus 438/502ms. These individual outcomes do not demonstrate a general latency improvement. Sequential control issuance remains included and is not the evaluator's eight-token issuer batch.

Whole reduced observed peak including the variable driving controller increased 684,806,144→719,462,400B. Requested 50ms sampling had maximum gaps 467.59/297.67ms. No hard peak or whole-process improvement is claimed.

Conditional linear 24-role totals (3 entries, 5 destinations, 8 owners, 8 requesters; before the actual evaluator parent) are:

| Phase | Workspace | Candidate | Candidate remaining to 2GiB |
| --- | ---: | ---: | ---: |
| READY | 1,858,932,736 B | 1,690,759,168 B | 456,724,480 B |
| Configured | 2,009,800,704 B | 1,986,314,240 B | 161,169,408 B |
| After real searches | 2,088,701,952 B | 2,035,130,368 B | 112,353,280 B |
| After lock/reunlock | 2,111,180,800 B | 2,029,920,256 B | 117,563,392 B |

The configured/active margins still cannot accommodate the separately observed 194–246MiB actual parent, let alone its pool, stored workload/model and startup overlap. Even optimistically treating measured roles as representative, after-search needs another 5,691,904–9,099,776B per desktop equivalent merely to fit that parent. The import-only parent difference cannot be assumed to persist after issuer/network work. No passing forecast follows.

The useful conclusion is narrower: native SQL removed a retained allocation; this graph profile mainly defers startup costs and offers modest active-role savings. It is not a sufficient replacement for measuring configured parent/issuer retention and actual charged initialization overlap. No additional unintended development dependency was established in the selected runtime graph; prior TSX removal is a separate measured change.

The frozen bundle metadata retains the inherited legacy `kind: tree-shaken-workspace-only` label even for candidate rows; `compactGraph: true` and `thirdPartyDependencies` identify the actual candidate behavior. Final tooling corrects that label prospectively. This metadata-only correction is not substituted into frozen source hashes.

Independent read-only review found no blocking issue for the stated reduced paths. Additional build limits: the createRequire banner resolves dynamic relative requires from the bundle entry, so exercised bare/static branches do not certify arbitrary dynamic requires; original-URL preservation applies to `.js` inputs only, not all asset extensions. The stage copy manifest is not independent final-tree enumeration. No reviewer VM/test run was performed.

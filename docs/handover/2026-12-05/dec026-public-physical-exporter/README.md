# Reusable offline public physical receipt

`scripts/dec026-public-physical-receipt.py` exports a minimal reproducible physical receipt from a completed private run. It never starts a socket, container or workload. All outputs remain nonqualifying, and `overallPass` is always false. A native physical pass does not imply runtime, semantic, memory or forecast acceptance.

The exporter reuses `project` and `check_replay` from `dec026-physical-projection.py`. Before public replay data is emitted, it compares the **entire** strict diagnostic and native result for original private edges versus typed public edges. It also projects packet metadata to exact header/count fields and requires the entire replay to remain identical with those public headers. The published reports are regenerated from public inputs only. Unknown fields in any input cannot flow through a raw recursive copy.

The seven reproducible products are the projected `edges.json.gz`, header-only `packet-metadata.json.gz`, sanitized `result.json` capture input, `strict-audit.json.gz`, `native-audit.json.gz`, `summary.json` and `manifest.json`. The manifest preserves complete stored/decoded SHA-256 provenance for original private inputs and selected application artifacts, plus source hashes. Original raw edges, observer events, keys, digests, application bodies, signed identities, source logs and credentials are omitted. Only synthetic loopback transport tuples and kernel sequence/header metadata needed for physical replay remain.

The summary keeps original supervisor native/strict verdicts separate from newly replayed verdicts. For example, the old `73f433a` supervisor failed while the independently repaired native proof closes all 3,642 directions; that disagreement remains visible. Strict unconsumed directions are labeled separately from native unconsumed directions. Source-reported operation counts are also separate from counts recomputed over fixed-enum operation rows. These application outcomes are reported by the frozen evaluator; their signatures are not exported or reverified by this physical tool. Unknown process closure, missing artifacts and unavailable memory samples stay unknown.

A fresh incomplete directory produces an explicit partial receipt. It cannot inherit evidence from a prior trace. A complete capture whose proof fails produces a reproducible `physical-rejected` receipt. The exporter never allocates unmatched bytes or drops problematic rows to obtain a pass. If typed projection/replay is unavailable, no raw fallback is published and the receipt stays partial. Output directories must be fresh and empty.

## Offline use

```sh
python3 scripts/dec026-public-physical-receipt.py build PRIVATE_RUN FRESH_PUBLIC_OUTPUT
python3 scripts/dec026-public-physical-receipt.py verify FRESH_PUBLIC_OUTPUT
```

Both commands accept `--audit-scripts PATH` for the frozen repository's `packages/eval/scripts`. Audit and exporter hashes in the manifest identify the exact recipe. Verification checks every product hash, revalidates the public header/native projection and reproduces both full archived audit objects. Nothing in either command starts the workload.

A prior public physical receipt can test the exporter without any private application data:

```sh
python3 scripts/dec026-public-physical-receipt.py build docs/handover/2026-12-05/dec026-native-six-73f433a /tmp/dec026-public-73f433a
python3 scripts/dec026-public-physical-receipt.py verify /tmp/dec026-public-73f433a
```

This physical-only source lacks the private operation artifact and modern process metadata. Those fields remain unavailable; the exporter does not reconstruct them from packet sizes or earlier narrative reports.

## Controls

Four unit tests cover fresh incomplete/malformed sources, an exit-124 result, no stale trace borrowing and rejection of nonempty output. Retained real-input controls compare original and public strict/native results on `16fa74e`, preserve `290ef71`'s physical failure, and replay `73f433a`'s 3,642 directions / 18,602,990 workload IP bytes. Injection controls put a sensitive sentinel into every unknown edge/event/key field, packet metadata, result and operation artifact; no public product contains it. A single observed record remains a single record; six offered records plus a separate exact retry keep the original six-offer denominator. Tampering invalidates public verification. [Controls](controls.json)

```sh
python3 -B -m unittest discover -s scripts -p 'test_dec026_public_physical_receipt.py' -v
python3 scripts/test_dec026_public_physical_receipt.py --retained-control PRIVATE_COMPLETE_RUN --rejected-control PRIVATE_REJECTED_RUN
```

The new six-operation source is audited only after its result files are finalized. No active-container interrogation is part of this exporter or its controls.

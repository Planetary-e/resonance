# Publication write/readback ordering control

Source: `8c9b6f8`. Offline only; no production, evaluator, rate, or wire-protocol changes. This rejects an equivalence claim, not every possible future publication contract.

## Result

The existing new-publication path first reads all five replicas, submits missing writes concurrently, waits for all submissions to settle, and then creates a fresh signed query and reads all five again. An eager per-replica write plus exact readback moves that final observation before the submission barrier. Valid changes during a slow sibling submission distinguish the contracts:

| Fast replica changes before slow sibling settles | Existing post-barrier read | Eager inline read |
| --- | --- | --- |
| No change | ready, original | ready, original |
| Valid higher semantic revision | waiting, successor | ready, original |
| Valid withdrawal | withdrawn, withdrawal | ready, original |

Five tests exercise 15 scenarios using actual independent relay stores, encrypted local stores, signed operations, signed query/answer validation, ownership rejection and query binding. A refusal remains isolated to its replica. A lost compound response leaves its write outcome unknown; the ordinary final query recovers evidence without replaying the write. Local `ready` is not an all-five acceptance claim. This is an ordering model, not an implemented compound handler or a real wallet-spend test. All modeled actions stay within one original signed 10-second budget; this does not establish a global baseline runtime deadline.

The existing contract is not an atomic global snapshot: mutations after an individual final read can still be missed. Its narrower, observable property is that final queries start after all submissions settle. The signed query created after that barrier cannot be predicted as exact bytes inside an earlier request.

## Size and fixed-window scenarios

The retained V8 input records its source artifact hash, complete ledger status and exact signed-body length histograms. Submit requests span 1219–1817 bytes, replies 312–320; lookup requests are 1150 bytes, replies 338–1378. The size model packs synthetic opaque bytes of those lengths, preserving separate inner frames, through current private envelope encoding. It does not claim to implement signatures, admission proofs or a new batch schema.

Maximum packed request is 4034 bytes (only 62 bytes below the 4096 bucket), maximum reply 2343. Current fixture-format both-hop application DATA is 50026 bytes per exchange. Fifteen exchanges cost 750390 bytes; ten hypothetical exchanges cost 500260, a 250130-byte reduction. Restoring five required post-barrier reads returns to 15 exchanges and increases search admission actions from 10 to 15. Baseline and hypothetical inline paths each require five fresh write and ten fresh search actions.

These are DATA-format scenarios, not TLS, socket, packet, RSS or latency measurements. A compound handler does not exist. Under conservative charging for both inner actions, fresh single-entry entry/destination charges would be 35/25 versus baseline 45/30. With existing bounded publication contact reuse, the corresponding scenarios are both 25/20: this does not establish a quota improvement beyond that contact optimization. Lower per-frame compound charging is unapproved.

Independent entry selection also limits packing: retaining a separate random draw for each logical RPC permits a common carrier only when both draws match. One entry permits all five pairs; three uniform independent entries permit an expected 5/3 pairs and 83376.67 bytes saved, not the all-five saving. These are expectations, not measured route draws.

## Alternatives and recommendation

Skipping final reads at initially exact or immediately acknowledged replicas has the same stale-evidence counterexample. An arbitrary server delay cannot establish the actual submission barrier. Restoring the final reads preserves the tested ordering but removes the exchange-count saving.

A client release after the barrier could carry fresh exact signed queries over held per-destination connections, preserving 15 semantic requests and both admissions. The current relay closes a private connection after one reply, so this needs a new transport lifetime and is outside this offline work. Any future control must retain the original deadline, independent entry draw, per-destination fault isolation, stop/withdrawal guards and no automatic write replay. It is not approved here.

No equivalent reduction of the full 15-RPC new-publication path was established. Adopting “exact at each replica’s own write/read time” instead requires an explicit contract decision. The unchanged post-barrier reads should remain under the current contract.

## Reproduction

Run from this checkout; use fresh output paths, preserving archived receipts:

```sh
candidate=$(mktemp /tmp/dec026-readback.XXXXXX)
DEC026_READBACK_OUTPUT="$candidate" npx vitest run --config scripts/dec026-publication-readback.config.ts
node --import tsx scripts/dec026-publication-readback-size-model.ts > "$(mktemp /tmp/dec026-readback-size.XXXXXX)"
npm run build
```

Validation: 5/5 tests, 15 ordering scenarios, size-model assertions and root TypeScript build passed. Retained artifacts are under `docs/handover/2026-12-05/publication-readback-model/`; their source hashes identify the measured code. No network connections were opened.

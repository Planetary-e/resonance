# DEC-026 desktop handoff opt-in — December 5, 2026

Frozen baseline: a7a11f9 plus the reviewed one-shot handoff 0d5cd80 (cherry-picked
as 2a13521). Use the existing first configured desktop lifecycle, unchanged
assertions and timeouts, with explicit experimental flags only. No campaign or
session is authorized by this control. Runtime selection, transport outcomes and
safe fallback are retained as fixed labels/numeric counts without message,
channel or destination identifiers. Transport outcomes are not registration or
complete byte coverage. Preserve the first failure if the integrated status
barrier waits through P2 rather than making durable P1 promptly visible.

Opt-in requires RESONANCE_EXPERIMENTAL_CONTENT_HANDOFF=1 in the desktop process
and an explicitly enabled relay. The controlled lifecycle sets these only with
RESONANCE_TEST_CONTENT_HANDOFF=1. Ordinary app and fixture behavior remain off.

The first frozen run at 6addb82 failed the second-request owner inbox assertion
after 125.10 seconds. Runtime selected handoff twice; both calls threw instead
of returning a declared status. M1 sender completion was successful about
406 ms after the initial recipient poll returned, while the first handoff
waited 10,003.53 ms. The next request began about 59 ms after that handoff
timeout, initially failed, and later exact recovery succeeded. The grant
action and restart checkpoints were not reached. No destination gate refusal
was observed. The evaluator's bounded ledger is complete (1,749 records, zero
overflow/errors/missing lifecycles/duplicates/mismatches); qualifiedCoverage
remains false. Poll dispatch and transport return are not registration proof.

The preserved first result is [first-result.json](../handover/2026-12-05/dec026-content-handoff-desktop/first-result.json), with
[first-observation.json](../handover/2026-12-05/dec026-content-handoff-desktop/first-observation.json) and
[first-source.json](../handover/2026-12-05/dec026-content-handoff-desktop/first-source.json).
No raw log, key, digest, peer identity, endpoint or message body is retained.

A deterministic held-handoff control fails against the frozen runtime while
the two legacy ACK/recovery controls pass. Its bounded correction signals
initial receipt visibility after durable P1 receipt and tracked handoff
dispatch. The full run and stop still own and await the one successor; ordinary
ACK completion semantics are preserved. Visibility does not assert remote
registration or ACK success. No poll count, interval, timeout or sender budget
is increased. Build and 70 focused runtime/attribution/forecast checks pass.

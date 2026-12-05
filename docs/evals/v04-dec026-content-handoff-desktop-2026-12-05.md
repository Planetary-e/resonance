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

The reviewed correction was frozen at 0f1577e. Six real two-relay controls
passed for admission ordering, refused/never/late admission, consent withdrawal
and stop. The unchanged desktop lifecycle then passed in 174.76 seconds,
including consecutive content request, explicit grant and exact content,
restart, renewal, pause/recovery, withdrawal, no direct downgrade and lock.
Both content-request methods and the content-response method succeeded. The
owner handoff returned delivered plus independent ACK confirmation in 898.87 ms;
M2 used the ordinary ACK. A second requester handoff threw after 469.08 ms near
restart. It returned no declared status or fallback confirmation; timing alone
does not identify its cause.

The follow-up observed ledger is complete (3,630 records; zero overflow, observer
errors, missing lifecycles, duplicates or occurrence mismatches). A later
destination discovery-capacity refusal joins uniquely among observed frames to
requester offline-ack-fetch incarnation 4. It is separate from the successful
content sequence. Visibility, task dispatch and transport result are distinct
from actual registration; the separate relay controls assert Map.set before
M1 sender release.

The successful bounded result is [followup-result.json](../handover/2026-12-05/dec026-content-handoff-desktop/followup-result.json), with
[followup-observation.json](../handover/2026-12-05/dec026-content-handoff-desktop/followup-observation.json) and
[followup-source.json](../handover/2026-12-05/dec026-content-handoff-desktop/followup-source.json).
All captured source hashes remained unchanged across the run. The physically
resolved ws dependency is a byte-identical frozen copy of original version
8.21.3, independently pinned by the coordinator while the main dependency tree
changed; its source hashes also remained unchanged. The lockfile alone is not
installed-dependency identity.

The deterministic negative/positive control explains the visibility correction;
two real runs with uncontrolled timing differences do not establish a reliability
rate. Default activation remains off, qualifiedCoverage remains false, and no
whole-workload cost, physical-byte, persistent-session or deployment qualification
is claimed. The artifacts export numeric aggregates, fixed labels and bounded
local ordinal scopes, excluding equality keys/digests, raw messages, endpoints
and peer identities.

# Delivery progress

## 2026-10-25T19:04:12Z — kimi-resonance-v04-20261025T190412Z

- **State and feature:** `onboarding` / phase `inspect`; no feature selected. Existing v0.4 research prototype with all K1–K8 open and recovery implementation suspended.
- **Completed:** Confirmed the selected worktree and branch, preserved all modified/untracked files, read the root instructions and current handover/checkpoint/acceptance/roadmap documents, and recorded the current evidence and documentation drift.
- **Evidence:** Direct repository reads, `git status`, `git worktree list`, HEAD `c81d2ac55f083c62127d9ea663a3f2d30b078ffb`, and read-only process inspection. No product evaluation or stopped campaign was run.
- **Blocked or unresolved:** Owner direction is needed to preserve suspension or authorize a genuinely different recovery-model review. Architecture, AI/privacy, compliance, and release approvals remain pending. Product scope is documented as owner-approved.
- **Files changed:** Only new onboarding files: `delivery/state.json`, `delivery/decisions/onboarding.md`, and `delivery/progress.md`.
- **Next action:** Complete the repository evidence inventory and ask the owner whether to preserve recovery suspension or authorize a genuinely different model review.

## 2026-10-25T19:06:22Z — kimi-resonance-v04-20261025T190412Z

- **State and feature:** `onboarding` / phase `interview`; no feature selected.
- **Completed:** Recorded `DEC-001` for the suspended B-HISTORY-LIFECYCLE line and reviewed the final rejected RSO4 architecture and its independent confirmation.
- **Evidence:** `docs/developers/v0.4-rso4-recovery-architecture.md` requires 299,703 B against C=262,144 and 268,471 B even after removing deltas/ranges; it explicitly rejects implementation. No tests or campaigns were run.
- **Blocked or unresolved:** `DEC-001` awaits the owner: preserve suspension after onboarding or authorize one bounded, genuinely different design review. Product contracts and evaluation definitions may proceed; implementation remains blocked.
- **Files changed:** Added `delivery/decisions/DEC-001.md`; updated `delivery/state.json` and this progress log.
- **Next action:** Finish the repository inventory and owner decision, then generate the five contracts, full-release ledger, evaluation library, and a first-feature work contract consistent with the decision.

## 2026-10-25T19:10:50Z — kimi-resonance-v04-20261025T190412Z

- **State and feature:** `onboarding`; owner decision resolved; no implementation feature activated.
- **Completed:** `DEC-001` is approved as **Keep suspension**. No new design review, recovery implementation, or campaign is authorized.
- **Evidence:** Explicit owner answer through the structured recovery-gate question, 2026-10-25T19:10:50Z.
- **Blocked or unresolved:** Recovery implementation remains suspended by owner choice. Architecture, AI/privacy, compliance, and release approvals remain pending; these do not prevent drafting project-specific artifacts.
- **Files changed:** Updated `delivery/decisions/DEC-001.md`, `delivery/decisions/onboarding.md`, `delivery/state.json`, and this progress log.
- **Next action:** Complete the remaining direct repository inventory, then generate and validate the five contracts, full-release ledger, evaluation library, and suspended first-feature work contract.

## 2026-10-25T19:45:30Z — kimi-resonance-v04-20261025T190412Z

- **State and feature:** `paused`; onboarding `done`; current feature FEAT-001 / R1, `blocked` by the owner's Keep suspension decision. FEAT-002–FEAT-011 are `not_ready`; all R1/R2 and K1–K8 gates remain open.
- **Completed:** Reconciled DEC-001's exact resolution; generated five project-specific contracts (11 PRD, 7 ARCH, 4 AI and 4 CMP IDs), 11 features across R1–R6, 20 representative evaluations, the sole FEAT-001 work contract, empty experience log and results directory. No design review or recovery implementation started.
- **Evidence:** Artifact-only structural validation covers JSON parsing, unique IDs/references, full PRD feature/eval coverage, allowed statuses, empty evidence IDs, timestamps and placeholder/outcome checks. No product tests, campaigns, builds, installers or external actions were run; no RUN records or evaluation outcomes were created.
- **Blocked or unresolved:** Recovery remains suspended under DEC-001. Software architecture, AI architecture/privacy, compliance and production-release approvals remain pending. Product scope is approved, but no K gate or release is approved.
- **Files changed:** `delivery/contracts/` (five contracts), `delivery/features.json`, `delivery/evals/cases.json`, `delivery/work/FEAT-001.md`, `delivery/experience.md`, `delivery/results/`, `delivery/decisions/DEC-001.md`, `delivery/decisions/onboarding.md`, `delivery/state.json`, and this progress log. All pre-existing modified/untracked work was preserved.
- **Next action:** awaiting a new owner decision whether to authorize a genuinely different recovery-model design review or keep suspension

## 2026-10-25T22:20:21Z — kimi-resonance-v04-20261025T190412Z

- **State and feature:** `paused`; FEAT-001 / R1 is `blocked` after the DEC-002 design-only exploration. FEAT-002–FEAT-011 remain `not_ready`; R1/R2 and all K1–K8 remain open.
- **Completed:** Recorded the owner's explicit authorization in DEC-002; compared established recovery/state-transfer approaches and produced `docs/developers/v0.4-rso5-recovery-architecture.md`; completed independent R1 review and its single arithmetic documentation correction. No production implementation started.
- **Evidence:** RSO5 physically closes at C=258,595 B with 3,549 B headroom. Forecast bootstrap is 4,249,359 B, cold reserveInstall 4,278,375 B and returning reserveInstall 1,728,233 B, but complete four-node cumulative work is 270,132,258 B against 268,435,456 B. Independent review returned CONFIRM REJECTION and verified that the cold-reserve frame term is 3,354,368 B; totals already used the correct value. No product tests, campaigns, builds, installers, Git or external operational actions were run.
- **Blocked or unresolved:** Cumulative work exceeds the unchanged limit by 1,696,802 B. Removing checkpoint work, recovery copies or phases would invalidate the model. Software architecture, AI/privacy, compliance and production approvals remain pending.
- **Files changed:** Added `delivery/decisions/DEC-002.md` and `docs/developers/v0.4-rso5-recovery-architecture.md`; updated `delivery/features.json`, `delivery/work/FEAT-001.md`, `delivery/state.json` and this progress log. Existing work was preserved.
- **Next action:** awaiting a new owner decision whether to authorize a fundamentally different recovery approach beyond RSO5 or keep suspension

## 2026-10-26T11:34:16Z — DEC-003 RSO5 implementation diagnostic

- **State and feature:** `paused`; FEAT-001 / R1 is `blocked` after the bounded RSO5 implementation diagnostic. FEAT-002–FEAT-011 remain `not_ready`; R1/R2 and all K1–K8 remain open.
- **Completed:** Implemented the isolated RSO5 candidate, passed its five focused safety/crash/reducer tests and actual-source noEmit, and ran the four-node/two-transition diagnostic harness. Corrected an AES key-derivation implementation error without changing limits. The unchanged per-operation meter stopped the first bootstrap at 4,718,592 B with four replica acknowledgments unavailable.
- **Evidence:** `delivery/results/RUN-RSO5-001.json` and `rso5-operation-work.json` are `blocked`. One legacy preparation used 1,706,557 B; cumulative measured work is 6,425,149 B. There is no 256 MiB crossing because later operations were unreachable. Actual inventory is one preparation and zero phase calls, retries, view-change groups, newView calls or complete local-C recoveries. The complete forecast remains untested. Focused manifest rerun: 5/5 PASS, 3.54 s tests / 4.13 s total; actual-source noEmit PASS. Lifecycle diagnostic: expected failure at 12.95 s tests / 13.52 s total.
- **Blocked or unresolved:** Per-operation W prevents the first bootstrap, so DEC-003 cannot confirm or refute the complete 270,132,258 B forecast. No tuning, threshold change, campaign, production routing, Git/CI/install action or acceptance claim occurred.
- **Files changed:** RSO5 source and focused/integration tests; `docs/evals/v04-rso5-recovery-implementation-2026-10-26.md`; `docs/handover/2026-10-26/rso5-candidate-hashes.json`; both RUN result files; `delivery/state.json`, `delivery/features.json`, `delivery/work/FEAT-001.md` and this log. Unrelated work was preserved.
- **Next action:** Preserve the blocked candidate for independent parent review; any further approach requires the existing owner/architecture gates and must not become an RSO5 work-tuning round.

## 2026-10-26T12:25:59Z — DEC-003 reviewer corrections and same-source rerun

- **State and feature:** `paused`; FEAT-001 / R1 remains `blocked`. FEAT-002–FEAT-011 remain `not_ready`; R1/R2 and all K1–K8 remain open.
- **Completed:** Applied all independent-review correctness/metering findings: atomic import preflight; exact four-copy frame recovery; idempotent/conflict-refusing protected state and quorum startup; incremental/replayable checkpoints with journal-floor reconciliation; journal-history signer derivation; authority-bound AES keys; and complete protected-arena conversion metering. Added six focused regressions and preserved every physical/work limit.
- **Evidence:** Focused manifest **11/11 PASS**, 5.44 s tests / 6.03 s total; actual-source noEmit **PASS, exit 0**. The authorized lifecycle rerun on the unchanged final source stopped at `bootstrap:0`, 12.97 s tests / 13.55 s total. Bootstrap attempted 4,718,486 B before `Recovery cumulative work exhausted`; one legacy preparation used 1,706,557 B, cumulative 6,425,043 B. No 256 MiB crossing or later inventory occurred.
- **Evidence identity:** Both final result files have SHA-256 `6460d1e31a154ec13c6c9ee002d0437a9fa4aff861e7c2d598a389742d210155` and are identical. Candidate source/test/result hashes are frozen in `docs/handover/2026-10-26/rso5-candidate-hashes.json` from this same run.
- **Blocked or unresolved:** The reviewer corrections did not make bootstrap pass and were not expected or presented as work tuning. The complete 270,132,258 B forecast and all later lifecycle behavior remain unverified. No equivocation/composed suite, campaign, production routing, Git/CI/install action or acceptance claim occurred.
- **Files changed:** RSO5 arena/protected-arena/runtime, focused manifest tests, receipt/candidate manifest, both result artifacts, and delivery state/features/work/progress records. Unrelated work was preserved.
- **Next action:** Preserve the exact blocked corrected candidate for follow-up review; no further work-tuning round.

## 2026-10-26T13:01:31Z — DEC-003 follow-up correctness and metering rerun

- **State and feature:** `paused`; FEAT-001 / R1 remains `blocked`; all R1/R2 and K1–K8 gates remain open.
- **Completed:** Authenticated every 256-byte archive header with a keyed MAC bound to authority/owner/copy, including record type; added R5H1→R5C1 mutation refusal before floor advancement. Added signed checkpoint configuration IDs and enforced signer membership in that executed configuration, with valid-key future/retired epoch negatives. Charged archive-header allocation and previous-state disk reads. No caps or thresholds changed.
- **Evidence:** Focused manifest **12/12 PASS**, 5.91 s tests / 6.47 s total; actual-source noEmit **PASS, exit 0**. Same-source lifecycle diagnostic: expected failure at `bootstrap:0`, 12.97 s tests / 13.52 s total. Bootstrap attempted 4,718,569 B, cumulative 6,425,126 B including one 1,706,557 B preparation; checkpoint acknowledgments incomplete. No later inventory or 256 MiB crossing.
- **Lower-bound evidence:** The known **110,592 B** archive-header lower-bound issue remains explicit. It is not hidden, waived or substituted for the actual partial-run total. The corrected final bootstrap meter records 58,774 B in `allocate` at its earlier stopping point.
- **Evidence identity:** Both final result artifacts are identical with SHA-256 `de2524178759c2f3f5497f367cae63a4803a8f3c871e47548f72f56ca05a5457`. Candidate source/test/result hashes are frozen from this same run.
- **Files changed:** RSO5 opaque/arena/protected-arena/runtime, focused tests, receipt/candidate manifest, both result artifacts, and delivery state/features/work/progress records. No equivocation/composed suite, campaign, production routing, Git/CI/install action or acceptance claim occurred.
- **Next action:** Preserve the exact blocked candidate for follow-up review; no work-tuning round.

## 2026-10-26T13:14:41Z — DEC-003 independent final review

- **State and feature:** `paused`; FEAT-001 / R1 remains `blocked`; FEAT-002–FEAT-011 remain `not_ready`; R1/R2 and all K1–K8 gates remain open.
- **Completed:** Parent reproduced 12/12 focused tests and actual-source noEmit, then reproduced the final blocked lifecycle on unchanged source. Independent review returned ACCEPT bounded corrected implementation and blocked measurement. No composed acceptance or campaign followed.
- **Evidence:** Bootstrap attempted 4,718,569 B with checkpoint acknowledgments incomplete; cumulative work is 6,425,126 B including one preparation. No later inventory or 256 MiB crossing occurred, so the complete forecast and 0.63% projected excess remain unverified. Parent lifecycle timing: 12.55 s tests / 13.15 s total; focused: 5.50 s tests / 6.12 s total.
- **Evidence identity:** Both result artifacts are identical with SHA-256 `b2d78b5cb5f526ec1dec9e07c5e8570bbe8c68574520d475df3802a54057094d`. Independent review verified all 11 candidate hashes and no concrete remaining defect in the corrections.
- **Files changed:** RSO5 implementation/tests and evidence; `docs/evals/v04-rso5-recovery-implementation-2026-10-26.md`; `docs/handover/2026-10-26/rso5-candidate-hashes.json`; delivery result/state/features/work/progress records. Unrelated work was preserved; no threshold change, Git/CI/install action or release claim occurred.
- **Next action:** awaiting a new owner decision whether to review recovery requirements/budgets or authorize another recovery approach; RSO5 implementation remains blocked and no campaign is authorized

## 2026-10-26T15:05:34Z — DEC-004 complete uncapped diagnostic

- **State and feature:** `paused`; FEAT-001 / R1 is `blocked` by measured work. FEAT-002–FEAT-011 remain `not_ready`; R1/R2 and all K1–K8 remain open.
- **Authorization and method:** Recorded DEC-004 before code edits. Added a diagnostic-only no-ceiling scope with `maximumBytes:null` and `diagnosticUnbounded:true`; no substitute cap. Only lifecycle operations/preparations opt in. Nested replicas share each top-level meter; ordinary acceptance metering is unchanged.
- **Correctness fixes during measurement:** Per-operation meter capture; canonical business proof roots; divergent checkpoint-history/branch import; retained-proof deduplication; cold-recipient binding order; old-epoch retry evidence; terminal-cut view-change placement; complete local-C file recreation; frame-before-checkpoint recovery; and recovered scope-key retention. Each relevant focused regression passes; no work optimization/tuning occurred.
- **Evidence:** Focused manifest **17/17 PASS**, 8.39 s tests / 8.95 s total; actual-source noEmit **PASS**. Complete lifecycle **PASS**, 68.34 s tests / 68.89 s total. Actual inventory: 4 preparations, 102 phases, 7 retries, 2 view groups/8 newView calls, 4 full local-C recoveries; no unreachable classes.
- **Measured work:** 666,381,561 B total versus 270,132,258 B forecast (+396,249,303 B) and 268,435,456 B comparison (+397,946,105 B). First operation crossing `bootstrap:0` at 5,271,184 B; first cumulative crossing `reserveInstall:2:2` at 274,330,208 B. Maximum operation `local-C-recovery:3` at 17,741,154 B; 28 operations cross the old per-operation threshold.
- **Evidence identity:** Both identical result artifacts have SHA-256 `8c44ffdd005c626cd0675c7b2e63961b424bf8d0482504a6db62032ddfbe6d81`; `diagnosticUnbounded:true` and `acceptanceEvaluation:not_run` are explicit. Candidate hashes are frozen from this same run.
- **Files changed:** Diagnostic work meter, RSO5 protected arena/runtime, focused and lifecycle tests, receipt/candidate manifest, both result files, and delivery state/features/work/progress records. No composed suite, campaign, production routing, Git/CI/install action or K/R acceptance occurred.
- **Next action:** Preserve exact complete diagnostic for owner/reviewer decision; no work tuning or acceptance inference.

## 2026-10-27T11:45:07.872Z — DEC-004 proposal/retry-complete measurement

- **State and feature:** `paused`; FEAT-001 / R1 remains blocked by measured work. No acceptance or K/R result follows.
- **Instrumented paths:** Original votes, all retry requests, returning proposal, observer root/open/ready, drain, activation, policy signing/advancement, observer advancement and fresh-policy checks execute within the unbounded meter using real replay/materialization, parsing and signature hooks. Earlier observer/genesis and transport I/O remain included.
- **Evidence:** Focused manifest **17/17 PASS**; actual-source noEmit **PASS**. Complete lifecycle **PASS**; 272 top-level records and no unreachable classes.
- **Measured work:** 677,938,671 B versus forecast 270,132,258 B (+407,806,413 B) and comparison 268,435,456 B (+409,503,215 B). First operation crossing `bootstrap:0` at 5,271,184 B; first cumulative crossing `reserveInstall:2:2` at 275,192,330 B. Maximum operation `local-C-recovery:3` at 17,741,154 B; 28 operations cross the old operation threshold.
- **Evidence identity:** Both identical result artifacts have SHA-256 `c8629699254ce4bcb57dd1b6316e163f33834f7ef042e227e39f525cb0981d34`. Candidate values and these claims were generated programmatically from the final artifact.
- **Files changed:** Admission witness signature hooks, lifecycle construction paths, finalizer, receipt/candidate manifest, both result files and delivery records. No composed suite, campaign, production routing, Git/CI/install action or acceptance claim occurred.
- **Next action:** Preserve exact complete instrumented evidence for reviewer/owner decision.

## 2026-10-27T12:00:13Z — DEC-007 local cost evidence and validation plan

- **State and feature:** `paused`; FEAT-001 / R1 remains blocked and current classification is prototype-only.
- **Owner decision:** Validate production cost rather than keeping caps, limiting scope or changing trust. DEC-007 authorizes local process measurement and economic-validation planning, not deployment or production acceptance.
- **Local evidence:** `/usr/bin/time -l` on Apple M3 Pro/arm64, Node24.19.0: 68.04 s real, 25.20 CPU seconds (~37.04% one core), 385,236,992 B peak RSS (367.4 MiB), zero block I/O operations. Latest diagnostic work is 677,938,671 B. These are not idle-CPU, physical-power, independent-node, production or K7/K8 results.
- **Accepted plan:** `docs/evals/v04-recovery-economic-validation-2026-10-27.md` defines 20 laboratory runs including new-view, physical power/process/disk/network evidence, and separately authorized >=5-operator/>=3-network/14-day natural-churn measurements with labor, repair tails and correlations. Independent review accepted after adding new-view and correcting RSS rounding.
- **Files changed:** Added DEC-007 and economic-validation plan; regenerated RSO5 evidence/finalizer records; updated state/work/progress. No deployment, campaign, implementation, Git/CI/install action or acceptance claim occurred.
- **Next action:** awaiting owner authorization for the 20-run physical laboratory measurement program or a decision to remain prototype-only; no deployment or production acceptance

## 2026-10-29T06:36:18Z — DEC-008 independent-process smoke complete

- **State and feature:** `paused`; FEAT-001 / R1 returns to `blocked`, prototype-only. E2, economic affordability and all K/R gates remain open.
- **Completed:** Recorded authorization/receipt before harness edits; froze all 20 seeds/order and source hashes; implemented independent Node runtime/replica/observer workers with per-process arenas/keys and authenticated real WebSocket loopback. Completed exactly one successful full smoke lifecycle, not the matrix or 30-minute windows.
- **Focused evidence:** RSO5 manifest **17/17 PASS**; actual-source noEmit **PASS**. Smoke **1/1 PASS**, 75.28 s total, with 52/52 clean worker stops. Eleven invalid attempts are retained in `econ-lab-attempts.json`.
- **Recovery/privacy:** Predecessor runtimes and replicas stopped before recovery; 164 proofs recovered and 164 four-copy audits passed. No private marker detected in sanitized artifacts.
- **Resource evidence:** 18,212 messages, 103,161,530 WebSocket payload bytes and 103,271,690 frame bytes reconciled exactly across 1,442 edge rows. Separate work metric 677,424,772 B. Worker CPU totals 29.509691 s user + 10.264762 s system; maximum sampled tree RSS 157,564,928 B. Loopback is not Internet evidence.
- **Blocked quantities:** Power remains blocked with exact reason `powermetrics requires superuser; no calibrated external AC meter authorized`; no samples. Per-process physical disk counters unavailable; nettop matched zero rows and iostat is whole-host only. Prices, budget and value pending; E2 blocked.
- **Files changed:** Lab-only transport/worker/orchestrator, smoke test and scripts; economic manifest/attempts/process/disk/network/power/decision/owner artifacts; evidence receipt and delivery records. No production routing, dependency installation, privileged command, campaign, Git/CI/installer or acceptance action.
- **Cleanup:** Final sweep found and terminated 168 orphaned workers from early invalid attempts; zero lab workers remain (`econ-lab-cleanup.json`). Failed-attempt cleanup is a matrix-review risk; the successful smoke retained its 52/52 clean stops.
- **Next action:** independent review can proceed on isolation, business/recovery equivalence, privacy, failure cleanup and accounting; matrix remains stopped pending review and the physical-power blocker.

## 2026-10-29T08:05:54Z — DEC-008 independent REVISE reproduction-16

- **State and feature:** `paused`; FEAT-001 / R1 remains `blocked`, prototype-only. Matrix, E2, economic affordability and K/R acceptance remain blocked.
- **Corrections:** Immutable per-run identities/artifacts; actual cold/returning/local-loss/new-view matrix driver with frozen order and guarded execution; per-role/channel credentials and method authorization; bounded stop/SIGKILL fallback and exact-path sweeps; recursive process-tree evidence; signed logical-copy audits; per-role work records.
- **Focused evidence:** RSO5 manifest **17/17 PASS**, actual-source noEmit **PASS**, matrix selection/order/identity **PASS with zero runs**, reproduction-16 **1/1 PASS** in 80.12 s with 52/52 clean stops and zero survivors. Forged role and privileged replica runtime-read refused.
- **Exact current artifacts:** 18,215 messages, 103,159,105 payload B and 103,269,285 frame B, with one separately accounted refused request. Work recomputed 677,397,548 B. CPU 28.882461 s user + 8.889759 s system; maximum sampled tree RSS 171,032,576 B. Recovery 164 proofs and 164 signed logical process-held copy audits.
- **Limitations:** Application payload/frame only, excluding handshake/control/TCP/IP; loopback is not Internet. Nettop matched zero rows; iostat host-only; no per-process disk/fsync; power blocked with no samples. Matrix business randomness is not seeded. Prices/budget/value pending.
- **Evidence:** `docs/evals/v04-recovery-economic-evidence-2026-10-28.md` generated programmatically from reproduction-16 files; `econ-evidence-hashes-reproduction-16-review-final.json` binds the final artifacts. Invalid attempts and earlier reproduction-02 files preserved.
- **Next action:** independent re-review may proceed on all corrections; no20-run matrix, K/R/E2 or production/economic acceptance.

## 2026-10-29T08:27:26Z — DEC-008 final matrix-driver corrections

- **Readiness:** Every `runtime:newView` is now followed by per-member `runtime:startup`, with durable serving sequence/digest evidence and run summary fields. Selection smoke requires the path; no new-view lifecycle was executed.
- **Run status:** Actual run decisions report `diagnostic_reproduction_complete` or `matrix_run_complete`; hardcoded matrix-not-run/review-pending labels removed. Aggregate E2 remains blocked by missing windows and power.
- **Preregistration:** Every matrix manifest declares `node:crypto.randomBytes` nondeterministic and not exact business replay. Source, seeds, scenarios, run count and analysis freeze before results; seed retrofitting and draw discard are forbidden.
- **Verification:** Focused RSO5 manifest **17/17 PASS**, actual-source noEmit **PASS**, final matrix selection smoke **PASS** with zero matrix runs. Receipt regenerated from exact reproduction-16 artifacts and `econ-matrix-driver-final-smoke.json`.
- **Evidence hash:** `delivery/results/econ-evidence-hashes-reproduction-16-review-final.json`. No20-run matrix, K/R/E2 or production/economic acceptance.
- **Next action:** final independent review can proceed.

## 2026-10-29T09:53:27Z — DEC-008 actual 20-run matrix complete

- **State and feature:** `paused`; FEAT-001 / R1 remains `blocked`, prototype-only. Parent baseline independent review may proceed; no30-minute windows, E2 or K/R acceptance.
- **Execution:** Actual driver now executes immutable `matrix-*` runs rather than repeating selection smoke. Completed five cold, five returning, five new-view and five local-loss runs in frozen order with unique retry identities and per-run manifests/artifacts. Initial selection/startup/readiness/metrics failures are preserved.
- **Recovery/readiness:** Post-newView startup completed with durable sequence/digest evidence. Local-loss recovered 820 proofs with 820 signed logical process-held copy audits. All 20 runs had 52/52 clean stops and zero survivors.
- **Aggregate:** Work 7,604,737,825 B; messages 265,814; application payload/frame 2,316,046,867/2,318,400,849 B; CPU 410.475847 s user + 132.727686 s system; maximum sampled tree RSS 181,436,416 B.
- **Limitations:** Power blocked with no samples; payload/frame excludes handshake/control/TCP/IP; loopback is not Internet; nettop matched zero rows; iostat host-only; no per-process disk/fsync; business draws nondeterministic; prices/budget/value pending.
- **Evidence:** `docs/evals/v04-recovery-economic-matrix-2026-10-29.md`, `delivery/results/econ-matrix-execution-resume-6-final.json`, `delivery/results/econ-matrix-baseline-final.json`, `delivery/results/econ-matrix-evidence-hashes-final.json` and `delivery/results/econ-matrix-review-hashes.json`.
- **Next action:** parent baseline independent review.

## 2026-10-29T11:02:23Z — DEC-008 unified 20-run matrix complete

- **State and feature:** `paused`; FEAT-001 / R1 remains `blocked`, prototype-only. Earlier matrix is mixed-version invalid diagnostic history, not a unified baseline. Independent review may proceed.
- **Frozen execution:** One source-hash set and one harness identity completed all 20 unified runs with no source edits during execution. Exclusive `unified-*` identities, per-run traffic reset and complete artifact coverage are enforced.
- **Outcomes:** Five cold, five returning, five new-view and five local-loss diagnostic runs passed with 52/52 clean stops and zero survivors. New-view startup/readiness completed; local-loss recovered 820 proofs with 820 signed logical copy audits.
- **Aggregate:** Work 7,604,826,829 B; request+response envelopes 240,430; payload/frame 1,429,623,281/1,431,083,271 B; CPU 408.574828 s user + 132.099268 s system; maximum sampled tree RSS 179,683,328 B.
- **Evidence:** `docs/evals/v04-recovery-economic-unified-matrix-2026-10-29.md`, `delivery/results/econ-unified-execution.json`, `delivery/results/econ-unified-baseline-final.json`, `delivery/results/econ-unified-evidence-hashes-final.json` and `delivery/results/econ-unified-review-hashes.json` covering 256 artifacts including mixed-version history.
- **Limitations:** No30-minute windows; power blocked with no samples; payload/frame excludes handshake/control/TCP/IP; loopback is not Internet; nettop matched zero rows; iostat host-only; no per-process disk/fsync; business draws nondeterministic; prices/budget/value and E2/E3 open.
- **Next action:** independent review of the unified baseline.

## 2026-10-30T08:10:52Z — DEC-008 baseline windows blocked postmortem

- **State and feature:** `paused`; FEAT-001 / R1 remains `blocked`, prototype-only. Full baseline review cannot proceed; unified 20-run independent review remains available. No further baseline attempt was started.
- **Idle artifacts:** v6 `idle-baseline-complete` produced complete process/work/network/power/cleanup artifacts with 52/52 clean stops and zero survivors, but measured warmup/baseline/cooldown is 60,002/1,799,994/60,380 ms. The strict 30-minute gate fails by 6 ms. Work is 384,324 B; request+response envelopes 563; payload/frame 5,334,244/5,337,672 B; CPU 6.839109 s user + 2.252906 s system; maximum sampled tree RSS 117,489,664 B. No two-window aggregate is claimed.
- **Sustained blocker:** The 4,500,000 ms harness deadline interrupted sustained finalization before process, disk, network, work, summary, decision, owner, power or cleanup artifacts were written. Only its authorization artifact and post-timeout orphan-cleanup record exist. The log shows cleanup exits but preserves no triggering finalization error, so sustained totals and clean stops are unknown.
- **Cleanup:** PID 98966 was verified as an orphaned exact lab worker with PPID 1 and terminated with SIGKILL; zero workers remain. All invalid and superseded attempts are preserved.
- **Evidence:** `delivery/results/econ-baseline-windows-execution.json`, `delivery/results/econ-baseline-windows-baseline.json`, `delivery/results/econ-baseline-windows-hashes.json` (55 artifacts), `delivery/results/econ-baseline-windows-review-hashes.json`, and `docs/evals/v04-recovery-economic-baseline-windows-2026-10-30.md`. Unified 254/256 hash sets reverify with zero mismatches.
- **Gates and next action:** E1 baseline evidence is incomplete; E2 remains blocked by idle shortfall, missing sustained evidence and physical power; E3 awaits separate owner authorization. No economic, production or K/R acceptance. Review the blocked postmortem or the intact unified matrix; another window requires a new owner decision.

## 2026-10-30T10:44:34Z — DEC-009 bounded prototype accepted

- **State and feature:** `paused`; FEAT-001 remains blocked for full v0.4 acceptance. RSO5 is accepted only as a bounded research prototype.
- **Owner decision:** The owner selected bounded prototype acceptance. `delivery/decisions/DEC-009.md` and `delivery/results/econ-prototype-acceptance.json` record that no SOTA, production, complete-v0.4, economic or K1–K8 claim follows.
- **Accepted evidence:** Functional lifecycle, predecessor-independent recovery, new-view readiness and independently reviewed unified 20-run matrix. Original work thresholds still fail, physical power is unmeasured, sustained finalization is incomplete, and production/economic evidence remains open.
- **Files changed:** Added DEC-009 and prototype acceptance record; updated state/features/work/progress. No source changes, tests, deployment, campaign, Git/CI/install action or release occurred.
- **Next action:** Await an owner decision on production requirements/deployment or continued bounded research; no SOTA or release claim.

## 2026-10-30T17:56:00Z — DEC-010 baseline artifacts complete but warmup gate blocked

- **State and feature:** `paused`; FEAT-001 remains blocked for full acceptance and prototype-only. Budget evaluation cannot proceed as a corrected baseline; no new window was started after validation.
- **Timing and cleanup:** Both v2 baseline phases exceed 1,800,000 ms monotonically and both cooldowns exceed 60,000 ms. Idle warmup is 60,002.946 ms; sustained warmup is only 42,613.754 ms against 60,000 ms, a hard gate failure. Both runs have complete finalization phases and 52/52 clean stops with zero survivors. No timeout or orphan cleanup occurred.
- **Actual totals:** Idle work 384,324 B, 459 envelopes, 5,198,906/5,201,710 payload/frame B, CPU 7.017372 s user + 1.801265 s system, maximum sampled tree RSS 117,489,664 B. Sustained work 24,495,738,843 B, 1,879,633 envelopes, 3,387,316,908/3,398,617,340 payload/frame B, CPU 2,021.837935 s user + 655.380634 s system, RSS 484,556,800 B, with 18,172 reads and 36,344 retries. Descriptive aggregate work is 24,496,123,167 B and traffic is 1,880,092 envelopes, but it is not an accepted baseline.
- **Root corrections:** Monotonic timers, linear traffic pagination, single traffic collection, signal-exit handling, shared success/failure finalization and stack-safe large-batch append were verified by focused tests 22/22, noEmit and two short 52-worker finalization smokes. The earlier v1 spread-append failure is preserved.
- **Evidence:** `delivery/results/econ-production-baseline-execution.json`, `econ-production-baseline-baseline.json`, `econ-production-evaluation-decision.json`, `econ-production-baseline-hashes.json` (78 artifacts), `econ-production-baseline-review-hashes.json`, and `docs/evals/v04-production-evaluation-baseline-2026-10-30.md`. All 78/3 hashes verify; unified 254/256 hashes remain unchanged.
- **Gates and next action:** E2 remains blocked by physical power and the warmup gate; E3 awaits separate owner authorization. No revised-budget, economic, production or K/R acceptance. A further measurement or budget evaluation requires a separate owner decision.

## 2026-10-31T07:48:53Z — DEC-011 full-warmup baseline accepted for independent budget review

- **State and feature:** `paused`; FEAT-001 remains blocked for full acceptance and prototype-only. DEC-011 passes all timing, evidence and cleanup gates, so independent budget review may proceed.
- **Timing and cleanup:** Idle warmup/baseline/cooldown is 60,002.140/1,800,003.706/60,245 ms; sustained is 102,237.834/1,800,081.799/69,309 ms. Both runs have complete finalization and 52/52 clean stops with zero survivors.
- **Actual totals:** Idle work 384,324 B, 459 envelopes, 5,198,073/5,200,877 payload/frame B, CPU 6.949021 s user + 2.169174 s system, maximum sampled tree RSS 116,686,848 B. Sustained work 24,600,514,019 B, 1,887,817 envelopes, 3,401,745,747/3,413,095,379 payload/frame B, CPU 2,021.626417 s user + 653.485506 s system, RSS 480,313,344 B, with 18,252 reads and 36,504 retries. Aggregate work is 24,600,898,343 B and traffic is 1,888,276 envelopes.
- **Verification:** Focused tests 22/22 and noEmit passed; the warmup/finalization smoke passed. The independent validator recomputed exact per-role work, request+response/edge totals, monotonic timings, authorization, power and cleanup. All 50 evidence/3 review hashes verify; DEC-010 78/3 and unified 254/256 hashes remain unchanged.
- **Evidence:** `delivery/results/econ-dec11-baseline-execution.json`, `econ-dec11-baseline-baseline.json`, `econ-dec11-budget-review-decision.json`, `econ-dec11-baseline-hashes.json`, `econ-dec11-baseline-review-hashes.json`, and `docs/evals/v04-dec11-full-warmup-baseline-2026-10-31.md`.
- **Gates and next action:** Independent budget review may proceed using measured mandatory maxima, complete history and uncertainty margins. Revised-budget approval remains a separate owner decision. Power and E2 remain blocked; E3, economic, production and K/R acceptance remain open.

## 2026-10-31T08:04:01Z — DEC-011 independent budget review accepted

- **State and feature:** `paused`; FEAT-001 remains blocked for production. Independent review accepts the corrected baseline and the revised-budget analysis, not RSO5 for production.
- **Measurements:** Maximum operation is 17,741,154 B (3.75984× cap). Maximum complete lifecycle is 677,973,227 B (2.52565× cumulative cap). Sustained work rate is 13,666,331 B/s and frame rate 1,896,078 B/s over 30 minutes.
- **Budget conclusion:** Scenario-fit +50% values are per-operation 26,611,731 B and cumulative 1,016,959,841 B, but that supports only 4.1339% of measured sustained intensity (~1,509 retries/30min versus 36,504). Full-sustained +50% is 36,900,771,029 B/30min and is not a defensible production budget. Original-cap and 1.5× average-equivalent events are 3.1675 and 4.7513; 1.5× measured lifecycle gives 12.0000, none a lifetime forecast.
- **Decision:** Retain original caps and reject RSO5 for production now. Scenario-fit revision is research-only with a hard arrival limit <=4.13% and further uncertainty analysis. Physical power, real network, disk, representative-maxima, operational and owner economic evidence remain missing.
- **Files changed:** Added `docs/evals/v04-dec11-budget-review-2026-10-31.md`; updated state/progress. No budget approval, deployment, implementation, campaign, Git/CI/install action or K/R acceptance occurred.
- **Next action:** Await an owner decision on requirements/deployment or research-only capped arrival; no revised budget approval.

## 2026-10-31T16:43:03Z — DEC-012 bounded research lifecycle passes

- **State and feature:** `active`; FEAT-001 is open only for revised-budget research evaluation. Original caps and original-cap failures remain preserved; no production, K/R or economic approval follows.
- **Contract and metering:** Active `SUSTAINABLE_RECOVERY_LIMITS` are operationWork 26,611,731 B and cumulative work 1,016,959,841 B, with arrival intensity <=4.13% of DEC-011 sustained intensity. Every lifecycle operation used normal bounded metering (`diagnosticUnbounded:false`, `budgetId:'DEC-012'`, `maximumBytes:26611731`).
- **Verification:** Focused RSO5 manifest **17/17 PASS** and actual-source noEmit **PASS**. Complete bounded lifecycle **PASS** with 272 records and complete required inventory: 4 preparations, 102 phases, 6 leader proposals, 7 retries, 2 view groups/8 newView calls and 4 local-C recoveries. No unreachable classes.
- **Actual results:** Cumulative work **678,000,451 B**, below the DEC-012 budget by 338,959,390 B. Maximum operation `local-C-recovery:3` **17,741,154 B**, below the operation budget by 8,870,577 B. Zero operation/cumulative crossings. Acceptance evaluation is `passed_revised_budget_research` only.
- **Evidence:** `delivery/results/RUN-RSO5-DEC-012.json` and `rso5-dec012-operation-work.json` are identical with SHA-256 `b2655804beb469ba5d07b166925ef7173df659e8aed27f88796aef562a05f20e`; summary `rso5-dec012-evidence-summary.json`, candidate `docs/handover/2026-10-31/rso5-dec012-candidate-hashes.json`, and receipt `docs/evals/v04-rso5-dec012-bounded-research-2026-10-31.md`. Finalizer verified 23 hashes. Original result files and candidate receipts were not overwritten.
- **Files changed:** Recovery resource contract, bounded lifecycle evidence writer, DEC-012 finalizer, new result/summary/candidate/receipt artifacts and delivery state/features/work/progress. No failure tuning, campaign, deployment or release action occurred.
- **Next action:** Independent review of the DEC-012 contract and actual evidence; parent owns commit/push. Physical power, real network, labor, representative maxima, E3 and production approval remain missing.

## 2026-10-31T16:53:51Z — DEC-012 independent research evidence accepted

- **State and feature:** `paused`; FEAT-001 remains blocked for full acceptance. Independent review accepts the revised-budget research evidence, not production, K/R or economic approval.
- **Verification:** Parent reproduced focused 17/17 and noEmit, then the complete bounded lifecycle with 272 records and complete inventory. Every operation used normal bounded metering with maximumBytes 26,611,731 and no uncapped flag.
- **Actual results:** Cumulative work 677,973,227 B, leaving 338,986,614 B headroom. Maximum operation `local-C-recovery:3` 17,741,154 B, leaving 8,870,577 B headroom. Zero operation/cumulative crossings. Result is `passed_revised_budget_research` only.
- **Evidence identity:** Both result artifacts are byte-identical with SHA-256 `a82f20cf8e16cc9d9db144115cba2aac0e129b2fee67763ec755a22b1e2ddd7f`; all 23 candidate hashes verify. The forecast difference is 407,840,969 B.
- **Files changed:** Recovery resource contract, bounded lifecycle/finalizer, new DEC-012 result/summary/candidate/receipt artifacts and delivery state/features/work/progress. Original-cap evidence remains preserved. Parent owns commit/push.
- **Next action:** Commit and push validated changes. Physical power, real network, labor, representative maxima, E3 and production approval remain missing.

## 2026-11-02T06:29:34Z — DEC-013 power instrumentation and offline smoke complete

- **State and feature:** `active`; FEAT-001 is open only for DEC-013 physical-power instrumentation. Full laboratory runs remain pending; no production, E2, economic or K/R acceptance.
- **Implementation:** Added one owner-invoked `scripts/rso5-power-lab.mjs` wrapper for continuous 1-second `powermetrics` sampling, actual timestamped mW, trapezoidal absolute energy, matched-idle subtraction only when run and idle evidence are valid, missing/censored intervals, sanitized JSON/CSV and failure-energy joins. Added the unexecuted full-lab integration test and froze 20 scenarios, two 30-minute baselines and 40 paired idle windows in `delivery/results/econ-power-lab-manifest.json`.
- **Smoke:** Offline parser smoke used only the authorized manual sample `delivery/results/econ-power-sampler-check.txt`: CPU 412 mW, GPU 1 mW, ANE 0 mW, combined 413 mW at `2026-11-02T06:07:54.000Z`. One actual sample has no interval energy. A separately labeled synthetic one-second arithmetic check passed at exactly 1 J. `delivery/results/econ-power-lab-smoke.json` and `.csv` contain no scenario claim or raw host log.
- **Verification:** Actual-source noEmit and wrapper syntax checks pass. All 28 manifest source hashes match. No full `econ-power-lab-execution.json`, decision or hash set exists, and no privileged action was run by this agent.
- **Files changed:** Power wrapper, full-lab integration test, frozen manifest and delivery work/state/progress. All previous evidence and original-cap histories are preserved.
- **Next action:** Owner runs `sudo node scripts/rso5-power-lab.mjs --full`; independent physical-evidence review follows. E3, economic affordability and production approval remain separate decisions.

## 2026-11-07T07:15:18Z — DEC-013 continuous-sampler startup correction

- **Observed failure:** Two owner-invoked full-lab attempts appeared unresponsive and were interrupted. The wrapper awaited the continuous `powermetrics` process before spawning Vitest, so the test could never start while sampling continued. No sampler or lab process survived the interruptions, and no full execution, decision or hash artifacts were created.
- **Correction:** Continuous mode now returns the running sampler immediately and retains one completion promise that writes the raw temporary log after termination. Three-second smoke mode retains its original wait/stop behavior. Scenarios, seeds, windows, budgets and analysis are unchanged; the manifest was rebound to the corrected wrapper and five test files already changed by the merged RSO5 CI repairs before any full execution.
- **Verification:** An unprivileged isolated rehearsal used a fake continuous sampler and fake Vitest executable with the actual wrapper. Vitest started while sampling continued, the wrapper exited cleanly in 4.226 seconds, and it produced the expected joined decision structure. Offline parser/energy smoke and `node --check` also passed. Rehearsal artifacts are outside the delivery evidence and make no physical-measurement claim.
- **Evidence identity:** Corrected wrapper SHA-256 `90b66c0496a2e1598098070114e51516a663cd406962070c50c82bea66d62c53`; all 28 manifest source hashes now match the actual current files. No full physical run has occurred.
- **Next action:** Owner reruns `sudo node scripts/rso5-power-lab.mjs --full`; independent physical-evidence review follows. E3, economic affordability and production approval remain separate decisions.

## 2026-11-09T16:34:53Z — DEC-013 full run preserved; independent REVISE and offline revision

- **Execution:** All 62 frozen entries completed in order with unique IDs. Sixty-one passed with 52/52 clean stops; `power-sustained-max-envelope` failed after 205.311 seconds with an unclassified `observer:observe` head-unavailable refusal. No laboratory or sampler process remains.
- **Integrity and power scope:** All 28 source hashes and 375 artifact hashes verify. Host CPU+GPU+ANE sampling retained 8,009 JSON samples and 149 genuine two-second gaps totaling 298 seconds. Integration covers 7,798.0/8,158.504 seconds (95.5812487%). Every run remains partial and every matched-idle increment is null; absolute values are retained-subinterval diagnostics, not complete energy or economic inputs. The owner reported Unreal was not running, but other host activity was uncontrolled and no per-process attribution is available.
- **Independent verdict:** REVISE. The sustained failure cannot be classified from retained errors, and ancillary finalization/cleanup/summary files remain root-owned and unreadable. No product-runtime change or fresh campaign is justified by this evidence.
- **Offline revision:** Corrected the impossible initial-sample predicate and CSV sample retention; added retained seconds, coverage ratio and censor metadata. Original result files and manifest remain unchanged. Revised wrapper SHA-256 `e42b1455c210403860ad0cf6221e58406adb23c4c70f9afdfe9c07aa6afcc8fd`.
- **Verification:** Ten focused tests and actual-source noEmit pass. Offline recomputation over all 62 files produced zero energy differences, zero missing CSV samples and zero false initial markers. Genuine gaps remain and no acceptance is claimed.
- **Receipt:** `docs/evals/v04-dec013-physical-evidence-review-2026-11-09.md`.
- **Next action:** Make the remaining ancillary failure-finalization artifacts readable and complete triage. A controlled-host rerun requires a separate owner decision; E3, economic affordability and production/K/R acceptance remain open.

## 2026-11-09T17:54:12Z — DEC-013 ancillary failure triage complete

- **Finalization:** All seven sustained-run ancillary artifacts are now readable and reviewed. Metrics, host tools, worker stopping, network evidence, artifact writing, summary and cleanup finalized despite the failed baseline.
- **Cleanup:** Thirty-nine workers exited cleanly and thirteen required escalation; the exact-path sweep and `remaining_live_workers` confirm zero survivors. Both post-new-view groups completed startup and durable serving readiness.
- **Classification:** The triggering observer/member error remains unclassified because per-member failures were not retained. Available failure-finalization triage is complete; no product-runtime fix is inferred.
- **Preservation:** The seven artifacts and their new independent hash record are saved as `delivery/results/econ-power-lab-ancillary-hashes.json`.
- **Next action:** Add per-member observer diagnostics and define a controlled-host plan before any separately owner-authorized rerun. No production, E2, economic or K/R acceptance.

## 2026-11-19T09:22:55Z — DEC-014 comparison complete; RSO7 independent REVISE

- **Alternatives:** Candidate A proposed per-voter single-evaluation certified state cuts. Candidate B full BFT-SMaRt adoption was rejected for its Java business-runtime migration, custom durability/recovery obligations and lack of a demonstrated resource advantage.
- **Initial RSO7 forecast:** 214,492,899 B cumulative against 268,435,456 B and all listed operations below W, but this was never measured closure.
- **Independent blocker:** Mandatory cold delegation restoration raises cold reserve to 4,751,898 B, exceeding W=4,718,592 by 33,306 B. The scenario cut mix is also wrong, pending T/M exceeds its physical allowance, maximum torn snapshots exceed F, several view-change/stable schemas and operation derivations are incomplete, and historical RSO5 provenance differs by 34,556 B.
- **Decision:** RSO7 receives REVISE and no implementation spike is justified. The intended quorum design is not proven impossible, but essential transition rules, physical bounds and complete accounting are missing.
- **Receipts:** `docs/developers/v0.4-rso7-recovery-architecture.md` and `docs/evals/v04-dec014-architecture-review-2026-11-19.md`.
- **Next action:** Owner decides whether to authorize one bounded materially complete RSO7 revision and review. No implementation, campaign or production/K/R acceptance.

## 2026-11-19T10:49:50Z — DEC-015 RSO7 rejection independently confirmed

- **Finite revisions:** Digest-directed restoration, explicit view/stable schemas, paged snapshots and complete operation equations produced cold 4,587,515 B and cumulative 230,579,193 B forecasts, both within original work limits for the finite 72-proof fixture. These are diagnostic forecasts only.
- **Decisive physical rejection:** The original reducer permits 10,000 retained accepted/denied/conflict-relevant rows. Even at 100 B per row, one generation requires 1,000,000 B against D=524,288 B. Actual binary search rows are at least 276 B. Current+pending accepted-row-only D is 2,302,864 B; no page sharing or externalization into C/L/P rescues the model.
- **Residual defects:** New-view local-lock union and newViewQ semantics remain incomplete, and returning reserve omits PolicyHistory=114,688 B. Neither changes rejection.
- **Verdict:** CONFIRM REJECTION. No further RSO7 revision or implementation spike is justified. The finite accounting is reusable evidence for a genuinely different architecture only.
- **Receipt:** `docs/evals/v04-dec015-rso7-followup-review-2026-11-19.md`.
- **Next action:** Owner decides whether to explore a genuinely different state/recovery architecture or reconsider resource partitions. No production/K/R acceptance or campaign.

## 2026-11-19T08:08:53Z — DEC-014 production recovery alternatives authorized

- **Owner authorization:** Continue the production recovery feature and explore alternatives rather than treating the original-cap result as an unresolved endpoint.
- **Active comparison:** At most two candidates: a single-evaluation authenticated state machine with certified state cuts, and full adoption of an established BFT engine rather than the rejected CometBFT sidecar. One recommended design and one independent review follow.
- **Preserved contract:** Original production physical/work/deadline limits, exact business semantics, four-copy availability, five/quorum-four/one-Byzantine trust, role privacy and prospective funding remain unchanged. DEC-012 remains research-only; historical alternatives and stopped campaigns are not reset or rerun.
- **Scope:** Design and primary-source research only. No implementation, dependency installation, product test, campaign, deployment or acceptance follows from this authorization.
- **Next action:** Complete the comparison, bottom-up closure forecast and independent review; implementation needs a separate owner decision.

## 2026-11-20T10:35:57Z — DEC-016 RSO8-Range32 rejection confirmed

- **Physical falsifiers:** Fixed-five four-copy current+pending storage averages 4,416,000 B per node against D=524,288 B; at least 43 storage volunteers are a plaintext lower bound, not a sufficiency claim. A legal 10,000-reference hot-key shard needs 640,000 B for current+pending references alone, exceeding D by 115,712 B.
- **Work and aggregate:** Cold/NEW_VIEW/local-C forecasts exceed W by 602,862/488,174/455,639 B. Two all-shard terminal cuts forecast 448,502,720 B against cumulative 268,435,456 B. The additive entry model reaches 604/512, conditionally exceeding by 92 before control state.
- **Original-semantics defect:** Legacy attribution removes all rows for attributed issuer keys, not only explicitly listed spends. Its participant shards therefore cannot be derived only from the spend list.
- **Verdict:** Independent review CONFIRMS REJECTION. Spend routing and Atomix-style certificate shapes are qualitatively sound in narrow scope, but no candidate in this pass is viable and no implementation follows.
- **Receipts:** `docs/developers/v0.4-rso8-recovery-architecture.md` and `docs/evals/v04-dec016-rso8-rejection-review-2026-11-20.md`.
- **Next action:** Owner decides whether to explore sparse/stateless semantic verification, reconsider resource partitions or suspend production recovery. No implementation, campaign or acceptance.

## 2026-11-20T13:16:47Z — DEC-017 RSO9 rejection confirmed; requirements decision reached

- **Evidence failure:** A legal 10,000-row accept-generated history requires at least 10,240,000 B of signed certificate material per copy before encoding against C=262,144 B; encoded forecast is 15,455,739 B per copy. Compact roots cannot remove original evidence.
- **Prover and transition failures:** Minimal dual accepted-row indexes need 640,000 B against D=524,288 B. Legal issuer-wide deletion creates a 980,252 B pending mutation, 14,703,780 B materialization forecast and linear network/recovery work. Cold/returning/local-loss forecasts also exceed W.
- **Review correction:** Other-leaf non-inclusion must prove the queried path through divergence. Ordinary summary arithmetic is coherent but remains an optimistic schema, not differential reducer proof.
- **Decision:** Independent review CONFIRMS REJECTION. RSO7 global state, RSO8 ranges and RSO9 compact roots are closed as routine representation alternatives. No further ordinary variant is justified under the stop policy.
- **Receipts:** `docs/developers/v0.4-rso9-recovery-architecture.md` and `docs/evals/v04-dec017-rso9-rejection-review-2026-11-20.md`.
- **Next action:** Owner explicitly reconsiders resource/evidence requirements or suspends production recovery. No cap change, implementation, campaign or acceptance is inferred.

## 2026-11-21T18:30:23Z — DEC-018 resource rebaseline receives independent REVISE

- **Proposal analyzed:** C=256 MiB, D=512 MiB, P/F=32 MiB, W=4 GiB, cumulative qualification work=8 TiB, aggregate=8 GiB, 16,384 entries, metadata=32 MiB, ordinary network=2 MiB and exceptional network=4 GiB per completion. No values are approved.
- **Arithmetic:** Source object sizes and most physical/work/network totals verify after corrections. A claim that two recovery attempts exceed 2 GiB was false in binary units; they leave 99,160,576 B. Actual cold completeness, delegation cardinality, failures, migration and lifetime schedules remain unresolved.
- **Operational result:** The model describes provisioned infrastructure, not lightweight personal volunteers. A 4 GiB transfer needs 1.145 Gb/s at 30 seconds or 114.5 Mb/s at five minutes before overhead. Memory, power, labor, recruitment, correlated availability and economics remain unmeasured.
- **Decision:** Do not adopt the contract or revive RSO7/RSO8/RSO9. First choose the product/deployment direction.
- **Receipts:** `docs/developers/v0.4-production-resource-rebaseline.md` and `docs/evals/v04-dec018-resource-rebaseline-review-2026-11-21.md`.
- **Next action:** Owner chooses provisioned-infrastructure evaluation, lightweight-volunteer scope change or suspension. No implementation, campaign or acceptance.

## 2026-11-22T11:20:25Z — DEC-020 client-held discovery exploration reviewed on dedicated branch

- **Architecture:** Original content and exact signed indexes remain client-held; local summary/intent, existing Nomic embeddings and LSH produce leased discovery records; authorized online clients deliver originals; bounded encrypted mailboxes hold requests while recipients are offline. This changes the content plane, not FEAT-001 control-plane recovery.
- **Independent verdict:** REVISE. Fix refreshed-generation mailbox redeposit/ACK semantics, lease-refresh notification dedup, inclusive 512-KiB quota accounting, conflict/fork retention and complete crash/drain/withdrawal schedules before considering implementation.
- **Privacy and product gates:** Stable `clientLeaseId` creates a linkability/quota tradeoff requiring an owner decision. Existing K5/K6 failures remain open; local generation, HMAC commitments and encrypted mailboxes do not establish confidentiality. Client offline/loss and discovery-versus-fulfillment denominators must be explicit.
- **Model evaluation:** Qwen2.5 1.5B/3B/0.5B remain unselected. 3B has separate research/commercial license constraints. Strict JSON validation, exact cache/replay, bilingual quality, faithfulness, cold resource and physical measurements are specified without execution.
- **Receipts:** `docs/developers/v0.4-client-held-discovery-architecture.md` and `docs/evals/v04-dec020-client-held-discovery-review-2026-11-22.md`.
- **Branch:** `feature/client-held-discovery` created from `development`; no implementation, model download, campaign or acceptance occurred.
- **Next action:** Owner decides whether to authorize one bounded specification revision and follow-up review. Any implementation spike needs separate approval.

## 2026-11-22T11:46:07Z — DEC-021 client-held discovery prototype is plausible

- **Final verdict:** ACCEPT FOR BOUNDED PROTOTYPE EVALUATION. Independent follow-up found the revised protocol plausible for implementation evaluation, with no specified duplicate-spend/notice, lost-acknowledgment within the declared two-of-three replica-loss envelope, or stale-resurrection schedule remaining.
- **Corrections closed:** Generation-scoped mailbox redeposit/ACK, lease-vs-semantic revision notification identity, conflict/quarantine, one-writer reconciliation, exact replay, crash/drain/withdrawal/compaction and client-loss boundaries are specified. Stable lease pseudonymity is an explicit prototype choice; K5/K6 and FEAT-001 remain open.
- **Inclusive quota:** Both active and draining generations are charged. Per-request 223,232 B plus fixed 53,248 B gives 3,624,960 B for 16 requests, leaving 569,344 B under the independent 4-MiB byte cap. The 17th request and actual byte overflow are rejected; full-quota maintenance remains mandatory.
- **Prototype boundary:** Fixed derivation/embedding fixtures; no generative model or new queue dependency is required for the first protocol spike. Source changes, staged fault/resource controls and stop criteria are mapped. Model evaluation and licensing remain separate.
- **Receipt:** `docs/evals/v04-dec021-implementation-feasibility-review-2026-11-22.md`.
- **Next action:** Owner separately decides whether to authorize the bounded protocol prototype. No production/K/R acceptance or release.

## 2026-11-22T12:22:54Z — DEC-022 prototype stage 1 canonical schemas and quota

- **Authorization and scope:** Owner accepted the bounded protocol prototype. Stage 1 adds real Ed25519-signed leased indexes, HMAC original commitments, stable logical offline-request IDs, generation-scoped storage/ACK identities, exact full-byte replay/conflict handling and the inclusive quota ledger. Fixed fixtures only; no model or new dependency.
- **Verification:** Twenty-three focused core tests pass, plus core and portable actual-source noEmit. No relay/node integration has occurred yet.
- **Quota:** Sixteen-request active+draining model remains 3,624,960 B with 569,344 B headroom under 4 MiB. Count/actual-byte overflow refuse independently; full-quota duplicate/ACK/withdrawal maintenance and lowering-refusal are covered.
- **Files:** New core leased-index/offline-request modules and focused tests; core exports updated.
- **Next action:** Implement leased-index state and stable notification identity, then the generation-aware mailbox. No production/K/R acceptance.

## 2026-11-22T13:04:34Z — DEC-022 prototype stage 2 lease state and notifications

- **Implemented:** Encrypted atomic client originals/keys/operations/outbox/writer/dedup state; terminal signed withdrawal; one-writer reconciliation; relay exact-byte duplicates, stale refusal, retained conflicts/quarantine, expiry and withdrawal convergence; exact-byte offline replica repair with stable notification dedup evidence.
- **Refresh semantics:** Lease-only refresh changes no semantic fields and does not re-match or clear dedup. Semantic revisions use a separate controlled path without manufacturing a second logical notification. Legacy replaceAndMatch behavior remains unchanged.
- **Verification:** Forty-two focused/affected core/relay/node tests and portable actual-source noEmit pass, including restart, atomic-rename failure, repair and notification cases.
- **Integration boundary:** New stores are not yet wired into relay RPC/CLI; mailbox and original-content delivery are not implemented. Multi-device concurrent writing remains excluded.
- **Next action:** Implement the generation-aware offline mailbox, receipts, drain/withdrawal, admission evidence and crash/compaction controls. No production/K/R acceptance.

## 2026-11-22T14:14:31Z — DEC-022 prototype stage 3 encrypted generation-aware mailbox

- **Implemented:** Real fixed-padding NaCl envelopes, exact encrypted replay, signed generation/ciphertext receipts, admission replay, refreshed redeposit, active+draining generations, recipient encrypted inbox/dedup before ACK, observed-remove generation ACKs, withdrawal/ACK-before-deposit controls, stored/queued distinction, quota integration, anti-entropy and causal compaction.
- **Verification:** Implementation agent's 103 affected tests across 15 files pass, including real local-network mailbox replication. Parent then ran the four new focused suites ten consecutive times after fixing a nondeterministic negative fixture; all repetitions and portable actual-source noEmit pass. No process-kill campaign or new three-relay network transport was run.
- **Integration boundary:** Stores are not wired into relay server RPC/network client; original-content delivery and UI remain absent.
- **Next action:** Implement scoped online original-content grants and commitment verification, then composed validation and independent code review. No production/K/R acceptance.

## 2026-11-22T14:43:25Z — DEC-022 prototype stage 4 authorized online content delivery

- **Implemented:** Strict signed content request/single-use grant/response records; explicit owner grant separate from relationship consent; real channel encryption; exact original+commitment-key response; recipient signature/channel/sequence/grant/expiry/HMAC verification before durable commit; exact replay, supersession and withdrawal behavior.
- **Verification:** Twenty-seven focused/affected tests across eight files pass, including loopback private forwarding and relationship replication. Actual-source noEmit and diff checks pass. Closed clients perform no work, and original responses are not journaled as offline content.
- **Integration boundary:** Content store is not wired into PairwiseChannelManagerV2 or live relay-client methods; tests compose real encrypted operations between in-process client stores. No process-kill campaign, UI, model or external network was added.
- **Next action:** Run a composed end-to-end prototype, resource evidence and independent code review across all four stages. No production/K/R acceptance.

## 2026-11-22T15:30:20Z — DEC-022 bounded in-process prototype complete and independently accepted

- **Composed evidence:** Actual local/relay stores complete publication, offline-owner repair, refresh without duplicate notice, encrypted refreshed redeposit, three signed queued receipts, recipient restart/inbox-before-ACK, generation-scoped ACK, authorized channel-encrypted original delivery, withdrawal and composed quota checks.
- **Defects corrected:** Exact replay after withdrawal, foreign-signer withdrawal on direct/sync/restart, and changed-ciphertext-after-ACK conflict handling. A nondeterministic negative fixture was also corrected and repeatedly validated.
- **Final validation:** 173/173 tests across 29 files, actual-source noEmit, build and diff checks pass. Independent code review returns ACCEPT BOUNDED IN-PROCESS PROTOTYPE.
- **Local process facts:** Isolated composed run: 2.11 seconds wall, 1.63 seconds user CPU, 0.32 seconds system CPU, 208,257,024 B maximum RSS. These are not physical-power, real-network or K7 qualification.
- **Boundaries:** No live server RPC/network-client/UI integration, process-kill campaign, relay-global quota, external deployment or model arm. Client-loss, privacy, FEAT-001 recovery and all production/K/R gates remain open.
- **Receipt:** `docs/evals/v04-dec022-prototype-review-2026-11-22.md`.
- **Next action:** Owner decides whether to authorize live integration or further qualification; no acceptance is inherited from the in-process prototype.

## 2026-11-22T18:25:26Z — DEC-023 live relay/client integration independently accepted

- **Live scope:** Signed leased-index publication/search/refresh/withdrawal/repair, encrypted offline deposit/fetch/ACK, stored/queued receipts, anti-entropy/restart persistence, direct and two-relay private online content delivery, and disconnect fencing now run over actual relay listeners and Node network clients.
- **Review corrections:** Repaired terminal withdrawal propagation, exact-publication conflict quarantine, durable live conflict commits without another admission spend, and exact search publication/generation identity were added with direct/repair/restart controls.
- **Validation:** Seven final live tests and 211/211 affected tests across 32 files pass; actual-source noEmit, build and diff checks pass. Independent final review returns ACCEPT LIVE INTEGRATION.
- **Qualification boundary:** No packet impairment, process-kill, physical-resource, independent deployment, model, UI or installer evidence. K5/K6, FEAT-001 and K1–K8 remain open; this is not production acceptance.
- **Receipt:** `docs/evals/v04-dec023-live-integration-review-2026-11-22.md`.
- **Next action:** Run real-network impairment and actual process-death qualification, then local resource profiles and independent review.

## 2026-11-22T18:52:31Z — DEC-023 local process-death and loopback-fault evidence accepted

- **Process evidence:** Nine tests record 15 actual SIGKILL exits across publication/refresh/withdrawal/repair, mailbox deposit/sync/inbox/ACK, queued-copy loss and online content. Exact reopen/retry produces no duplicate allocation, spend, inbox item or stale resurrection.
- **Evidence correction:** Independent review caught an earlier 14-exit narrative; the current source and hashed parent log confirm 15. The sanitized record preserves every PID/barrier and the correction.
- **Network scope:** Two ordered/backpressured TCP tests inject 5 ms forwarding latency and connection resets with actual counts, bytes and timings. They explicitly provide no below-TCP packet-loss/retransmission evidence.
- **Validation:** Process 9/9, network 2/2, final live 7/7 and composed affected 51/51 tests pass; noEmit/build/diff checks pass. Independent review accepts the reconciled local fault evidence.
- **Receipts:** `docs/evals/v04-dec023-local-fault-review-2026-11-22.md` and `delivery/results/client-held-local-fault-qualification.json`.
- **Next action:** Establish packet-impairment capability and complete local resource profiles. External deployment and production/K/R acceptance remain open.

## 2026-11-22T22:55:08Z — DEC-023 local quantitative baseline fails K1/K7

- **Nominal result:** One 10,000-publication/five-replica run submitted 1,002 operations with 455 good (45.41%) and 538 timeouts. All 334 searches timed out. Overall p95 9,315.823 ms exceeds 6 seconds; publish p95 9,354.585 ms and mailbox p95 4,831.385 ms also fail their budgets.
- **Resource failures:** Per-relay peak RSS 629–683 MB exceeds 512 MiB; aggregate peak 2.899 GB exceeds startup 2 GiB; final aggregate 2.490 GB exceeds sustained 1.5 GiB. Thirty-minute idle CPU is 1.8307% of one core, above 1%. Network traffic is 167,691 B per good operation, within 1 MiB.
- **Root causes:** Full publication/index serialization per refresh, repeated active-record/history reconstruction during search, and fresh-TCP overhead. Production rate limits are not the cause. Search validation needs exact count/publication/generation checks.
- **Evidence:** `delivery/results/client-held-local-resource-nominal-run-1.json`, `client-held-local-resource-idle-1800s.json`, and `docs/evals/v04-dec023-failed-local-resource-baseline-2026-11-22.md`.
- **Next action:** Correct incremental persistence and exact search indexing, obtain independent review and rerun focused correctness before another nominal run. No smaller workload or weakened gate is allowed.

## 2026-11-22T23:15:44Z — DEC-023 scaling corrections accepted for nominal rerun

- **Corrections:** Atomic base migration with bounded incremental operation/dedup logs; committed-prefix recovery; direct exact-publication/generation lookup for search; exact search result validation. Fresh TCP, workload, deadlines, quotas and rate limits are unchanged.
- **Validation:** Forty-six focused store/matching/live/process/mailbox tests, actual-source noEmit, build and diff checks pass. Independent review accepts a fresh measurement, not production qualification.
- **Existing failures remain:** Previous nominal success/latency/memory and independent 30-minute idle CPU/startup-memory failures are preserved. New nominal and idle runs must establish the corrected resource result.
- **Receipt:** `docs/evals/v04-dec023-scaling-corrections-review-2026-11-23.md`.
- **Next action:** Run corrected nominal and idle measurements with unchanged workload and gates, then independent resource review.

## 2026-11-23T06:00:58Z — DEC-023 quantitative harness accepted after oracle corrections

- **Search validation:** Complete expected top-10 identities/order, complementary need/offer semantics, scope/signature/expiry/current-state checks and false-positive/truncation rejection are enforced; no exact-one-result assumption remains.
- **Independent relay state:** Definite accepted/duplicate acknowledgments advance only the corresponding relay in settlement order, including partial success. Sticky uncertainty makes dependent validation inconclusive without blaming a correct server or increasing good counts.
- **Replay and identity:** Replay targets fully acknowledged originals with per-relay reasons retained. Validator code is included in artifact source identity.
- **Validation:** Eight focused validator/partial-success/uncertainty controls, 6/6 development-smoke operations and 54/54 affected tests pass; noEmit/build/diff checks pass. Independent review accepts a nominal rerun.
- **Receipt:** `docs/evals/v04-dec023-quantitative-harness-review-2026-11-23.md`.
- **Next action:** Rerun the unchanged nominal workload and complete independent resource review. No production/K/R acceptance.

## 2026-11-23T06:47:21Z — DEC-023 retry scheduler accepted after shared-window corrections

- **Scheduling:** Attempts aggregate both coordinators within independent relay/source buckets. All five relay windows are awaited; unknown starts use a conservative quiet window. At exact expiry the scheduler waits 1 ms, matching production's strict reset comparison.
- **Evidence:** Per-relay attempts/results/reasons and actual wait are retained. Offered workload, rate limits, primary/retry latency classification and all targets are unchanged.
- **Validation:** Fourteen focused controls, 6/6 development-smoke operations and exact duplicate replay on all five relays pass after conservative waiting; noEmit/build/diff checks pass. Independent review accepts a nominal rerun.
- **Receipt:** `docs/evals/v04-dec023-retry-scheduling-review-2026-11-23.md`.
- **Next action:** Rerun the unchanged nominal workload and review resource results. No production/K/R acceptance.

## 2026-11-23T08:23:13Z — DEC-023 persisted oracle and outbox corrections accepted

- **Oracle reconstruction:** Each relay restores its current signed state and incremental matching order rather than the original seed or stale Hamming snapshot. Exact generation, expiry, conflict and withdrawal filtering are preserved.
- **Ordering control:** Raw insertion order is used instead of zero-query similarity ranking. A corrected tied-query control proves order preservation with 96-bit differences for both candidates and rejects reversed results.
- **Outbox:** Actual retained cardinality drives rotation at 48 entries without changing the production 64-entry cap; a 65-operation control verifies safe rotation.
- **Validation:** Nineteen focused controls, 6/6 refreshed-state smoke and 57/57 affected tests pass; noEmit/build/diff checks pass. Independent review accepts a nominal rerun.
- **Receipt:** `docs/evals/v04-dec023-oracle-and-outbox-review-2026-11-23.md`.
- **Next action:** Rerun the unchanged nominal workload and review resource results. No production/K/R acceptance.

## 2026-11-23T08:23:13Z — DEC-023 nominal protocol behavior clean; resources still fail

- **Measured result:** All 334 searches and 334 mailbox operations validate and exact replay succeeds. Overall good is 807/1002 (80.54%) because 195 publishes hit unchanged production rate limits; no timeout or inconclusive results remain.
- **Resource gates:** Overall p95 5,602.577 ms and p99 6,301.181 ms are within nominal limits, but mailbox p95 6,051.685 ms exceeds the 3-second protected-decision budget. Relay/aggregate RSS remain above limits and publish refusals keep success below 99.5%.
- **Next action:** Reduce measured memory and preserve the unchanged rate-limit topology; do not increase limits to manufacture a pass.

## 2026-11-24T18:40:01Z — DEC-023 memory and persistence corrections accepted for measurement

- **Corrections:** Live stats instead of duplicate full-store reads; production/seed and startup-RSS identity; byte-preserved legacy base with empty incremental log; bounded JSON writing; single-parse signed-timestamp validation; streamed journal startup and two-pass bounded compaction.
- **Validation:** Eighty focused persistence/mailbox/live/process/resource controls and 6/6 development-smoke operations pass; noEmit/build/diff checks pass. Independent review accepts a new nominal measurement.
- **Resource claim:** Expected memory reductions are not measured claims. Historical offset eviction, full base JSON parsing, leased-log compaction, shared-source publish limits and physical power remain open.
- **Receipt:** `docs/evals/v04-dec023-memory-corrections-review-2026-11-24.md`.
- **Next action:** Rerun the unchanged nominal workload and review actual resource results. No production/K/R acceptance.

## 2026-12-02T10:55:20Z — Owner-authorized client-held application integration

- **Scope:** Preparatory R5/FEAT-007 application integration on `feature/client-held-discovery` at `7444e5db089601bd1552c8bb535f512d09e8a5c9`; FEAT-001 remains blocked and FEAT-007 is not marked ready or complete.
- **Observable result:** Real desktop publish/search, lease renewal, offline request draining, restart recovery, explicit content authorization, relay rebinding, and graceful shutdown must use the client-held stores through configured admission and private transport.
- **Invariants:** Preserve legacy records/outboxes, exact retries, per-destination admission, all existing quotas/deadlines, explicit owner grants, encrypted original storage, and no-direct-downgrade behavior. No `live-test-v1` or dummy capability may enter production code.
- **Exclusions:** Packet impairment, stopped recovery/privacy campaigns, independent deployment, production routing, release, and K1–K8 acceptance are outside this block.
- **Resource checkpoint:** No new resource campaign is authorized. Existing DEC-024 2 GiB application/512 MiB relay limits and thin-headroom risk remain unchanged; measure only the frozen integrated candidate after correctness review if separately warranted.
- **Next action:** Run the existing client-held characterization baseline, close sender-ACK/content-crash/durable-enumeration/admission-replay gaps with independent protocol review, then implement the session-owned runtime and real application integration.

## 2026-12-02T23:11:11Z — Client-held desktop candidate preserved for final composition

- **Implementation:** Real desktop client-held publish/search/renew/withdraw, offline draining, explicit content grant/deny, restart recovery, relay rebind, owner pause, lock, and graceful shutdown are implemented with configured admission and legacy compatibility. New desktop send operations default to the runtime; the legacy opt-out remains.
- **Review:** Independent protocol, integrated application, and final evidence reviews returned ACCEPT after distinguishing corrections. No production/K/R acceptance follows.
- **Evidence:** Trusted WSS with protected four-of-five admission and witness loss/recovery passes. Real configured desktop SIGKILL tests cover publication/deposit/inbox/ACK/content barriers with exact replay and no duplicate logical effect or accepted spend binding.
- **Validation status:** The final affected composition is still running. Earlier focused runtime/store/app/UI suites and root/app builds pass. Tauri compilation is blocked because cargo/rustc/rustfmt are unavailable.
- **Receipt:** `docs/evals/v04-client-held-application-integration-2026-12-03.md`.
- **Next action:** Commit and push the reviewed candidate immediately, then record the final composition and build results without inferring production qualification.

## 2026-12-02T23:46:11Z — Client-held application integration complete locally

- **Final evidence:** Exact implementation commit `fea6617` passed **25/25 files and 114/114 tests** in 716.65 seconds with one worker. Root TypeScript and app Vite builds pass. An earlier 113/114 run and the evidence-only correction are preserved in the receipt.
- **Independent acceptance:** Protocol, integrated application, and final evidence reviews all returned ACCEPT after corrections. WSS/protected four-of-five and every requested desktop crash barrier are included.
- **Pushed history:** `1b9fc33` implementation, `fea6617` crash-evidence correction, and `a4a14cb` status documentation on `feature/client-held-discovery`.
- **Limits:** Tauri compilation is unavailable because Rust tools are missing. Physical power, below-TCP impairment, independent deployment, relay-global capacity, thin memory headroom, FEAT-001 recovery, K4 fairness, K5/K6 privacy, K8, production routing, and release remain open.
- **Next action:** Preserve this local integration candidate. Resume only a separately authorized remaining production gate; do not infer production qualification or restart deferred packet/recovery work.

## 2026-12-04T02:44:24Z — DEC-025 integrated resource qualification failed

- **Outcome:** The actual desktop integrated development candidate failed K1/K7; the three-nominal/three-burst/30-minute-idle campaign was not started. Work is preserved on `feature/client-held-resource-qualification`, separate from the last green `feature/client-held-discovery` candidate.
- **Measured failure:** Sanitized frozen smoke evidence records 4/6 good operations, a 13.386-second publish, a 10.256-second mailbox timeout, content 0/4 under discovery rate limiting, and 36,055,286 physical bytes / 4 good = 8.596 MiB per good operation against 1 MiB. RSS, disk reconciliation, exact replay, invalid-admission and protected-decision checks passed in that smoke.
- **Capacity evidence:** Six operations produced 3,231 short-lived connections, 2,619 on entry edges. Cumulative one-host work repeatedly exhausted the unchanged 60-discovery/60-second per-IP windows. Accurate retry metadata does not create capacity; a genuine 45.406-second retry window exceeded the unchanged observation window. Final composed desktop lifecycle was red at 1/4 passing.
- **Harness hygiene:** Actual default-on desktop/configured-admission measurement, fail-closed network accounting, fixed-window offered pacing, cleanup, and restored real-model offline/relock checks pass focused tests. Root build passes. The final broad independent review timed out and then failed its connection, so no final acceptance is claimed.
- **Receipt:** `docs/evals/v04-dec025-integrated-resource-qualification-2026-12-04.md`.
- **Next action:** Stop this same-design qualification line. A new attempt needs an owner-authorized independently reviewed architecture that reduces fresh private-discovery demand, or a separately justified deployment/topology decision. Do not start the long campaign or relax limits.

## 2026-12-04T19:55:12Z — DEC-026 private-session preflight stopped at evidence gate

- **Outcome:** NO-GO before both-hop session implementation. No DEC-026 smoke or forecast was accepted; the stopped DEC-025 campaign was not rerun.
- **Instrumentation:** Optional semantic/physical diagnostic support, inner private costs, per-label totals, real HTTP correlation, WSS lifecycle capture, keyed safe digests, bounded isolated observers, and cleanup were implemented. Root build and affected private/relay/eval suites pass 79/79.
- **Final independent review:** REVISE. Occurrence counters remain coupled to emitters; both missing-frame and paired-duplicate counterexamples pass incorrectly; per-attempt outcome/traffic labels remain wrong; socket residuals cannot substantiate retransmission/packet coverage.
- **Receipt:** `docs/evals/v04-dec026-private-session-preflight-no-go-2026-12-04.md`.
- **Next action:** Do not implement private sessions. A future attempt first needs independent occurrence evidence, per-attempt labels, an honest packet/transport measurement boundary, fresh review, and the frozen forecast. Preserve all no-go evidence.

## 2026-12-04T20:18:26Z — Portable Codex handover

- **Handoff:** `CODEX-HANDOVER-2026-12-04.md` records the worktree, current experimental branch `feature/client-held-resource-qualification` at `3588a75`, PR #37 targeting development, last green `feature/client-held-discovery` at `7d4d0e9`, exact evidence, all current review failures, and safe next actions.
- **State check:** Tracked tree was clean, PR #37 was open and mergeable, and no measurement processes remained. Existing unrelated untracked artifacts remain preserved.
- **Next action:** Receiving session reads the portable handover before any work and starts only with the independent occurrence/per-attempt/transport evidence blockers. No private sessions, stopped campaigns, or production claim.

## 2026-12-04T20:31:07Z — DEC-026 receiving-session evidence correction started

- **Scope:** Owner requested the portable handover resume. Read AGENTS, HANDOVER, active checkpoint/KPIs, current receipts and DEC-023–026; preserve all unrelated work.
- **Entry identity:** `b6fd96c7f6d004eb2b4c2072810da44372b98641`, tracked clean; inherited untracked artifacts preserved; no running measurement/test processes.
- **Deliverable:** Correct independent occurrence evidence, per-attempt outcomes/classes and the socket measurement boundary with distinguishing tests and independent review. The experiment contract is appended to the existing DEC-026 no-go receipt.
- **Limits:** No sessions, smoke/forecast, campaign, production/K1–K8 acceptance or changed targets. Shared entry usage: five-hour 12%, weekly 2%; older effort remains cumulative/unknown.

## 2026-12-04T22:56:37Z — DEC-026 socket-stream evidence correction accepted

- Independent review accepted the final 18-file candidate after one correction pass and a narrow hook-coverage check. 85/85 tests across 8 files passed in 90.07s. Root build and diff checks passed.
- The socket measurement excludes packet overhead and retransmissions. The transport forecast and private sessions remain NO-GO. See the updated DEC-026 receipt for commands, source identity and limits.

## 2026-12-04T23:38:37Z — DEC-026 desktop packet smoke timed out

- Independent review accepted the clean and one-drop WSS controls. The revised contract independently captures packets and classifies shutdown tails.
- One authorized desktop smoke timed out at 600 seconds. The incomplete record has no operation counts or closed-flow ledger. Capture counted 123,578 packets with zero kernel drops. The container stopped.
- Forecast remains NO-GO. See the updated DEC-026 receipt for source identity, saved limits and the next decision.

## 2026-12-05T00:41:02Z — DEC-026 interruption checkpoints verified

- Added reviewed evaluator interruption evidence and parent-first supervisor. TypeScript build, 36 affected tests, three supervisor subprocess controls and overwrite controls passed.
- The desktop timeout remains failed. Forecast and private sessions remain NO-GO. A new bounded diagnostic requires separate authorization.

## 2026-12-05T01:10:21Z — DEC-026 instrumented desktop rerun failed at shutdown

- Partial checkpoint: six operations returned, four good, no active operations or scheduler grants.
- The evaluator encountered missing local HTTP lifecycle data. The packet analyzer stopped at TCP tuple reuse. No reconciled result, forecast or repeat.

## 2026-12-05T06:38:53Z — DEC-026 finalization corrections verified

- Local HTTP lifecycle metadata and TCP tuple lifetime attribution are corrected. Independent review, build, 25 TypeScript tests, 11 Python controls and both isolated WSS controls passed.
- Prior failed rerun remains intact. No additional desktop workload or forecast ran.

## 2026-12-05T06:56:49Z — DEC-026 corrected-finalization preflight failed

- Evaluator completed. Four of six operations good, both mailboxes outside ten seconds, zero of four content attempts good.
- Socket stream 25,611,628 B total. Semantic and independent packet reconciliation failed; 90,048 captured packets and zero kernel drops. No forecast or repeat.

## 2026-12-05T07:05:45Z — DEC-026 foreground mailbox deposit optimized

- First deposit now returns a durable receipt-backed state without synchronous sender-ACK probes or target reconciliation. The three-relay fixture went from 12 foreground calls to three.
- Independent review, root build and 43 focused tests passed. No content or end-to-end qualification, forecast, or desktop repeat followed.

## 2026-12-05T07:11:38Z — DEC-026 content status wait reduced

- Content status can return after its existing shared polls while unrelated maintenance continues. Poll cadence, state fencing, and session drain are preserved.
- Independent review, root build and 51 affected tests passed. No desktop rerun, content qualification or forecast.

## 2026-12-05T13:16:57Z — DEC-026 bounded attribution and pacing experiments

The integrated evaluator now uses the relay's actual caller window and retains incomplete offers through completion. At source 0f3ed11 the root build and 75 affected tests passed. In one desktop lifecycle, a directly observed destination refusal matched an owner poll. A later content send fell wholly within a 2.058 s gap between owner polls and the retry encountered discovery refusal. The desktop missed its inbox deadline. Separate trusted WSS and native Node controls measured both-hop setup/DATA and distinguished queued from emitted bytes. The historical 380 B gap and full forecast remain open. DEC-026 stays NO-GO. [Evidence, limits and next control](../docs/evals/v04-dec026-private-session-preflight-no-go-2026-12-04.md#both-hop-cost-destination-failure-and-native-socket-controls-on-december-5)

## 2026-12-05T14:09:05Z — DEC-026 recipient handoff

Three isolated worktrees compared successor-poll timing, exact sender replay and destination registration. The baseline at 94dd909 passed the root build and 74 tests in four affected suites. The configured-wallet control observed a refused M2, an admitted successor receive and a successful same-payload replay. Separate single-deadline controls and their counterexamples are in the [handoff receipt](../docs/evals/v04-dec026-recipient-handoff-2026-12-05.md). The decision remains NO-GO.

## 2026-12-05T14:59:24Z — DEC-026 mailbox and restart diagnosis

The killed-sender recovery control passed. A separate lifecycle progressed through lease renewal, pause and withdrawal, then encountered a 49.8-second cooldown before the final 45-second recovery assertion. Targeted replica repairs and complete-page scans are on the evidence branch. The [three desktop traces](../docs/handover/2026-12-05/dec026-mailbox-status/README.md) identify their respective source revisions and limitations. The six-operation forecast remains open.

## 2026-12-05T15:23:32Z — Frozen desktop with both controls

Both requester content sends and the grant response succeeded. The two-desktop lifecycle passed with verified ws 8.23.1, with zero missing or duplicate socket lifecycles. One optional handoff reported an error. The five-replica workload, physical reconciliation and resource forecast remain open. [Desktop traces](../docs/handover/2026-12-05/dec026-mailbox-status/README.md) · [Transport memory](../docs/handover/2026-12-05/dec026-memory/README.md)

## 2026-12-05T15:40:00Z — Six-operation measurement and physical diagnosis

Both mailboxes passed within five seconds. The two searches saw four destinations, the two publishes lacked five verified commits, and the reverse channel deposit failed. Independent replay of the retained 56,582 packets reconciled all 3,642 directions. Semantic coverage is still incomplete. Corrected bootstrap recovery and immutable socket close times have targeted regression controls. [Measured outcomes, byte model and memory](../docs/handover/2026-12-05/dec026-native-six-73f433a/README.md)

## 2026-12-05T16:27:00Z — Placement, reply recovery and staged funding

One valid read could restore the writer and clear its retry state while one selected store still lacked the signed publication. Four independent stores held the canonical bytes in the failing five-store control. The repaired runtime retains pending placement, repairs the unverified store, and clears stale errors when an external repair has already restored every copy. The responder now uses the original requester's signed target and checks consent again immediately before sending. The combined runtime, desktop replay and socket controls passed 82 tests. A real managed-wallet control reached 257 issued tokens while retaining the original 256-available cap and all 128 existing reservations. Both root and desktop server builds passed. [Reply recovery](../docs/handover/2026-12-05/dec026-reply-replay/README.md)

The fixed-capacity page alternatives miss the unchanged burst budget. A separate process-level control identified retained Argon2id WASM memory after derivation. The native implementation produced matching v2 identities in both directions. Its complete desktop footprint and concurrent unlock latency remain under measurement. [Memory evidence](../docs/handover/2026-12-05/dec026-memory/README.md) · [Frozen next diagnostic](../docs/developers/v0.4-completion-plan.md)

## 2026-12-05T17:12:28Z — Startup, proxy responsiveness and process memory

The second six-operation attempt stopped during setup. A later four-desktop control reached all five destinations for every initial publication and reconciled physical traffic. Its semantic ledger and 2 GiB memory gate failed. A controlled comparison isolated a proxy stall during wallet issuance, and a native encrypted-store control measured the retained SQLite footprint. See the [active checkpoint and reproduction receipts](../docs/developers/v0.4-completion-plan.md).

## 2026-12-05T17:43:53Z — bounded six-operation run

Source `0185e9a` completed five of six good operations, two of four good content exchanges and the separate five-store exact replay. Four desktops and eight relays fit under the 2 GiB ceiling. The full forecast and strict message ledger remain open. [Receipt](../docs/handover/2026-12-05/dec026-bundled-six-0185e9a/README.md)

## 2026-12-05T18:20:00Z — Six primary operations passed

At `0791a0b` both five-store publications, both searches and both mailbox deliveries passed. The message ledger reconciled across all twelve workers. The supervisor stopped the run during the fourth content offer after the third had failed. DEC-026 remains NO-GO. [Results, cause and limits](../docs/handover/2026-12-05/dec026-bundled-six-0791a0b/README.md)

## Two confirmed content deliveries and the remaining funding gap

Source `f1e9a0d` completed all six primary offers and two durable content exchanges. The owner had four tokens available after the second exchange. The third waited for entry capacity until cutoff. An unrelated requester emitted 88 paid searches during content capacity waits and 25 during replay quiet time. A separate five-store regression reproduced a sender retry timer surviving its durable ACK. The original capture cannot identify its timer. Native capture ownership and independent wire accounting passed. The full funding and resource forecasts remain open. [Results and replay](../docs/handover/2026-12-05/dec026-bundled-six-f1e9a0d/README.md)

## Completed four-attempt wallet control

Source `aa67805` completed all six primary offers, both explicit controls and all four content attempts. The second delivered the original and durably acknowledged the grant. The owner was funded when the first timed out, exhausted its last token during the third and entered the fourth empty. Capture ownership and native accounting closed. One local ledger missed two empty-connection lifecycle events. [Measurements and reproduction](../docs/handover/2026-12-05/dec026-bundled-six-aa67805/README.md)

## Publication scheduling and single-grant recovery

The source-specific publication schedule at `65dbe0b` completed all six primary offers, all 90 planned publication exchanges and the semantic ledgers for all four desktops and eight relays. The load phase took 192.159 seconds, compared with 316.048 in the preceding run. None of its four content exchanges finished on time. Two owner grant attempts received HTTP 409 `counterparty_offline`. The other two had no retained grant HTTP outcome. The native audit reconciled all 7,604 packet directions. The original strict socket audit remained red. [Vector evidence](../docs/handover/2026-12-06/dec026-publication-vector-six-65dbe0b/README.md)

The first recovery comparison at `9d06d15` stopped in warmup. Both publications wrote five exact commits, but the second completed only 13 of 15 planned exchanges. One entry relay had accepted 44 calls when the scheduler reserved 12 more. A desktop then made nine background requests. Total demand reached 62 and the relay refused two at its limit of 60. The evaluator reached zero content attempts. [Interrupted run](../docs/handover/2026-12-06/dec026-single-grant-recovery-six-9d06d15/README.md) · [Source of the nine background requests](../docs/evals/dec026-startup-vector-race/README.md)

The repeat at `f10d9fe` ran identical application and evaluator code. Five of six primary offers passed. One publication returned HTTP 200 in the waiting state with zero proven commits and only four of its 15 planned exchanges complete. The other five publication plans completed. One of four content attempts passed. On that attempt the owner received HTTP 409 `counterparty_offline`, made one authorized recovery read and received HTTP 200. The requester received the original text and the same grant reached its durable used state within 2.865 seconds. The retry ran during the recovery read, and the trace cannot distinguish that read from a concurrent background retry as its sole trigger. The owner had 11 tokens left afterward and zero at the start of each later attempt. The second grant returned HTTP 409 `empty_wallet`. The requester also entered the fourth attempt empty. All 10,352 packet directions reconciled in the native audit, and the original strict socket audit remained red. [Repeat and packet replay](../docs/handover/2026-12-06/dec026-single-grant-recovery-six-f10d9fe/README.md)

During the 71.308-second wait between the first two attempts, five mailbox fetches and six channel polls presented owner authorizations. The wallet recorded 11 additional reservations and reached zero. The final funded poll received the next request, but the owner had exhausted its wallet when it tried to grant the response. [Wallet and request timeline](../docs/evals/dec026-owner-eleven-reservations/README.md)

The full healthy workload has two independently reproducible deficits. Even with 22 nominal owner lifetimes, setup and fresh five-front recipient reads need 2,000 owner authorizations against 1,408 issued. Burst needs 2,030 against 1,536. In the complete burst schedule, current-format ciphertext fields alone need 1,279,862,352 bytes for 26,974 exchanges, or 1.218 MiB per good operation even if all 1,002 pass. Both calculations grant free retries and content. The wire estimate is conditional on complete fresh reads and the current representation. [Funding](../docs/handover/2026-12-05/dec026-owner-funding/README.md) · [Wire cost](../docs/handover/2026-12-06/dec026-burst-data-bound/README.md)

## Revised bandwidth and owner budgets

**Revised DEC-026 preflight remains NO-GO at 1.5 MiB per good primary operation and 128 authorizations per owner.** The budget-only run delivered all four content exchanges and passed five of six primary operations at 5.555 MiB/good. The guarded run passed six of six primary operations and three of four content exchanges at 4.721 MiB/good. It converted four protected response slots into real authorizations, recorded zero protection refusals, and left 62 available. The missed response was retried before the requester’s poll reached the relay. The next retry arrived after the deadline. The isolated two-hop compact codec saved 10,888 DATA bytes per eligible exchange. Keeping the measured costs of fresh connections and relay discovery puts the complete burst scenario near 1.97 MiB/good before the remaining costs. Both native packet audits reconciled, and the original strict socket verifier remains red. [Revised runs](../docs/handover/2026-12-06/dec026-revised-budget/README.md) · [Two-hop codec measurement](../docs/handover/2026-12-06/dec026-fixed-prefix-measured/README.md)

## 2026-12-14 — Desktop local search refinement (#49)

At `8e38db6007361dcbb5224b7464337174ec36b72e` on development, desktop search verifies leased indexes but a second description requires a second relay query. For K5/K6, test whether the original top ten can be privately reordered using the initialized local model and existing fingerprint threshold. Keep one opt-in snapshot per authenticated session for at most two minutes and one inference. Return only ordered IDs with unknown remote freshness. Preserve ordinary and held search, require independent authorization for contact, and exclude transport (#13/#14), product wording, precision qualification and stopped campaigns.

Reject on any additional outbound or deferred operation, disclosure of private inputs or scores, acceptance of an expired, withdrawn, foreign or unreturned candidate, or reuse after cancellation, token rotation or lock. Check authenticated desktop requests with synthetic signed indexes, disconnection and reconnection, plus affected regressions. Use existing input, inference and operation limits. Record evidence here. Entry shared weekly usage was 6% used. No new budget or gate closure.

### Local verification

Candidate `bacbb3b6df0c140a00da880c6b68b2f31aa7cc9a` passed 54/54 tests in seven files in 50.26 s on macOS arm64, Node 24.19.0, Vitest 4.1.11. Both affected-source TypeScript 5.9.3 checks passed. Run from the repository root in zsh with loopback access.

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt node_modules/.bin/vitest run --maxWorkers=1 packages/app/src/server/__tests__/{local-search-refinement.integration,partial-withdrawal.integration,partner-generation-recovery.integration,publication-outbox.integration,local-api-lifetime,local-http-boundary.integration,client-held-session}.test.ts
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop --resolveJsonModule packages/app/src/server/api.ts packages/app/src/server/__tests__/{local-search-refinement,partial-withdrawal}.integration.test.ts
node_modules/.bin/tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler --strict --skipLibCheck --esModuleInterop --resolveJsonModule packages/app/src/api.client.ts
```

The live loopback control saw WebSocket sends on ordinary discovery before and after the test interval. With the runtime disconnected, two signed offers reversed order. There were zero sends during refinement and the first reconnected maintenance run, zero repeated searches and empty outboxes. Tests covered a replacement generation, truncation, local withdrawal during failed propagation, expiry, cancellation during inference, token rotation, lock and an independently refused introduction. The API and [limits](../docs/developers/v0.4-desktop-http-security.md#local-refinement-of-a-recent-search-49) apply to client-held discovery. Fixed vectors isolate integration behavior. Precision and packet-level privacy remain unmeasured.

One executor (GPT-6, effort setting unavailable), no delegated work or independent protocol acceptance. First focused behavioral run passed after allowing loopback. One fixture correction replaced an ES2024 promise helper for ES2022. The initial wider run lacked the test CA and failed WSS publication before search. The composed run used the repository CA with TLS verification enabled. Shared weekly usage moved from 6% to 8% used (+2 percentage points across the account).

## 2026-12-14 — #7, local CLI match history

At `origin/development` (`8e38db60`), v2 already persists one encrypted notice
per publication pair before acknowledgement. The CLI lists every row and rejects
`matches --all`. For K1's duplicate-notification invariant, check that the default
view contains pending notices and that `--all` includes the same notices plus
handled, expired and withdrawn matches exactly once after restart. Fail on
missing or repeated matches, disclosure of private data or a database rewrite
during review. Use the existing store and local fixtures with focused CLI tests
and a composed node regression. No new retained data, relay calls for listing,
transport changes (#13/#14), budget changes, campaigns or KPI qualification.
Account quota was unavailable at entry.

Candidate `94d2ac7cfb3d7bd10f2b41bdf636a188993fe5b5` passed on macOS arm64,
Node 24.19.0 and Vitest 4.1.11. The CLI test passed in isolation and the
composed run passed 33/33 tests. The v2 integration followed consent through
restart and channel close on a loopback relay. History also excluded matches
later identified as local. Both views left the database modification time
unchanged. TypeScript and CLI help passed.

```sh
node_modules/.bin/tsc -b packages/node --pretty false
npm run resonance -- matches --help
node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/{matches-cli,store,store-matches,store-publications,integration}.test.ts
```

Codex (GPT-6) ran the checks directly. The first focused and composed runs
passed. Local review limited signature verification to matched publications.
No independent protocol review or release qualification was attempted. Effort
setting, usage and exit quota were unavailable.

## Issue #10 · CLI publication coverage · 2026-12-14

Starting at `origin/development` (`8e38db60`), desktop placement and volunteer
replication already exist. The v2 CLI can reach only one relay and loses its
address after publication. For K1 coverage under K5/K6 privacy constraints,
test whether the CLI can send one signed record concurrently to explicit
endpoints, retain encrypted per-item outcomes across restart, and withdraw
even where the publication reply was lost. Fail this change if a partial
failure hides a success, an invalid reply counts as success, or an endpoint
receives original text, vectors or root identity. Check with loopback peers,
store migration and CLI regressions. Bound selection to five distinct endpoints
as on desktop, with existing transport rules and deadlines. No background
retries, NAT (#13), channel fallback (#14), protocol changes, qualification
campaigns or changes to suspended work. Shared weekly usage at entry was 6%.

The CLI now records publication and withdrawal replies per URL and item.
Two independent loopback relays returned the same publication in searches and
neither returned it after withdrawal. Two additional test peers withheld their
replies until both received the signed record. A third dropped its reply and
remained eligible for withdrawal. The embedding engine was stubbed. A signed
ACK reports a past response at a URL, without proving continued availability
or independent operation. No protocol or production acceptance is claimed.

Evidence applies to the source tree in this commit on macOS arm64 with Node
24.19.0 and npm 11.17.0. TypeScript passed and 88 tests passed in 11 files.

```sh
node_modules/.bin/tsc -b packages/node --pretty false
node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/{publish-relays.integration,command-model-lifetime,native-store-compatibility,store,store-matches,store-publications,upgrade-v2,upgrade-v2-command,relay-transport,relay-response.integration,integration}.test.ts
```

One GPT-6 executor, effort setting unavailable. The first fixture run hit
the sandbox loopback restriction and a short test passphrase. A later test
needed a type guard for the CLI parser. Both corrections passed locally.
Shared weekly usage ended at 8% (+2 percentage points across the account).

## Issue #10 integration with #5, #7 and #8 · 2026-12-14

Merged development after #52, CLI diagnostics and match history through
`ec3c7a56`, and consent recovery through `123c8e39`. The integrated CLI
keeps relay addresses in command output and uses fixed diagnostic events
for partial publication and failed withdrawal. Schema 6 adds only the two
encrypted-history fields to publication storage. Offline review of v5 and
v6 notices left the snapshot unchanged. Saved pending offers and acceptances
remained handled in history across restart. Both SQLite implementations
passed the v1 and v5 migration checks.

The following commands passed on the source tree in this commit, macOS arm64
and Node 24.19.0, with 100 tests across 14 files on the first integrated run.

```sh
npm run build
node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/{matches-cli,cli-logging,pairwise-recovery.integration,publish-relays.integration,command-model-lifetime,native-store-compatibility,store,store-matches,store-publications,upgrade-v2,upgrade-v2-command,relay-transport,relay-response.integration,integration}.test.ts
```

One GPT-6 executor, effort setting unavailable. Shared weekly usage changed
from 12% to 13% across the account during local integration.

## 2026-12-14 · Mobile pilot #16

Base `origin/development` at `8e38db60`, clean worktree on `codex/issue-16`. The v0.5 mobile delivery blocker is optional relay notification while a phone is away. Keep the existing React/Capacitor clients from #42, offline FP32 assets, K5/K6 privacy boundaries, signed mailbox ownership and save-before-ACK. Fail closed if the OS cannot protect the vault. Aim to exercise two installations, a committed match and consent, isolated opaque wake delivery, opt-out, provider failure, expiry and ordinary recovery with push disabled. Check mobile and affected protocol/relay tests, TypeScript, bundle and available native tooling. No device identifiers in relay state, content in alerts, changes to NAT or route selection (#13/#14), production routing, stopped campaigns or threshold changes. Bound temporary registrations and outbound work within existing admission and resource checks. Local pilot evidence only. Account quota and runtime effort are unavailable at entry.

### Verification of #16 at `c129592f36a06fa84d882c8f483ea86c826921e7`

The [issue](https://github.com/Planetary-e/resonance/issues/16) and #13/#14 had no comments on inspection. The title names React Native. This change retains the merged React and Capacitor pilot, with its native workers, Keychain integration and bundled FP32 model. The scope is the functional mobile requirements. Direct channel NAT traversal and route selection stay with #13 and #14. See the [pilot guide](../packages/mobile/README.md) and [gateway setup and trust boundaries](../packages/mobile/gateway/README.md).

- macOS 27.0 arm64, Xcode 27.2, Node 24.19.0, npm 11.17.0. `npm run build`, `npx tsc -p packages/mobile` and `npm run sync -w @resonance/mobile` passed. Both staged model files matched the pinned SHA-256. The Android Gradle project and plugin list exclude the old fallback storage implementation.
- The following composed run passed 82 tests in 19 files, including provider authorization with fixture keys, ticket privacy and expiry, opt-out, failed delivery, ordinary recovery, mailbox accounting, replication and save-before-ACK.

```sh
npx vitest run --maxWorkers=1 packages/mobile/src/__tests__ \
  packages/core/src/__tests__/{mailbox-v2,private-envelope,relay-mailbox-sync}.test.ts \
  packages/relay/src/__tests__/{mailbox-store,mailbox-replication.integration,mailbox-ack-budget.integration,mailbox-journal-compaction,relationship-mailbox-replication.integration}.test.ts \
  packages/node/src/__tests__/relationship-mailbox-fallback.integration.test.ts
```

- `npm run test:ios -w @resonance/mobile -- <requester> <helper> --wake` passed on two iOS 27.2 simulators. The requester saved offline, published on relaunch and terminated. A single opaque ticket decrypted to the fixture APNs address. With that wake dropped, both apps reached the same connected match and the volunteer stored a signed replica. A separate local HTTPS check used the gateway CLI-generated key, decrypted the ticket, confirmed the expected synthetic recipient and observed outgoing socket bytes.
- Both [WSS bridge fixtures](../docs/developers/wss-bridges.md#reproduce-the-app-protocol-check) passed. The first preserved the pinned origin across founder loss and restart. The second recovered four unseen envelopes from the surviving replica and failed as expected after its removal.
- Independent GPT-6 Astra high review returned REVISE initially. One correction round wired the APNs entitlement to both iPhone build configurations and reserved ordinary read time after extension failure. Xcode build settings and rejection/closure regressions confirmed the changes. Follow-up review accepted both fixes. Executor model effort, usage and account quota delta were unavailable.
- The local host lacked the Android SDK and Java runtime. Native Android execution and migration, live APNs/FCM delivery and physical handset tests remain unverified. No provider credentials, production endpoints, campaigns, CI, resource changes or K1–K8 acceptance were involved.

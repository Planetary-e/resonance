# DEC-026 native aggregate high-water attribution

Observer-only addition based on f2d7442. The original process-family selection, RSS sum, high-water comparison, peak-relative time and memory gate remain authoritative. No existing receipt is rewritten. The supervisor now retains bounded independent numeric procfs observations alongside that aggregate, and the evaluator emits bounded schedule marks. Applications receive no memory profiling hook.

## What the next receipt can establish

`processTreeMemory.attribution.aggregateHighWater` retains the exact member rows from the scan that set the original aggregate high-water. Each row has PID, Linux process birth ticks, sanitized role and actual observed RSS. The parent is the actual `Popen` PID plus its first live observed birth identity; an unrelated later PID reuse cannot become the parent. The row set is not reconstructed from ready-process samples or a later idle observation. Per-role byte sums plus explicit unallocated/unknown bytes equal the existing aggregate.

Roles are `parent`, `desktop`, `relay`, `loader-helper`, or `unknown`. Workers are recognized only from known Node entry arguments; a filename passed to `node -e` or another executable is not evidence. Command strings, paths and environment are never retained. Each scan rechecks process birth after reading a bounded command line, so exit/reuse during classification becomes unknown. A role observed after `exec` does not relabel earlier rows. Owner/requester and entry/destination subroles are not guessed; the independently identified per-PID rows support a future uniquely bounded join if needed.

`observedPhaseHighWaters` retains real aggregate maxima and their member rows for each attributable phase. `observedRoleHighWatersByPhase` separately records each role's maximum with observation times; these maxima can occur at different times and must not be summed.

The evaluator-only journal uses `process.hrtime` microseconds on Linux, joined against Python monotonic scan-start/end bounds. It marks actual pair replacement/creation as setup and actual operation pacing/dispatch as foreground. Concurrent startup and foreground become `mixed`; the `load` label alone never establishes foreground. Content, shutdown and post-shutdown have explicit marks. Quiet/replay/probes remain unknown. A procfs scan crossing a mark is mixed. Missing, truncated, overflowed, wrong-parent, nonmonotonic or nonterminal journals produce unknown phases. Setup before the first retained mark is unknown.

The post-shutdown label means the evaluator completed its cleanup flow; it does not assert zero surviving children. Native rows and `finalLiveMembers` remain the evidence for survivors. The original high-water can therefore be separated from later cleanup/idle only when the new marks and independent rows actually support that distinction. Historical aggregate-only receipts cannot answer this retrospectively.

## Bounds and coverage

At most 4,096 sample rows, 128 members per sample and 256 PID/birth identities are retained. The parent is prioritized within the member cap. Compact arrays store identity index, role index and RSS. Any excess remains in aggregate RSS and an explicit unallocated unknown bucket. Overflow is visible; the exact aggregate high-water still retains a bounded row set even after the timeline cap. Phase/role maxima from an overflowed timeline are incomplete observed evidence.

Children observed in the process table but gone before role inspection still contribute their RSS as unknown. Children born and gone entirely between scans cannot be bounded: `unobservedBetweenSamplesBytes` is null, never zero. Existing process-family discovery and sampling gaps remain limitations. Extra procfs role reads are bounded and their time contributes to the existing scan/gap metrics. This is diagnostic accounting, not an exemption from memory, physical or semantic gates.

The phase journal retains at most 512 fixed-enum transitions and is written once after cleanup, exclusively to a fresh supervisor-selected path. It contains no operation bodies, destinations, keys or application identifiers. Force-kill or cleanup failure can leave it unavailable; that produces unknown phase attribution rather than a fabricated timeline.

## Verification

Offline controls on macOS: six Python tests pass; the existing real Linux child/grandchild test is explicitly skipped. Three TypeScript tests pass, and the root build passes. Controls cover unchanged aggregate/high-water despite a later small idle sample, actual parent identity, observed short-lived unknowns, PID reuse and exec role changes, strict command parsing, retained high-water after caps, unknown byte accounting, wrong/missing/truncated journals, cross-boundary mixed attribution and overlapping pair setup/foreground.

```sh
python3 -m unittest discover -s packages/eval/scripts -p 'test_native*memory*.py' -v
npx vitest run packages/eval/src/__tests__/client-held-memory-phases.test.ts
npm run build
```

No new Linux VM run or six-operation workload was performed for this change while the shared VM was reserved. The real procfs control must run on Linux before claiming live validation. The supervisor integrates the new fields automatically in the already explicit native `--session-preflight` execution; no new graph/native profile is activated by this patch.

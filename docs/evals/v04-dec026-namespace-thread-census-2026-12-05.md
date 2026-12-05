# DEC-026 prospective process/thread namespace census

The frozen six-run bounds remain incomplete: both checks retained two live process leaders but an atomic cgroup task count of three, and the executed predicate required exactly two tasks. No thread identities were retained there. Neither a third process nor a particular thread is inferred retrospectively.

The prospective schema 2 census brackets one actual `pids.current` read with two independent procfs snapshots. Each retains both expected process IDs and birth ticks, exact thread IDs/birth ticks/live states, thread-group membership verified through `Tgid`, and dedicated v2-root cgroup membership for leaders and threads. The leader must appear in its own task list. The thread identity sets must be identical across the read, globally unique and equal in count to the actual atomic counter. It does not assume two or three threads.

Both PID censuses must contain only the live supervisor and collector. Unexpected or unreadable processes, disappeared threads, task/PID reuse, changed thread sets, zombie/unknown expected-task states, foreign cgroups, counter mismatches and capacity overflow fail closed. Limits are 4,096 proc entries and 128 threads per expected process. Before/after snapshot monotonic brackets are retained.

The offline supplement independently validates the new fields; it does not trust `complete:true` alone. It binds the initial census inside captureReady→ownedStartBefore and the terminal census inside ownedStartAfter→ownedEnd, and requires identical supervisor/collector PID births across the two outer censuses. Missing old schema fields remain insufficient. This supplies a point-in-time namespace boundary proof under the existing dedicated namespace/source ownership contract; it is not continuous task tracing or a waiver of packet, ownership, endpoint or semantic gates.

Host verification: 3 namespace controls pass, the dedicated Linux live control is skipped on macOS, and 13 existing supplement tests pass including new stale-census/PID-birth negatives. The live test is prepared for Python as PID 1 in a dedicated Linux PID/cgroup namespace: a real supervisor thread plus collector proves process count differs from task count; an extra unrelated process fails, hiding that process from the procfs list still fails against the counter, and actual thread creation between snapshots fails. Docker currently stalls before starting the process (Created/Pid0, including a no-mount probe); no live validation is claimed yet.

```sh
python3 -m unittest discover -s packages/eval/scripts -p test_native_namespace_census.py -v
python3 -m unittest discover -s packages/eval/scripts -p test_preupgrade_supplement.py -v
```

Run the first command as the container's direct Python entrypoint, not under a shell PID 1, to exercise rather than skip its real Linux control. Historical bounds must never be populated with these prospective records.


## Retained real Linux control

[Actual prospective observations](../handover/2026-12-05/dec026-namespace-thread-census/linux.json) and [source/image binding](../handover/2026-12-05/dec026-namespace-thread-census/source.json) now pass all 4 controls on the frozen native image. The positive has live process leaders 1 and 8; PID 1 has actual TIDs 1 and 7, and PID 8 has TID 8. Both snapshots retain the same births and membership. Atomic count 3 matches the measured three task identities, so it passes without assuming an expected 3.

An extra real process raises the counter to 4 and fails. Even when the test hides that process from the procfs list, the counter remains 4 against three proven tasks and fails. Creating an actual new supervisor thread between snapshots changes its task list from [1,7] to [1,7,10] while the retained counter is 3, and fails. These are new controlled observations, not an explanation assigned to the old run's third task.

Docker's initial attached/first-start requests stalled in Created/Pid0 before any test executed. A separately retried detached start succeeded; the accepted control exited 0. No daemon restart or workload change occurred. Independent read-only review found no blocking prospective source issue, while preserving the explicit limit: this is bounded census evidence around the count, not continuous absence of arbitrary ephemeral tasks.

# DEC-026 evaluator worker ownership repair

Base `290ef71`. This repairs prospective evaluator cleanup/attribution only. It does not rewrite the retained failed run, qualify any campaign, change application authorization, or start/stop its original supervisor. No integrated workload was run. Actual model/admission startup is not replayed by the focused controls.

Every desktop is registered synchronously at construction, before readiness, initialization or the 60-second settling delay. Ownership no longer depends on successful pair insertion. First fatal failure is captured before abort and retained even if reporting/cleanup later fail. Sibling worker groups are joined with all-settled semantics; scheduling, startup polling, API/IPC/resolver waits and settling delays honor the shared cancellation. Blind-token issuance joins the already-started batch (at most eight) and stops later batches after cancellation. Canceling a waiter never permits its continuation to dispatch new work.

Desktop stop/quiesce is idempotent. During failed startup the same inherited-token diagnostic-stop command bypasses the normal fixture command queue, closes observed HTTP sockets, bounds session-close waiting and exports partial socket/semantic facts before termination. Missing/failed evidence is explicit; it is not an empty successful observer. Each evaluator child has its own detached process group on Unix. First root exit or forced stop terminates only that owned group, including loader helpers, once. This avoids targeting a later reused root PID/group. Windows falls back to root termination; descendant-group coverage is not claimed there.

Finally aborts/joins all registered workers and joins the sampler before stopping relays/proxies and writing the native edges export. The export includes all registered desktops, including failed/partial-ready ones, explicit evidence/stopped flags, semantic errors/overflow, and relay cleanup snapshots with rate windows filtered to the known source transport bucket and without caller IDs. The physical/raw header gate is not relaxed; missing/late/socket evidence remains a failure. Raw diagnostic records are local run output and must be sanitized before publication. None are retained in this receipt.

The setup initialization/POST/status bodies are otherwise unchanged. The independent setup-pacing patch must preserve lifetime registration, abort checks and the interruptible settling delay when composing. Idle-mode ownership has not been redesigned by this bounded runLoad repair. Relay-startup failures retain the existing separate startRuntime cleanup; this is not a new whole-evaluator lifecycle qualification.

## Verification

```sh
./node_modules/.bin/vitest run packages/eval/src/__tests__/client-held-worker-lifetime.test.ts packages/eval/src/__tests__/client-held-integrated-evidence.test.ts packages/eval/src/__tests__/client-held-interruption-evidence.test.ts
npm run build
./node_modules/.bin/tsc -b packages/app/tsconfig.server.json
```

27 tests in three files pass; both builds pass. Seven new lifecycle controls distinguish first-failure capture ordering, blocked 60-second setup cancellation, held resolver completion, report/cleanup secondary errors, ownership of successful workers, a genuinely accepted HTTP socket from a never-ready child, sibling startup joining and an actual loader helper surviving its root until owned-group termination. The socket control waits for the server's actual request observation rather than a fixed release timer. It verifies closed socket/root exit before an immutable export boundary. These are small standalone child controls, not the full desktop/model session or a native smoke.

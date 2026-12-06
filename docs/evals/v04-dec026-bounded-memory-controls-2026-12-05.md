# Bounded memory controls

Two independent default-off native launcher/evaluator flags apply only to the staged bundled native nominal six (12 publications, 6 operations; not startup-only):

- `--jitless-workers`: adds `--jitless` to the existing independent desktop and relay child flags. The real evaluator parent remains unchanged; no security primitives, native KDF parameters or store format change.
- `--identity-kdf-lane`: FIFO around each desktop's initial real HTTP `/api/init` and `/api/unlock` pair. All four desktop processes and eight relay processes remain independent and concurrently available; policy, issuance, publication and measured work are outside the lane. The existing discovery permit remains inside the original unlock path. Queue time precedes offers and remains inside the actual elapsed workload/process-tree interval; no clock or denominator subtraction.

Queued cancellation cannot release the active predecessor or admit a successor early. An active callback failure/cancellation poisons the lane: aborting HTTP does not establish that the server KDF terminated. Remaining work fails closed and existing lifetime teardown applies. This control does not serialize later lock/unlock or normal application callers. It is an experiment, not a production scheduling policy.

Validation: four focused FIFO/cancellation/failure-vs-unrestricted-overlap controls and root TypeScript build pass. No Linux integrated measurement was performed for these flags. Prior reduced JITless observation ended after both private searches returned 200 because the old runner treated an evidence batch object as an array; it is incomplete, not a pass and not a demonstrated JITless incompatibility.

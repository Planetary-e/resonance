# DEC-026 evaluator channel deadline repair

Base `f303d7f`. Evaluator-only correction; no production protocol, new retry, longer deadline, VM diagnostic or campaign. Historical receipts/outcomes remain unchanged.

## Original gates

Archived `8ca4772` already gave owner match visibility plus channel POST one caller-supplied ten-second setup window, followed by a **separate** ten-second requester channel-visibility window. The second window was historical behavior, not a recently introduced reset. The original concurrent content contract separately gives **each of four exchange attempts one shared ten-second active budget**, excludes the offered capacity wait, and joins started drivers before releasing the offer; cleanup may outlast the success budget. The deliberate exact publication replay remains one separate diagnostic and is untouched.

The corrected setup preserves both original windows and reports their names, budgets, elapsed time, API dispatch counts, last actual HTTP status, late-response flag and completion. A channel POST can actually return HTTP200 after its owner's deadline; that status stays200 in evidence while setup success refuses. No channel/deposit is withdrawn or silently retried because a helper times out. Setup failure retains submitted4/good0/failure4 and its actual partial phase facts; it does not fabricate four new dispatch attempts.

## Real leaks and correction

Five deterministic controls fail on baseline: an already-expired poll still dispatches; a true result after the supplied deadline succeeds; a late match response permits a channel POST; a late channel POST succeeds; and a concurrently started recipient callback can exhaust the deadline before the sender is dispatched, yet the sender still starts.

Polling now checks its supplied deadline before API dispatch, after the awaited response and before success, and caps its sleep at the remaining budget. The owner helper checks before POST and after the POST response. Every concurrently queued driver rechecks at its own actual invocation; recovery GET and final grant verification also check before dispatch. Started work is still joined, not abandoned in a timeout race. No helper creates a new content-exchange deadline or refunds failed/late traffic. The old test expecting one read after an already-expired deadline now expects zero.

Eleven new deterministic controls cover those leaks, trace-to-dispatch deadline races, sleep overshoot, late recovery GET suppression, late HTTP200 retention, positive two-window 16-second total setup (each phase within its original10seconds), and late requester visibility refusal. Existing concurrent success/503 recovery, exact request correlation, durable grant ACK, started-peer drainage, evidence and real WSS resource controls remain green.

## Verification

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt ./node_modules/.bin/vitest run packages/eval/src/__tests__/client-held-channel-deadlines.test.ts packages/eval/src/__tests__/client-held-integrated-resources.test.ts packages/eval/src/__tests__/client-held-integrated-evidence.test.ts
npm run build
```

56 composed tests pass in4.03seconds; root TypeScript build passes. Baseline red control was5/5failures, corrected5/5pass before adding the broader controls. Raw local logs are not committed; their hashes and exact source hashes are in checks.json. No VM was launched.

## Frozen conditional-byte assessment

No new complete semantic workload receipt exists for this patch. The frozen nominal C3 source scenario still has 704,734,572 DATA bytes plus166,565,976 private two-WSS setup/residual splice plus at least12,464cold bundles×21,948bytes. This totals1,144,860,420bytes versus1,045,430,272budget: **99,430,148bytes over before the100MiB other reserve**, or204,287,748over with it. Native launch/backend/fair issuer and sparse initial binding do not change signed wire bytes; the model already assumes only one publication call each. Six good offers alone cannot turn that full frozen ordinary-route row into a pass.

The separate **unimplemented** compact representation + fresh-confirmation counterfactual has a conditional positive point, not deployable credit: its2,135-byte confirmation leaves34,591,184bytes before extra transport/cold work, or29,323,664after240initial cold pairs. This does not authorize caching/handshake/codec changes or a live protocol. New independently reconciled semantic data can falsify/replace actual per-kind requests/responses, policy/admission, background maintenance, cold contact attempts, warmups, exact replay, failures and content costs. It must preserve every actual direction/attempt, original denominators, complete privacy/physical evidence and measured deadlines, and keep historical and hypothetical rows separate. No residual allocation or per-success rescaling of failed partial work can supply a missing cost. The actual source shape is1,002offers/minimum997good; prior illustrative binomial examples with1,000trials are labeled hypothetical and are not that workload's guarantee.

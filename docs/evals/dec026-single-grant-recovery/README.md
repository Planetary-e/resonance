# One ordinary owner GET after an exact grant refusal

This isolated, default-off comparator starts at `65eb08c`. It is not wired into an evaluator command. After capture release, the focused comparator/deadline suite passed **41/41**, root `npm run build` passed, `git diff --check` passed, and the historical reducer reproduced `historical-first-grant.json`. These are deterministic controls with real signed/encrypted content primitives and an offline historical reduction; they are not a new real-WSS GET or native result. There is no live result or qualification claim here. Activation additionally requires the separately reviewed actual-dispatch authorization repair `4321740` (integrated as `04c248f`); the older base alone must not be activated.

## Historical evidence and limits

The frozen source is `aa67805c2dba3beddcac663195183b1b2ff1d071`, private input `/tmp/dec026-native-control.pKpooB`. The original first content attempt failed. Times below are seconds relative to the first grant's creation, compared only inside that one run:

| Observation | Relative seconds |
| --- | ---: |
| First owner response reaches its destination | 0.577159 |
| Destination emits its signed refusal | 0.585453 |
| Owner receives the local error body | 0.600553 |
| First requester poll reaches its destination | 0.902484 |
| Following requester poll reaches destination | 8.616349 |
| Later owner response presentation reaches destination | 9.584905 |
| Following requester poll's response emitted | 9.592797 |
| Later owner response presentation acknowledged | 10.130135 |

The owner grant's 98-byte local error body has exactly the same private run-scoped HMAC as the unique later requester error occurrence whose retained body explicitly says `counterparty_offline`. This is a private equality comparison, not a length classification. The owner route's frozen source maps its caught send failure to HTTP409; that numeric status is source-derived, not separately captured in an HTTP status-line record. The original requester POST began at −0.914099s, so its original active ten-second deadline was **no later than 9.085901s**. The later response presentation's destination arrival is already at least 499ms too late.

The later snapshot has the **same first request** completed with `responseReceived`, and the **same first grant** used. This pair differs from the counted-good second request. That proves late exact grant identity, not equality of the later encrypted operation bytes: that retry's full operation bytes are not retained in the observer trace. The directly joined destination exchanges and relative ordering are stronger than matching application lengths alone, but do not repair the historical global semantic ledger or establish authenticated poll registration at the earlier client dispatch instant.

The retained run cannot establish that one additional ordinary owner GET immediately after the refusal would have succeeded within the original deadline. That is the comparator's falsifiable question.

Reproduce the verified safe numeric reduction without a workload:

```sh
python3 scripts/dec026-first-grant-receipt.py \
  /tmp/dec026-native-control.pKpooB /tmp/dec026-first-grant-safe.json
```

The reducer requires the exact frozen source and bounded input sizes, uniquely scopes HTTP occurrences and destination exchanges, compares private HMACs only in memory, and exports fixed labels, counts, relative times and private-input SHA256. No private HMAC value, raw error, key, identifier, party, signed operation or absolute timestamp is exported. Its evidence is observed uniqueness for these exchanges; it is not a completeness certification for unrelated sockets or the whole run.

## Comparator contract

`singleGrantRecovery` is constructed once per original active ten-second exchange. It can dispatch **one** ordinary authenticated owner `GET /api/content-requests`, only after the actual original grant POST returned HTTP409 and the retained disposition is explicitly `counterparty_offline`. It makes two bounded local snapshots. Both must contain exactly one pending operation in total and identify exactly the same signature-valid channel response bytes and original grant/request/channel/publication/generation, an unexpired original grant and request, active app channel and actual runtime consent. Missing, duplicate, competing pending work, a busy selected grant, changed, denied, expired, malformed or revoked evidence refuses the comparator. The runtime remains authoritative against lock/withdrawal races after the final snapshot.

The GET uses the same absolute deadline. An additional monotonic ceiling prevents a wall-clock rollback from enlarging the helper's local budget. Lost/late snapshot or HTTP responses cannot dispatch another GET. The supplied HTTP peer must enforce the absolute deadline through response-body completion, as the existing `deadlineContentPeer` does. A bounded local wait cannot cancel an IPC snapshot already in progress; it ignores late completion and dispatches no follow-up work.

The helper creates no grant, POST, admission token, funding or route choice. The ordinary GET may perform normal fresh poll/other authorization, and every such operation must remain charged in network/rate/wallet evidence, on success and failure. It does not get a cheaper authorization or fresh deadline. It does not transmit the locally compared operation bytes itself; the existing runtime retries its exact durable pending operation under existing policy checks.

The original grant HTTP result remains independently retained. HTTP200 from this GET, pending/sending state or local dispatch is never success. The exchange still requires the original requester's exact response text and `responseReceived`, and the **same selected original grant's** durable `used` state, before the original deadline. Missing requester ACK evidence or a different used grant is failure.

The additional runtime-consent summary is fixture-only and gated by `RESONANCE_EXPERIMENTAL_SINGLE_GRANT_RECOVERY=1`; normal production/session/API behavior is unchanged. The callback and context stay local and are absent by default. No route repeat, selection change, app protocol, relay storage or persistent session is introduced.

The ordinary GET has global runtime semantics: after the final snapshot, a concurrent caller could create another pending operation and that GET could drive it too. The snapshot check cannot atomically guarantee exclusive dispatch. This comparator therefore assumes the bounded fixture owns grant/request creation during the arm; it must not be presented as a general app policy or a scoped retry endpoint. Any normal fresh polls, background work or late competing operation still remain charged and independently validated. Runtime consent/epoch checks protect authorization, not exclusive work attribution.

## Deadline boundary and validation

The same original deadline limits the comparator's HTTP wait and all success grading. The ordinary app GET does not forward its HTTP abort into the shared runtime run: `waitForClientHeldContentPolls` owns and drains that run independently. Existing private operations may therefore finish later under their own original runtime/grant expiry. This change does not add a deadline to that shared run or claim physical cancellation at the evaluator deadline. Any late success is ineligible; later work/bytes must still be retained and charged. If an arm requires every underlying transport attempt to stop at the evaluator deadline, this ordinary-GET comparator does not establish that property.

```sh
npx vitest run packages/eval/src/__tests__/client-held-single-grant-recovery.test.ts \
  packages/eval/src/__tests__/client-held-channel-deadlines.test.ts --maxWorkers=1
npm run build
git diff --check
```

The final focused run completed 41 controls in 1.19s. They distinguish one GET and original deadline, accepted/refused/empty-wallet results, missing/wrong/duplicate bindings, real signed-operation corruption, unrelated pending request/grant, both consent views, lock/change/late snapshots, lost snapshot, failing/late GET, exact used-grant versus another used grant, and missing requester receipt. The original refused HTTP result remains retained when recovery does not qualify. No evaluator, VM, route control or new funding was used.

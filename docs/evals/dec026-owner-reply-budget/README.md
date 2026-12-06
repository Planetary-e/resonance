# Owner receive/reply capacity protection: opt-in component

Source component `620653e`, based on `9bb1f75`. Default off. This is a bounded diagnostic for the revised owner fixture, not a general availability guarantee, new funding, private session, protocol change or qualifying result.

## Interface

Set `RESONANCE_EXPERIMENTAL_OWNER_REPLY_BUDGET=1` only in the designated owner process; pass explicit `0` to other fixtures. The session captures this once at unlock as `experimentalOwnerReplyBudget` and passes the same value to `ClientHeldRuntimeOptions.experimentalOwnerReplyBudget`. An unsupported wallet without the required local hold API fails closed when the runtime is constructed.

Before cleanup, capture `session.experimentalOwnerReplyBudget` and `session.admissionWallet.replyCapacityStatus()`. The latter returns only:

```ts
{ enabled, attempted, acquired, funded, refused, released, active, invalidated }
```

The getter does not instantiate the pool. `enabled` means the actual managed-wallet pool was instantiated by an acquisition. `attempted` counts acquisitions; `acquired` counts successful one-slot holds. `funded` counts holds converted to a real new durable token reservation, **not admission, dispatch, delivery or ACK**. `released` counts unspent releases/expiry/invalidation; `active` counts current holds. `refused` counts local protection guard refusals across acquisition, transfer and fresh allocation, so it need not equal unsuccessful acquisition count. No identifiers, bindings, keys, payloads, timestamps or peer-controlled close values enter these counters.

## Behavior and invariants

A fresh owner poll requires enough real active-wallet inventory for its independently paid poll plus one future independently paid response. The future slot is a process-local exclusion at the shared managed-wallet allocator. It is not a token reservation or an authorization: other providers, maintenance and explicit work using that same wallet cannot consume the protected floor, but every actual read/write still obtains and presents its ordinary fresh capability and faces the existing independent destination gates.

Acquisition and fresh allocation are synchronous at the shared boundary; two competing polls cannot both spend the same last receive/reply units. A competing operation may take the unheld poll slot before the poll's own admission; that poll then fails honestly and releases its unused hold. Acquisition alone therefore does not prove a paid/admitted poll.

A successful durable inbound request transfers that poll's one slot to its original signed request expiry. Explicit grant redemption is scoped in memory to the exact normalized destination, `mailbox-deposit` action and original signed operation binding. The slot is released when the real durable reservation is created; a failed network send retains the ordinary exact reservation for retry. The managed wallet still scans genuine prior reservations and enforces original issuer retry/retirement/freshness rules before checking a fresh-allocation floor. Existing paid retry is usable at zero free tokens and after a still-eligible policy transition. Neither another binding nor an expired/retired retry borrows the hold.

Normal global inbox work is retained. Every required front is still attempted; valid partial deliveries are processed and independently acknowledged. If this opt-in's protection guard prevents completing coverage, the runtime reports incomplete and an explicit app refresh rejects rather than claiming a complete fresh scan. No five-front read becomes one read and no token is shared across fronts.

A successor handoff poll needs its own separate receive/reply headroom. Otherwise the receiver uses the existing ACK-only path for independently durable M1. It neither withholds that ACK nor claims successor registration. Original consent, generation, expiry, epoch and exact-pending checks remain at dispatch. Denial, consent withdrawal, successful publication withdrawal, expiry and stop release unused protection. There is no timer, retry loop or extra network exchange inside the hold mechanism; ordinary runtime scheduling/backoff remains in effect.

Before a recovered runtime starts competing work, it reconstructs holds conservatively from durable eligible inbound requests. If inventory is insufficient it refuses fresh polls/claims completeness; existing already-paid exact responses can still retry and complete. A lease that expired before durable receive/transfer is explicitly inactive and unfunded. Its request remains incomplete until expiry, denial, consent close or runtime reopen reconstructs from current real inventory; it is not silently rearmed in the same process.

## Deliberate limitations

- This protects a response for an admitted poll while its hold remains valid. It does not fund future polls, promise four exchanges from 64 tokens, preserve every future unsolicited-arrival opportunity or stop ordinary global inbox costs. A low-funded owner can remain honestly unavailable.
- The flag applies conservatively to every content poll in the owner process, including a poll that ultimately receives a response rather than a request. Scope it to the designated fixture; no default app rollout is claimed.
- Holds are process-local. Restart protection is a new conservative reconstruction from durable request state and currently available inventory, not persistence of an old hold or proof that all old requests are fundable.
- Exact profile/installed-policy generation changes invalidate this pool for **fresh** use until wallet reopen; an old hold never transfers to a new policy/profile. Genuine existing reservation lookup remains subject to normal independent retry-policy checks. This is a fail-closed diagnostic limitation.
- A local hold is not a hard future authorization. Consent, policy eligibility, transport availability, independent gates and original deadlines can still reject the actual response. Other ordinary traffic and its bytes remain chargeable. No physical or privacy forecast follows from these controls.

## Validation

Final build and whitespace checks passed. The focused combined suite passed **131/131 controls in 71.95s**: existing runtime/default regressions plus real synthetic managed-wallet cryptography, signed policy transition/expiry, budget exclusion and app freshness checks. The deterministic memory network exercises actual runtime and encrypted durable content stores but does not reproduce physical WSS/packet behavior. No native evaluator, VM, route control or new funding was used.

Distinguishing controls include: competing async receive/response preparation; two fresh polls against final units; all five inbox fronts attempted with protection-related incomplete coverage; protected final response; exact response retry after restart at zero while new polls stay blocked; conservative pending-receive reconstruction; wrong destination/action/binding; policy/profile generation invalidation with genuine archived retry and original retry cutoff; denial/consent/expiry/withdrawal; expired-before-transfer independent ACK; ACK-only successor fallback; closed/stale claims; diagnostic counter accounting; and default-off app behavior.

```sh
npx vitest run \
  packages/node/src/__tests__/client-held-runtime.test.ts \
  packages/node/src/__tests__/owner-reply-budget.test.ts \
  packages/node/src/__tests__/admission-capacity-holds.test.ts \
  packages/node/src/__tests__/managed-admission-wallet.test.ts \
  packages/node/src/__tests__/admission-policy.test.ts \
  packages/app/src/server/__tests__/client-held-reply-replay.integration.test.ts --maxWorkers=1
npm run build
git diff --check
```

The parent owns revised evaluator/CLI activation and captures numeric evidence before wallet close. Capacity independently reviewed source, including the corrected paid-retry path; final exact-commit acceptance remains separate from a real integrated run.

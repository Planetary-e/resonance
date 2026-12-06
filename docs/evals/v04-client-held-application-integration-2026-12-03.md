# Client-held application integration evidence — 2026-12-03

## Status and scope

**Local application integration is implemented and independently reviewed. This is not production qualification, K1–K8 acceptance, deployment approval, or a release.**

The desktop now uses `ClientHeldRuntime` by default for new send operations. `RESONANCE_CLIENT_HELD=legacy`, `off`, or `0` retains the legacy path. Existing legacy publications, outboxes, holds, and channels remain manageable. CLI behavior is unchanged. FEAT-001 recovery remains suspended and FEAT-007 is not complete.

Packet impairment remains deferred. No stopped recovery/privacy campaign was run.

## Implemented behavior

- Durable encrypted publication registry, per-publication leased stores, offline request store, and content store with identity-derived domain-separated keys.
- Publish/search/withdraw, writer reconciliation, automatic renewal, exact selected-relay replay, three-receipt quorum, offline inbox/outbox draining, and two-generation backpressure.
- Sender-signed generation ACK retrieval without infrastructure-only sync; ACKs authenticate against the retained signed index and exact deposit.
- Per-destination admission reservations bound to exact encrypted bytes and relay URL, with resumable allocation and no second managed-wallet allocation for identical retry bindings.
- Explicit content request/grant/deny, restart enumeration, consent and withdrawal fencing, and recipient durable-commit ACK before sender success or owner replay cleanup.
- Desktop unlock/restart recovery, relay rebinding with original ACK-route preservation, locally computed match similarity, multi-relay search union before local ranking, and authenticated content-authorization APIs/UI.
- Relay owner-pause handling for new client-held effects while preserving exact replay and ACK maintenance.
- Immediate lock fencing, asynchronous runtime drain, legacy mailbox quiescence, and parent-only versioned stdin shutdown with EOF handling and bounded forced-kill fallback.

## Independent review history

Execution used Kimi Code with separate implementation and independent review agents. Exact model/effort identifiers and account usage are not exposed by the runtime, so no cost or savings claim is made.

- Initial protocol review: **REVISE**, with forged recipient ACK, unresolved denial, partial wallet reservation, and consent-closure replay findings.
- Second protocol review: **REVISE**, with expired-response terminalization and expired-reservation allocation findings.
- Final protocol review: **ACCEPT**, after all six findings received distinguishing regressions.
- Integrated application review: **REVISE**, covering timer rearming, renewal retention, ACK routing across rebinds, durable publish ordering, legacy mailbox cancellation, UI discovery/refresh, sender-claimed similarity, premature search truncation, and stdin EOF.
- Follow-up review: **ACCEPT**, after multi-source ACK failover, local channel threshold/state, saved-destination reuse, and restart-clock corrections.
- WSS/crash evidence review: **REVISE**, for ambiguous HTTP completion and startup-failure process ownership; final review **ACCEPT** after explicit operation-bound HTTP states, cleanup regression, and admission-uniqueness assertions.

## Local evidence

- Configured desktop vertical uses real blind issuance, managed wallets, configured policy/history, private transport, publish/search/offline ACK/channel flow, explicit content grant/deny, renewal, owner pause, withdrawal, restart, no-direct-downgrade, lock, and graceful shutdown.
- Trusted WSS/protected-admission composition uses real TLS listeners and certificate verification, protected history, and four-of-five witnesses. It covers publish/search/offline acknowledgement, exact replay with unchanged protected history, witness loss/recovery, and invalid-token rejection.
- Real configured desktop SIGKILL barriers cover relay publication commit before reply, offline deposit commit before reply, recipient inbox commit, pending-ACK commit, and content request/response network receipt before local commit. Recovery preserves exact bytes and one logical effect without a second accepted spend for the same binding. Parents receive digests/IDs, not the only ciphertext copy.
- Existing legacy admission, publication-outbox, mailbox-consent, local HTTP boundary, selected-relay lifecycle, runtime/store/live/process/network, and affected UI regressions are included in the composed gate.

## Final composed result

Exact tested implementation commit: `fea6617` (the later `a4a14cb` commit changes only status documentation). An earlier composition passed 113/114 tests and exposed the owner-grant HTTP timing assertion; `fea6617` corrected that evidence assertion without weakening the requester barrier. The final committed-source run passed **25/25 files and 114/114 tests** in **716.65 seconds** with one worker:

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/node/src/__tests__/client-held-discovery.integration.test.ts \
  packages/node/src/__tests__/client-held-live.integration.test.ts \
  packages/node/src/__tests__/client-held-configured-admission.integration.test.ts \
  packages/node/src/__tests__/client-held-runtime.test.ts \
  packages/node/src/__tests__/client-held-runtime-configured.integration.test.ts \
  packages/node/src/__tests__/client-held-process-death.integration.test.ts \
  packages/node/src/__tests__/client-held-network-fault.integration.test.ts \
  packages/node/src/__tests__/managed-admission-wallet.test.ts \
  packages/node/src/__tests__/witness-admission.integration.test.ts \
  packages/relay/src/__tests__/configured-policy-freshness.integration.test.ts \
  packages/relay/src/__tests__/tls-listener.test.ts \
  packages/relay/src/__tests__/client-held-owner-pause.integration.test.ts \
  packages/app/src/server/__tests__/client-held-session.test.ts \
  packages/app/src/server/__tests__/client-held-lifecycle.integration.test.ts \
  packages/app/src/server/__tests__/client-held-wss-protected-admission.integration.test.ts \
  packages/app/src/server/__tests__/client-held-crash-barriers.integration.test.ts \
  packages/app/src/server/__tests__/admission-wallet.integration.test.ts \
  packages/app/src/server/__tests__/publication-outbox.integration.test.ts \
  packages/app/src/server/__tests__/admission-policy-update.integration.test.ts \
  packages/app/src/server/__tests__/mailbox-ack-consent.integration.test.ts \
  packages/app/src/server/__tests__/local-http-boundary.integration.test.ts \
  packages/app/src/server/__tests__/selected-relay-lifecycle.integration.test.ts \
  packages/app/src/screens/Search.test.tsx \
  packages/app/src/screens/Channel.test.tsx \
  packages/app/src/screens/Matches.test.tsx
```

`npm run build` and `npm run build --workspace=@resonance/app` also pass on that source. `git diff --check` passes. These results establish the local application-integration deliverable only.

## Verification limits

- All evidence is local process/loopback evidence. WSS uses a fixture CA, not independent networks or deployment.
- Content admission uniqueness covers accepted decisions exposed by the configured verifier; it does not invent a distinct per-ciphertext charge that the relay does not record.
- `cargo`, `rustc`, and `rustfmt` are unavailable. The Tauri stdin/wait source changed but could not be compiled or tested locally.
- No physical power measurement, below-TCP impairment, independent-host execution, or 14-day pilot was performed.
- Relay-global client-held capacity, thin 2 GiB application headroom, FEAT-001 authority recovery, K4 fairness, K5/K6 privacy, K8 deployment, and release approval remain open.

# Prospective pre-upgrade connection evidence

Initial capture base `73f433a`, commit `444c031`; evaluator integration additionally includes root terminal fix `e4c7ac8` (local cherry-pick `990bfc0`). Existing observer opt-in, no integrated workload or protocol/rate change. The original nine-check capture receipt remains immutable; the integrated control below supersedes its lack of a reconciler path.

## Historical limit

The two original missing semantic edges remain failures. Their byte counts and two generic observer errors do not establish HTTP/TLS state. Source inspection finds a compatible failure path: the old client observer acquired its tuple only at WebSocket upgrade, so both terminal and lifecycle events could fail before upgrade. Compatibility is not identification of those historical connections.

## Captured evidence

The client now observes its actual ws-created HTTP request and assigned socket: TCP connect, TLS completion/authorization, HTTP response or upgrade, accepted WebSocket open, and actual underlying socket close. It captures the tuple before WebSocket upgrade. Since ws may announce close before the underlying HTTP/TLS close, lifecycle recording waits for the real socket event. Existing bounded close waiting still reports any outstanding connection.

The relay independently observes accepted connection objects, maps TLS wrappers to their actual parent object, observes HTTP/upgrade emissions, and records successful WebSocket acceptance from the relay connection handler. An unknown wrapper/accepted-object association reports an observer error and invalidates pending/future protocol evidence. It does not join sockets by tuple equality. Accepted WebSockets keep their ordinary wire/DATA lifecycle; a pre-upgrade record cannot replace missing DATA on those connections. The server emission hook preserves the original listener set and return value: adding an HTTP upgrade listener would itself change Node's no-listener behavior.

State contains fixed booleans/enums and timestamps. Existing in-memory semantic events contain tuples for local matching, but this receipt exports no tuples, endpoint URLs, identities, frame digests or key material. The production hook does not retain an additional history; connection records are weakly held. The observer remains disabled unless explicitly configured.

## Controls and strict limits

Actual trusted local WSS controls cover ordinary HTTP refusal, explicit upgrade refusal, and an endpoint abort before TLS handshake completion. A production relay control confirms that a client-aborted TLS connection yields independent endpoint evidence. A successful WSS connection sends a real DATA frame deliberately omitted from semantic observation: the independent wire oracle counts it, while pre-upgrade classification rejects it. Plain non-WSS HTTP also rejects classification. Three existing real DATA/control/close controls remain passing.

A protocol classifier requires both endpoint states, termination, TLS intent and no accepted WebSocket; completed TLS additionally requires client certificate authorization. This classifier is not a physical coverage verdict. The endpoint selector requires exact tuple plus a caller-supplied independently measured, same-clock close bracket and exactly one candidate. A reused tuple spanning two distinct incarnations is rejected as ambiguous; an empty selection fails. Neither helper establishes a cross-proxy endpoint pairing, clock calibration or comprehensive capture by itself.

The initial capture commit did not alter reconciliation. The follow-up below implements a narrow positive protocol-state join; absent independent evidence, semantic DATA and incomplete wire oracles still fail. Protocol state from one endpoint, lack of observed DATA, or similar byte totals cannot exempt a connection. Node/ws internal `_req` and TLS `_parent` observations are runtime-version-sensitive and fail closed when unavailable. The new server record's raw socket boundary may differ from the client's TLS plaintext boundary; their byte totals must not be added as independent physical traffic.

## Reproduction

```sh
npx vitest run --config scripts/dec026-preupgrade.config.ts
npm run build
```

The tests use only disposable local fixture state and the checked-in fixture CA; no TLS verification bypass. Normal relay identity/address startup logging is suppressed within the control. Sanitized validation and source hashes are in `docs/handover/2026-12-05/preupgrade-evidence/result.json`.


## Public evaluator integration

The normal `--session-preflight` path already calls `reconcileIntegratedSemanticLedger` with retained desktop/relay events. It now receives actual `process.hrtime` timestamps for TCP connect and native close at each endpoint and separate front/back proxy socket lifetimes. These clocks are comparable for the evaluator's same-host child processes. Linux TCP_INFO timestamps use a different realtime boundary and are not treated as monotonic. The separate packet/native physical gate remains mandatory and unchanged.

A supported pre-upgrade connection requires exactly one independent client-request lifecycle and one relay endpoint lifecycle. Exact oriented tuples must match distinct proxy front/back tuples, with a unique overlapping actual monotonic lifetime on each side. Both native closes and the backend connection must exist, all bounds must be ordered, and no hypothetical attempt can create a connection record. Reused tuples with overlapping candidate lifetimes fail as ambiguous. There is no arbitrary post-close grace period.

Both endpoint states must reject WebSocket establishment; HTTP/TLS evidence must be internally consistent. Actual completed TLS without any observed HTTP is labeled `tls-established-before-http`. HTTP labels require observed HTTP, and a client HTTP response without endpoint HTTP evidence fails. Raw or inner events, nonzero occurrence counts/digests/control frames, upgrade/open byte snapshots, a valid WebSocket wire oracle, accepted terminal outcome, or missing endpoint evidence prevent this classification. Transport bytes remain entirely unallocated transport, never DATA. The original observer-error/overflow gate and physical coverage checks remain in force; an application failure is not made a good logical operation by successful measurement.

The public API control uses an actual private relay client that fails at entry contact discovery through `IntegratedEdgeProxy`. A second private-client control terminates at the TLS/HTTP boundary. Neither reaches a destination socket: each records exactly one actual connection. A separate raw WSS control uses ws's request hook to withhold HTTP while completing real trusted TLS, then closes at the server. These are bounded failure/measurement controls, not workload or acceptance evidence.

| Frozen positive control | Authoritative socket bytes | DATA | Unallocated transport | Missing semantic events |
| --- | ---: | ---: | ---: | ---: |
| Private-client HTTP refusal | 4964 | 0 | 4964 | 0 |
| Private-client TLS-close race (endpoint actually observed HTTP) | 4199 | 0 | 4199 | 0 |
| TLS completed, HTTP withheld by test hook | 4025 | 0 | 4025 | 0 |

All three have zero observer errors. The boundary race is labeled from the observed state, not the intended timing arm. Real accepted WSS sockets with deliberately omitted DATA and with zero DATA at immediate close both remain failed/unclassified. Eleven altered/lost/ambiguous negative variants per positive arm also fail, including impossible client HTTP state, lost occurrence data, missing close, bad time bounds, aliasing front/back tuples, duplicate lifetime candidates, altered tuple, contradictory raw bytes and physical coverage failure.

Validation: 41 tests across four files, including the existing integrated resource/reconciliation suite and previous trusted controls, plus root build. Read-only independent review by the measurement agent found the overly broad HTTP label; the split and impossible-state negative above address it. No other join/caller-gate blocker was identified. Source hashes and sanitized numerical receipt are in `integration-result.json`; no tuples, endpoint URLs, identities, frame digests or TLS key material are exported. Historical missing edges remain unclassified.

Reproduce into a fresh, nonexistent candidate path (the writer refuses overwrite):

```sh
candidate_dir=$(mktemp -d /tmp/dec026-preupgrade-ledger.XXXXXX)
DEC026_PREUPGRADE_LEDGER_OUTPUT="$candidate_dir/result.json" NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" npx vitest run --config scripts/dec026-preupgrade-ledger.config.ts
npm run build
```

This confirms the real public proxy/ledger path locally; it does not assert that a new integrated smoke or physical packet qualification has run.

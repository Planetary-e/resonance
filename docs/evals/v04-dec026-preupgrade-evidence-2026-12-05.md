# Prospective pre-upgrade connection evidence

Base `73f433a`; diagnostic-only, existing observer opt-in. Nine focused checks and root build pass. No integrated workload or qualification-rule change.

## Historical limit

The two original missing semantic edges remain failures. Their byte counts and two generic observer errors do not establish HTTP/TLS state. Source inspection finds a compatible failure path: the old client observer acquired its tuple only at WebSocket upgrade, so both terminal and lifecycle events could fail before upgrade. Compatibility is not identification of those historical connections.

## Captured evidence

The client now observes its actual ws-created HTTP request and assigned socket: TCP connect, TLS completion/authorization, HTTP response or upgrade, accepted WebSocket open, and actual underlying socket close. It captures the tuple before WebSocket upgrade. Since ws may announce close before the underlying HTTP/TLS close, lifecycle recording waits for the real socket event. Existing bounded close waiting still reports any outstanding connection.

The relay independently observes accepted connection objects, maps TLS wrappers to their actual parent object, observes HTTP/upgrade emissions, and records successful WebSocket acceptance from the relay connection handler. An unknown wrapper/accepted-object association reports an observer error and invalidates pending/future protocol evidence. It does not join sockets by tuple equality. Accepted WebSockets keep their ordinary wire/DATA lifecycle; a pre-upgrade record cannot replace missing DATA on those connections. The server emission hook preserves the original listener set and return value: adding an HTTP upgrade listener would itself change Node's no-listener behavior.

State contains fixed booleans/enums and timestamps. Existing in-memory semantic events contain tuples for local matching, but this receipt exports no tuples, endpoint URLs, identities, frame digests or key material. The production hook does not retain an additional history; connection records are weakly held. The observer remains disabled unless explicitly configured.

## Controls and strict limits

Actual trusted local WSS controls cover ordinary HTTP refusal, explicit upgrade refusal, and an endpoint abort before TLS handshake completion. A production relay control confirms that a client-aborted TLS connection yields independent endpoint evidence. A successful WSS connection sends a real DATA frame deliberately omitted from semantic observation: the independent wire oracle counts it, while pre-upgrade classification rejects it. Plain non-WSS HTTP also rejects classification. Three existing real DATA/control/close controls remain passing.

A protocol classifier requires both endpoint states, termination, TLS intent and no accepted WebSocket; completed TLS additionally requires client certificate authorization. This classifier is not a physical coverage verdict. The endpoint selector requires exact tuple plus a caller-supplied independently measured, same-clock close bracket and exactly one candidate. A reused tuple spanning two distinct incarnations is rejected as ambiguous; an empty selection fails. Neither helper establishes a cross-proxy endpoint pairing, clock calibration or comprehensive capture by itself.

Current integrated reconciliation is deliberately unchanged: absent semantic DATA and incomplete wire oracles still fail. Prospective use needs independently established physical-to-endpoint identity/time joins on both sides, with coverage and observer-error checks preserved. Protocol state from one endpoint, lack of observed DATA, or similar byte totals cannot exempt a connection. Node/ws internal `_req` and TLS `_parent` observations are runtime-version-sensitive and fail closed when unavailable. The new server record's raw socket boundary may differ from the client's TLS plaintext boundary; their byte totals must not be added as independent physical traffic.

## Reproduction

```sh
npx vitest run --config scripts/dec026-preupgrade.config.ts
npm run build
```

The tests use only disposable local fixture state and the checked-in fixture CA; no TLS verification bypass. Normal relay identity/address startup logging is suppressed within the control. Sanitized validation and source hashes are in `docs/handover/2026-12-05/preupgrade-evidence/result.json`.

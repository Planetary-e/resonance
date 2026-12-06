# Relay-induced discovery ownership and dispatcher deadline provenance

Base `639f228` / frozen0791 source. This is a cancellation prerequisite repair and concrete dispatcher-obstruction control, not a new admission shaper or successful four-content/64-token/600s experiment. No ingress queue is enabled and no rate, retry metadata, admission, routing or protected-policy boundary is relaxed.

## Actual cancellation repair

Relay `discoverRelayContactV1()` now accepts an optional caller AbortSignal. A pre-aborted signal rejects before dialing. Cancellation of an active request removes its listener/timer and terminates the actual socket, retaining the original caller error. Existing timeouts, signed discovery request/response validation and default behavior remain.

An entry's ordinary indirect-discovery handler now owns that downstream request. It ties cancellation to upstream socket closure, tracks the discovery promise among inbound work, aborts it on relay stop, joins it before teardown completes, and removes its close listener/controller when settled. Previously this forwarded discovery had neither an AbortSignal nor owned promise in that branch and could continue until its separate five-second timeout after the client left. No accepted operation or token spend is undone.

Four host real WSS controls cover pre-abort/no dial, active downstream cancellation, actual upstream-close propagation and relay-stop downstream cancellation. The existing five normal relay-discovery tests pass. Two actual protocol-constructor/decoder/HPKE controls also pass; total11/11. Root TypeScript build passes. No VM activation, packet/native closure claim or integrated workload run was performed.

## Exact obstruction to a safe all-traffic waiting hook

A client-only honest outbound hook can preserve its `PrivateOperation.check()` before/after waits, but misses entry-induced destination contact/forward gates and additional inner policy discovery gates. A new async relay-ingress queue would see local socket/frame lifetimes, not necessarily the original caller's deadline; it would also change pre-auth pressure, immediate4008/refusal and retry metadata behavior. It must not be presented as unchanged production admission.

The controls use actual protocol code: start one original10s private operation, create a discovery frame or HPKE envelope after9s, then advance another1.001s. The original operation is already expired, but:

- The ordinary indirect-discovery parser still accepts its fixed15s request lifetime.
- The real HPKE entry opener still accepts/decrypts the30s private envelope; it has28.999s left.

Thus neither frame exposes enough information to derive the earlier private-operation start/cutoff. A fresh server-side waiting budget based on those lifetimes resets the caller's effective window. Socket closure is a cancellation signal, but delayed event-loop/close processing cannot substitute for knowing the original absolute cutoff before a new delayed dispatch. The protected3s policy challenge must remain independently bounded, not be extended to a new10s admission wait.

No existing end-to-end hook safely covers all those waits without either explicit original-deadline provenance or new private coordination between nodes. This commit repairs the demonstrable cancellation gap and preserves the obstruction rather than adding a guessed permit. Any later outbound design must keep original per-draw costs/reservations, include all extra/failure/background frames, retain uncertain dispositions, and avoid routing private operation correlation through shared observers. Tests are finished; further execution is held while the parent measurement runs.

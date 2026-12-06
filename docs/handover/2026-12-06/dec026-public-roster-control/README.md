# Preflight public roster: measured candidate transport, no fresh-route substitution

Base `a15d933`. Two new standalone scripts, no product imports of the helper, CLI/default/auth/session changes or native campaign. This is a distinct operation-independent **whole public roster** control, not a widened owner/destination contact cache. It supplies positive measured candidate transport and a distinguishing negative for treating that transport as fresh per-call discovery.

## Interface and trust

`candidates(raw, pins, now, previous?)` validates one complete configured roster of five destinations and three entries. Each row retains the original full signed descriptor and signed transport attestation. Expected identities/endpoints/roles are explicit fixture configuration; the mirror cannot authorize a different identity. All rows must validate before installation. Local refresh is due no later than 30 seconds or any object's expiry. Observed descriptor sequence and key-issued-time watermarks prevent known rollback and same-version equivocation. Failed refresh cannot mutate the previous snapshot. Missing/duplicate/extra rows, wrong roles/endpoints/identities, invalid signatures, expired keys, oversize messages and clock rollback fail closed. The 128 KiB cap is a fixture bound: larger legitimate rosters fail rather than truncating, dropping fields or downgrading.

The constant 54-byte request contains no owner, application public key, destination choice, request/grant identifier or nonce. Every fetch gets all eight rows. It is addressed to one common fixture mirror, not a private per-user roster URL. Original relay signatures authenticate objects; verified TLS authenticates the mirror transport. **Neither makes the mirror an authority for the latest relay state, a selected live path, eligibility or current admission.** The helper intentionally returns candidates, never a route or an authorization decision. No private client consumes it and no cross-call authority is granted.

A local age bound concerns the fetch observation, not the age of an unobserved signed successor. Re-fetching the same still-time-active signed data can repeatedly renew candidate age. No extra snapshot signer, global revocation oracle, operator secret, roster consensus or entitlement is invented to repair that gap.

## Distinguishing actual WSS control

The control uses verified loopback TLS and fresh WebSockets. The mirror serves original signed objects. A separate fixture branch answers an original signed `RelayPeerRequestV1` using unchanged core creation/verification APIs. This is not a real relay admission/application handler or a private two-hop path. Seven sockets are retained and joined closed: five completed responses plus an in-flight cancellation and withheld-response timeout. A pre-aborted fetch opens zero sockets. All failed socket endpoint counts remain in the receipt.

After the first snapshot, the actual fixture responder changes its signed descriptor from positive storage to zero and rotates its signed transport key. Both old objects remain valid by signature and time. A new mirror WSS fetch still successfully validates the **old** public candidates. A new original nonce-bound signed peer response returns the updated descriptor and key. The old response cannot answer another fresh request. Once the mirror publishes the newer objects, refresh accepts them and known rollback is rejected.

This counterexample requires neither a forged signature nor a malicious relay: a lagging mirror suffices. Existing fresh discovery proves what the current responder advertises at proof time; it does not promise atomic revocation between proof and application send. Existing local consent/expiry checks at send and destination policy/admission at dispatch remain necessary. No stronger global revocation property is demanded of the baseline. The new snapshot fails even to reproduce that existing proof-time observation.

The unchanged private path separately binds a one-use nested peer request, selected entry signature, exact destination endpoint and entry-observed destination address in `private-discovery.ts`. `private-relay-client.ts` independently checks destination DNS versus the actual entry address, chooses the entry per call, and restores policy/admission/send validity. A public roster carries none of those actual-path observations. No direct client-to-destination contact is introduced: the only control sockets are to the common mirror/fixture responder. This is not an end-to-end private route qualification.

## Actual bytes and rotation cost

| Successful exchange | Request DATA | Response DATA | Actual post-upgrade WS bytes, both directions |
| --- | ---: | ---: | ---: |
| Whole initial roster | 54 | 9,475 | **9,539** |
| Repeated old roster after unobserved update | 54 | 9,475 | **9,539** |
| Published updated roster | 54 | 9,470 | **9,534** |
| Original fresh peer proof | 352 | 1,452 | 1,816 |
| Original proof after update | 352 | 1,447 | 1,811 |

Both endpoints independently count received/emitted DATA and actual post-upgrade socket increments; request and response increments match the expected masked/unmasked text frames exactly. These are **WebSocket bytes**, not reconstructed JSON relabeled as captured wire. Full HTTP upgrade, encrypted TLS, packets and shutdown are not part of that number and remain additive. Terminal socket API counters for every attempt are also retained but do not claim independent physical packet closure or TLS accounting.

A hypothetical fetch at start and every 30 seconds through an inclusive 1,800-second endpoint means 61 fetches: **581,879 WS bytes per independently fetching process** at the largest measured roster size, before handshake/packet/failure costs. This is a cadence sensitivity, not a tested production scheduler, worst-case signed-descriptor size, amortization across users or passing full forecast. The selected storage/key changes are controlled events, not measured population rotation rates. The source also refreshes storage hints/descriptor expiry on its own rules; neither clock-driven nor storage-driven changes can be erased by this estimate.

**Authorized removed fresh discovery contacts: zero.** Under the existing trust/protocol, all original entry and indirect destination discovery, per-frame discovery rate gates, per-call independent route draws, policy/admission/consent and original operation deadline remain. The roster therefore adds cost. The currently measured 24,430–24,510-byte three-connection metadata templates cannot be subtracted merely because the same public objects were fetched earlier. No full-budget improvement or K6 is claimed. Forward's distinct same-operation connection consolidation candidate can be evaluated separately; it must retain fresh proofs and account its changed connection-level observer view.

## Observer boundary

The request has no stable application client identifier; source IP, timing, TLS properties and an extra mirror contact remain observable. Fetching the same full roster can avoid a target-dependent mirror request, but this control does not show distributional equivalence to the original traffic. A dedicated mirror URL per private roster, conditional refresh on an operation, hit/miss timing, individual descriptor follow-up or shared cross-consent state would introduce additional correlation questions. Public relay keys were already present in ordinary discovery; the new whole-roster fetch and schedule are the delta. Neither cover traffic nor free authorization is credited. A real larger public universe, authoritative dissemination/freshness model, refresh/failure traffic and joint observer/privacy review remain prerequisites for any different protocol.

## Validation and reproduction

40 distinguishing checks pass, including independent endpoint framing equality, original nonce isolation, lagging mirror versus current responder, authenticated refresh/rollback/expiry, eight corruption/membership failures, size, cancellation, timeout and complete fixture cleanup. Both scripts pass strict standalone TypeScript checking. An initial non-strict standalone invocation exposed unrelated core narrowing diagnostics and an invalid `Sender` type import; the script now uses the installed fixture export, and the final strict command and final WSS run passed. No root build or native evaluator was run.

```sh
./node_modules/.bin/tsc --noEmit --strict --module NodeNext --moduleResolution NodeNext \
  --target ES2022 --esModuleInterop --skipLibCheck \
  scripts/dec026-public-roster.ts scripts/dec026-public-roster-control.ts
node --import tsx scripts/dec026-public-roster-control.ts > /tmp/NEW-public-roster.json
```

`result.json` includes only labels, numeric observations, boolean conclusions and source hashes. Generated identities, signatures, endpoint names, TLS secrets, payloads and credentials are not published. It retains all seven actual socket attempts including both failures. The same test does not qualify wallet spending, ingress pressure, actual destination availability, current policy or user consent: those checks remain unchanged and unexercised by this standalone control.

## Incremental closed fresh-TLS stream measurement

The separate `result-tls-stream.json` upgrades this fixture with **one additional whole-roster download over one new local TCP/TLS connection**, through a transparent TCP proxy. The controlled request and original full eight-row signed response are byte-identical to the first roster sample. TLS verification remains enabled; an explicit `isSessionReused() === false` assertion and `agent:false` exclude session reuse. All original seven fixture attempts remain retained; the extra transfer makes eight. The earlier `result.json` stays unchanged and bound to its original `bb98606` source.

| Accounting boundary | Client→server | Server→client | Sum |
| --- | ---: | ---: | ---: |
| Application DATA | 54 | 9,475 | 9,529 |
| WebSocket frames, before close frames | 60 | 9,479 | 9,539 |
| **Closed encrypted TCP payload stream** | **1,958** | **12,203** | **14,161** |

Thus the full observed stream adds **4,632 B beyond DATA**, or **4,622 B beyond the pre-close WS frames**. It includes the actually transmitted fresh TLS handshake, HTTP upgrade, encrypted WS transfer, WS close and TLS/TCP payload during natural teardown. TCP/IP headers, retransmitted/duplicate wire packets and other packet-level effects are outside these stream counters. The proxy adds no application frames. It creates a second TCP transport segment as an instrumentation boundary; those segments are not summed twice.

This measurement does **not** sample after just WebSocket close or use a fixed sleep. `closedStreamProxy` counts both encrypted input directions from connection creation, records independent `net.Socket.bytesRead/bytesWritten` at close, and waits for **both** proxy sockets to receive FIN (`end`) and emit `close`. Both sides must have zero readable/writable buffer residue, no socket errors/close error and no forced cleanup. Client-side observed reads must equal backend writes and vice versa. The successful receipt is taken only after these conditions, before fallback cleanup. A 2-second teardown watchdog fails rather than qualifying a forced close. Seven deterministic mutations—missing FIN, missing close, read drift, relay-write drift, forced close, error/reset and buffered residue—are rejected by the closure gate.

The proxy's data events and endpoint API counters corroborate a closed **stream** boundary; they are not an independent kernel disposition or packet-capture audit. No application physical-native reconciliation is inferred. This is a representative whole-roster bootstrap/refresh cost for these exact eight signed objects, not a universal bound for larger descriptors, different TLS stacks, longer endpoints, new metadata or failure paths. A hypothetical 61 identical fresh downloads cost **863,821 stream bytes** before packet overhead and additional failures; this is a cadence sensitivity, not a live schedule or authorization saving. Even a perfectly transported roster still removes zero currently authorized fresh-route proofs.

The final incremental source passes strict standalone TypeScript checking, and the complete focused run passes **60 checks**. All eight fixture sockets and the proxy's two observed sockets close before completion. No product, evaluator, native capture or full campaign runs. The new JSON binds the helper and final control source; the earlier measured record is not rewritten.

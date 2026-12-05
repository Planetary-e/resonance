# Mailbox status and restart controls

All three captures exercise real desktop and relay processes with one selected destination per desktop. The five-replica workload has a different cost and deadline profile. The output files contain bounded diagnostic labels, sizes, counts and timings. Relay-inbound DATA and socket API counters use different boundaries.

| Source | Control | Outcome |
| --- | --- | --- |
| b61b758 | Desktop lifecycle | Two content requests and a grant reached the recipient. The desktop missed lease renewal on the status read after a 24-hour advance. |
| 8aec1d7 | Killed sender after durable mailbox deposit | Passed in 39.85 seconds. Zero missing or duplicate socket lifecycles, occurrence mismatches or observer errors. |
| 859b8f3 | Desktop lifecycle with scheduler context propagation | Two requests, grant, restart, lease renewal, pause and withdrawal passed. The requester missed its final 45-second recovery assertion after restoring the private route. |

The initial attempt to omit the pre-write publication read caused all three replicas to receive a submission even when every lookup failed. The implementation retains that read. For an uncertain write, the runtime compares the exact signed bytes and repairs only the missing replicas. If it writes to any replica, it verifies the result again.

In the last lifecycle the requester reported a 49,781 ms discovery cooldown during its first publication lookup after reconnect. A matching destination capacity refusal had occurred during an owner inbox fetch. The fixed window was still occupied when the recovery started. The trace contains 95 runtime scopes, 79 signed requests and 70 decrypted replies. The inbound relays measured 4,690,589 B of DATA and 4,830,413 B at the socket API. One requester socket lifecycle was missing. The first two receipts predate the scheduler context fix and cannot attribute byte totals to individual operations reliably.

After these runs, dbfcca2 skipped older authorizing generations only when that same relay had already returned a complete page for the same mailbox during the pass. A lagging replica and a full page still require the older-generation path. The root build and 78 affected tests passed. Commit 46004a9 adds separate reporting for outbound DATA with no observed terminal callback.

## Reproduction

Run `npm run build` and set `NODE_EXTRA_CA_CERTS` to `packages/relay/src/__tests__/fixtures/tls/test-ca.crt` in the checkout. Use `RESONANCE_TEST_FORECAST_TRACE=1` and point `RESONANCE_TEST_PRIVATE_ATTRIBUTION_OUTPUT` at a fresh JSON path. Run `./node_modules/.bin/vitest run --maxWorkers=1 packages/app/src/server/__tests__/client-held-lifecycle.integration.test.ts` with `-t 'runs the configured client-held desktop vertical'` or `-t 'recovers a killed sender'` at the source shown in the table. The decision still requires the separate integrated six-operation measurement and forecast.

## First complete desktop lifecycle on this branch

At 46004a9, the configured two-desktop test passed in 176.74 s, including requester recovery after the private route was restored. The test allows an explicit uncertain content response after delivery, so this pass alone cannot count as four good content attempts. The trace still shows one destination discovery refusal with 49,418 ms remaining. It cannot establish that the scan change alone caused the pass.

The trace recorded 106 runtime scopes and 268 tasks. Three requester sockets sent DATA and had no lifecycle callback in the retained output. Two were content polls and one fetched a sender ACK. One observer error left the refusal attribution unknown. No socket was inferred closed. [Trace](vertical-46004a9.json)

## Five independent mailbox replicas

The new delayed-sender control reproduces a separate cause of indefinite pending delivery. The receiver committed a request, signed an ACK, sent it to one replica and restarted. Four replicas could still return that same deposit. At a later time the receiver signed a fresh ACK for the same generation. The first replica already held the earlier signature, and another replica accepted the later one. The sender correctly rejected the conflicting bytes and stayed queued.

The fixed receiver keeps the exact delivered signature in the local encrypted inbox for replay. It first tries a replica that returned the deposit in this pass and preserves historical sources for failover. The same test drained five independent stores with five identical ACK submissions and one durable inbox record. The sender acknowledged the request after restart. The root build and 64 affected runtime/store tests passed, including genuine conflicting-ACK rejection. Legacy snapshots remain readable. Previously lost signatures and already conflicting historical replicas cannot be reconstructed from the old local record.

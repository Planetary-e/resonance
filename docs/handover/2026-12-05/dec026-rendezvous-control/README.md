# DEC-026 frozen real two-hop rendezvous control

The baseline starts at 8953438. One sender and one recipient use a signed
channel through separate trusted WSS entry and destination relays. After M1's
durable receipt and signed ACK, the sender submits M2 while the successor
recipient poll P2 is held. A test observer records destination registration by
matching the pending poll ID and channel at insertion. A separate observer
records the real rate limiter's decision. Receipts omit participant identifiers
and keys. Byte totals count DATA and TLS plaintext at each relay's inbound
endpoint. Packet-level overhead is outside this measurement.

## Baseline result

Five frozen controls passed. M1 durable receive and genuine ACK succeeded. With
P2 held for 250 ms, the single M2 send returned counterparty_offline in 58.97 ms,
before P2 registration. The favorable ordering with actual P2 registration before
M2 succeeded without retry. Absent/stopped/revoked recipient controls refused.
After closing and reopening the real encrypted recipient store, request counts
were 1/2/0/1/1 respectively. The harness asserts durable M1 receive precedes signed
ACK dispatch and sender success. This assertion was also checked offline against
the retained passing event records. No original content was granted by this
request-message handoff control; it verifies signed channel requests, receipt
persistence and ACK.

The runtime is real, initialized with a real WSS-backed publication and persisted
channel registry. The harness enters pollContentChannel through the real task
tracker to isolate the handoff; it does not run the full desktop loop. The sender
uses the actual client plus a standalone authenticated ContentGrantStore. The
revocation control separately uses the actual public consent API and a scheduled
runtime run. No retry helper is used. DATA and socket counts include setup, both
real inbound hop endpoints once, and cleanup, at their declared boundary. Actual
rate-limiter checkMany is observed unchanged; charged units are aggregate across
both relays/actions and all setup, not an attributed limiting bucket.

## Configured admission and registration control

The first five cases in the [six-case receipt](configured-baseline.json) use
the binding-aware live-test admission provider. Only the sixth case uses an
independent managed wallet per participant, signed local policy and the
production spend verifier.
Held cases use the desktop's 10 s poll lifetime. They release P2 only after both
a minimum 250 ms and an observed first refusal. This removes a timer race in the
original five-case fixture. Unheld baseline cases use the runtime default.
The configured case explicitly calls the sender a second time after observing
P2 registration. The second call uses the original signed M2 bytes and its own
operation deadline. The destination accepts two fresh deposits and records one
exact replay. Both requests survive reopening. The sender comparison under a
single shared deadline is a separate experiment. This fixture uses local policy
and wallets without a witness quorum.

Reproduce the baseline against unchanged production source:

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
RESONANCE_TEST_RENDEZVOUS_OUTPUT=/tmp/dec026-rendezvous.json \
  ./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/node/src/__tests__/private-content-rendezvous.integration.test.ts
```

Use a fresh output path for each run. The current harness includes the configured
case. The earlier five-case source and its original receipt are preserved at
61e229d. See the [handoff decision](../../../evals/v04-dec026-recipient-handoff-2026-12-05.md)
for the isolated experimental branches and the limits of the result.

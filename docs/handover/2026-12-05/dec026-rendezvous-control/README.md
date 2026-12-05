# DEC-026 frozen real two-hop rendezvous control

Owner-approved bounded control on codex/dec026-rendezvous-control at8953438.
Parent: the observed recipient polling gap, not full desktop qualification.
Use one authenticated channel, real private entry/destination relays and actual
recipient runtime poll/persistence/ACK path. Complete M1, dispatch successor P2,
hold its client transport invocation250ms before remote registration, and send M2
once as soon as M1 is acknowledged. Preserve the existing10s sender deadline,
default1s runtime poll lifetime, current consent/epoch guards and fixed windows.
No helper retry, deadline extension, production edit or stopped workload.

Frozen controls: delayed P2 gap, registered P2 before M2 (positive), absent
receiver, owner stopped, consent revoked. Observe actual remote registration via
a test-only Map.set observer that delegates unchanged, matching the exact pending
poll structure and authorized channel; a dispatch is not a registration. Preserve
retained-unacknowledged M1 behavior: a pre-ACK P2 may receive duplicate M1 instead
of registering. Compare the forward agent candidate by runtime-source identity
if available. Record ordering, single-send outcomes, durable request counts,
relay-inbound DATA/TLS-plaintext socket totals and actual fixed-window charge
checks without recording channel/request IDs, endpoints, keys or digests.

Source admission uses the existing live-test binding verifier/provider; this
qualifies neither configured issuer issuance nor application integration. TLS
fixtures are used for both hops. No packet/IP physical-byte claim follows.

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

Setup corrections retained in /tmp logs: initial missing local Vitest dependency
path, required TLS identity passphrase, and existing entry/destination network-domain
separation (IPv4 entry and IPv6 destination). One isolated prerequisite case then
passed before the five-control run. These setup failures are not protocol evidence.
The ignored node_modules tree reuses existing dependency directories through
local links, with @resonance workspace targets resolving to this exact checkout.

Reproduce the baseline against unchanged production source:

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
RESONANCE_TEST_RENDEZVOUS_OUTPUT=/tmp/dec026-rendezvous.json \
  ./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/node/src/__tests__/private-content-rendezvous.integration.test.ts
```

This baseline commit has no candidate runtime option or sender comparator hook.
Future comparisons belong to separate isolated experiment commits. Qualification
and the historical packet/semantic gaps remain open. No campaign or session code
is authorized by this fixture. No push.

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

## Isolated variant contract (frozen before execution)

These later commits are deliberately separate from baseline 4f0a6e7 and must not
be taken as production integration. They use the independently authored recipient
rearm candidate 7fd6654 and sender comparator d2bac12 plus configured admission
helper a6ae2af. The matched receiver-only/comparator pair both use the existing
application-configured 10-second recipient poll lifetime and the same before-ACK
recipient candidate. The original sender deadline remains 10 seconds. The
separate baseline keeps the runtime constructor default 1-second poll.

P2 is held until both a minimum 250 ms and the actual destination's first signed
counterparty_offline reply construction have been observed. The test only observes
that existing reply and delegates unchanged; it does not fabricate the failure.
The favorable replay must occur after independently observed P2 registration and
must add exactly one configured accepted spend and one exact-replay decision.
The late-registration counterexample holds P2 until the second actual refusal as
well as a minimum 1.5 seconds, preventing timing inversion under CPU load. No
third send is permitted. Cleanup releases all barriers on test failure.

The actual runtime method is entered with its explicit test-only rearm budget of
one; it is not the full desktop scheduler. The standalone sender's active guard
checks the actual recipient epoch/stop and current consent. Configured admission
uses separate managed sender/receiver wallets with blind tokens and signed local
policy, scoped to this real WSS destination. No witnesses or configured production
issuer/network independence is claimed.

## Variant results and stopping conclusion

The isolated comparisons establish a rendezvous hole, not a robust replacement.
Before-ACK dispatch does not prove registration; an early successor can instead
consume retained M1. After-ACK dispatch still leaves a gap. One bounded exact
replay succeeds only under favorable receiver ordering, and the same replay
fails when registration occurs afterward. The default production source should
not be changed based on these results.

| Control | Recipient poll | M2 result | Durable requests after reopen |
| --- | ---: | --- | ---: |
| Original held P2 baseline | 1 s | first attempt offline, 58.97 ms | 1 |
| Actual P2 registered before send | 1 s | first attempt succeeds | 2 |
| No recipient / stopped / revoked | 1 s | refused | 0 / 1 / 1 |
| Before-ACK candidate, P2 held | 10 s | first attempt offline, 82.79 ms | 1 |
| Same candidate + one exact replay | 10 s | success, 1,236.09 ms | 2 |
| Same replay, registration after replay | 10 s | offline, 1,103.19 ms | 1 |
| After-ACK candidate, P2 held | 10 s | first attempt offline, 56.19 ms | 1 |
| Forced P2 before M1 ACK | 10 s | duplicate M1 consumes P2; M2 offline, 54.18 ms | 1 |

The matched receiver-only and favorable sender-comparator arms both use real
configured admission, independent managed wallets and the same 10-second recipient
poll option. For M2 the configured verifier reports **one accepted spend followed
by one exact replay**, with no second accepted spend. The aggregate deposit totals
are two accepted (M1 and M2) plus one replay. The favorable control joins the
recipient's ACK completion and its whole tracked poll flight before stopping it;
both messages remain durable after reopen. The earlier favorable receipt in
variants-initial.json stopped after sender success and is superseded by the
joined favorable receipt in variants-additional.json.

For the after-ACK arm, ACK completion is observed before P2 dispatch. Actual M2
refusal is observed before actual P2 registration. In the forced early-P2 arm,
the first ACK is held until actual duplicate M1 receipt; the relay returns retained
unacknowledged M1 rather than inserting a pending P2. The duplicate is processed
idempotently, both genuine ACKs complete, no P3 is started, and M2 still finds no
recipient. This is a controlled ordering counterexample, not inferred from latency.
The 1.5-second late-registration arm additionally waits for the actual second
refusal, so a busy event loop cannot accidentally turn it into a favorable replay.

The matched receiver-only versus joined favorable comparator receipts report
40 versus 47 aggregate discovery charged units, and one publication charged unit
each, with zero refused rate checks. Their entry/destination DATA totals are
retained in the JSON artifacts. These counters include initialization and relay
maintenance and are not an isolated marginal cost estimate or capacity forecast.
Socket totals are TLS plaintext read/write API counters; they do not repair the
historical 380-byte packet gap. No decrypted content, request/channel/publication
IDs, route endpoints, HMAC material or admission credentials are exported.

Validation was bounded: original five baseline cases passed in 6.00 s; initial
three variants passed in 19.63 s; the favorable case with explicit recipient join
plus two additional ordering arms passed in 11.23 s. The first additional-controls
attempt had a test-only out-of-scope cleanup reference and subsequent mock
recursion; it is not acceptance evidence. The reference was fixed and cleanup
now restores observers in finally. Final project TypeScript build and whitespace
checks pass. No full workload, second desktop, packet run or campaign was started.

The read-only audit reconstructs ten distinct accepted controls across the saved
runs, rejects any changed core ordering/count assertion, and checks exported
receipts for identity/equality/credential material:

```sh
python3 docs/handover/2026-12-05/dec026-rendezvous-control/audit.py
```

To reproduce all five isolated variants on this experiment branch (baseline tests
are imported but skipped by the name filter):

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
RESONANCE_TEST_RENDEZVOUS_OUTPUT=/tmp/dec026-rendezvous-variants.json \
  ./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/node/src/__tests__/private-content-rendezvous-experiment.integration.test.ts \
  -t 'experiment:'
```

The side-by-side synthetic controls narrow the design requirement: a sender's
point-in-time refusal and a recipient's dispatched next poll do not constitute
an atomic rendezvous. These experiments do not authorize a new readiness protocol,
long-lived session, deadline extension, discovery-limit increase or retry default.
DEC-026 remains NO-GO; full application, resource and privacy qualification remains
open. Experimental runtime/sender hooks are confined to this branch for review,
with baseline-only commit 4f0a6e7 separately usable against unchanged source.

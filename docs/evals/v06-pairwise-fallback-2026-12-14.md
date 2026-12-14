# Pairwise channel transport selection, 14 December 2026

## Follow-up for [#69](https://github.com/Planetary-e/resonance/issues/69)

Starting from `89004dc2`, check the K1/K6 consent boundary on inbound v2
operations. Once local close is durable, neither direct receipt nor mailbox
sync may expose another disclosure. Exercise a reopened store, a fetch racing
close, a mixed page, crossed closes and replay in both suites with synthetic
profiles. Require mailbox cleanup, exact duplicate receipts and unchanged
authorized history. A new disclosure or false direct receipt fails the check.
Keep outbound cancellation (#68), wire formats and qualification campaigns
out of scope. Use focused local tests and PR checks under existing limits.
The session reports GPT-6.3 Astra high. Entry quota is unavailable.

On the original receiver all six initial cases failed. In both modes a late
disclosure received a direct ACK on replay after reopening, a fetch finishing
during a failed close processed one disclosure, and a page with crossed
closes and later content processed two operations. The final eight cases
separate crossed closes from an active receiver seeing a peer close followed
by disclosures, including one beyond a sequence gap. Hybrid tests pin the
loopback relay's dual signatures.

Both paths now check the latest channel state before decrypting content.
Mailbox cleanup uses a distinct receipt. The tests verify a lost cleanup ACK
across restart, exact replay, retained history and peer close propagation.
Independent GPT-6 Astra high review accepted the first implementation with
no corrections. Quota and per-agent usage were unavailable throughout.

Node 24.19.0, npm 11.17.0, macOS arm64, Vitest 4.1.11. The build passed,
as did 8/8 focused cases and 65/65 tests across eight files. The reviewed
manager and recovery test blobs were `d1911ab38784b8e1c74a3f12ac6e1f01331d445c`
and `18e2b10c24f77055c089663f9fcac8b76c205cc0`. These local results cover
the receiver on this base only.

```sh
npm ci --offline --no-audit --no-fund
npm run build
./node_modules/.bin/vitest run packages/node/src/__tests__/pairwise-recovery.integration.test.ts -t 'hybrid='
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" ./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/core/src/__tests__/channel-v2.test.ts \
  packages/node/src/__tests__/{pairwise-recovery.integration,pairwise-transport-v2,direct-channel.integration,relationship-mailbox-fallback.integration,hybrid-responses.integration,integration,store}.test.ts
```

## Scope frozen before implementation

At `origin/development` `8e38db60`, a v2 disclosure or close always uses the
relationship mailbox. [#14](https://github.com/Planetary-e/resonance/issues/14)
concerns delivery after consent. [#13](https://github.com/Planetary-e/resonance/issues/13)
owns candidate exchange, STUN, TURN and peer connectivity. Neither issue had comments.

The local K1/K6 constraint is to survive an unavailable peer without duplicating
a message or exposing the user's address by default. Keep the configured relay
path, signed operation, pairwise keys, encryption and durable sequence checks.
Only a channel explicitly allowed to use direct transport may try it. A fast
authenticated peer receipt must avoid the deposit. Failure, silence or an invalid
receipt must hand the same opaque envelope to the configured relay once. If both
fail, retain the exact pending operation for recovery. Check that measured poor
quality changes the next selection and that another channel remains independent.

Use local deterministic fault cases and the existing node integration path with
a loopback relay. Count direct time against the ten-second operation budget.
No background probes, new admission allowance, production activation, client-held
route change or stopped campaign. A missing, duplicated or unauthorized delivery
fails this candidate. No K1–K8 or real NAT qualification follows from these checks.
Prior effort and account quota are unavailable. One executor, GPT-6.3 Astra high
as reported by the desktop session.

## Initial adapter checks before integration with #13

The local candidate passed. The transport boundary changed during coordination
with #13. Its ICE link encrypts a signed `ChannelOperationV2` and authenticates
an acknowledgement bound to the message ID. The first design wrapped the
operation in a mailbox envelope on both paths and added another signed receipt.
The final selector uses the ICE link's existing receipt contract. The relay
alone needs the outer mailbox encryption. The timeout test decrypts that
envelope and compares the entire signed operation with the peer attempt.

The first candidate supplied the link through the optional third argument
of `createPairwiseChannelManagerV2`. The integrated manager now selects the
real ICE channel opened by the CLI. The adapter remains available for tests.
A private route or a revoked local permission blocks the lookup.

The tests used in-process peer adapters and a real loopback relay. A fast
receipt avoided relay storage. A lost receipt resulted in one mailbox deposit
and no second delivery. A silent link was stopped after 2 seconds, leaving
8 seconds for fallback under a controlled clock. An acknowledged 1.1-second
send selected the relay for subsequent traffic during a 30-second cooldown.
These selection defaults reserve time for fallback and avoid idle probes.
They have not been calibrated on live networks. Metrics are local per channel.
The combined exercise follows below.

## Review and verification

Independent GPT-6 Astra high review requested two changes on the first pass.
After a lost peer receipt, even a relay refusal before dispatch leaves the
delivery uncertain. An authenticated retry of the exact committed operation
must recover its receipt when the relay stays down, including after a close.
One correction round added both cases and preserved rejection of conflicting
operations at the same sequence. Follow-up review accepted the bounded changes.
Account quota and separate execution costs were unavailable throughout.

Tested implementation `b7ec37b67cfffb96417589c44267b11267305e62` on macOS
arm64, Node 24.19.0, npm 11.17.0, Vitest 4.1.11. The repository build passed.
The nine focused tests and the composed run passed, 63/63 across nine files.
The integration suites require permission to bind local listeners.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build
./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/core/src/__tests__/channel-v2.test.ts \
  packages/core/src/__tests__/relationship-v2.test.ts \
  packages/node/src/__tests__/pairwise-transport-v2.test.ts \
  packages/node/src/__tests__/integration.test.ts \
  packages/node/src/__tests__/relay-transport.test.ts \
  packages/node/src/__tests__/private-client-deadline.test.ts \
  packages/node/src/__tests__/private-relay-client.integration.test.ts \
  packages/node/src/__tests__/store.test.ts \
  packages/node/src/__tests__/native-store-compatibility.test.ts
```

## Authorized integration with #13 and #5

Merge development at `e2dddede` and local ICE at `1db6e7b6` including recovery
at `123c8e39`. The K1/K6/K8 check is a consented, real loopback UDP/TURN send
followed by missing acknowledgements and recovery via the existing mailbox.
Require one persisted delivery, exact retry if both paths fail, no early ICE
or fallback on pending consent, private-route denial, unchanged close and
restart protections, and one shared ten-second send budget. No external
traversal services or qualification campaign. Run affected local suites and
the quick PR workflow. Retain the earlier effort and review history.

### Integrated result

Implementation `64bd4628561c9ecbc35a2ba9514ec2e5682b963d` includes the live
permission fix from #13 at `194a8db9`. The final test file
`packages/node/src/__tests__/direct-channel.integration.test.ts` had Git blob
`f8e85877665e78739733ff5af5540974e596c26c`. On macOS arm64 with Node 24.19.0
and werift-ice 0.2.3, the build and CLI help succeeded. Vitest passed **76/76**
across twelve files in 99.83 seconds. Use the same offline install as above.

```sh
npm run build
node --import tsx packages/node/src/cli.ts channel --help
./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/core/src/__tests__/channel-v2.test.ts \
  packages/core/src/__tests__/relationship-v2.test.ts \
  packages/node/src/__tests__/pairwise-transport-v2.test.ts \
  packages/node/src/__tests__/integration.test.ts \
  packages/node/src/__tests__/relay-transport.test.ts \
  packages/node/src/__tests__/private-client-deadline.test.ts \
  packages/node/src/__tests__/private-relay-client.integration.test.ts \
  packages/node/src/__tests__/store.test.ts \
  packages/node/src/__tests__/native-store-compatibility.test.ts \
  packages/node/src/__tests__/direct-channel.integration.test.ts \
  packages/node/src/__tests__/pairwise-recovery.integration.test.ts \
  packages/node/src/__tests__/relationship-mailbox-fallback.integration.test.ts
```

All six socket scenarios lost the response to an already deposited acceptance.
The responder could open ICE only after recovering that acceptance. The pair
then exercised direct UDP, TURN, lost TURN receipts, simultaneous unavailability
of receipts and mailbox, failed ICE signaling and permission withdrawal. A
silenced receipt led to a single relay copy, zero duplicate deliveries and
ordered delivery of the next message and close. When the mailbox also failed,
receive-only sync retained the exact pending operation for an authorized retry.
The simultaneous-close control dropped the first close. Both peers recorded
both closes. The separate recovery tests also reopened encrypted stores and
restarted the local relay.

The integrated review identified an unchecked permission on an ICE retry.
The additional merge of #13 rechecks permission at setup, worker events,
send and retransmission. The new TURN test revokes permission after the first
delivery and withholds its ACK. Exactly one ACK was dropped. No mailbox copy
appeared and the sender retained its pending operation with uncertain outcome.
Independent follow-up accepted this correction. No account quota was available
for the integration or review. Local traversal does not qualify public networks.

### Combined CLI and mobile lockfile

The next authorized integration brought in the CLI and publication changes
through `333c7286` (#13 including `046b1bc6` from #10) and the mobile changes
through `dcaaf2f0` (#16). The combined tree at `c1e2ee1a` has the same
`package-lock.json` blob as development at `bb947799`,
`19ac5f53eced9a8da3b643dc790ae27b6b4c3b99`. The offline clean install with
scripts enabled installed 291 packages including werift-ice 0.2.3 and
@capacitor/push-notifications 9.0.2. The root TypeScript build and mobile
type check passed. The mobile provider tests use local substitutes.

The first run passed 168 of 169 checks. The CLI test had already verified
direct delivery of the disclosure but assumed its close would use UDP too.
The trace recorded a mailbox deposit 1.04 seconds after disclosure creation.
A slow acknowledgement can place the next operation in the mailbox. The
corrected test requires the live disclosure before mailbox sync, checks the
exact number of new operations on sync and requires a single received close
at sequence 1 with no remaining relay envelopes. The TURN control with lost
acknowledgements requires the close to arrive by mailbox. Neither the delivery
policy nor any timeout changed. Both cases check the diagnostics for leaks.

```sh
npm ci --offline --no-audit --no-fund
npm run build
./node_modules/.bin/tsc --noEmit -p packages/mobile/tsconfig.json
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" ./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/core/src/__tests__/channel-v2.test.ts \
  packages/core/src/__tests__/relationship-v2.test.ts \
  packages/node/src/__tests__/pairwise-transport-v2.test.ts \
  packages/node/src/__tests__/integration.test.ts \
  packages/node/src/__tests__/relay-transport.test.ts \
  packages/node/src/__tests__/private-client-deadline.test.ts \
  packages/node/src/__tests__/private-relay-client.integration.test.ts \
  packages/node/src/__tests__/store.test.ts \
  packages/node/src/__tests__/native-store-compatibility.test.ts \
  packages/node/src/__tests__/direct-channel.integration.test.ts \
  packages/node/src/__tests__/pairwise-recovery.integration.test.ts \
  packages/node/src/__tests__/relationship-mailbox-fallback.integration.test.ts \
  packages/node/src/__tests__/cli-logging.test.ts \
  packages/node/src/__tests__/command-model-lifetime.test.ts \
  packages/node/src/__tests__/matches-cli.test.ts \
  packages/node/src/__tests__/publish-relays.integration.test.ts \
  packages/node/src/__tests__/store-publications.test.ts \
  packages/node/src/__tests__/publication-entry-fanout.integration.test.ts \
  packages/mobile/src/__tests__/
```

The corrected run passed **169/169 tests across 29 files** in 158.24 seconds
with test blob `4c7bbbf7c398f070cf0e913fb522f7e3141c9b0e` on the combined
tree. No external traversal, push provider or device service was used.

## #68 · Withdrawal of a pending disclosure

Frozen at development `89004dc2` before implementation. The K1/K6 consent
boundary is a synchronous, durable local stop for one pending v2 disclosure.
Reproduce offline close followed by reconnection. Require no network during
cancellation, no later resend on either route, durable distinction between
pre-dispatch denial and possible prior delivery, and authenticated terminal
progress with or without prior receipt. Keep ordinary retry policy, unrelated
channels, committed peer history, existing ten-second budget and strict
sequence checks outside the explicitly cancelled slot. Exercise synthetic
classic and hybrid stores, direct fallback, loopback mail, races and reopen.
#69 owns general inbound closure. #70 owns owner-defined deadlines. No remote
recall, stopped campaign, resource change or KPI qualification. Prior effort
was unavailable. Shared weekly usage was 25% before implementation.

### Reproduction, review and evidence

On the original base both suites denied dispatch and offline close with zero
envelopes. A receive-only sync after reopen left the disclosure pending.
Ordinary retry then delivered two envelopes and both history entries. The
new API was absent. The regression keeps this authorized retry as a control.
[Withdrawal and the one-slot contract](../developers/protocol-v2.md#withdrawing-a-pending-disclosure)
describe the owner action, prior delivery limits and the dependency for #70.

The executor was GPT-6.3 Astra high. Independent GPT-6 Astra high review
returned REVISE because another process could open a stale database snapshot
and later restore a cancelled disclosure. One correction round added the
existing single-writer profile lock, abort on store close and an abrupt
process exit test. The reviewer accepted that delta. This assumes cooperating
processes on a single local host. The test covers process exit after a
successful write, without simulating a disk fault or power loss.

Local environment was macOS arm64, Node 24.19.0, npm 11.17.0, Vitest 4.1.11.
The storage and relay run passed 108/108 across eleven files before stacking
on #69. Both store implementations and both relay clients are covered.
The combined candidate `beca66f3` includes the shared receiver from
`12d402f6`. The TypeScript build and CLI help passed. Six cancellation
checks also passed on the experimental native store.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run build
node --import tsx packages/node/src/cli.ts channel --help
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" ./node_modules/.bin/vitest run --maxWorkers=1 packages/core/src/__tests__/local-state-owner.test.ts packages/node/src/__tests__/{store,store-publications,native-store-compatibility,cli-logging,relay-transport,private-client-deadline,private-relay-client.integration,relationship-mailbox-fallback.integration,mailbox-ack-maintenance.integration}.test.ts packages/app/src/server/__tests__/mailbox-ack-consent.integration.test.ts
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" ./node_modules/.bin/vitest run --maxWorkers=1 packages/core/src/__tests__/{channel-v2,relationship-v2}.test.ts packages/node/src/__tests__/{pairwise-recovery.integration,pairwise-transport-v2,direct-channel.integration,hybrid-responses.integration,integration}.test.ts
RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE=1 ./node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/pairwise-transport-v2.test.ts -t 'stale snapshots|terminal disclosure|expired cancellation'
```

The combined run passed 73/73 across seven files in 138.82 seconds. On
classic and hybrid channels the withdrawn pre-dispatch case left one close
and zero disclosures. The hybrid fixture pinned dual-signed relay replies.
In the lost relay receipt case the receiver got both envelopes in one page
and committed only the close. A real TURN receiver had already committed the
message when the sender cancelled. That history survived and the relay
received only the close. Other checks covered a connecting socket, direct
fallback, stale ACKs, unrelated channels, long offline intervals, replay
and both outcomes of a possible direct handoff.

After #75 and the updated #76 combined the first-contact fixtures, the
implementation at `976315e7` retained the same manager blob
`17d08210accac03509fc3ab04e76b6f26b13c18a`. The updated build passed.
All 47 tests in the three affected suites passed in 11.17 seconds. The
checks exercise overlapping cases from the earlier runs and are counted
separately. Shared weekly usage reached 29% during these checks, up four
percentage points across the account. Per-task cost is unavailable.

```sh
./node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/{pairwise-recovery.integration,pairwise-transport-v2}.test.ts packages/core/src/__tests__/channel-v2.test.ts
```

## #72 application retention check

The scope and failure criteria are recorded in [the application contract](../developers/application-messages.md).
On 89004dc2, Node 24.19.0 and two disposable profiles, a loopback control
found one synthetic disclosure in the receiver's history after close and
reopen. Preserve this disclosure behavior. Exercise K1/K6 locally with
encrypted, explicitly enabled application messages in both directions and
verify that handoff removal leaves only transport state. No background
workload or change to the transport budget. Account quota unavailable at
entry. The desktop reports GPT-6.3 Astra high for this session.

The reviewed candidate `b847b1ea` includes the cancellation and deadline
contracts from `4b2a1421` and `d101e390`. Its complete tree equals
`0b5ae5dd` after aligning the branch with the published dependency.
The first independent review requested two changes. SQLite could retain
deleted ciphertext in free pages and a failed snapshot could leave a receipt
in memory eligible for replay ACK. One correction round enabled secure
deletion after every export, flushed and replaced snapshots under the store
lock, and invalidated the handle on failure. Independent follow-up accepted
those corrections in the combined preview. A full inbox test first hit the
relay rate limit. It now fills eight slots by direct delivery and exercises
fallback on the ninth message without changing limits.

On macOS arm64, Node 24.19.0 and Vitest 4.1.11, the build passed. The
composed regression passed **125/125** in 12 files and the native backend
passed **13/13** in two files. Synthetic controls include a pinned hybrid
relay, an opaque challenge and proof, lost receipts, withdrawal, expiry,
replay after deletion, disk failure and death around snapshot publication.
Account quota and usage delta unavailable. No Windows power-loss or
production qualification is claimed.

```sh
npm run build
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" node_modules/.bin/vitest run --maxWorkers=1 packages/core/src/__tests__/{channel-v2,content-delivery-v1}.test.ts packages/node/src/__tests__/{application-messages.integration,store-snapshot.integration,store,store-publications,native-store-compatibility,pairwise-recovery.integration,pairwise-transport-v2,direct-channel.integration,hybrid-responses.integration,matches-cli}.test.ts
RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE=1 node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/application-messages.integration.test.ts packages/node/src/__tests__/store-snapshot.integration.test.ts
```

### Combined invitation and application checks

The initial PR run on `f197fe3a` passed 509 tests and failed the mobile
volunteer test on an occupied loopback port. The #71 stack at `0151b93f`
already includes the OS-assigned port fix. On `788fcc4f`, the shared pair
fixture preserves all the invitation, withdrawal, expiry and first-contact
test bodies. Schema 8 adds application rows after the schema 7 invitation
tables. Both SQLite implementations preserve an existing review policy.
A reviewed and accepted invitation still requires separate application opt-in.

The build passed, followed by 114/114 affected tests, 3/3 mobile volunteer
checks, and 14/14 application and interruption checks on native SQLite.

```sh
npm run build
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/{pairwise-recovery.integration,application-messages.integration,store-snapshot.integration,native-store-compatibility,store,store-publications,matches-cli,pairwise-transport-v2}.test.ts
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" node_modules/.bin/vitest run --maxWorkers=1 packages/mobile/src/__tests__/volunteer.test.ts
RESONANCE_EXPERIMENTAL_NATIVE_LOCAL_STORE=1 node_modules/.bin/vitest run --maxWorkers=1 packages/node/src/__tests__/application-messages.integration.test.ts packages/node/src/__tests__/store-snapshot.integration.test.ts
```

# Pairwise channel transport selection, 14 December 2026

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

## Result and boundary with #13

The local candidate passed. The transport boundary changed during coordination
with #13. Its ICE link encrypts a signed `ChannelOperationV2` and authenticates
an acknowledgement bound to the message ID. The first design wrapped the
operation in a mailbox envelope on both paths and added another signed receipt.
The final selector uses the ICE link's existing receipt contract. The relay
alone needs the outer mailbox encryption. The timeout test decrypts that
envelope and compares the entire signed operation with the peer attempt.

The optional third argument of `createPairwiseChannelManagerV2` looks up the
authorized link by channel ID. When integrating the branches, supply the
connected link from #13's channel map, remove stopped links, call
`receiveDirect` before sending an ACK and keep a single `flushPending` through
the selector. A private route or a revoked local permission blocks the lookup.
Neither default desktop nor CLI opens a peer link in this branch.

The tests used in-process peer adapters and a real loopback relay. A fast
receipt avoided relay storage. A lost receipt resulted in one mailbox deposit
and no second delivery. A silent link was stopped after 2 seconds, leaving
8 seconds for fallback under a controlled clock. An acknowledged 1.1-second
send selected the relay for subsequent traffic during a 30-second cooldown.
These selection defaults reserve time for fallback and avoid idle probes.
They have not been calibrated on live networks. Metrics are local per channel.
The joint ICE, STUN and TURN exercise depends on #13.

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

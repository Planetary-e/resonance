# Pairwise disclosure deadlines, 14 December 2026

## Scope frozen before implementation

[#70](https://github.com/Planetary-e/resonance/issues/70) at `89004dc2` concerns
the owner's permission to deliver a single v2 disclosure (local K1/K6 constraint).
An explicit absolute deadline must survive signing, failed direct attempts,
relay delivery, delayed fetch and restart. Keep the existing default, relay
lifetime cap, private operation budget, signature suites and replay protection.
An expired or purged disclosure must not be released or permanently block
a subsequent valid close. Reuse the terminal sequence handling from #68.

Check with synthetic clock shifts, a blocked send, encrypted local stores and
a loopback relay in classical and hybrid modes. Stop on renewed permission,
post-expiry content delivery, duplicate release or an unauthenticated gap.
No retroactive deletion of received copies, new clock service, production
routing change, stopped campaign or K1–K8 qualification. One executor,
GPT-6.3 Astra high, shared weekly usage 25% at entry.

## Reproduction and review

On the original base, asking the manager for five seconds and refusing both
routes saved a lifetime of 604,800,000 ms rather than 5,000 ms. With only
the cutoff enforced, ordinary sync failed on an expired outbox item. A relay
purge left the receiver active at sequence −1 with a valid close at 1.
Both failures reproduced with classical and hybrid relationships.

The [API and wire notes](../developers/protocol-v2.md#per-disclosure-delivery-deadline)
describe the cutoff, local clock assumptions, compatibility and copies already
delivered. The sender remembers only the last cutoff and whether to announce
it on the next operation. The extension reuses the authenticated one-slot
exception from #68. The receiver still checks #69's terminal state.

Independent protocol review (GPT-6.3 Astra high) returned REVISE. Four
negative controls reproduced three findings. An expired operation could
return by direct delivery after a clock rollback, a confirmed default
deposit lost its cutoff and a live intervening disclosure could lose the
authorization to progress. One correction round added durable expiry receipts,
retained the effective deadline and bound the conditional skip to the next
operation. All four passed and the reviewer accepted the delta. This review
does not authorize skipping multiple missing operations. The shared weekly
counter moved from 25% to 26% before review and to 29% during combined
validation. Concurrent sessions share that counter.

## Local validation

macOS arm64, Node 24.19.0, Vitest 4.1.11, offline npm dependencies, disposable
profiles and loopback transports. Source identities below use SHA-256 of
`git diff --binary packages` against the stated base. Logs contain synthetic
test traffic only.

On the initial #68 candidate `9de3a7df`, package diff
`2d7f50cb027d951fcdf815a13030e41647b3511d1671a37433ba332a4d73f71b`,
the build and 89/89 tests in five files passed.

```sh
npm run build
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" node_modules/.bin/vitest run --maxWorkers=1 packages/core/src/__tests__/channel-v2.test.ts pairwise-transport-v2.test pairwise-recovery.integration direct-channel.integration private-relay-client.integration
```

After #68 incorporated #69 and #73, base `b7a0449f`, package diff
`8ab15cf94b33516f743a36f55aebb37f87d16507d89bbcdb152efced16803cf2`,
the build and all 73 affected tests in three files passed. These include the
shared inbound commit checks, restart, pinned hybrid replies, signed withdrawal,
clock rollback, delayed dial and real loopback ICE paths. The two runs overlap.

```sh
npm run build
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" node_modules/.bin/vitest run --maxWorkers=1 pairwise-transport-v2.test pairwise-recovery.integration direct-channel.integration
```

# Encrypted connectivity in Linux network namespaces · 14 December 2026

K1, K6 and K8 · [issue #63](https://github.com/Planetary-e/resonance/issues/63).
This is an IPv4 transport experiment with synthetic identities, one Linux kernel
and a shared clock. The [physical field matrix](v06-connectivity-2026-12-14.md)
remains open. A tethered client here is a Node endpoint behind two routers.
Nothing here measures a native app, radio, real carrier, independent TURN
operator, user population, energy, long-term availability or service SLO.

## Repeat the campaign

Use an isolated local Docker Linux engine with IPv4 forwarding, bridge gateway
mode isolated, NET_ADMIN in client/router namespaces, netfilter conntrack,
SNAT and statistic support. Run one campaign at a time. Check for overlapping
Docker subnets first (see [driver](../../eval-corpus/connectivity/run.py)).
No host network mode, published ports, Docker socket mounts, host filesystem
mounts or privileged containers. Use a trusted engine. Its administrators can
inspect temporary credentials. The build downloads dependencies. The virtual
WAN uses an isolated bridge with a non-private prefix to exercise the normal
ICE address filters. Private LAN bridges have Docker masquerading disabled.
Before starting services the driver removes the Internet default routes.
Each scenario creates fresh containers, certificates and tmpfs profiles.
Keep only the aggregate JSONL. Check for leftover rs63- resources after a
forced termination.

From the repository root with Git, Python 3 and Docker Desktop (tested on
Linux arm64, Docker 29.7.2, Debian 12, Node 24.24.0, coturn 4.6.1-1) run

```sh
python3 eval-corpus/connectivity/run.py loss mobile-cgnat double-nat handover udp-blocked remap home turn interruption relay-restart turn-outage > /tmp/lab.jsonl
```

Omit the case list to run all cases in default order. Use --build-only then
--no-build for debugging the same checkout. Rebuild after source changes.
Any failed pair, unexpected path or cleanup error fails the campaign.
Retain failures even if a subsequent attempt passes.

## Contract

The [two peers](../../eval-corpus/connectivity/peer.ts) publish matching
records via TLS, review a pending invitation, require hybrid acceptance,
then hand their encrypted stores to the same [observer](../../packages/node/scripts/connectivity.ts)
used in the field. The relay uses its default limits. Each pair attempts
two ICE negotiations per endpoint. Check six ordered disclosures and one
close against both histories, pending state, sequence numbers and durable
receiver commits. A deposit alone cannot prove receipt. Compare the peer
ACK or relay deposit with the actual route at the receiver for each operation.
The outer lab field identifies the topology. Nested scenario names select
observer checks only. In particular independent-turn uses our own coturn.

- Home, double NAT and mobile CGNAT require UDP throughout. The shared
  carrier router translates two subscribers. Check the same STUN egress on
  both. This tests one port-preserving NAT behavior.
- UDP blocked drops UDP on B. Remap assigns a different range of source
  ports toward the peer than toward STUN and checks translated flow counts.
  Require the encrypted mailbox for every operation in both controls.
- TURN permits outbound UDP only to coturn on both routers. Both peers
  must actually use TURN. For TURN outage freeze coturn during sequence 1.
- Handover switches B to the carrier router and blocks the old gateway.
  Check the changed STUN mapping. Interruption temporarily drops UDP on B.
  Each outage requires two mailbox commits at sequence 1 and return to the
  original transport on explicit reconnect. No seamless roaming claim.
- Loss drops one large UDP datagram on A. Check the drop counter and
  delayed direct ACK after retransmission. Relay restart freezes the WSS
  process during sequence 1, kills it and restarts with the same journal
  before renegotiation. Both cases require all seven operations over UDP.

## Development observations

An internal LAN bridge filtered routed packets before the first router.
Three overlapping setup attempts failed at bridge creation. The first
completed home probe delivered seven mailbox operations but exhausted both
30 s ICE windows. Linux conntrack reserved the peer-facing port for a packet
addressed to the router itself. The outgoing NAT mapping then differed from
the one seen via STUN. Dropping unsolicited router-local UDP before confirmation
reproduced a port-preserving home gateway. The separate remap control preserves
coverage of the difficult case.

In the seven-case rehearsal home, TURN, interruption, handover and TURN
outage completed. Loss failed its injection check (wrong nth-packet offset,
corrected to zero). The relay freeze exposed a race in the observer. It slept
the entire polling interval before replying, allowing the other peer to
start a mailbox fetch against the frozen relay. The trace showed both direct
commits, yet the observer failed in receive. The receiver now wakes on
direct commit and keeps the existing polling interval for missing messages.
The next [pre-fix matrix](v06-connectivity-lab-before-2026-12-14.jsonl)
passed ten of eleven. With B blocking UDP, A consumed 26 of its 30 reads
by the end of ICE signaling. A diagnostic replay confirmed rejection of
read 31 while receiving the second reply. The receiver had already seen
the first message. This was a real default-limit failure.

The Node client now probes at cumulative waits of 0, 1, 3, 7, 12 and 19
seconds plus request time, down from twenty reads per silent negotiation.
Two silent negotiations leave 18 of 30 reads available for other work.
The cost is potentially longer discovery of a late candidate. The ICE
deadline remains 30 s. No consent, admission, cryptography, relay limit or
wire format changed. Other concurrent traffic can still exhaust shared limits.

## Candidate results

[Candidate matrix](v06-connectivity-lab-2026-12-14.jsonl) · 11/11 paired attempts.
Each row represents one attempt and one success. All 77 operations committed
once and in order, including 11 closes. Both peers reopened in every case.
Connection columns give first negotiation / reconnect per endpoint. Delivery
measures creation through durable inbound commit, including mailbox polling
but excluding negotiation. Each range covers seven operations. Units are ms.

| Lab | A | B | Delivery | Peer ACKs / deposits |
| --- | ---: | ---: | ---: | ---: |
| udp-blocked | 19305 / 19252 | 5101 / 5101 | 1522–1555 | 0 / 7 |
| relay-restart | 5613 / 3180 | 1182 / 3182 | 16–44 | 7 / 0 |
| home | 1179 / 1168 | 5633 / 7063 | 19–51 | 7 / 0 |
| loss | 1227 / 3182 | 1264 / 3164 | 18–1034 | 7 / 0 |
| mobile-cgnat | 1258 / 3175 | 6073 / 3154 | 17–43 | 7 / 0 |
| double-nat | 5290 / 3360 | 1182 / 3364 | 21–84 | 7 / 0 |
| handover | 3246 / 3202 | 3230 / 3196 | 17–3091 | 5 / 2 |
| remap | 30039 / 30042 | 30045 / 30039 | 1526–1549 | 0 / 7 |
| turn | 3204 / 3165 | 3235 / 3189 | 16–40 | 7 / 0 |
| interruption | 3198 / 3187 | 3179 / 3167 | 16–3048 | 5 / 2 |
| turn-outage | 3255 / 1200 | 3233 / 6688 | 16–3610 | 5 / 2 |

The [separate repeat](v06-connectivity-lab-repeat-2026-12-14.jsonl)
passed 3/3 with fresh profiles for UDP blocked, relay restart and TURN outage.
These 21 operations are excluded from the matrix totals. Latencies are
individual observations. Silent mapping failures can still consume the full
30 s negotiation deadline before mailbox fallback.

Base 067a6325, candidate source 7092df79. The full candidate run used
a second set of disjoint virtual subnets and image tag to avoid the baseline
run. The repeat used the default subnets and included the review correction
to rediscover Docker resources by run label after partial failures. No
protocol code changed between these runs. For regressions run

```sh
npm run build
python3 -B -m unittest discover -s eval-corpus/connectivity
python3 eval-corpus/smoke.py --json /tmp/smoke.json
./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/core/src/__tests__/channel-v2.test.ts \
  packages/node/src/__tests__/{ice-signaling,direct-channel.integration,pairwise-transport-v2,pairwise-recovery.integration,integration}.test.ts \
  packages/mobile/src/__tests__/exchange.test.ts
```

The focused checks cover private-route rejection, revocation, crossed
consent, lost receipts and recovery. The Python tests replay receipts without
network access. PR CI checks receipt integrity and the ICE budget. The live
Linux campaign runs separately. One implementer and one independent recovery
reviewer. Cumulative effort and account quota unavailable.

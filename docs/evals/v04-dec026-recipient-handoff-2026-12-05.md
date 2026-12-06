# DEC-026 recipient poll handoff

The December 5 desktop trace placed a second request entirely inside a 2.058 s gap between owner polls. This experiment on 8953438 asks whether rearming the existing authorized receive operation can repair that handoff under the original 10 s private-operation deadline. The parent decision still requires a complete bandwidth, capacity, deadline and memory forecast. [Desktop failure evidence](v04-dec026-private-destination-attribution-2026-12-05.md)

## Frozen comparison

Use one channel, one sender, one recipient and separate private entry and destination relays. Establish delivery of M1 with the recipient's durable receipt and signed ACK. Make M2's first send arrive after the relay consumes the first poll and before it registers the second. Hold registration for 250 ms. Record the first send's disposition and any replay separately. Recipient and sender process availability alone do not prove registration.

Compare ordinary scheduling with a single successor receive on the same authorized channel after durable receipt. Distinguish dispatch before the M1 ACK from dispatch after that ACK. The recipient candidate may neither loop on empty polls or duplicate receipts nor bypass cooldown, consent checks or epoch fencing. Test the absence of a successor through the original deadline, and consent withdrawal or lock. Require exact payload replay, admission freshness and recipient durable acknowledgement before any reported sender success.

If the receiver-only variants still fail the registration barrier, compare a sender-held, single exact replay only after an authenticated matching destination refusal, under one original deadline. Record payload identity, gate demand, setup and DATA where independently observable. A favorable fixed-delay example cannot establish general rendezvous reliability. Keep experimental variants outside default behavior until normal caller behavior and aggregate cost are demonstrated.

## What the relay can observe

In the retained desktop trace, nine owner poll calls spanned 87.363 s from the first start to the last finish. The eight intervals with no active owner-side poll call totaled 20.210 s. They ranged from 0.020 s to 10.905 s. The second send fell in a 2.058 s interval. These are client call boundaries; registration at the destination can occupy a shorter interval. The 250 ms control isolates ordering and is not an estimate of every observed gap. [Sanitized runtime intervals](../handover/2026-12-05/destination-attribution.json)

After P1 delivers M1, the destination retains M1 until its authenticated recipient ACK. A new matching poll arriving before that ACK returns M1 again. After the ACK, a new send with no pending receiver fails immediately. For sequential M1/M2 from the same sender, these are the three possible destination orders, assuming consent and admission pass, the messages remain valid and P2 is the only successor.

| Destination order | Effect |
| --- | --- |
| P2, ACK for M1, M2 | P2 receives the retained M1. M2 finds no pending poll. |
| ACK for M1, M2, P2 | M2 arrives in the handoff gap. P2 can register afterward. |
| ACK for M1, P2, M2 | P2 can accept M2. Sender success still requires the separate durable ACK for M2. |

Dispatch order at either endpoint cannot select the destination order across separate connections. A fixed number of sender retries can sample additional instants; replay timing alone gives no promise about receiver registration at any of them. [Relay poll, send and acknowledge handlers](../../packages/relay/src/server.ts)

## Registered receiver and configured admission

In the matched delayed baseline, M1 reached the encrypted store and the sender received its signed success. The initial M2 failed. When M2 began after observed destination registration, both records survived reopening. With an absent receiver, neither request arrived. With a stopped receiver or withdrawn consent after M1, only M1 survived. All of these are request-message controls. They do not measure grant delivery or the full desktop loop. [Controls and reproduction](../handover/2026-12-05/dec026-rendezvous-control/README.md)

An additional run used separate managed wallets and the configured destination spend verifier. M2 was refused 69 ms after its first call. Its successor poll registered 282 ms after that refusal. An explicit replay of the same prepared bytes then delivered M2. Storage recorded the second request before ACK dispatch, the sender received success, and reopening recovered both requests. The verifier counted two accepted deposits and one exact replay. The test received a registration signal unavailable to the ordinary sender and made a new API call with a new operation deadline. [Configured event and spend record](../handover/2026-12-05/dec026-rendezvous-control/configured-baseline.json)

## Receiver timing and bounded sender replay

The variants retain the 10 s poll lifetime and the original 10 s sender deadline. The replay variant waits the existing 1 s backoff after an authenticated, matching destination refusal and permits one exact replay. The harness forces destination order so machine load cannot manufacture a favorable result.

| Variant and destination ordering | M2 result and elapsed time | Requests after reopen |
| --- | --- | ---: |
| Receiver starts P2 before sending the M1 ACK. Destination registers P2 after first refusal. | Offline, 82.8 ms | 1 |
| Receiver starts P2 after completing the M1 ACK. Destination registers P2 after first refusal. | Offline, 56.2 ms | 1 |
| P2 reaches destination first and receives retained M1 again. | Offline, 54.2 ms. Receiver deduplicates M1. | 1 |
| One exact replay. P2 registers after first refusal and before replay. | Delivered, 1,236.1 ms. Recipient completed the M2 ACK. | 2 |
| One exact replay. P2 is held for at least 1.5 s and until both attempts are refused. | Offline, 1,103.2 ms. No third attempt. | 1 |

The [initial run](../handover/2026-12-05/dec026-rendezvous-control/variants-initial.json) and [additional run](../handover/2026-12-05/dec026-rendezvous-control/variants-additional.json) retain the complete event order, bytes and limiter counts. The [pinned experiment source, audit and reproduction commands](https://github.com/Planetary-e/resonance/tree/e4c1dc5/docs/handover/2026-12-05/dec026-rendezvous-control) include the failed fixture setup attempts.

The first and fourth rows use signed local admission policy, independent managed wallets and the configured destination spend verifier. The other rows use the live-test binding verifier. The favorable replay counted one accepted deposit for M2 and one exact replay. Its initial run also delivered in 1,250.9 ms. Negative controls on the sender branch covered signed expiry, missing or withdrawn authorization, a lost response and exhaustion of the original deadline. The harness injects a guard that can read both participants’ consent and recipient stop state in one process. A deployed sender cannot read the remote runtime directly. The ordinary runtime queues consent changes behind a send on the same channel, so this fixture does not establish that the normal caller can cancel an in-flight replay on withdrawal.

Across the whole configured receiver-only arm, the two relay-inbound endpoints counted 432,334 DATA B, 445,582 socket API B and 40 connections. With one favorable replay these rose to 561,650 DATA B, 577,325 socket API B and 47 connections. Discovery charges rose from 40 to 47 with no refusals. The delta includes the successful delivery and ACK of M2 as well as replay. No per-retry or per-good physical-byte cost can be inferred from that subtraction.

An independent check matched each receipt’s runtime source hash and verified durable receive → ACK dispatch → sender success for every recovered message in the four evidence files. The PR's normal implementation at 94dd909 passed the root build and 74 tests across four suites. The isolated [receiver branch](https://github.com/Planetary-e/resonance/commit/7fd6654) passed its build and 58 runtime tests. The isolated [sender branch](https://github.com/Planetary-e/resonance/commit/d2bac12) passed its build and 11 comparator tests. The experimental modes live on those branches. The PR contains the baseline harness and receipts.

## Designs that can establish receiver readiness

A destination could install an authenticated successor receive before releasing the M1 sender ACK. A sequential M2 would then find a receive **if** registration succeeded and that receive remained live, authorized and unconsumed. The following cases constrain the design.

| Case | Required behavior |
| --- | --- |
| Successor admission fails, capacity is full, or consent is withdrawn | Honor M1's valid durable receipt independently. The sender has no promise of readiness for M2. |
| Another authorized send consumes the successor first | Only that send can use it. A guarantee for a particular M2 would require a reservation bound to that operation. |
| A reply is lost, a socket closes, or the relay restarts | Support duplicate acknowledgement of M1 without recreating a consumed, withdrawn or expired poll. |
| Either peer supports only the existing ACK | Preserve its existing acknowledgement and surface only the readiness it established. |

The current private RPC has one reply. A combined operation would need an owner for the successor poll and its eventual reply, plus explicit cancellation and expiry. Appending a flag to M1's ACK would leave those semantics unspecified. A sender-held alternative could rendezvous with an authorized receiver before transmitting M2. Its signal, concurrent-send behavior and extra traffic would enter the privacy, fixed-window and byte forecasts. Neither design has those forecasts. [Current destination handlers](../../packages/relay/src/server.ts)

## DEC-026 decision

**NO-GO for a private-session prototype.** The handoff investigation establishes why a reachable recipient can be reported offline. The decision also requires reconciled physical and semantic traffic, a feasible fixed-window and deadline projection, and a session-memory envelope. The historical capture still has 380 B without independent socket disposition on 15 edges. The fixtures here measure relay-inbound DATA and socket API plaintext. Those totals cannot fill the missing physical evidence. [Preflight decision and packet audit](v04-dec026-private-session-preflight-no-go-2026-12-04.md)

Even assigning zero cost to discovery and all unallocated relay bytes in the earlier six-good workload leaves 18,107,004 B (2.878 MiB/good) if its observed private messages, bodies and local traffic stay fixed. A viable design must quantify how it reduces private message count or size, including maintenance and failed work, and then meet the 1 MiB/good limit on the combined traffic. The historical ledger has explicit coverage defects, so that calculation cannot rule out a redesign with different message counts. [Bandwidth assumptions and arithmetic](v04-dec026-both-hop-attribution-2026-12-05.md)

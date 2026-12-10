# Two-ticket, two-phase live wire candidate

Separate from the unchanged [2/4-cell baseline](../README.md). This fixture uses the shared `1338ce1` ticket helper and actual original private RPCs; no product changes. The [sanitized source-pinned result](result.json) passed **61 named checks**, original protocol/store assertions and standalone strict TypeScript on Node 24.19.0, Darwin. One short measured arm, no native/packet work.

## Result: honest partial completion at the unchanged source gate

All eight legitimate deposits commit at one real destination, all eight owners perform actual routed fresh mailbox fetches and original signed ACKs, and all eight original relay ACKs persist. The latter commits enqueue eight sender receipt wakes on the **same FIFO and fixed feed**. Four sender receipt reads then fetch exact original signed ACKs through the unchanged private client/relay path and commit them into real original sender outboxes; close/reopen verifies the same ACK bytes and acknowledged state. Four subsequent sender reads are refused at actual entry contact discovery and remain unacknowledged, with pending ticket-reconciliation journal obligations. No retry, reroll, invented success, limiter override or additional source is introduced.

| Observation | Actual result |
| --- | ---: |
| Fixed cells per destination per 1-second tick | 2 × 64 bytes |
| Single-use tickets per cell | 2 × 32 bytes |
| Signed batch bytes, including public 16-byte header + 64-byte signature | 208 |
| Held C→E clients | 17 (8 owners + 8 senders + 1 unrelated) |
| Held E→D feed connections | 1 |
| Fixed ticks | 6 |
| Feed DATA over all 18 edges | 22,464 bytes |
| Full naturally closed feed TLS TCP payload, both directions | 115,789 bytes |
| Actual owner durable receives / original relay ACKs | 8 / 8 |
| Actual durable sender ACK commits / remaining pending | 4 / 4 |
| Actual accepted entry discovery units | 60 |
| Actual refused entry discovery units | 4 (one first contact per refused sender read) |
| Actual accepted destination discovery / search units | 40 / 4 |
| Real paid deposit / fetch admissions accepted | 8 / 12 |
| Sender wallet still available after the four refusals | 4 tokens |

The complete intended work is **24 cold private RPCs**: eight mailbox fetches, eight original ACKs, eight sender ACK fetches. The original source cost is three entry units each, **72 entry units** if all complete. In the actual one-entry single-window arm, 20 RPCs complete (60 entry units), then four new first contacts are refused. Their later two entry stages are never dispatched. Reporting 72 *observed* charges, or reporting eight sender completions, would be incorrect. The actual destination cost is 20 completed private RPCs × two discovery units; its four ACK reads also preserve the original search gate. Direct sender deposits retain genuine configured admission but have no discovery gate in the original direct handler. No 60-second reset occurs during this six-second fixture.

Four refusal outcomes are corroborated by the actual rate observer at that entry, not inferred from a missing ACK or a 200 application response. The four unacknowledged sender outboxes and pending ticket journals remain pending despite genuine ACKs already being durable at the relay. Their funding is still available; the result isolates source capacity, not a four-token shortage. A source change or a separately charged, permitted later attempt would be a different experiment.

## Causality and timing

Six fixed one-second batches include an initial idle batch and final idle batch. Each cell now packs two independent single-use HMAC tickets; unused positions hold random 32-byte padding. Original front commits enqueue eight inbox tickets. FIFO then interleaves newly committed receipt tickets without replacing any queued inbox event. Actual emissions were inbox IDs at ticks 2–3, then sender receipt IDs at ticks 4–5. All 17 clients receive byte-identical complete batches; the unrelated client performs no data RPC. Ticket scope/key provisioning is local and unpriced, never a new remote authorization claim.

Peak concurrent owner jobs, owner fetches and owner ACKs were all **4**. Commit→local durable maximum was **2,105.36 ms**; commit→actual relay ACK maximum **2,309.19 ms**. The four successful sender exact-ACK commits occurred **3,143.69–3,201.83 ms** after the original deposit commit and were independently reopened. The other four entry refusals occurred around fixture time 5,046–5,048 ms, after the corresponding sender ticket arrived. The original sender stores preserve their exact original requests, signing keys, generation, one-front reservation and signed receipt. A positive signed ACK is not asserted to prove three-queue placement or a complete five-front fresh inbox scan.

All successful sender proofs follow actual original relay ACK persistence → later common-feed ticket → original paid signed ACK fetch → exact durable sender commit/reopen. The helper journal persists a scoped pending obligation before consuming a ticket. It clears that obligation only after the corresponding owner work or successful sender proof. This fixture uses one healthy ticket ordinal per grant; helper loss/replay/ordinal/retirement negatives remain in the separate `1338ce1` controls. No integrated loss/reconnect/retry claim is made here.

## Wire and authorization boundary

All 18 held feed streams pass the same strict natural-close check as the baseline: verified fresh TLS, no resumption/compression/redirect, WSS close 1000, both FIN/end observations and both close events, zero error/residue/forced cleanup, and exact independent cross-direction API/data/write equality. The 115,789 bytes include setup, upgrades, six batches and teardown. They exclude IP/TCP headers, retransmissions and independent native reconciliation. The feed's greater total than the baseline also reflects **17 versus 9 clients**; it is not an equal-population saving claim.

All original RPC stream states are retained: 64 C→E connections (60 completed-RPC stages + four refused initial contacts), 48 destination connections (40 private downstream stages + eight direct sender deposits). They observed 1,046,514 and 950,813 bytes respectively. One destination stream fails the original strict natural/error-free closure predicate; its exact counters/errors/missing FIN remain in the result. Consequently the **2,113,116-byte total fixture sum is observed TCP payload, not a complete physical upper bound**, and it does not price the four undispatched full ACK reads. No residual disposition is invented.

The original configured verifier accepts 20 distinct admissions with no replay/refusal: eight deposits, eight owner reads and four sender ACK reads. Wallets were preissued 16 tokens per fixture role. Subscription/grant issuance, key installation, rotation/revocation authority, durable feed service/recovery, admission issuance wire, publication setup, background traffic, full five-front topology, endpoint diversity, production mixing, global/privacy behavior, cover reactions and full workload qualification remain omitted. Signed initial publications are locally seeded. Sender deposits use protected direct WSS; all receiver and sender **data reads plus owner ACKs** use unchanged private two-hop product RPCs. One entry is fixed in advance and cannot reroll. The fixture's original entry/reply mixing remains disabled and traffic batching is 10 ms/zero jitter, exactly as disclosed for the baseline.

No existing remote wake entitlement or privacy GO follows from a recognizable ticket: these are locally provisioned candidate grant keys, scoped by front, generation, direction, fixed route and expiry. Original read admission is still separately required. The recognizable one-use ticket does not itself commit an inbox item or sender ACK.

## Reproduction

The new script is independently runnable with installed dependencies and a quiet host. Shared helper dependency is `1338ce1` (copied into this experiment branch as `7c521f5`); baseline commit is `22bfb5c` and its source/receipt are unchanged.

```sh
node --import tsx scripts/dec026-feed-ticket-wire-control.ts > /tmp/dec026-feed-ticket-wire.json
./node_modules/.bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck --strict scripts/dec026-feed-ticket-wire-control.ts
```

This test **expects** the real four-contact refusal and the real four pending sender outboxes. Returning eight sender successes or suppressing the refused attempts fails its assertions. It is a measured capacity counterexample and partial network-cost receipt, not a qualification success.

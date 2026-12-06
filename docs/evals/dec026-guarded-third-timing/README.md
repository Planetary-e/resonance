# Guarded third exchange: the immediate retry still precedes response readiness

Frozen source `e5ef01d31a489f0dd9137eb3af16596d4e684c13`; private input `/tmp/dec026-native-control.DyeoUB`. Six primary operations succeeded, content succeeded 3/4, and the overall application result remains false. This is a bounded offline timing reduction, not a new experiment or a qualification.

The third grant returned actual HTTP409 / `counterparty_offline`. Its comparator passed the retained-identity/consent guards, made one ordinary owner GET, and received HTTP200. It did not qualify the exchange. No snapshot-eligibility refusal occurred: `considered=1`, `getAttempts=1`, disposition `attempted`.

All following times are seconds relative to the exact third grant's creation, compared only inside this one run:

| Observation | Seconds |
| --- | ---: |
| Original requester POST starts | −2.094442 |
| Owner's first response reaches destination | 0.589253 |
| Destination rejects first response | 0.598819 |
| Owner recovery GET starts | 0.626280 |
| Its response retry reaches destination | 1.165915 |
| Destination rejects that retry | 1.173912 |
| Owner recovery GET returns200 | 1.197585 |
| First new requester response poll reaches destination | 1.607961 |
| Original ten-second deadline is **no later than** | **7.905558** |
| First response poll expires / response emitted | 8.714104 |
| Later requester poll reaches destination | 10.841052 |
| Later owner response reaches destination | 12.563747 |
| Destination emits successful ACK | 13.340676 |
| Owner validates it and records accepted terminal | 13.355109 |

The single immediate response retry arrived **442.046ms before** the requester response poll. No owner response retry overlaps that poll before the original deadline. The two early response exchanges have rejected terminals and 327-byte signed responses; the later exchange has a 320-byte signed response and a validated accepted terminal. The original HTTP409 explicitly classifies the original failure. The comparator GET200 does not separately retain the second rejection's text, so this receipt does not classify it from length alone.

## A local GET is not new-poll readiness

The requester's recovery GET returned at −1.504707s, while its pending M1 retry was not emitted until −0.064661s. During the grant stage a further requester GET ran from +0.005423 to +0.603145s; the new response poll was not emitted until +1.558909s. A following GET started at +0.708327s and has no retained response body before its connection closed.

These are directly observed return-before-new-dispatch sequences. The frozen `runThroughContentPolls` implementation can join an already-resolved `contentPolled` barrier and observe pending send recovery without requiring a new due response poll. That is a source-consistent mechanism, but the exact run-flight branch is not tagged in this capture and remains inferred. Even an earlier local dispatch alone would not prove authenticated destination registration. The concrete gap is an absence of response-readiness ordering: a successful ordinary GET is neither proof of a new poll dispatch nor proof that the remote poll is registered. One immediate sender retry still races that readiness; this run supplies a counterexample to treating it as reliable rendezvous.

The original M1 also encountered a smaller race: its destination rejected the first send before the owner's fresh poll reached the destination; the same request's later send was accepted. This consumed time inside the unchanged active window. No deadline was reset to compensate.

## What the later ACK proves

At the third attempt's timeout, the retained exact third requester record is `held` with `responseReceived=false`; the exact original third grant is `outcome-unknown` with its response pending. The first two grants are already used. The fourth successful exchange has a different request identity. Thus the original third attempt correctly failed after 10,004.582ms.

Later, the observed pending-response path reaches a registered requester poll and obtains a signed ACK that the owner validates as accepted. Within that interval the third response is the unique pending owner response under the frozen outbox/dispatch code. That scopes the later ACK to the third response path; it is not raw re-encoding or independent ciphertext byte-equality proof. There is **no retained post-timeout durable grant-used snapshot**, so the receipt explicitly distinguishes the late validated protocol ACK from a separately observed later store state. Both later delivery (+12.572434s at the destination poll response) and owner ACK validation (+13.355109s) are after the original deadline and cannot improve the predeadline verdict.

## Funding, protection and capacity

This revised fixture supplied 128 owner tokens; that is an explicit scenario input, not a funding change made by the hold component. The third attempt starts with75 available and ends with72. Its funded-hold count increases2→3, and the fourth attempt raises it to4. All retained owner budget snapshots report zero protection refusals, no invalidation and no allocator empty-wallet failures. Consent remains subject to normal dispatch checks. The third failure is therefore not an observed inventory/protection refusal.

There are zero independently recorded backend source-gate refusals from the third POST start through its original deadline ceiling. Some later source refusals occur after the deadline and remain chargeable; they cannot explain the earlier two rejected responses. The prospective concern about protection-refused automatic inbox retry traffic is **not observed here**: the guard records no refusals. No cadence/runtime change is justified by this receipt.

## Reproduction and defensive checks

```sh
python3 scripts/dec026-guarded-third-timing.py \
  /tmp/dec026-native-control.DyeoUB /tmp/dec026-guarded-third.json --self-test
cmp /tmp/dec026-guarded-third.json docs/evals/dec026-guarded-third-timing/numeric-audit.json
```

The reducer requires the exact source, bounded input sizes, full semantic-pass record, clear observer error/overflow flags, complete native bounds and 6,694/6,694 consumed directions. The original strict native failure remains independently false; this consumes the retained repaired physical result and does not rerun its audit. Private source/operation identities and run-scoped HMACs are compared only in memory. Output contains anonymous fixed labels, relative timings, counts and full private-input SHA256; no raw identifiers, errors, payload, keys, socket endpoints or HMAC values are published.

One positive and eight distinguishing negatives pass. Negatives reject a missing/failed recovery GET, changed owner funding, a claimed protection refusal, falsely predeadline-received requester state, a rejected late terminal, duplicate destination response evidence and a manufactured poll arrival. A fresh second reduction is byte-identical to the committed JSON. No runtime, WSS, native evaluator, VM, build or source change was used beyond this small offline reducer.

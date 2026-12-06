# Startup publication vector: observed background race

Frozen source `9d06d157a6cd3f0bce7ae64de9af008e3c9127a4`; private input `/tmp/dec026-native-control.H4RTSz`. This is a startup failure, **not a content/recovery experiment result**. No primary operation completed and no content attempt or recovery GET ran.

The first warmup completed 15/15 planned steps in 3,223.832ms and became ready. The second returned HTTP200 with application status `pending` / runtime state `waiting`, 13/15 steps complete and two unknown, in 3,066.357ms. Both had five exact publication commits. The ten-second active limit was not exhausted; incomplete readback left the second publication unready and the fixture correctly aborted.

All times below are relative to the first recorded discovery debit, not absolute timestamps. Source numbers are anonymous fixed fixture ordinals; 0–4 are destinations and 5–7 entries.

| Saturated entry 7 | Units / seconds |
| --- | ---: |
| Accepted discovery at planner snapshot (+13.209s) | 44 |
| Second foreground vector reservation ceiling | 12 |
| Known plus reserved | 56 of 60 |
| Second publication HTTP starts | +13.230848s |
| Unreserved normal background mailbox requests | 9 |
| Background arrival interval | +13.776548 to +14.213346s |
| Actual second foreground requests, including refused | 9 |
| Total entry requests in this window | 62 |
| Independently recorded accepted / refused discovery debits | 60 / 2 |
| Refusal timestamps | +16.104s / +16.145s |
| Recorded window expiry | +60.001s |

The same entry's entire demand is **26 pre-publication unlock-control requests + 18 first foreground requests + 9 second foreground requests + 9 normal background requests = 62**. Each relay-inbound request uniquely joins a desktop request using private run-scoped frame/exchange HMAC equality; only numeric aggregates leave the reducer. The publication HTTP boundary is observed separately for each desktop. Background attribution uses the existing explicit traffic class, not overlap alone. The 40 pre-publication entry requests across all three entries agree with four real desktops' five unlock probes at two entry debits per probe.

The first and second foreground demand at entry7 stayed below their frozen ceilings of 24 and 12. Thus the foreground vector was conservative. The planner's 44-debit observation plus 12-unit offer was locally admissible; the nine subsequent background requests consumed its remaining headroom before the final two requests. All three entry request counts independently equal their full per-source rate-record counts. The two final observed request phases are indirect discovery and private entry; the actual unchanged limiter records two refusals at those positions/times. This is stronger evidence than treating a peer close reason as a verified rate limit.

Other entries accepted 34 and 32 discovery debits without refusal. Destinations0–4 accepted discovery counts 16/15/17/16/15 and two publish debits each; none refused. There is no evidence here of a destination-capacity failure, owner inventory exhaustion, grant refusal, recovery success/failure or ten-second content deadline.

## Evidence conditions and reproduction

The supervisor reports native reconciliation under `native-brackets-fin-ack-reset-v1`, complete capture/ownership bounds and 850/850 directions consumed. **Original strict native reconciliation remains false** with its original post-close failure; this audit does not replace it. The retained partial semantic relay ledger is valid, all four local byte ledgers are valid, and observer error/overflow flags are clear. Those conditions and unique joins are required by the reducer. This is an anonymous numerical reduction, not a separately reproduced full physical audit or a qualification.

```sh
python3 scripts/dec026-startup-vector-race-receipt.py \
  /tmp/dec026-native-control.H4RTSz /tmp/dec026-startup-audit.json --self-test
cmp /tmp/dec026-startup-audit.json docs/evals/dec026-startup-vector-race/numeric-audit.json
```

The positive reduction and eight distinguishing negatives pass. Negatives reject observer overflow, failed physical reconciliation, incomplete ownership, a changed limiter disposition, falsely complete plan steps, an invalid planner snapshot, duplicate private-frame evidence and a corrupted private frame join. The reducer bounds input sizes, requires the frozen source, computes full private-input SHA256 and exports no raw events, socket/party identifiers, endpoints, keys, private HMAC values, operation bytes, raw errors or absolute times. The recorded hashes bind the four private inputs; no original input is changed. No evaluator, VM, build or runtime change was used for this audit.

## Prospective correction boundary

The observation falsifies treating the foreground vector plus a snapshot as a whole-operation reservation. A prospective planner must include normal background demand that can become runnable after the offer, or wait for that already-due normal work to finish and then reserve against a fresh observation while proving the next due interval stays outside the active operation. It must preserve ordinary background availability, fresh independent route draws, existing backend caps, original active deadline and total startup/elapsed accounting.

For this fresh N1 publication, a cold automatic five-front inbox round has a conservative **15 extra entry debits at each possible entry** (five unchanged fresh draws, up to three entry debits each), plus two destination discovery debits per front. Adding that one-round upper bound here would test 44+12+15=71>60 and withhold the offer; the actual background used nine at the saturated entry. This is a source bound for that one normal fresh round, not a bound for arbitrary resident keys, retry chains, policy work or ongoing maintenance. Those must be enumerated or remain unknown. Neither suppressing the scan nor rerolling the fixed foreground draws is a justified correction. A different schedule's success remains unproven.

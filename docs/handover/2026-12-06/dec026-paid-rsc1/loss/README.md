# Compact interrupted-primary / authenticated alternate diagnostic

Exactly **one fresh interrupted-primary+alternate case and one fresh healthy comparator**, both single-pair, RSC1 and ordinary relay/SDK timing. Both exited0 with empty stderr. These are separate diagnostics after `c398f42`; no primary ABBA arm, threshold or outcome changes. No repeated sample, product change, native campaign or push.

The observed offered-RPC encrypted TCP payload increment is **56,865B**. A complete closed/physical upper cost is **not established**: each case retains one original strict transient-close failure. The positive conditional model's narrow residual margin must not be treated as qualified by this counter difference.

| Observation | Interrupted+alternate | Fresh healthy |
|---|---:|---:|
| Original SDK calls / successful calls |17 /16|16 /16|
| Sender ACK reads, fresh and paid |2 (first fails, alternate succeeds)|1|
| Original configured deposit/fetch admissions accepted |5 /7|5 /6|
| Actual entry/destination discovery + destination search |51 /34 +2|48 /32 +1|
| Five original recipient receives / independent durable ACKs |5 /5|5 /5|
| Exact original sender ACK after reopen |1|1|
| Actual compact DATA transmissions received/restored |66 /66|64 /64|
| Compact DATA bytes |1,140,156|1,117,984|
| Offered RPC streams / encrypted TCP payload |85 /1,731,047B|80 /1,674,182B|
| Strict transient-close failures |1|1|
| Active time from admission |6674ms|5209ms|
| Signed held feed ticks / bytes,31streams |6 /279,294B|5 /258,735B|

Incremental compact DATA is22,172B: the interrupted primary actually transmits its two request directions and no DATA response; all sixteen other original RPCs complete. This is not two full successful ACK reads priced as if the failed request returned a protected body. The additional read is genuinely authorized/paid, not a refunded, copied or reused capability. All actual rate decisions pass. Every selected DATA frame is eligible, byte-exact before original listeners/parsers, with no fallback or outstanding transport ledger entry.

Offered-RPC increment:1,731,047−1,674,182=**56,865B**. All-RPC increment including the separately retained setup calibration:1,787,065−1,730,201=56,864B. Feed increment:279,294−258,735=20,559B. All-RPC+feed totals are2,066,359 versus1,988,936B: a77,423B observed increase. Keep the extra feed tick separate from RPC cost; a workload projection that already charges incremental dwell must not add it again. Fresh samples' setup/control differences are retained rather than normalized away.

The original encrypted inbox/outbox snapshots reopen with one inbox row, no pending local ACK, five signed original store receipts and the exact durable sender ACK in both cases. Loss is induced only after the original destination has authenticated and charged the exact pending read. That primary fails; the original query is never falsely marked acknowledged. Only one alternate is selected, from a **normal cryptographically verified fresh sender wake at a different front**, under the unchanged original deadline. No route reroll, unsignaled target read, extra grant or funding refill occurs. All five fronts remain online; this is not the separately retained offline-front failure case.

## Exact root logic and explicit fixture scope

`scripts/dec026-compact-receipt-loss-hook.ts` retains the three alternate-path callbacks from integration `da70943` in behavior: interrupt the first installed paid query, record verified wakes, then call the same `FixtureReceiptFallback.takeAfterLoss` at most once using the original absolute monotonic deadline. The actual selector is imported **read-only**, not copied, from root's `dec026-receipt-fallback.ts`; its exact SHA256 `02a8d90c805b572b39f6311318a60cd001068afb241177d3d45fa04246875dff` is checked before/after. It returns an already verified different front or fails boundedly. The interrupted front ordinal was1, selected alternate0; these are anonymous local roles, not identifiers.

The original shared driver remains byte-identical to `da70943` / Measurement's frozen driver: SHA256 `5229b3dcf44aa002bbe5ff9b53d5decd383eccfe4d7045ab1fd019c32cfbf013`. All ordinary default mixing, original parser/HPKE/signature paths, audience-bound managed wallets, configured verifiers, actual limiters and original ten-second active cap remain in use. The normal receipt query and alternate are signed separately with fresh exact bindings and independently accepted blind admissions. No private-session code is enabled.

The wrapper adds only explicit `--loss alternate`, restricted to one compact, early, ordinary offer and no wire-baseline comparison. Without that option the previous no-external-hook A/B assertions remain unchanged. The alternate mode expects and preserves one failed paid primary, not seventeen successful RPCs. Existing strict close flags are never relaxed. Initial signed publications and common-feed wake authority remain locally preinstalled fixture assumptions; independently funded full lifetimes, remote opt-in, issuer wire, privacy/K6, capacity/fairness and every DEC-026 gate remain unqualified.

All endpoints close before sampling, but the original proxy strict predicates fail on one RPC stream in each case. The receipts retain actual errors/end/counter states. These are encrypted TCP payload observations and exact DATA restoration counts, not native packet totals, IP/TCP headers, retransmission totals or lossless physical upper bounds. One positive fallback does not bound all failure schedules or justify spending the modeled residual margin.

## Reproduction

Use the unchanged shared driver and the exact root selector source. Execute each once with fresh temporary stores/wallets/relays; do not combine this diagnostic with primary ABBA statistics.

```sh
paid_driver=/absolute/frozen-checkout/scripts/dec026-paced-feed-path.ts
paid_driver_sha=5229b3dcf44aa002bbe5ff9b53d5decd383eccfe4d7045ab1fd019c32cfbf013
fallback_module=/absolute/da70943-checkout/scripts/dec026-receipt-fallback.ts
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-paid-rsc1-control.ts scripts/dec026-compact-receipt-loss-hook.ts
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 1 --mode rsc1 --timing ordinary --receipt-wait early --loss alternate --fallback-module "$fallback_module" > /tmp/compact-alternate.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 1 --mode rsc1 --timing ordinary --receipt-wait early > /tmp/compact-healthy.json
```

Strict TypeScript passed; alternate28checks and healthy18checks passed. Offline cross-checks independently verified original method counts, all five fronts/ACKs/receipts, fresh paid admission totals, actual backend charges, identical wrapper/codec/driver/WS source pins, exact DATA occurrences and original final proof. [alternate.json](alternate.json), [healthy.json](healthy.json) and [summary.json](summary.json) retain complete anonymous numeric evidence and every failure. No raw application logs, addresses, identifiers, private digests, keys or capabilities are exported.

# Ordinary timing defaults on the paced signed-feed path

Shared-driver comparator, no product changes. `scripts/dec026-paced-feed-path.ts` now accepts optional `--ordinary-timing` after the one/two-pair count. With the flag it **omits** relay entry/reply mix and SDK traffic options; original constructors supply ordinary timing. Without the flag it retains the existing mix-disabled 10 ms/zero-jitter configuration. No duplicate driver, raw/frozen receipt rewrite or wire-format change. Exact historical source remains `cac132a`; existing evidence is retained in `816ec45` and the original source file/receipts.

One pair ran first and completed positively, then the authorized two-pair arm ran on the exact same source. Standalone strict TypeScript passed. [One-pair result](one.json), [two-pair result](two.json) and [validated comparison](summary.json) contain only sanitized numeric facts/source hashes. No eight-pair or full-workload run, packet work or codec experiment ran here.

## Observed comparison

| Timing | Pairs | Active latency per pair (ms) | Offered phase through feed close (ms) | Feed ticks | Naturally closed feed TCP bytes | Offered original RPC TCP bytes | Strict RPC close failures / offered streams |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Frozen mix disabled / 10 ms, no SDK jitter | 1 | 2,136 | 2,323 | 2 | 197,028 | 1,848,386 | 1 / 80 |
| Ordinary defaults | 1 | 6,550 | 6,738 | 6 | 279,291 | 1,848,399 | 1 / 80 |
| Frozen mix disabled / 10 ms, no SDK jitter | 2 | 3,182 / 3,075 | 3,408 | 3 | 217,600 | 3,696,823 | 1 / 160 |
| Ordinary defaults | 2 | 6,504 / 6,410 | 6,766 | 6 | 279,294 | 3,696,834 | 0 / 160 |

All three newly measured pairs finish inside the **unchanged 10,000 ms active deadline**: each has five actual routed deposits, five fresh protected recipient reads, five original relay ACK commits and one exact original signed sender ACK fetch. Every real encrypted owner/sender store reopens with one durable inbox item, zero pending ACKs and the exact sender generation ACK. All data RPCs succeed (16 for one pair; 32 for two), all five feed queues finish empty and no backend gate refuses.

Ordinary SDK scheduling uses its unchanged **250 ms batch + uniformly drawn 0–250 ms jitter**, max batch/concurrency 4, capacity 64 and 5,000 ms queue-wait bound. Original entry and reply mixes each use **500 ms batching**, max batch/concurrency 16, capacity 64, 8 MiB held-byte limit and 3,000 ms max queue wait with the original expiry margin. Options are omitted, not reimplemented or retuned. Source hashes include both original timing modules. Original relay/SDK privacy timing remains active, while the fixture's fixed f%3 route vector and locally installed grants/publications remain explicit diagnostic assumptions.

The observed effect is substantial single-host latency/cover duration, not extra application work: one pair adds 4,414 ms active latency; the two pairs add 3,322/3,335 ms versus their frozen observations. One-pair deposit/fetch/ACK/sender-read RPC durations were 1,574–1,791 / 1,430–1,587 / 1,440–1,554 / 1,514 ms; frozen durations were 423–464 / 306–345 / 227–255 / 99 ms. These are one fresh sample per size, with fresh identities/keys, RNG and TLS variation, not matched seeds, a causal distribution estimate, p99 bound, anonymity experiment or future deadline guarantee.

## Original charges and physical boundary

The complete original charge vector is **identical between profiles** in these samples. Including eight explicit calibration contacts, one pair uses entry discovery `[22,19,10]` and destination discovery `[9,7,7,7,7]`; two pairs use `[43,37,19]` and `[17,13,13,13,13]`. Destination search charges are one/two respectively, and no rate action is refused. Subtracting calibration gives unchanged data totals of 48 entry +32 destination discovery units per pair. All actual calls remain independently observed; mixing does not earn a lower reservation or bypass the source limiter. Whole-operation reservations remain E[21,21,12]/D[8,8,8,8,8], held until actual completion; pre-admission waiting remains reported/charged. No active clock is restarted.

Configured admission is also unchanged: each pair spends five real deposit and six real fetch authorizations (five recipient plus one sender ACK fetch), **11 distinct accepted admissions per pair**, no replay/refusal. Original owner ACKs do not acquire a new blind token. The earliest sender ACK front remains the same in these finite samples; this is not promised for general scheduling.

Original offered RPC streams differ by just 13/11 observed bytes here, consistent with fresh TLS/framing variation and unchanged RPC count/shape. Four extra feed ticks for one pair cost **82,263 observed bytes**; three extra ticks for two pairs cost **61,694 observed bytes**. All **31 held signed-feed streams per arm** pass the original natural-close proof: verified TLS, WSS close 1000, both FIN/end observations and close events, zero error/residue/forced cleanup, and bidirectional independent API/data equality. Fixed signed feed bytes and their complete teardown remain charged. We did not suppress feed ticks while mixes waited.

Transient original RPC audit attrition remains explicit in the table and full raw state. Zero strict failures in the new two-pair sample does not grant a native physical/packet pass. Proxy counters are TCP payload, not IP/retransmission proof or a universal upper bound. Calibration/setup streams remain separately charged in the summary; total observed RPC+feed bytes including calibration are 2,183,707 and 4,032,143 for the new arms. Historical raw/RSC1 receipts remain untouched.

The result removes a timing-override assumption for **one/two initialized pairs on this host**. It does not qualify the full workload, global privacy, random routing, five-front entitlement, remote wake grant issuance, lifecycle/replay/issuer availability or sustained feed/resource budget. Remote grant setup/publication and issuer traffic are still outside this driver, as in the original evidence.

## Reproduction

Use installed dependencies and a quiet host; fresh output files only:

```sh
node --import tsx scripts/dec026-paced-feed-path.ts 1 --ordinary-timing > /tmp/ordinary-one.json
# Only after inspecting the first result for genuine completion:
node --import tsx scripts/dec026-paced-feed-path.ts 2 --ordinary-timing > /tmp/ordinary-two.json
./node_modules/.bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck --strict scripts/dec026-paced-feed-path.ts
python3 scripts/dec026-paced-feed-reduce.py /tmp/ordinary-one.json /tmp/ordinary-two.json
```

Omit `--ordinary-timing` for the existing mix-disabled profile. For byte-exact historical source and its original metadata, check out owning commit `cac132a`; no previous receipt has been backfilled with the new driver hash. Failures are retained as failures, not replaced by a longer deadline, extra retry or a weaker durability grade.

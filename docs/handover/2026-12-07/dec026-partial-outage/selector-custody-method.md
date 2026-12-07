# Paired source custody receipt diagnostic

Freeze one comparison on five CA-verified loopback WSS links, one designated cache connection per origin. Measure the reverse encrypted stream bytes for eight healthy one-second ticks per arm on established links. The first arm sends one independent 64-byte Ed25519 receipt per origin per tick. The second sends one 65-byte receipt per origin per two ticks. Keep the two-slot receipt cadence fixed on cover and missing rows. Count forward traffic, initial TLS and closure, and additional fault/control traffic separately. Keep every observed arm. The original signed row on this diagnostic contains four 20-byte public hints, a pinned public epoch and sequence, a source identity and a 64-byte origin signature.

Sign the pinned source, cache, epoch, both ordinals, a two-bit presence mask and each exact durably reopened row hash (zero for a missing slot). The mask and signature are the only reply payload. The requesting origin verifies its exact reconstructed statement. Only a separate, persisted original source binding of full ticket bytes, scope, ordinal, slot and exact signed row digest may confirm a particular local obligation. A receipt proves custody of bytes through those positions. Exercise ambiguous prefixes, wrong scope/ordinal/record/context, repeated rows and receipts, missing first/second/both, late rows and a receipt delayed past its original cutoff, and restart without the local binding. Do not retry missing slots or relax a deadline.

The wall-clock test covers the healthy cadence and a short fixed set of adverse pairs. This run measures the five established designated edges only. It supplies no mailbox-latency, end-to-end admission, long-process memory, independent privacy, packet or deployment result. The six-hour calculation is a sensitivity at unchanged feed dwell with five such edges, 21,600 ticks, original grants and deadlines. A retry or late completion must be separately charged.

## First result

The five established edges returned **3,680 encrypted TCP bytes** for eight single-receipt ticks and **1,860 bytes** for eight ticks using four paired receipts on each edge. Each arm transmitted 7,440 forward bytes. The paired receipt costs 93 reverse bytes per edge, compared with 92 bytes for the original receipt. Across five edges the active reduction is 227.5 B/s at 1 Hz. The six-hour projection saves 4,914,000 bytes for 10,800 complete tick pairs. An odd tail needs its own closing rule and charge.

| Arm | Ticks | Records received by caches | Reverse encrypted TCP bytes across five links |
| --- | ---: | ---: | ---: |
| Single position | 8 | 40 | 3,680 |
| Paired, all available | 8 | 40 | 1,860 |
| Paired, first, second or both missing on three fronts | 2 | 6 | 465 |

Five socket setups cost 22,390 bytes and all observed traffic including close cost 45,004 bytes. All five streams closed with both FINs and reconciled counters. A deliberate duplicate pair receipt cost another 93 reverse bytes and arrived 10,022.6 ms after the original offer. It failed the original ten-second deadline. There are no automatic retries in this comparison.

Each receipt covered the exact independently reopened origin-signed row according to the cache and epoch pins, absolute ordinals, mask and full SHA-256 row digests. The source separately retained a write-once full obligation for an assigned row and slot. The tests rejected a second full ticket with the same public prefix, changed scope, changed ordinal, changed row, validly signed conflicting contents, missing rows, late admission into a sealed pair and a missing source binding after reopen. The cache's signature proves receipt of the specified bytes. Deciding that a particular grant was emitted requires the private source binding as well. This experiment used a temporary same-host filesystem and did not exercise a process crash.

For a six-hour sensitivity retaining 997 assumed good operations, start with the prior compact margin before reconciliation of −98,143,966 B. The hypothetical 20-byte width on 95 forwarded origin copies removes 98,496,000 B over 21,600 seconds. Four-tick public reanchoring costs 1,296,000 B. Incremental 256-byte archive commitments cost 138,240 B to caches and 737,280 B to sixteen readers. One further single-interval fetch and two desktop anchor rounds cost 23,040 B. This gives −1,842,526 B before pairing. The measured paired receipt rate gives **+3,071,474 B** under those assumptions, or +3,071,381 B including the deliberately duplicated receipt. First-slot custody waits for the second public tick. A full reference-interval replay, more retries, an unpaired terminal tick, additional reserve, or lower good count changes that margin. No paired receipt was used to complete an actual mailbox or qualify latency in this arm.

Method freeze `0883e00`, measured source `e750e3a`. Run with Node 24, locked dependencies and repository CA fixtures. [Raw measurement](selector-custody-pair.json) · [Executable](../../../../scripts/selector-custody-pair.ts)

```sh
node --import tsx scripts/selector-custody-pair.ts
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/selector-custody-pair.ts
```

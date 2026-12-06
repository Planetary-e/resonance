# DEC-026 actual six-operation native memory attribution

Frozen source 0185e9a6f9d46ebccb88ff285c6e329ace974cdb, input `/tmp/dec026-native-control.c5uRnC`. [Numeric analysis](../handover/2026-12-05/dec026-six-native-memory/analysis.json) binds the original result SHA256. The six achieved 5/6 offered operations and 2/4 content exchanges; this memory analysis grants no overall pass.

The observed aggregate high-water is **1,343,287,296B**, at 1.759197s, in setup. Its exact 13 rows sum to actual parent 111,509,504B + four desktops 594,432,000B + eight relays 637,345,792B. Desktop rows range 148,148,224–149,106,688B. This is a startup transient; no KDF allocation attribution is inferred solely from RSS.

All 2,330 retained sample sums independently match their original aggregates. There are no unknown/helper/unallocated bytes, no PID reuse, overflow or sampling errors. Maximum sample-start gap 264.797ms and scan 5.410ms remain limitations; processes entirely between scans are unbounded. Phase counts are 551 setup, 247 mixed, 278 foreground, 1,004 content, 239 unknown and 11 shutdown. No phase event equals a scan start in this receipt, so the reviewer's conservative 1µs boundary-label caveat affects none of these classifications. Unknown is not relabeled foreground.

The actual parent's maximum 339,861,504B occurs during shutdown with no worker processes. Adding it to live desktop/relay observations would invent a simultaneous total. The actual parent at content's highest conditional 24-role point is 127,115,264B. The smaller import-only or idle parent is not substituted either.

## Explicit conditional scaling

For each real sample, replicate the four desktop RSS units four times, retaining the eight actual relays and actual concurrent parent. This produces a scenario for 16 desktops + 8 relays +parent, not a measured 25-process run or a lower bound. It excludes additional resident publications, larger-burst overlap, model/pool growth and missed peaks.

| Phase | Maximum conditional total | Excess over 2GiB |
| --- | ---: | ---: |
| Setup | 3,126,583,296B | 979,099,648B |
| Mixed | 2,416,181,248B | 268,697,600B |
| Foreground | 2,467,684,352B | 320,200,704B |
| Content | 2,504,351,744B | 356,868,096B |
| Unknown | 2,437,910,528B | 290,426,880B |

Content permits 82,478,592B per desktop under this scenario; the observed four-desktop mean is 104,782,848B, a 22,304,256B per-desktop deficit. Charged bounded initialization can address startup overlap, but cannot alone remove this active deficit. The earlier graph profile's small active savings are insufficient. A reduced JITless native-KDF/native-SQL/native-signer comparison is the next authorized discriminating control; it must retain real authentication/verification and charge first-use latency, not merely report a smaller READY sample. No result from that control is assumed here.

## Why capture ownership bounds remain incomplete

Both retained namespace checks report exactly live PIDs 1 and 57, `kernelTasks:3`, dedicated v2 root and a live sleeping collector. The executed census predicate explicitly required `kernelTasks == 2`. The cgroup counter counts threads; procfs PID enumeration counts process leaders. The old capture did not retain `/proc/PID/task` identities, so the third task cannot now be assigned to either known process. It also must not be declared an unrelated process from count alone.

Consequently namespace `complete:false` and ownership `liveMembers:null` remain unchanged, despite all 13 registered roots closing and the RSS sampler observing finalLiveMembers 0. Those are different evidence boundaries. Physical reconciliation remains independently true; this does not repair missing namespace proof or grant a semantic pre-upgrade supplement. A new prospective census must retain stable PID and thread birth identities on both sides of the actual atomic counter read. It must not replace the old constant 2 with a made-up 3.

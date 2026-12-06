# Finite identical signed-public-batch replay

Isolated transport/cache component, not ordinary query recovery or qualification. No product, quota, gate or grant changes. The existing five-origin signing helper creates 200 contiguous public batches; three independent entry caches retain only the last 120, sequences81–200. Each tick contains five independently signed 208-byte origin records (two64-byte cells plus80-byte origin authentication), or1,040 bytes. Each public snapshot is124,800 bytes; all three total374,400 bytes before object/allocator/key overhead. Snapshot reopen verifies signatures, epoch and contiguous sequences using the still-known verification context; missing-snapshot-tick is rejected.

```sh
node --import tsx scripts/dec026-public-replay-control.ts > /tmp/dec026-public-replay-candidate.json
```

This produces new random public payloads/keys and real TLS observations; numerical output is not expected to be byte-identical across repeats. Retained `result.json` includes source hashes and every independent proxy's counters/close checks. No raw cells, keys, identifiers or endpoints are exported.

## Measured incremental component

Sixteen desktops reconnect concurrently through sixteen independent TCP proxies to three verified loopback WSS entry servers. Every desktop receives the **same120-batch interval**, verifies all600 origin signatures/epochs/sequences and compares exact public bytes. No scope-selective request or protected read/ACK occurs.

| Field in `result.json` | Measured value | Boundary |
|---|---:|---|
| `healthyTotals.connections` | 16 | New independent desktop-to-entry TLS connections |
| `healthyTotals.publicRequestBytes` | 688 B | Test-only public cursor request bodies, included below |
| `healthyTotals.acceptedReplayDataBytes` | 1,996,800 B | 16×120×5×208, included below |
| `healthyTotals.encryptedTcpBytes` | **2,082,096 B** | Sum of both directions once per proxy; includes cold TLS, request, WS replay and natural closure |
| `healthyTotals.replayElapsedMs` | 674.340042 ms | Concurrent burst on this one host, not production latency or120seconds of real-time waiting |

Every healthy connection passes `assertClosedStream`: both FINs and close events, no errors or forced teardown, no unread/unwritten residue, read counters matching pipe writes. This is measured TCP payload, not a packet/native audit or a universal upper bound. Burst TLS record coalescing differs from steady1Hz live delivery. Replay is only **entry-to-desktop**: original destination-to-entry delivery is already represented by the ordinary feed and is not recreated or subtracted here.

The six separately measured negative WSS arms reject an outside-window cursor, missing origin record, corrupt payload, different valid epoch/key context, altered signature and missing sequence. Rejection codes are1008; none accepts a complete interval. All six also close naturally. Their transmitted costs remain in `negative` and are **not included** in the healthy incremental total. A server may already have queued later public records when a client rejects the first invalid one; those actual bytes are retained rather than erased.

## What this does not buy

The expected interval/head and verification context are fixed by the test. Signed replay proves the retained bytes and sequence, not that the advertised head is the latest global state, that every durable mutation atomically emitted a ticket, or that a relay remained available. There is no new proof of mailbox emptiness. Production cursor authorization, epoch transition, commit-to-log atomicity, grant exhaustion, recipient ticket matching and durable pending reconciliation remain separate.

No ordinary scoped query is performed, waived or priced as free. A real missed eligible wake still needs its independently authorized targeted fetch, durable receive and original ACK under existing expiry/deadline/consent rules. Replaying a late ticket does not restart an expired operation's budget. Beyond120retained ticks, unknown epoch, missing/corrupt cache or unproved coverage must fail closed into separately funded/charged reconciliation. The earlier720-read mature-gap sensitivity therefore cannot automatically be deleted by this receipt.

For projection, add **only `healthyTotals.encryptedTcpBytes`** as this measured incremental public-replay component. Do not separately add its included request/DATA bytes; do not subtract the original feed or assign zero to the unmeasured recovery operations. No K6, full workload, source-capacity or process-memory acceptance follows. Snapshot persistence is a write/read reopen in one process with known keys, not a power-loss or independent restart guarantee.

An independent run after making the TCP listener address check explicit transferred 2,082,095 B for the same sixteen reconnects. All sixteen healthy and six rejection streams closed naturally. The original observation of 2,082,096 B is used for the workload comparison. [Independent repeat](repeat.json)

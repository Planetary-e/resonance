# Joined WSS teardown and charged quarantine

This separate follow-up to45590f3 keeps the earlier logical-only counterexamples unchanged. It adds opt-in joined teardown to the **same isolated scheduler**, plus actual trusted loopback TLS/WebSocket legs from a fixture client through a fixture entry to a fixture destination. Request and return stages use the unchanged ordinary randomized500ms stock mixers (16 concurrent,3s queue wait). Every arm freezes one10s deadline before its first client offer; dispatch, response and return keep that budget. No product/session file changes.

## Outcomes and cost

| Final arm | Actual TCP connections | Independently counted encrypted TCP-stream bytes | Outcome |
| --- | ---: | ---: | --- |
| Six full-class reservations plus one releasing ACK |14|86,495|All seven return and close; releasing dispatch508.19ms after offer; whole arm1,610.86ms |
| Seven held reservations; eighth ACK offered |15|81,329|Eighth refused before downstream; no ACK mutation; all held connections then cancelled |
| One cancelled wait; upstream FIN delayed900ms |2|10,838|Lease remains charged past250ms join budget, until both proxy endpoints actually close |

All31 observed connections pass the existing strict natural-close stream check, with zero forced proxy cleanup before sampling. The eighth-refusal arm has eight inbound legs but only seven downstream legs: **unadmitted incoming sockets are visible and charged in observed traffic, outside the accepted-exchange reservation count**. This is not a bound on arbitrary pre-admission ingress. Counts refer to actual independent proxy TCP connections, not inferred WebSocket DATA totals. They are socket-stream evidence, not packet totals, retransmission measurement, process memory, or workload qualification.

In the positive arm, the original `MailboxGenerationStore.acknowledge` accepts an exact signed owner ACK. The original store is reopened from disk, and six independently signed exact queries return that same durable ACK before release. They are six concurrent reads for **one** retained request, not six workload deliveries. The initial deposit uses the repository's existing fixed-test verifier setup. The entry forwards the application frame without HPKE; the destination is a fixture handler calling the actual store. Stock relay discovery, source-rate gates, paid SDK allocation, private-envelope authentication and production operator permission are **not** claimed or bypassed in product code.

The full response class is1MiB reserved per exchange, not1MiB of generated response traffic. The positive peaks at7 live leases/7,345,725 declared bytes; actual application DATA is5,693 forward and5,089 return bytes. All failed/cancelled arms are retained. The7-held arm has7,345,681 reserved bytes, so an eighth full-class reservation cannot fit8MiB even though its actual ACK payload is small. This preserves opaque uniform reservation rather than recognizing or prioritizing ACK semantics at the scheduler.

## Close evidence and quarantine

Each proxy joins the actual front and back socket close events, captures both-direction stream counters, end/error flags and final readable/writable residue, and checks the existing strict audit. Entry-side ownership is bound to the observed server socket and proxy backend tuple; downstream ownership is bound to the actual TLS upgrade socket and proxy frontend tuple. The ephemeral tuples stay in memory and are not exported. Both legs' joins must resolve before the scheduler returns total/live/byte capacity.

The scheduler requests transport close after success/cancellation/failure. If closure is not proven within250ms, it rejects with charged quarantine and **keeps** the lease. A later successful close join releases exactly once. Rejected/missing close evidence never frees capacity; even `cancelAll()` cannot erase quarantine. This bounds retained admissions by the same64/8MiB/48-live limits, trading availability for fail-closed accounting. It is not a universal progress guarantee: unclosed transports can exhaust every lease, and the historical unrelated-holder/stalled-write counterexamples still apply.

In the delayed-FIN arm,400ms after cancellation the downstream leg has closed but one upstream proxy endpoint remains open. The scheduler still reports total1/live1/quarantined1 and **1,049,383 bytes reserved**. After that endpoint actually closes, total/live/quarantine/bytes and all proxy-open endpoints are zero. The test delay changes a real proxy FIN, not merely an evidence promise. No slot is made free by a timeout or logical abort alone.

These are declared payload reservations, not allocation measurements. Actual WS/TLS/kernel buffers and the original frame receiver's allocations are outside this byte ledger; all selected sockets obey their1MiB payload bound. Full process RSS and hostile pre-admission limits remain separate. Existing shuffle/window behavior is retained, but changed connection overlap and return timing still require sparse/chosen/mixed-traffic privacy review.

## Verification and retained observations

- Three actual two-leg WSS arms pass, including the intentional blocked-eighth and charged-cancellation outcomes.
- Two focused unit tests prove timeout quarantine prevents reuse, eventual actual close releases once, and failed close evidence remains charged.
- All17 earlier logical regression controls pass with joined mode absent, preserving their historical counterexamples.
- Strict TypeScript checks pass for the scheduler, proxy, WSS control and focused tests.

The first WSS attempt also passed all three arms (86,492/81,335/10,837 bytes). Its original numeric receipt and exact scheduler text are retained as `first-result.json` and `first-measured-scheduler.txt`. A subsequent focused failed-close test exposed an early rejected close promise being observed too late, causing an unhandled rejection. The fix attaches an immediate rejection observer without releasing capacity. The final unit run and all three WSS arms were rerun once; their result is `result.json`. No failed transport sample was discarded or threshold changed. Both WSS observations are single-host finite controls; ordinary small work elsewhere was permitted, so these are not isolated performance estimates or matched workload benchmarks.

```sh
candidate=$(mktemp /tmp/dec026-joined-wss.XXXXXX)
node --import tsx scripts/dec026-blind-forward-return-wss.ts "$candidate"
node --import tsx --test scripts/dec026-joined-close.test.ts
logical=$(mktemp /tmp/dec026-joined-logical.XXXXXX)
node --import tsx scripts/dec026-blind-forward-return-control.ts "$logical"
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-blind-forward-return.ts scripts/dec026-blind-forward-return-control.ts scripts/dec026-blind-forward-return-wss.ts scripts/dec026-joined-close-proxy.ts scripts/dec026-joined-close.test.ts
```

Fresh issuer-free test keys and original store state are local and removed after the run. The exported receipts contain only numeric/fixed outcome fields and source hashes. No packet work, native evaluator, campaign, production activation or DEC-026 GO is inferred.

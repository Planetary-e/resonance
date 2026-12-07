# DEC-026 two-origin recovery

See the [subsequent paid partial-outage comparison](../dec026-partial-outage/README.md) for per-request foreground delivery, the unavailable singleton and the measured encoding changes.

## Decision

**The cache preserved the signed history it had received. The other origin correctly stayed unknown.** The compact notification stream also passed the bounded wire comparison. With both archives unusable, its revised 997-good projection moves from **13,305,860 B over to 1,784,655 B under** the 1.5 MiB/good limit at the shortest modeled service time. At historical duration the same case is **67,266,585 B over**. The unchanged admission windows also prevent all simultaneous fallback requests from completing in ten seconds. **DEC-026 remains NO-GO for the private-session prototype.** [Weighted forecast](workload.json) · [Binding decision](../../../../delivery/decisions/DEC-026.md)

### What survived the two origin failures

Two separate source writer processes accepted genuine paid deposits and recorded the original journal and prepaid watch. One process verified a signed receipt from an independent cache after the cache durably flushed and reopened its exact source-signed page. The other stopped after its private journal and signed cutoff were flushed but before it produced a public page. Both processes were killed. With both writers down, the returning client could verify only the first origin through the specified cutoff. No cache synthesized an empty answer for the other. The services holding the original private mailboxes ran locally in this test. [Original crashes](source.json) · [Key, expiry, withdrawal and journal checks](source-fenced.json)

The second origin recovered using its original key, grant, journal and unchanged cutoff, ten logical seconds after the cutoff and one millisecond after the original offer deadline. Reconstruction refused a changed journal, substituted grant key and an attempt after the two-minute seal grace. Across the two distinct requests, the client made two targeted paid recipient reads and two paid sender proof reads. Both exact recipient-signed ACKs survived reopening. **Both offers remained expired in the foreground accounting.** A cache supplies public evidence of a match; the private original service still supplies the data. A permanent origin or key loss remains unresolved.

All 16 reconnecting clients issued the same public range request regardless of their keys. The five source identities and three independently keyed cache instances generated 15 genuine archive receipts. The 112-byte signatures and headers cost **140 additional encrypted TCP bytes per copy**, or 75,600 B across 36 ten-minute intervals. The injected lost receipt and pre-flush interruption cost another 2,100 B. The first 16-client read transferred 156,467 B; the three post-repair checks transferred 29,338 B. All 34 observed archive and reconnect WSS connections closed strictly. The wire measurement replayed the two child processes’ original signed pages and preserved their availability order. The caches and processes ran on one host. [Archive wire measurements](cache-wire.json) · [Exact public input](source-replay.json)

### What one returning owner could learn

Eight separate local views retained 18 scope entries per origin, giving 144 per origin. One view held the real covered publication credential. The other 287 entries used synthetic unrelated keys. On the first origin the views found exactly one genuine match among 144 entries. On the other they kept all 144 entries pending while the page was absent. Only after that origin issued its own signed page could these clients establish zero local matches there. A different credential owned the other genuine deposit. Matching issued zero private requests. This checks local filtering at the frozen depth; only the two actual source grants were issued. [Population evidence](source-bridge.json)

In one fresh repeat, the covered origin's signer durably stored its own signed archive cut and live cursor before stopping. It resumed **440 ms after the cutoff**, before the first one-second successor was due. A public-key-only verifier checked the original cut, its exact signed page, the two intervening records and a signed head through tick 3 with tick 4 buffered. The source emitted the three successors 2 ms, 1 ms and 1 ms after their scheduled wall-clock times. Omitting a tick, substituting the other origin or replaying a stale head failed verification. The still-down origin supplied no live head. The evidence covers a quiescent original journal through that head. A longer outage that loses a required tick still needs authentic recovery. [Signed proof and exact timing](source-bridge.json)

### What changed on the live route

Waiting for the next ten-minute archive seal cannot meet a ten-second original deadline. On the existing one-second feed, a designated cache instead signed a receipt for each flushed, reopened live record, including cover. All five funded deposit replies waited for the exact tick carrying their own genuine notification before returning success. All five recipient ACKs and the independently paid sender confirmation still ran. Every post-foreground signed withdrawal suppressed the queued notification and caused zero additional paid calls.

| Paid five-origin mailbox arm | Five custody-backed deposit replies | Exact sender proof | Both original client stores reopened | Strict private connection exceptions |
| --- | ---: | ---: | ---: | ---: |
| Full signed header | 2.649 s | 7.457 s | 7.507 s | 1 of 80 |
| Compact signed header, same order | 2.638 s | 7.671 s | 7.721 s | 0 of 80 |
| Compact header, recipient reads on notification while sender awaits custody | 2.629 s | 6.442 s | **6.497 s** | 1 of 80 |

All three completed within the original ten seconds. The concurrent run exceeded six seconds by 497 ms. Its first paid sender proof started at 5.051 s while all five replica ACK responses were outstanding. Each arm ran once; these times do not establish p95 or a causal timing improvement. All 31 common-feed connections closed strictly in each arm. [Full live arm](live-full.json) · [Compact live arm](live-compact.json) · [Concurrent live arm](live-concurrent.json)

Five signed cache receipts added **460 B/s**. Each source record already carried a 16-byte public header for its epoch, sequence, source slot and format. The first record on a connection still carries that header. The receiver reconstructs it for the next expected tick and verifies the unchanged original signature before accepting the record. The four 32-byte payload slots and 64-byte signature remain intact in cover and real frames. Across 15 source-to-entry links and 16 client links carrying five records each, the measured saving was 1,520 B/s. The complete compact feed therefore carried **19,506 B/s**, down from **20,566 B/s** before custody. Its first full-anchor tick cost 21,026 B. A skipped tick, replay, altered body, unexpected epoch, wrong front or anchorless reconnect failed. This single-writer fixture retains up to 24,576 ticks per origin. Indefinite rotation, independently restarting a live custodian, and the observable timing of waiting for a receipt require further evidence.

### Distance to GO

| Scenario, compact wire | Bytes remaining at historical dwell | Bytes remaining at recomputed service floor |
| --- | ---: | ---: |
| Healthy, before reconnect, including ordinary archive publication | −22,241,951 | +46,809,289 |
| Both origins certify history, one true hit | −40,213,808 | +28,837,432 |
| Both certify history, two distinct true hits | −40,457,287 | +28,593,953 |
| Same two hits after late repair, with a second full public handoff for 16 clients | −55,090,949 | +13,960,291 |
| One origin lacks coverage, one true hit on the covered origin | −54,362,312 | +15,859,288 |
| Both lack coverage, one true hit | **−67,266,585** | **+1,784,655** |
| Both lack coverage, two true hits | −67,436,193 | +1,615,047 |

The two-unusable, one-hit row is **1.49829 MiB/good** only if the modeled service floor is realized. About 91 extra seconds at the measured feed rate would exhaust its margin. The calculation charges all 36 archive receipt rounds, two failed copies, the full initial 16-reader wave, 16 post-repair reads at the largest observed repair price, six new source feed connections, all initial and returning anchors, and the higher measured five-deposit price. The separate late-repair row also reserves 14,437,322 B for another public tail, signed head and bridge, ten seconds of extra live feed and new client anchors. Prior public archive, replay and private fallback prices remain in the numerator. The healthy row separately charges the base cost of periodic source publication. No extra owner authorizations or good operations were created. Lifetime owner spending of 100/128 comes from the earlier five-front owner control. [All costs, inputs and assumptions](workload.json) · [Owner evidence](../dec026-routed-registration/owner-lifetime-reopen.json)

If both origins really lack usable signed history, the current one-scope API requires 290 paid recovery calls for one true hit or 292 for two. That requires 870 or 876 fresh discovery units. Three entries together can supply at most 360 even at the best ten-second window alignment. This is a whole-cohort rate bound. If a signer stays down, its scopes stay pending. A stale cached page gives no proof about later deposits. At the six-hour full-feed scenario the projected deficit remains 98,143,966 B before reconciliation. Native transport accounting, independent privacy acceptance and wall-clock mixed-load resource bounds remain open. No session runtime, campaign or deployment was started.

### Reproduce

Use the repository's Node 24 setup and fixture CA. The wire controls need loopback sockets. Retained raw results carry their source hashes; the original observation used the real clock and the saved public input supports deterministic-time replay.

```sh
npm run build
node --import tsx scripts/dec026-two-origin-source-control.ts
node --import tsx scripts/dec026-two-origin-source-control.ts --source-bridge
node --import tsx scripts/dec026-two-origin-cache-wire.ts docs/handover/2026-12-07/dec026-two-origin/source-replay.json --replay
node --import tsx scripts/dec026-routed-watch-control.ts custody
node --import tsx scripts/dec026-routed-watch-control.ts custody-compact
node --import tsx scripts/dec026-routed-watch-control.ts custody-concurrent
python3 -B scripts/dec026-two-origin-budget.py
python3 -B -m unittest discover -s scripts -p 'test_dec026*.py'
```

The project build, strict TypeScript checks and 72 focused reducer tests passed on the integrated checkout. The budget reproduces byte for byte. The original signed live handoff was independently reopened using only public evidence.

## Comparison fixed before measurement

Keep the 1.5 MiB/good allowance, 997-good forecast denominator, existing requester inventory, 128-owner allowance, six-second warm target and original ten-second foreground window. Charge failed attempts, replicas, durable receipts, reconnects and retained feed time. One origin stops after the original mailbox commit but before the independent cache stores its signed record. Another stops after durable custody. Compare what a returning client can establish through the specified cutoff in each case. Require the original paid service and exact recipient ACK for any actual hit. A missing interval stays pending, and later repair never changes an expired foreground result. The authorized runs are isolated diagnostic controls.

Compare signed ten-minute archive pages with independent custody receipts. Verify signed predecessor, source, epoch, current cutoff, actual durable writes, exact repeat, withdrawals and the distinction between historical coverage and a fresh live head. An origin that never sealed its interval cannot return a retroactive certificate outside the existing signing grace.

Archive seals alone can take ten minutes. Add one separately named fast arm to the existing five-origin first-signalled paid route. Attach a designated durable cache to one of each origin's three existing feed links, fixed by front number before run. Keep all signed 208-byte live records, 31 existing links, all four 32-byte slots, feed cadence, ordinary protected service and the other two independent forwarding paths. The cache flushes and reopens each exact signed tick before returning a fixed 64-byte Ed25519 receipt bound to this origin, epoch, sequence and record. Send a receipt for cover ticks as well. A deposit activation reply waits for a verified custody receipt covering that deposit's actual owner wake ticket. A custody receipt authorizes no payment or application ACK. Measure original offer through both stores reopening, actual encrypted reverse bytes, disk wait, cache receipt count and any extra tick dwell. Keep the first measured arm. A live cache holding tickets proves only the corresponding signed live records. Join to archive coverage and current authority where available.

Use separate forecast rows for permanently unavailable sources, one uncovered origin, both continuously covered, repaired-after-deadline, and actual foreground misses. Reprice the incremental custody bytes at both previous feed durations. Count all recurring deposits, ACKs and cover, and avoid recharging already transferred page bodies. Stop before product session implementation on a failing forecast.

## Live stream iteration fixed after the full-header run

The first live receipt cost 460 encrypted TCP bytes per second across five fixed return links. At the original header size that consumes the entire one-uncertified-origin margin. Run a second real five-origin paid arm at the same cadence and ordering. The first signed live record on each link remains full. For subsequent records, omit only the deterministic 16-byte public header; the receiver reconstructs epoch, exact next sequence, front, width and version, and verifies the unchanged original Ed25519 signature. Carry every payload, all four 32-byte slots and all signatures. The cache stores the full verified record. Both the single-origin and aggregate wire formats remain fixed-length regardless of matches. A dropped record, wrong signer, front swap, altered epoch, tampering or invalid resume cannot establish coverage. Price fresh anchors for the full frozen connection inventory and returning clients. Apply savings only to continuously measured feed dwell. Keep archive pages, reconnect tail, cold setup and head traffic at original prices.

Separately exercise the same compact representation with the recipient starting paid reads on its own authenticated deposit tickets while the sender awaits its independently signed custody confirmations. Keep the 16 paid calls, original deposit grant and final completion requiring all five deposits, all five recipient ACK replies and one genuine requester proof. Give the same fixed per-front funding and ten-second deadline to both orderings. Capture all first outcomes including strict-close and warm misses.

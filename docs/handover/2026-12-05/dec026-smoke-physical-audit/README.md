# DEC-026 sole six-operation smoke: independent physical diagnosis

The original physical gate **failed**. A separate, explicitly repaired offline proof closes every direction in the already-retained capture. This does not change the original result, evaluator exit1, operation correctness, resource acceptance, historical 380 bytes, or qualification. No second smoke, capture, session implementation or live workload was started.

Input candidate: `73f433a65ddfa6749c9faf28c2e58eb8a893b1b9`, Linux aarch64, ws8.23.1, publication-contact and content-handoff controls enabled. Original local receipt: `/tmp/dec026-native-control.GsV7ow`. Parent-owned canonical publication is `docs/handover/2026-12-05/dec026-native-six-73f433a/`, containing original `result.json` and byte-exact gzip `edges.json.gz` / `packet-metadata.json.gz`. Both audit CLIs accept either layout; hashes are of original decompressed bytes. This independent receipt does not duplicate those artifacts. `diagnosis.json` freezes its three input hashes, enumerates every originally failing proxy/connection ordinal/side and numeric counters, and summarizes the separate repaired closure. Raw evaluator logs, seeds, credentials, full edge exports and packet files are not committed. The retained real case contains only native counters and TCP header-derived sequence/time/flag/length data, with no TCP payload bytes.

## Original all-edge diagnosis

The capture has 56,582 packets, zero kernel drops, 3,642 directional lifetimes. Strict parsing confirms Ethernet/IP/TCP headers only, loopback addresses, MTU1500 and complete TCP sequence coverage. The offline audit matches 3,626 directions; sixteen directions remain unassociated because eight backend socket observations belong to four reused tuples.

There are 898 proxy connections (1,796 native socket sides) and 25 local HTTP connections. Every original per-side failure is one of:

| Proxy ordinal | Connections | Backend late-payload predicate failures | Backend association failures |
| --- | ---: | ---: | ---: |
| 0 | 88 | 27 | 0 |
| 1 | 86 | 33 | 0 |
| 2 | 80 | 20 | 0 |
| 3 | 78 | 18 | 0 |
| 4 | 24 | 9 | 0 |
| 5 | 188 | 72 | 8 |
| 6 | 186 | 72 | 0 |
| 7 | 168 | 69 | 0 |

All 320 matched late-payload failures are backend observations. The native terminal sample occurs before actual handle close, so its causally emitted FIN can occur **after** the sample. The original signature requires FIN at/before sample completion and rejects this valid ordering. The diagnosis is an ordering limitation of that signature, not a byte-size inference.

For the retained real example: native receive payload4677, captured remote unique4701. Native sample ends at timeT; local FIN is T+36µs, at the end of all2242 locally emitted payload bytes and ACKing exactly4677 remote bytes. Remote suffix is T+269µs, contiguous at sequence4677, and ACKs exactly the FIN end. Local RST is T+293µs at that same FIN-end sequence. The 24-byte difference is counted **after** those independent predicates identify the suffix; its size is never an acceptance condition. Synthetic33-byte and earlier151-byte controls establish that the gate does not recognize a24-byte magic constant.

The eight association failures arise from four tuple-reuse groups on proxy5. Earlier socket `backendConnectedAtMicros` values, derived from the JS clock calibration, can precede their captured SYN by roughly0.4ms. The original group matcher consequently rejects both observations of each reused tuple. Native initial `CLOCK_REALTIME` before/after brackets lie inside their independently captured closed lifetimes. Separately, root reproduced `IntegratedEdgeProxy.stop` overwriting earlier completed close times with teardown time and is preserving the first real close with a red/green test. That affects semantic occurrence/reuse diagnosis. It is not the sole cause of the strict physical mismatch: the existing physical matcher requires its opening timestamp inside a captured lifetime and uses the close timestamp only as an ordering bound. Native and libpcap kernel timestamps share this host clock; no clock offset, nearest-neighbor choice, payload amount or connection array order is fitted.

## Separate repaired proof

`native_edge_repaired_audit.py` leaves the original strict gate unchanged and temporarily injects only two dependencies for this explicit single-threaded offline call:

1. Native initial bracket association: **both endpoints** must fit exactly one closed same-initiator lifetime. Require valid native initial/terminal ordering; reject a terminal crossing a later tuple lifetime, duplicate observations, opening-order contradictions, count mismatches and non-distinct assignments. Existing whole-export association, direction consumption and all final published/native API ledger joins remain.
2. Shutdown suffix proof: local FIN must cover **all** locally emitted unique payload and ACK exactly the native received prefix, lie outside the native sample bracket, and precede every suffix packet. The entire contiguous suffix must be after native sample completion and ACK the exact FIN end; a later local RST must have that end sequence. Both already-shutdown FIN-before-sample and newly distinguished sample-before-FIN orderings can be proven; FIN inside the bracket is ambiguous and fails. All native TX/retransmission, receive normalization, unread-state, API and capture checks still run.

The reusable callable rejects nonzero drops, record-count mismatch, payload in purported headers and non-loopback endpoints before association. Reconciliation consumes all captured directions; unmapped traffic is never excluded. The code is an offline proof tool, not a thread-safe production hook or a relaxed replacement default gate.

Retained replay result:

- 3,642/3,642 directions consumed, all native/API/capture checks pass.
- 1,473 exact native/capture sides and323 causally proven late shutdown/reset sides, totaling7,752 late captured payload bytes. Three of these sides were among the original ambiguous associations; the other five newly associated sides reconcile exactly.
- Native TX independently identifies96 API-counted but unemitted bytes across four front sockets. No kernel-received-but-API-unread payload is inferred or found. Native queue evidence is interpreted only in supported established state.
- All observed IP bytes36,908,808; workload-facing front+HTTP18,602,990; artificial proxy-back18,305,818; local HTTP363,408. Both artificial and workload views are retained and explicitly labeled. Do not divide by six requested operations: evaluator failed, and successful-operation accounting belongs to the separate evaluator review.
- 3,592 native observations total44,897.515µs hot observation time. This excludes module load/export/reconciliation and is not end-to-end overhead or energy qualification.

## Independent controls and review

Run from repository root:

```sh
python3 -m unittest discover -s packages/eval/scripts -p 'test_native_edge*py'
python3 packages/eval/scripts/audit_native_smoke.py --self-test
python3 packages/eval/scripts/audit_native_smoke.py /tmp/dec026-native-control.GsV7ow
python3 packages/eval/scripts/native_edge_repaired_audit.py /tmp/dec026-native-control.GsV7ow
# Once the parent publishes the original compressed artifacts, equivalently:
python3 packages/eval/scripts/native_edge_repaired_audit.py docs/handover/2026-12-05/dec026-native-six-73f433a
```

Thirteen composed Python tests pass. New distinguishing controls reject: eleven FIN/prefix/ACK/RST/time mutations; nine native-bracket overlap/swap/stale/future/offset/cross-future/missing/unclosed/duplicate mutations; seven reusable-boundary drop/payload/non-loopback/nativeTX/API/authoritative/missing-record corruptions; and the retained real post-close **outbound emission** counterexample. Retained actual WSS control and actual smoke FIN-after-sample case are positives. The real case loses acceptance if its RST is removed. Existing strict native tests remain green; `python -O` is rejected. No test creates sockets or sends traffic.

Independent read-only review by `/root/forward` found core predicates conservative and required capture-drop/loopback guards at the callable boundary. Those guards and distinguishing tests were added, then the retained capture replayed again without another run. This post-run repair can support physical-input analysis only after review; it does not retroactively label the original instrument successful or qualify the candidate. Kernel payload emitted after the last native sample remains a strict failure, as the held-out control demonstrates.

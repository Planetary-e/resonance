# DEC-026 joined-run retrospective measurement check

The packet reconciliation gate remains **NO-GO**. Offline analysis resolves the
signature of 147 backend discrepancies, but cannot independently allocate the
380-byte write excess on the other 15 edges. It does not repair the interrupted
application run, semantic completeness, content result or accepted forecast.
No capture, network fixture, application workload, session implementation or long
campaign was run for this check.

## Bounded contract and reproduction

Parent blocker: DEC-026 physical-edge input for B-RESOURCE-ENVELOPE/K1/K7.
Observable: reproduce retained FIN/data/RST relationships and aggregate byte
conservation, distinguish counterexamples, and identify any irreducible missing
measurement. Preserve original evidence and gate; never infer transmitted bytes
from the size of the residual. This is retrospective evidence only. Existing
cumulative effort and unknown historical usage remain; no budget reset or new
measurement authorization is inferred. Runtime model/effort and per-agent quota
are not exposed to this executor.

From the repository root:

```sh
python3 docs/handover/2026-12-04/dec026-joined-run/retrospective.py
```

The output is archived in `retrospective-result.json`. The original `result.json`
SHA-256 is `32af38badfd31814c409cf714c421cf58cc33ee6b4a794ee10b0777bd88c9c99`.
The script consumes its retained counters and last-six-packets directional tails;
it does not reparse or independently authenticate an original full packet capture.
Its passing assertions are an audit of this archive, not fresh packet evidence.
Eleven distinguishing mutation families reject all 1,617 changed positive rows.
All 15 front-side rows also fail the backend signature predicate.

## What the discrepancies prove

All 147 backend edges contain a local FIN whose ACK equals the socket read count
and whose sequence equals the socket write count. The peer then sends exactly
24 bytes starting at that read boundary, ACKs the FIN, and appears after the
recorded proxy close. A later local RST has the sequence acknowledged by that
peer segment. These relationships identify a consistent late shutdown/reset
signature for 3,528 captured bytes. They do not identify encrypted application
content or authenticate a TLS close-notify. Every captured byte remains in the
physical totals. The retained tail alone cannot prove application consumption.

The 15 front edges have exact read agreement and 380 more socket-written bytes
than captured unique TCP payload: fourteen discrepancies of 24 bytes and one of
44 bytes. All have a peer reset in the retained tail. This is correlation with
reset, not proof that the missing bytes were discarded, nor a license to classify
them by their sizes. The archive has no corresponding independent write-submission,
system-call acceptance, kernel queue or discard record.

## Corroboration and its limits

The existing 823 backend shutdown cases account for 19,752 bytes. Together with
3,528 retrospectively identified bytes this exactly equals the aggregate backend
read excess of 23,280 bytes. The entire front write excess is 380 bytes.

All eight interruption socket exports are closed and balance front-read against
back-written and back-read against front-written. Their combined front count,
38,937,165 bytes, also equals the final socket expected count. These are useful
cross-export consistency checks but share the Node socket accounting boundary;
they do not independently establish kernel transmission or discard.

The archive reports 144,630 packets, zero kernel drops, and association of all
10,080 observed directions. Front packet accounting is exactly
43,187,309 IP bytes = 38,936,785 unique payload + 3,180 repeated payload +
4,247,344 header bytes. Back accounting is exactly 43,346,224 IP bytes =
38,960,445 unique payload + 11,231 repeated payload + 4,374,548 headers.
The complete observed-IP total also includes 431,983 local HTTP bytes.
Mapping completeness and zero collector drops support the capture boundary;
neither proves that bytes counted by a userspace socket were emitted.

The installed Node v24.19.0 `net.Socket.prototype.bytesWritten` getter was inspected
without traffic. Its implementation adds `_bytesDispatched`, `writableBuffer`
chunks and `_pendingData` (strings, buffers or writev data). The inspected getter
is retained as `node-bytes-written.txt`. That observable admits buffered pending
bytes and provides no per-write kernel acceptance or discard identity. This is
local implementation evidence, not proof of which internal state existed on the
15 archived sockets or of the container's exact runtime implementation.

## Exact missing observable and distinguishing control

To independently allocate the 380 bytes, retain a per-socket, ordered range ledger
at write submission, native completion/error and destruction, including writable
queue sizes; independently record kernel send/write return values (including
partial/error returns), TCP emitted/ACKed sequence ranges and bytes still queued or
discarded at RST. Correlate monotonic timestamps and socket identity with the
packet tuples/lifetimes. A write callback alone does not establish peer receipt;
acknowledged TCP bytes also do not establish application receipt. The ledger must
account separately for userspace pending, kernel accepted, wire emitted and
reset-discarded bytes, or explicitly leave the unavailable category unknown.

A future separately authorized bounded distinguishing control should hold a
known write pending, reset the peer before it can drain, and require the independent
ledger to predict the exact socket-versus-wire difference *before* comparison.
Pair it with a drained graceful-close control and a reset after the same write was
emitted. Use a second payload size so a fixed 24-byte allowance cannot pass. Remove
one captured payload range and duplicate/substitute a ledger event as negative
controls: these must remain failures rather than becoming shutdown classifications.
If the platform cannot expose the distinction, retain the gap as unknown and the
strict gate as failed. This describes the missing experiment, not permission to
run packet work under DEC-026.

## Consequence for design work

The missing observable blocks accepting the transport input, the both-hop forecast
and qualification/prototype GO under DEC-026. The interrupted run independently
fails to establish a complete semantic/deadline/application result; accounting for
380 bytes cannot turn it into qualification.

It does not erase measured semantic costs or prevent design-only analysis of a
semantic lower bound, discovery demand, deadline schedules or a stated memory
model. Those can reject an infeasible design or compare conditional alternatives
without claiming the missing transport input is known. A complete passing forecast,
session implementation or changed qualification threshold cannot follow from this
retrospective. All existing limits and independent review requirements remain.

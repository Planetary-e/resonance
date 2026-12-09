# DEC-026 bounded Darwin socket-disposition experiment

Owner authorization: next bounded native socket experiment, without blanket privileged tracing, other users' traffic, stopped workloads or a push.

Parent blocker: independent physical disposition of userspace socket write counts (historical joined-run front gap: 380 bytes). Observable: native send return ledger and socket-specific kernel queue/TCP counters under loopback drained and reset controls. Compare those with receiver counters/read totals. Keep queued/in-flight/unsent distinctions explicit and unavailable evidence unknown. No historical gap is reclassified by a new synthetic fixture.

Frozen controls before implementation: small drained writes of 24 and 44 bytes; a receive-window-stalled bulk write followed by (a) drain/graceful close, (b) reset while pending; reset before a write; reset after data was received. Bounded buffer/byte/time limits; fail if expected distinguishing behavior does not occur. No application workload, discovery-limit change, session code or qualification claim. Packet capture may be attempted only on loopback and the fixture port without elevated privileges.

Entry: clean `codex/dec026-measurement` at d84bc44; Darwin ARM64 27.0.0, installed clang/SDK present. A scoped unprivileged tcpdump attempt failed opening `/dev/bpf0` before collecting packets. Process inventory is sandbox-denied; no measurement process is started by this experiment. Existing cumulative blocker effort remains; quota/runtime model are not exposed in this worker, and no budget reset is inferred.

## Result

The native observer boundary is feasible for a bounded fixture. Linux counters
plus independent fixture capture distinguish unsent from emitted/unacknowledged
bytes. **The historical 380 bytes remain unknown. DEC-026 qualification is still
NO-GO.** No original desktop run was repeated or reclassified.

The existing isolated Docker image was available:
`dec026-local-capture:fixture`, image ID
`sha256:9ca3b272e9ad00005136f836d7ad22d7ee9cfd0f912dc1790234fe56f54ed98a`.
It ran Linux 6.12.76-linuxkit, Python 3.14.10. Eight controls retained 73 packets,
146 kernel filter matches and zero kernel capture drops. The filter match count
is the Linux loopback double observation; libpcap delivered 73 records. The
capture and all socket endpoints were confined to IPv4 127.0.0.1:49189 inside one
disposable container with no external network, host interfaces or published ports.
Only NET_RAW was added. No NET_ADMIN, drop rule, host permission or device change
was used. Captured payload was synthetic `x` data. The archive retains packet
sequence/ACK/flag/length metadata, not payload or an original pcap file.

| Linux control | Native accepted | Captured unique sent | Unsent before disposition | Result |
| --- | ---: | ---: | ---: | --- |
| Drain 24 B | 24 | 24 | 0 | application read all |
| Drain 44 B | 44 | 44 | 0 | application read all |
| Stalled write, then drain | 14,168 | 14,168 | 9,108 | pending bytes later emitted and read |
| Stalled write, then reset | 14,168 | 5,060 | 9,108 | 9,108 accepted bytes never emitted before teardown |
| Different accepted size, then reset | 8,192 | 5,060 | 3,132 | independently different residual |
| Delayed ACK | 512 | 512 | 0 | initial outstanding count 512 and one unacked segment |
| Reset before write | 0 | 0 | 0 | native send error |
| Reset after emission/read | 44 | 44 | 0 | reset alone does not imply a write gap |

The initial delayed-ACK snapshot has `outq=512`, `notsent=0`, one unacked
segment, `bytes_sent=512`, and no payload ACK yet. The initial stalled-bulk
snapshot separately contains 12,144 outstanding bytes, of which 9,108 are
unsent and 3,036 emitted/unacknowledged. After the delayed ACK is processed,
its pre-disposition snapshot has no outstanding bytes. This distinguishes
unsent, unacknowledged and application-unread data rather than labeling all
queued bytes unsent.

For every established pre-reset snapshot, accepted native send bytes equal
payload bytes ACKed since connection establishment plus `SIOCOUTQ`; `SIOCOUTQNSD`
agrees with `TCP_INFO.tcpi_notsent_bytes`. Final `tcpi_bytes_sent` agrees with
captured total payload, `tcpi_bytes_retrans` with repeated captured sequence
payload, and their difference with unique captured payload. Zero-window repeated
segments occurred and remain accounted for. The receiver's independent kernel
receive counter and application read total agree on drained controls. SYN-related
counter baselines are observed, never assumed to be zero or one.

After reset the Linux TCP state is CLOSED but the socket still reports its
9,108/3,132 unsent bytes until local close. Thus a CLOSED socket or a close callback
is not proof of a zero queue, and `outq` must not be interpreted as a cumulative
counter of discarded bytes. The exact never-emitted amount here is established by
the independent accepted-send ledger and complete fixture capture through teardown,
with the unsent counter predicting that amount beforehand. Kernel memory release
after local close is not sampled.

## Darwin observation

The C fixture compiled with clang `-Wall -Wextra -Werror -O2` and completed seven
controls on Darwin ARM64 27.0.0. It records each native `send` result/errno,
`SO_NWRITE`, and public `TCP_CONNECTION_INFO` state, `tcpi_snd_sbbytes`, transmitted,
retransmitted and received byte counters. All getters succeeded and both queue
counters agree in every snapshot. Small drained writes of 24/44 B and a bulk drain
had exact sender/receiver/read agreement. Reset-before-write returned EPIPE.
Reset-after-read had all 44 bytes received and no pending queue.

One bulk-reset control accepted 130,656 bytes and reported 114,324 transmitted,
114,324 received by the peer kernel, and 16,332 still in its send buffer. The queue
remained 16,332 with CLOSED state after reset. The smaller bulk-reset control
emitted all 16,384 bytes before reset, and the bulk-drain setup accepted only
65,328 bytes before EAGAIN and had already emitted them when sampled. These names
do not establish that each Darwin bulk setup was stalled. No new tuning round was
used to force a desired Darwin result.

The inspected public Darwin connection-info struct exposes a combined send queue
explicitly including in-flight data, not a separate not-sent byte field. Without
host packet access this fixture does not independently separate unsent from in-flight
bytes. Linux supplies that distinguishing proof. Darwin observations corroborate
that combined queued bytes can remain on a CLOSED socket, with the narrower stated
boundary. Initial sandbox socket bind was denied; scoped elevation ran only this
compiled loopback fixture. The BPF capture attempt remained unprivileged and failed.

## Reproduction and distinguishing negatives

Read-only audit of all archived evidence, without sockets or capture:

```sh
python3 docs/handover/2026-12-05/dec026-darwin-socket-disposition/audit.py
```

This reconstructs packet sequence coverage from the retained metadata, checks the
native/capture/receiver conservation relationships, and rejects **22 negative
controls**: omitted captured data packets, duplicated accepted-write ledger entries,
and conflicting independent unsent counters. A missing capture segment cannot be
converted to a shutdown allowance. The different-sized residual controls also
exclude a fixed 24-byte or 44-byte allowance.

Live Linux reproduction from the repository root, using the existing image only:

```sh
fixture_dir="$PWD/docs/handover/2026-12-05/dec026-darwin-socket-disposition"
docker run --rm --network none --cap-drop ALL --cap-add NET_RAW \
  --read-only --tmpfs /tmp:rw,noexec,size=16m \
  --mount "type=bind,src=$fixture_dir,dst=/fixture,readonly" \
  dec026-local-capture:fixture python3 /fixture/linux.py
```

The Linux script uses native Python socket send calls (no JS write wrapper), two
socket-specific ioctls and TCP_INFO. The current Linux ABI offsets are checked by
minimum returned size, ioctl agreement and independent packet/receiver controls;
this is not a portable version-independent TCP_INFO decoder. Each wait is capped
at two seconds. A missing expected delayed-ACK or queue condition fails the run;
do not relax assertions to accept a different scheduling outcome. Loopback offloads
were not modified: these claims concern captured TCP sequence payload, not a
production physical NIC packetization/header-cost forecast.

Native Darwin reproduction, writing only a temporary executable:

```sh
clang -Wall -Wextra -Werror -O2 \
  docs/handover/2026-12-05/dec026-darwin-socket-disposition/darwin.c \
  -o /tmp/dec026-darwin-socket-disposition
/tmp/dec026-darwin-socket-disposition
```

`first-checker-failure.txt` retains the initial Linux checker assertion failure:
the checker had assumed a receive counter baseline of one. It was corrected to
measure the receiver baseline explicitly. The next seven-control result is retained
as `linux-preliminary-result.json`; its two large request sizes accepted the same
number of bytes, so it did not provide a distinct residual. The final eight-control
run changes the second request to 8,192 bytes and adds the explicit delayed-ACK
control. These are bounded control corrections, not repeated product experiments.

## Application to DEC-026

This establishes an independently checkable **prospective** socket/capture boundary
on the synthetic Linux fixture. It does not show which Node userspace writes entered
the kernel in the historical run. A real observer would still need exact socket and
lifetime correlation, native submission/partial/error completion evidence, and
pre-destruction counter sampling joined to independently retained packet ranges.
A JS `write` wrapper cannot supply that native oracle. Packet capture alone cannot
recover a historical userspace submission or discard ledger. The original 380-byte
allocation, semantic completeness, deadlines, full transport forecast and qualification
remain open; no session implementation or campaign follows from this control.

No product/source behavior changed. Validation: clang warnings-as-errors build,
seven native Darwin cases, eight isolated Linux cases, read-only archive audit and
22 distinguishing negatives passed. No push. Independent review of this evidence
has not yet occurred. Existing cumulative blocker history and usage limitations
remain unchanged.

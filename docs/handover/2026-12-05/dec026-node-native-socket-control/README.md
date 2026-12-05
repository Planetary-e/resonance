# DEC-026 real Node/native socket control

Owner-approved native-observer follow-up to 44ceabb. Parent blocker: whether a
real Node net.Socket/libuv pending write can be independently separated into
kernel outstanding/unsent and captured emitted bytes. One stalled Node write
followed by reset and one followed by drain, inside the existing isolated Linux
fixture image only. No desktop workload, second desktop, host tracing or network.
Observe the Node socket's actual file descriptor with a native helper, and capture
only 127.0.0.1:49189 inside the disposable NET_RAW-only container. Do not equate
Node writableLength or bytesWritten with native syscall acceptance. No historical
380-byte reclassification or qualification claim. Fixed 1 MiB synthetic write,
small native send/receive buffers, bounded waits; fail if expected pending state
or independent byte agreement is absent. Stop on platform/access blockers.

## Result

The real Node/libuv control passes. **A Node socket can count the full submitted
write while most bytes have not entered the kernel, then retain that count after
a reset and queue cleanup.** This closes the Python-versus-Node *synthetic control*
gap; it does not allocate the historical 380 bytes.

The existing historical image `dec026-local-capture:desktop-e4a90d4` supplied Node
v24.19.0, native compiler, Python and Linux 6.12.76-linuxkit. Its immutable image ID
is `sha256:7bfc9f717d24132bfeb6e4dbb4acc0aa7534ef538ce4c954860bd22a59517cb8`.
No code from the desktop workload was run. Two actual `net.Socket` connections
wrote the same synthetic 1 MiB buffer under backpressure. Node's real writable
and libuv paths were used; its write function was not wrapped or replaced.

| Observation | Reset control | Drain control |
| --- | ---: | ---: |
| Node submitted / `bytesWritten` at stall | 1,048,576 | 1,048,576 |
| Node `writableLength` at stall | 1,048,576 | 1,048,576 |
| Native kernel outstanding / unsent at stall | 12,288 / 12,288 | 12,288 / 12,288 |
| Kernel ACKed payload at stall | 4,096 | 4,096 |
| Kernel-admitted total reconstructed at stall | 16,384 | 16,384 |
| Not yet kernel-admitted at stall | 1,032,192 | 1,032,192 |
| Captured unique final payload | 4,096 | 1,048,576 |
| Application read | 0 | 1,048,576 |
| Node callback after shutdown | error | completed |
| Final Node `bytesWritten` / `writableLength` | 1,048,576 / 0 | 1,048,576 / 0 |

Both initial Node `write` calls returned false. The pre-disposition callback was
pending, rather than a claimed successful write. For the reset connection the
Node-minus-capture gap is exactly **1,044,480 B = 1,032,192 not yet kernel-admitted
+ 12,288 kernel-unsent B**. For the drained connection this final gap is zero.
No byte allowance is inferred from common TLS or shutdown lengths.

## Independent native and packet boundaries

The C helper observes inherited descriptor 3, explicitly supplied by Node's child
spawn from the actual connected `socket._handle.fd`. This is a duplicate of that
socket's open file description, not a separately connected socket or guessed FD.
Its one initial configuration sets a small native SO_SNDBUF. Later calls only
read socket-specific `TCP_INFO`, `SIOCOUTQ` and `SIOCOUTQNSD`; they never attach to
another process or inspect another socket. It compiles against the image's native
Linux headers, checks the returned struct size and ioctl/not-sent agreement.
The helper's descriptor is closed at child exit before the receiver initiates
reset/drain. Node's FD access is experimental and is not proposed as a production API.

The kernel-admitted figure uses native payload ACK count (subtracting the observed
connection baseline) plus native outstanding count. The previous direct-send
control validates this boundary against actual syscall return counts. The Node
fixture does **not** trace every libuv syscall or partial native return. It measures
current kernel state independently of the Node write counter. That distinction
remains relevant to designing a production submission/discard ledger.

Packet evidence comes from an independent AF_PACKET socket bound to `lo` in the
same isolated container. Its ETH_P_IP filter and parser accept only IPv4 TCP
127.0.0.1:49189 and fail on unexpected IP traffic. The collector retained **549
packets**, matching its PACKET_STATISTICS count of **549, zero drops**. No outgoing
duplicates were delivered for this protocol-bound socket. Retained metadata
reconstructs complete sequence payload coverage for both directions of both
connections. Receiver reset is present independently. Final kernel transmitted
and repeated-byte counters agree with captured unique/total/repeated payload in
the drained case; the pre-reset counters agree in the reset case, where no later
payload is captured. Original pcap/payload data is not archived; sequence, ACK,
flag and length metadata is retained.

The first two attempts stopped at tcpdump startup, before any Node connections:
Debian tcpdump's privilege-drop path requires setgroups even with `-Z root`, which
fails under the intentionally retained NET_RAW-only capability set. Both failure
traces survive. No additional capabilities were granted. The successful attempt
uses the raw packet collector instead. The container has no external network,
host interface, published port, NET_ADMIN or blanket tracing. Its executable /tmp
is a bounded disposable tmpfs needed for the native helper, and both source mounts
are read-only. Loopback offloads were not modified; this is a TCP payload sequence
control, not a physical NIC/header-cost forecast.

## Reproduction and limits

Read-only audit (no process, network or socket creation):

```sh
python3 docs/handover/2026-12-05/dec026-node-native-socket-control/audit.py
```

It checks both retained controls and rejects eight negative mutations across
Node counts, independent unsent fields, outstanding counts and omitted captured
data packets. The successful live measurement was followed by these offline
checks; equivalent fail-closed checks are included in the live runner.

Live reproduction, using the existing image only:

```sh
fixture_dir="$PWD/docs/handover/2026-12-05/dec026-node-native-socket-control"
previous_dir="$PWD/docs/handover/2026-12-05/dec026-darwin-socket-disposition"
docker run --rm --network none --cap-drop ALL --cap-add NET_RAW \
  --read-only --tmpfs /tmp:rw,exec,size=16m \
  --mount "type=bind,src=$fixture_dir,dst=/fixture,readonly" \
  --mount "type=bind,src=$previous_dir,dst=/previous,readonly" \
  dec026-local-capture:desktop-e4a90d4 python3 /fixture/run.py
```

Native compiler warnings are errors. Node control lifetime is capped at five
seconds, socket/IPC/drain waits are bounded, and the runner fails if the pending
state, independent counts or full captured coverage differ. It imports the earlier
packet metadata parser from the read-only prior fixture. It does not import/run a
desktop, relay or other project runtime. Native observer process-spawn overhead
and descriptor duplication can affect timing; neither is qualified for production
or claimed timing-neutral. No observer overhead limit is inferred.

The real Node counterexample disproves using bytesWritten as independent evidence
of kernel admission/emission or using a cleared writableLength to retroactively
claim the bytes were sent. It supports a prospective independently observed
kernel/socket boundary. The historical workload lacks these snapshots and native
submission/discard evidence, so the **original 380 bytes stay unknown**. No old
packet discrepancy, capacity attribution, deadline or full product qualification
is repaired. No session implementation or campaign follows from this control.

Only synthetic fixture/evidence files changed. No push. Independent acceptance
review has not occurred. Cumulative blocker history remains; per-agent quota and
runtime model/effort are not exposed in this worker.

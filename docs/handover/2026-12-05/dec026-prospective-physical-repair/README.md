# DEC-026 prospective physical-edge measurement repair

Owner-authorized bounded prospective repair, based on 9d757e3. Historical 380 bytes
remain historical. No full workload/campaign or threshold change.

Parent blocker: actual integrated proxy API writes can include un-emitted libuv
and kernel bytes. Observe the actual proxy descriptors independently through a
small opt-in native Linux TCP_INFO/ioctl addon, with terminal sampling immediately
before Node closes the handle. No descriptor duplication, child process per socket,
privileged tracing or extra traffic. Retain the existing API boundary alongside
native counters, with explicit capture reconciliation and no residual allowances.

Frozen controls: normal drain, held backpressure then peer reset, local abort with
pending writes, FIN/reverse-tail ordering, missing-native/duplicate/wrong-counter
and omitted-packet falsifications. Use isolated existing Linux image/NET_RAW-only
capture for live tests; host-native counters or fail-closed unsupported behavior.
Keep all original K/DEC limits and diagnostic independence. Native observation is
optional and never silently falls back when explicitly required. Record overhead,
source identity and any unresolved receive/FIN ambiguity before any measured smoke.

## Result and go/no-go

**Ready for one fresh instrumented development smoke on Linux, subject to the
same strict gates.** This does not accept a forecast or repair the historical
380 bytes. The sampler directly measures the actual proxy descriptors; its
outputs are joined to the final published API counters and independent capture.
A held-out post-close kernel send is deliberately rejected. Any such mismatch,
missing observation, ambiguous FIN ordering or association remains NO-GO.

The native observer is a small Linux N-API module compiled against the running
Node headers. It reads TCP_INFO, SO_COOKIE and three socket-specific queue ioctls.
It neither duplicates descriptors nor writes to them and starts no subprocess per
connection. The cookie is checked in memory and never exported. Only evaluator
proxy instances wrap their own teardown; no global socket prototype is patched.
Observation calls and hot observation time are retained separately. Module load,
export and reconciliation are excluded from that submetric and remain part of
observed wall time. This is not a claim of timing neutrality.

The normal evaluator remains disabled unless both explicit native observer/export
environment variables accompany the existing session-preflight smoke. Non-smoke
modes refuse them. Missing/failed native data cannot silently fall back to API
subtraction. The actual published frontend/backend read/write counters must equal
the at-destroy API snapshot, and authoritative/lifecycle totals must agree. Known
read-but-not-forwarded API differences are retained as diagnostics rather than
silently removed from physical costs. Application outcomes and all targets remain
independent and unchanged.

The stop barrier now joins both frontend and backend handles, including concurrent
stop callers, before final records are published. Listener closure by itself did
not cover backend close completion. The evaluator snapshots after that barrier.
Its opt-in export runs after cleanup even when the evaluator fails; absent exports
and missing local HTTP observations still fail capture association.

## Live evidence

`controls.json` retains sanitized inputs and results. The native addon SHA-256 in
the tested Linux image was
`769783b1ab17913b98843bc68275769c3309bc9f63d002b32a408f876c42283a`.
The original dependency image used Node 24.19.0, Linux 6.12.76 ARM64, Python and the
existing native compiler/libpcap tools. Source dependencies built with the exact
unchanged lock; no installation or download was required.

- Normal drain: 65,536 bytes forward and 44 bytes returned after peer FIN both
  reconcile exactly on both proxy edges. Received FIN occupies one Linux receive
  sequence byte and is normalized from independent packet metadata.
- Backpressure + peer reset: native transmit count predicts only 4,096 emitted
  backend bytes while the API counted 1,891,685. The independently captured gap is
  **1,887,589 un-emitted API bytes**. The frontend native receive count is
  4,194,304 bytes; 2,237,083 were not read by the API, exactly corroborated by
  SIOCINQ in ESTABLISHED state. Other TCP states retain SIOCINQ as diagnostic only.
- Local abort without later peer drain also reconciles both edges. Teardown can
  discard bytes already read or queued; complete physical capture includes them
  at the edge where they actually occurred.
- Held-out local abort **then peer drain** starts reading only after the actual
  native terminal observation/handle close. The kernel then emits queued bytes
  after that observation. The checker returns `native_sent_capture_mismatch`.
  This is the intended falsification and a real limit of this observation point,
  not an allowance or a positive physical qualification.

Those four bounded controls captured **1,310 packets with zero kernel drops**.
Their loopback offloads were unchanged, so their claim concerns TCP sequence bytes,
not physical NIC packetization or a header-cost projection.

The actual two-hop private WSS search control additionally uses MTU 1,500 with
TSO/GSO/GRO disabled and verified, exactly as the existing integrated packet
contract requires. **294 packets, zero drops, 20/20 directions, five connections**
reconcile against the actual native proxy observations. Its workload-facing edge
cost is 91,047 IP bytes; 91,311 artificial proxy-back IP bytes remain separate.
All 182,358 observed IP bytes are preserved. No semantic/model or full workload
qualification follows from this control.

The raw Python AF_PACKET prototype dropped 85 burst packets and was rejected.
The integration path uses the established tcpdump/libpcap collector with a bounded
4 MiB buffer. Debian tcpdump needs the prior runner's container-local SETUID/GID
capabilities for its privilege-drop path. NET_ADMIN is used only to set/verify
loopback MTU/offloads. No host interfaces, other users' traffic, external network
or broad privileged tracing are used. Automatically created down/unaddressed
Linux tunnel devices are permitted; any active non-loopback interface is refused.

## Independent checks and retention

Eight focused observer/teardown tests pass. The affected composed host suites pass
35 tests, with the Linux-only native WSS test skipped on Darwin; that test passes
in the isolated Linux control above. The project TypeScript build passes. Six
Python tests exercise 24 negative mutations, including sent/retransmit/receive
counters, FIN/RST/time ordering, missing evidence and every published ledger field.
Additional mutations over retained actual WSS inputs reject +1 authoritative,
backend-read and frontend-written values, a missing packet and injected payload
inside purportedly header-only evidence. Python `-O` is rejected at import, and
`--execute` rejects a nonempty output directory before a workload starts.

Retained packet metadata contains only Ethernet/IP/TCP headers, lengths and
kernel timestamps. It contains no TCP payload bytes, HTTP bearer token, plaintext,
TLS ciphertext prefix or HMAC material. The raw pcap and synthetic workload/key
state remain ephemeral inside the container; only sanitized packet metadata,
closed edge exports, evaluator artifacts/logs and the native binary are retained.
The checked read-only parser can reconstruct its counting input from this metadata.

Infrastructure/authoring failures are not acceptance evidence: initial exact-lo
inventory checks rejected Linux's down fallback devices; the raw collector dropped
packets; a pre-barrier local-abort export was incomplete; read-only Vitest bundle
cache startup failed before traffic. Its in-memory runner fixes that prerequisite.
One Docker launch stalled before a container appeared and was terminated; later
launches explicitly disabled pulls and had owned names/host bounds. No historical
run was changed or reclassified. Prior cumulative blocker effort remains, and no
per-agent quota/budget reset is inferred.

Read-only receipt audit:

```sh
python3 docs/handover/2026-12-05/dec026-prospective-physical-repair/audit.py
python3 -m unittest discover -s packages/eval/scripts -p test_native_edge_reconciliation.py
```

## End-to-end entrypoint and prerequisites

Run from a committed checkout. The default command builds/checks the Linux fixture
only and **does not start a smoke or packet capture**:

```sh
scripts/run-dec026-native-preflight.sh --check
```

The wrapper requires local Git, tar and Docker. It archives the exact commit,
reuses the existing desktop dependency image, requires the full package lock to
match, builds TypeScript, and reconstructs the original Git commit/tree identity
inside the image before runtime. It prints candidate, output and build-log paths
before execution, including when a later smoke exits nonzero. The prerequisite
check compiles/loads the native observer and imports the actual Linux core
packages without downloads. The quantitative desktop fixture uses the existing
fixed normalized embeddings; the separate real cached-model/inference requirement
remains unfulfilled by this measurement.

For a branch with the owner's patched ws lock, select its matching prebuilt image:

```sh
DEC026_NATIVE_BASE_IMAGE=dec026-local-capture:patched-ws-8.23.1 \
  scripts/run-dec026-native-preflight.sh --check
```

The original base remains the default for this older dependency branch. A mismatched
lock is refused. No registry pull is attempted. With the reviewed instrument and
current authorized candidate, the explicit execution command starts exactly one
12-publication/six-operation development smoke with the unchanged 600-second
observation limit and normal deadlines/windows:

```sh
scripts/run-dec026-native-preflight.sh --execute
```

Use the patched-image environment variable when its lock is present. Every
execution requires a fresh empty receipt directory. Native exports, complete
socket/lifetime association, both proxy legs and local HTTP are checked; all
captured directions must be consumed. Workload-facing front+HTTP IP bytes and
artificial proxy-back bytes are reported separately. An evaluator failure or any
physical discrepancy returns nonzero and preserves the evidence. A successful
physical-input diagnostic still does not accept K1–K8 or a transport forecast.
No full campaign, stopped workload, release or production routing change is made.

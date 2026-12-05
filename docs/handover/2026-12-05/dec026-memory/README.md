# DEC-026 transport memory control

The integrated evaluator checks 2 GiB for the combined process tree as well as application RSS, and 512 MiB per relay. The historical Linux peer preflight reached 2,038,730,752 B aggregate, leaving 108,752,896 B (103.7 MiB) below that aggregate threshold. The workload and baseline RSS can change. [Historical peer result](../../2026-12-04/dec026-peer-run/result.json)

Each arm starts a fresh Node process with both endpoints of trusted WSS connections. It samples before connecting, after opening all connections, and after 8 KiB and two 512 KiB echo waves. Every socket transmits in each wave. The active limit bounds concurrent messages. Two runs per arm use opposing orders, without forced garbage collection. Table entries take the larger observed peak over the baseline RSS for the arm. Units are MiB.

| Open pairs | Active transfers | Linux after open | Linux peak loaded | Darwin peak loaded |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 0 | 0.9 | 0.9 | 0.0 |
| 8 | 8 | 2.7 | 66.8 | 67.3 |
| 32 | 8 | 7.4 | 128.0 | 136.9 |
| 32 | 32 | 9.4 | 171.4 | 184.1 |
| 64 | 2 | 12.4 | 167.4 | 190.0 |
| 64 | 8 | 12.2 | 178.7 | 196.7 |
| 64 | 64 | 12.7 | 289.1 | 322.2 |

Eight pairs with eight active transfers fit the historical 103.7 MiB of headroom under simple addition on both platforms. On Linux, 32 open pairs with eight active transfers exceeded that headroom even though only 7.4 MiB was observed for opening them. Over time, every connection saw large frames. A cap on outstanding transfers alone cannot justify an idle-socket memory estimate for that use.

These are transport stress observations in one process. They include echo data, allocation behavior and TLS state, and exclude application crypto, admission verification, multiplexing and distributed process heaps. Adding the observed increase to an earlier combined peak is a sensitivity calculation. Passing the design forecast still requires bounds on retained connections, bytes and pending obligations across all participating processes, plus a matched baseline. The captures do not establish a sustained load or a hard RSS upper bound.

Run `node scripts/dec026-wss-memory-control.mjs` from the repository. The Linux arm used the existing isolated desktop image `sha256:7bfc9f717d24132bfeb6e4dbb4acc0aa7534ef538ce4c954860bd22a59517cb8` with networking disabled except loopback. Node 24.19.0 and ws 8.21.3 were used on both systems. [Linux measurements](linux.json) · [Darwin measurements](darwin.json)

## Locked ws 8.23.1

The same control on Node 24.19.0 gave the following peak RSS increases in MiB with the verified 8.23.1 package. At eight open pairs and eight active transfers, the Linux increment still fits the historical 103.7 MiB margin. At 32 pairs and eight active transfers, it exceeds that margin. A matched application run is required to establish the actual baseline.

| Open pairs | Active transfers | Linux peak loaded | Darwin peak loaded |
| ---: | ---: | ---: | ---: |
| 0 | 0 | 0.9 | 0.0 |
| 8 | 8 | 67.0 | 67.4 |
| 32 | 8 | 129.9 | 133.0 |
| 32 | 32 | 173.1 | 177.9 |
| 64 | 2 | 167.3 | 184.1 |
| 64 | 8 | 182.9 | 201.8 |
| 64 | 64 | 288.0 | 319.6 |

The single trusted WSS search measured 14,774 B of setup across three entry connections and 9,842 B across two destination connections. These endpoint observations do not measure transport retransmission or desktop traffic. [Linux RSS](linux-ws-8.23.1.json) · [Darwin RSS](darwin-ws-8.23.1.json) · [WSS setup](setup-ws-8.23.1.json)

## Matched distributed WSS control

Twelve independent Node processes represented four desktops, three entries and five destinations. Both arms authenticated the same loopback TLS endpoints, used the same routes and first warmed every pair with an 8 KiB transient echo. Each measured arm echoed 8 KiB, 512 KiB and 512 KiB per pair with at most two exchanges outstanding. The transient arm opened and closed WSS per exchange. The retained arm kept its sockets open across the three waves. Received bytes and byte-exact echoes were verified. Each arm ran twice in fresh processes on Linux, Node 24.19.0 and ws 8.23.1. [Measurements and source hash](distributed-ws-8.23.1.json)

| Simultaneously eligible routes | Transient peak increase above warm baseline | Retained peak increase | Difference across observed arms |
| --- | ---: | ---: | ---: |
| 8 frontend and 6 backend | 83.83–89.92 MiB | 97.86–97.88 MiB | 7.94–14.04 MiB |
| 12 frontend and 9 backend | 122.84–124.66 MiB | 140.99–160.08 MiB | 16.32–37.24 MiB |

The comparison charges buffer allocation and TLS work to both arms. It indicates that adding the whole single-process retained-socket increment to an application already serving equivalent transient traffic can overstate the difference. Measurements cover simultaneous endpoint RSS sampled every 10 ms plus wave boundaries. Each arm recorded 9–16 samples. Per-process lifetime high-water sums are retained separately. The experiment has ordinary WSS echo traffic, two active exchanges, no private-session state, and no application memory pressure or backpressure workload. These observed differences cannot bound other schedules, socket sharing, platforms or future authentication state. The earlier single-process stress results remain separately applicable to their own controls.

The integrated resource evaluator at 73f433a registers each new desktop pair only after both desktops initialize, publish, and wait a full minute. The aggregate IPC monitor starts after relay startup and stops before the quiet window, replay and content stages. It does sample again immediately before shutdown. Its reported startup maximum is updated from the same samples as its aggregate maximum. The frozen 65.84 MiB is the margin below the limit for those samples. Actual headroom throughout the run is unknown.

A prospective independent Linux sampler reads the dedicated evaluator process group plus observed descendants from procfs, from launch through evaluator exit. It includes processes before application readiness, distinguishes PID reuse for descendants and does not request telemetry over application sockets. It records sample count, measured maximum gap, scan duration, observed peak and errors. It excludes the external supervisor and capture process. Sequential procfs scans and periodic samples can miss brief peaks, exited processes and previously unseen detached orphans. No historical RSS values have been changed. The Linux control observes two real unready processes with at least 64 MiB resident between them. The membership control excludes unrelated siblings and reused identifiers.

The six-operation capture used four desktops. Their last individual samples ranged from 165,634,048 to 189,374,464 B. The combined relay-ready sample, including the evaluator parent, was 1,446,617,088 B before any desktop pair became ready. The burst evaluator can open sixteen desktops. Multiplying the smallest of four final desktop readings by sixteen already gives 2,650,144,768 B. This is a scale warning, not a simultaneous observation or lower bound for sixteen processes.

The distributed control runs with `node scripts/dec026-distributed-wss-memory.mjs` on Linux using the repository dependencies and fixture certificates. The procfs controls run with `python3 -m unittest discover -s packages/eval/scripts -p 'test_native_tree_memory.py'`.

## Identity encryption scratch memory

Both implementations derived the same 32-byte key on all twelve calls with a fixed public UTF-8 passphrase containing a zero byte and a 16-byte salt. Both used Argon2id, 65,536 KiB, three passes and one lane. In four fresh Linux processes on Node 24.19.0, the WASM processes retained 129.86–130.81 MB of total RSS 150 ms after each call. The native processes retained 47.96–50.34 MB. The largest sampled native RSS during a derivation was 117.44 MB. The native implementation still allocates the working memory required for password derivation. Values are decimal MB and include the worker's baseline. The parent sampled procfs every five milliseconds, which can miss shorter peaks. [Recorded arms](identity-kdf-linux.json)

The experimental native implementation in 7888246 opens identities exported by the existing WASM implementation and vice versa. The tests exercise Unicode, an embedded zero byte, empty and incorrect passwords, and the original v2 envelope. The default continues to use WASM. The native backend requires the Node crypto Argon2 API and fails if explicitly selected on an unsupported runtime. Concurrent unlocks can move work onto the Node worker pool. Real configured process-tree memory and operation deadlines require separate evidence.

Run the primitive comparison in an isolated Linux checkout with installed dependencies using `node scripts/dec026-identity-kdf-memory.cjs`. Its fixture-key digest belongs to the public control input. The experiment does not read identity files.

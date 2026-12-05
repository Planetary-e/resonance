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

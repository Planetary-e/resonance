# Blind issuance and delayed proxy acceptance

The four-desktop startup control closed all physical connections. Its remaining relay semantic errors involved four connections made during bootstrap. On three, the desktop observed its TCP socket close before the evaluator's JavaScript proxy processed the accepted socket. On the fourth, the desktop observed authorized TLS and no WebSocket open, while the relay installed its WebSocket observer and recorded zero DATA messages. The original semantic result stays failed. [Startup receipt](../dec026-setup-only-16fa74e/README.md)

The evaluator hosts all eight TCP proxies on the thread that provisions the desktop wallets. Four concurrent roles can each schedule eight genuine blind-token operations on that thread. An independent process connected to a loopback listener on the same thread while four wallets each obtained eight unique tokens. The order of the four arms was batch, cooperative, cooperative, batch. The cooperative arm uses the evaluator's shared queue, admits one token per wallet turn and yields to socket I/O between operations. The issuer, scope, cryptography and token count were the same. No grant or key was recorded.

| Arm | Time to issue 32 tokens | Returned TCP probes | Longest TCP response | Responses over the 2 s discovery timeout |
| --- | ---: | ---: | ---: | ---: |
| Batch 1 | 7.704 s | 11 | 7.652 s | 8 |
| Cooperative 1 | 7.707 s | 292 | 0.238 s | 0 |
| Cooperative 2 | 7.728 s | 291 | 0.227 s | 0 |
| Batch 2 | 7.730 s | 11 | 7.679 s | 8 |

The probe process capped outstanding connections at eight, counted scheduled ticks skipped at the cap, and waited for every offered connection to finish. All offered probes returned successfully. The control demonstrates a mechanism that can stall a live proxy past the discovery deadline. The original Linux trace lacked per-token timestamps, so attribution of each of its four connections to a particular issuance remains open. This comparison used macOS ARM64 and Node 24.19.0. [Complete counts and timings](probes.json)

Run `node --import tsx scripts/dec026-issuer-loop-control.mjs` to repeat the bounded comparison.

## Independent entry draws

The fixture chooses one of three entries independently for each fresh route. Reserving average demand for each entry leaves tails that matter under concurrency. With 35 fresh three-unit RPCs for one modeled mailbox operation, the probability of exceeding an initially empty entry's 60-unit allowance somewhere in the three-entry set is 0.3274%. Adding one five-RPC search raises it to 2.8655%. Two such mailboxes require 210 units against 180 total, so a refusal is unavoidable if they finish in the same fixed windows. Which user operation would fail depends on the refused RPC and quorum. These probabilities concern relay demand only.

With independent, successful contact promotion within a single publication, three RPCs to one destination can charge an entry once per application exchange plus two units the first time that entry is used. Enumerating all 27 entry sequences and convolving the five independent destinations bounds one healthy publication at 25 units on any single entry. The current startup control retains its conservative 45-unit reservation. The calculation excludes refresh, faults, retries, extra observers, unrelated work and window resets. The actual four-desktop control observed 20 background mailbox RPCs in addition to the initial placements. [Complete scenarios](entry-headroom.json) · [Measured startup demand](../dec026-setup-only-16fa74e/demand.json)

Run `python3 scripts/dec026-entry-window-demand.py` to reproduce the integer enumeration and its negative controls.

## Timing the signing primitive

The bundled evaluator can use OpenSSL for the issuer's blinded private operation and public verification. The existing Privacy Pass client still generates and blinds each request, finalizes the signature, and the original scoped verifier checks the resulting token. The change is confined to the evaluator's in-process wallet fixture. The original source launcher retains SDK issuance.

Eight fresh requests each passed through both issuers with alternating measurement order. All eight blinded signatures matched byte for byte, and all eight final tokens verified with distinct spend identifiers. SDK issuance took 210.48–214.05 ms against 0.52–1.88 ms for the checked native path. Client blinding took 15.95–25.93 ms and finalization took 3.40–4.13 ms. These timings are from macOS ARM64, Node 24.19.0. They quantify signing only. The Linux startup and foreground workload must supply their own elapsed and resource measurements. [Timing rows](native-signer.json)

The pinned SDK rejects an all-zero representative. The fixture delegates that edge case to the SDK. Independent controls exercise an out-of-range value, the identity representative, corrupted key pairing, a wrong truncated issuer identifier, invalid request length, and final verification under a different key. Run `node --import tsx scripts/dec026-fixture-signer-control.mjs` to repeat the timing comparison. The source change is `f2d7442`. [BlindSign specification](https://www.rfc-editor.org/rfc/rfc9474.html#section-4.3)

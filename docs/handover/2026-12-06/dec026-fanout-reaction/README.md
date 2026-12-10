# Two-leg fanout reaction observer control

Standalone fixture, no product changes. Six WSS arms passed 90 named checks plus protocol/store/closure assertions on Node 24.19.0 (Darwin). The source-hashed [result](result.json) records sanitized timings, byte counts and logical ordinals only. All 36 fresh TCP/TLS proxy streams closed naturally with both FIN/end and close observed, zero errors/residue/forced cleanup, and cross-direction API/data/write equality. No packet capture or native workload ran.

## Observation

Each two-client fanout arm sends the same three 64-byte cells to both independently keyed clients: dummy, chosen valid wake, identical replay. Only the addressed client recognizes the valid MAC, unexpired wake and unseen sequence, and performs one original signed mailbox fetch followed by one targeted signed ACK. The other client reacts to neither valid nor replay cell. Both receive identical cell payloads; the complete traffic traces differ because the recipient reacts.

The matched pull arm begins an ordinary signed fetch for every client after the same nominal second-tick event (60 ms after connections are ready). The target then sends its original ACK. This matches the stored request, target, original application bodies and event ordering; it does not equalize connection setup or demonstrate equality of timing distributions. Two-client arms reverse the chosen target. Single-client arms remove any ambiguity about the sole reacting client.

| Mode | Clients | Target ordinal | Reaction RPCs by client | C→E reaction encrypted stream bytes by client, both directions |
| --- | ---: | ---: | --- | --- |
| pull | 2 | 0 | [2, 1] | [140828, 70411] |
| fanout | 2 | 0 | [2, 0] | [140826, 0] |
| pull | 2 | 1 | [1, 2] | [70414, 140821] |
| fanout | 2 | 1 | [0, 2] | [0, 140821] |
| pull | 1 | 0 | [2] | [140829] |
| fanout | 1 | 0 | [2] | [140828] |

A client-facing entry-edge observer can distinguish the reacting origin from socket counts/opaque TLS byte volume without decrypting the application payload. The loopback transparent proxies expose distinct IPv4/IPv6 frontend origins; both clients remain in one process on one host. The entry server itself sees proxy loopback peers. Each individual encrypted reaction request/response is fixed-padded, so this control uses the number of reactions, not a plaintext type or scope field, to distinguish clients.

The destination receives signed scope-bearing fetch/ACK bodies over fresh entry-origin connections, with no client-origin payload field. Destination payload knowledge alone does not supply client network identity. Combining its chosen-wake/scope knowledge with client-facing traffic observations associates that scope with the reacting origin in this bounded fixture. This requires combined observers or chosen-event knowledge; it is not shown for an isolated passive destination.

Crucially, the matched pull baseline already associates the recipient through its targeted ACK: target has two RPCs, non-target one. Therefore the experiment demonstrates that incoming-only common fanout does not hide the full trace; it does **not** establish a novel identification capability relative to existing pull/ACK, a K6 privacy failure, or observer equivalence. The single-client case offers no anonymity among recipients. No cover/reaction masking is implemented or priced here.

## Boundary and reproduction

Both legs use ordinary verified fresh WSS, local CA/certificate validation (including the existing exact IPv6 SAN verifier), no session reuse, compression or redirect. An opaque fixture NaCl box to the destination uses a fresh ephemeral client key per RPC and 32,768-byte random-padded plaintext; its carrier is not the product private routing protocol. Responses are genuinely signed and verified. Real LeasedIndexStore, MailboxGenerationStore and encrypted OfflineRequestStore perform retained-generation receive, durable local inbox and ACK checks. Exactly one inbox row and zero pending ACKs remain only at the target. Admission is explicitly synthetic, relay server handlers/rate gates and desktop HTTP/runtime are absent. One accepted destination deposit is enough for this observation; no three-front delivery claim is made.

Stream bytes include observed TLS/upgrade/WS/shutdown TCP payload at both proxy endpoints, with exact joined natural closure. They exclude IP/TCP headers, retransmissions and independent native reconciliation; they are fixture costs, not a workload forecast or universal cost bound. The fixed three-cell 30 ms schedule is a short deterministic control, not a sustained service cadence, production subscription, grant/revocation design or delivery reliability proof.

Run from the repository root with installed dependencies:

```sh
node --import tsx scripts/dec026-fanout-reaction-control.ts > /tmp/dec026-fanout-reaction.json
./node_modules/.bin/tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --esModuleInterop --skipLibCheck --strict scripts/dec026-fanout-reaction-control.ts
```

A 15-second failure watchdog aborts sockets; every successful arm asserts it was unused and every WSS endpoint closed with code 1000. Dummy and replay cells, reversed targets, non-target silence and the original pull ACK are distinguishing controls. This fixture does not test arbitrary adversarial wake inputs, remote hosts, production authorization or global traffic analysis.

# DEC-026 compact fresh route confirmation — offline only

Base `e68992b` (bounded metadata controls). This is a falsifiable transcript/state-machine experiment, **not an implemented wire protocol, server handler, private session, production cache or qualification**. It opens zero sockets. It does not change the main candidate or the completed smoke. The signature domain explicitly says OFFLINE-ONLY-NOT-WIRE.

## Concrete transcript

The client separately draws the entry and checks its exact authorized local destination/entry roster; the roster is not transmitted. Two transient WSS connections are assumed, one per hop for this one ordinary operation. Each hop receives a fresh 16-byte nonce, fixed five-second window end, the other selected **public relay identity**, and a fresh P-256 HPKE encapsulation encrypting a secret 32-byte challenge. No client/owner/publication identity, full roster, cached descriptor digest or transport-key ID is transmitted. The relay uses only its current transport private key to open the challenge. This avoids an explicit retained-version tag and does not rely on TLS leaf/SPKI as a relay identity.

An Ed25519 proof binds role, full request hash, ephemeral socket nonce, one-use grant nonce, fixed expiry, current public descriptor/key/endpoint digest and hash of the decrypted secret. Verification derives the pinned relay key from the retained signed descriptor. The client compares current metadata locally. A missing private key cannot pass merely by signing a claimed attestation. The destination challenge is explicitly routed with its exact endpoint; its proof returns with an entry signature binding that endpoint by hash, the reported actual destination address, both connection nonces, deadline, challenge and exact destination proof. Independent address/domain checking uses the existing source function; the offline literals need no DNS traffic. Entry address pinning and actual hostname DNS/TLS checks remain mandatory future integration boundaries.

The honest-server model stores at most 64 expiring grants/replay entries. A grant is tied to one actual socket object, current metadata/epoch, one dispatch and the original fixed window. No failed key proof creates a grant. Completed/failed proof attempts still consume their original per-frame gate. Grant identifiers would need new outer carriers on the existing application request frames; **that carrier is priced, not implemented**. Policy observation, admission, permission, capacity and original operation deadline remain separate and must be restored by the ordinary operation; a transport grant cannot substitute for them.

## Actual signed/framed byte lengths

Real core Ed25519 and the existing P-256/HKDF-SHA256/AES-128-GCM HPKE suite produce the transcript. Installed `ws` Sender.frame creates each actual masked/unmasked frame and Receiver parses it back under the existing discovery frame cap. Host framer provenance is retained (8.21.3 and source SHA-256); this is not a claim that the host installed dependency closure equals the patched Linux candidate image. No dependency was changed.

| Frame | JSON DATA bytes | WS bytes |
| --- | ---: | ---: |
| Entry challenge C→E | 260 | 268 |
| Entry proof E→C | 298 | 302 |
| Routed destination challenge C→E | 285 | 293 |
| Destination challenge E→D | 260 | 268 |
| Destination proof D→E | 298 | 302 |
| Attested destination proof E→C | 601 | 605 |

Total: 2,002 DATA / 2,038 WS bytes across both hops, plus 85 bytes of grant carriers and 12 bytes reserved for worst application WS header-width growth: **2,135 bytes/RPC before additional TLS/IP bytes**. Two serial logical proof rounds precede application DATA; the second includes the nested destination round. No extra TCP connection is assumed beyond the ordinary two-hop operation, and no socket survives into another operation. The longer held transient connection and grant memory/CPU/latency remain unmeasured.

At the frozen nominal C3 16,244-RPC scenario, the 69,272,124-byte allowance leaves **34,591,184 bytes** for all additional TLS/IP, initial cold pairs, mismatches, updated metadata, losses and other uncounted work (~2,129.47 bytes/RPC). This is a conditional byte scenario, not a passing design. Six additional TLS records costing 132 bytes/RPC is only a sensitivity and leaves 32,446,976 bytes; it does not allocate actual TLS/IP residuals. The unchanged historical physical gate is not bypassed.

Initial scope seeds are paid: 16/44/100 genuinely stable owner/client/age epochs ×15 pairs leave 29,323,664 / 20,105,504 / 1,669,184 bytes **before additional TLS/IP/failures**. At most 1,576 extra cold bundles could fit with zero remaining transport overhead and no other cold cost; these mutually exclusive allowances are not additive. A mismatch followed by one paid cold refresh on every RPC has a 321,932,128-byte deficit. No retry resets the original ten-second budget.

Long configured destinations are not free: 128/512/1024/2048-byte endpoint instructions yield 2,245/2,629/3,141/4,165 bytes/RPC before TLS/IP. The maximum source-supported 2,048-byte endpoint leaves only 1,615,864 bytes for all other proof transport/cold work; even the six-record TLS sensitivity exceeds that. Thus no claim covers arbitrary valid endpoint lengths.

## Windows, failures, cover and observer changes

The actual RateLimiter source charges each frame individually. Proof requests add two entry and one destination discovery charges/RPC; the unchanged application adds one per hop: **entry3/destination2**. With the default 60-charge, strictly inclusive fixed window, one entry/source supports at most 20 complete RPCs/window before other work; the 21st is refused. A partially completed proof retains its accepted charge. Additional policy RPCs reduce capacity further. No gate merge, exemption, reservation release, automatic retry or changed active deadline is introduced.

Fixed proof field widths make success/deny lengths equal, but involved relays can read status and see grants used or left unused. A uniform extra proof transcript on the same already-open operation connections adds six frames/two rounds/three gate charges; its scenario leaves only 1,485,912 bytes before TLS/IP and initial cold seeds, and reduces entry/source capacity to 12 complete RPCs/window. This is **not observer equality**. Independent quiet cover slots need new connections: the two measured WSS setup bytes plus the offline proof frames are an 11,885-byte/slot splice before further TLS/IP/control/close/cold costs, not a standalone measurement. An actual cover schedule is unspecified and cannot be free.

Per-hop nonces, ephemeral HPKE encapsulations and grants change every operation. Current public relay state digests are response-side only; whole-roster hashes and client retained-version hashes are avoided. Nevertheless the two-round pre-application sequence, key/decode failures, current-state mismatch and cold-fallback timing differ from baseline. Public selected-peer disclosure occurs earlier. Fresh random tokens provide within-operation correlation to involved relays; no formal key-privacy or cross-operation distribution equivalence is proven. Independently review active selective failure/tagging and the joint view before proposing integration. Existing targeted delivery ACK behavior is unchanged; no cover ACK requirement is invented.

## Distinguishing results and precise limits

72 offline checks pass (20 are consecutive fixed-window positives). They cover actual signatures/HPKE possession, per-hop nonce independence, old/forged intermediary proof, exact endpoint/key/role mismatch, wrong pinned relay identity at the same endpoint, actual-socket grant transfer, used/expired/future/closed grant, bounded capacity, oversized discovery frame, source DNS/domain refusal, unchanged frame charges, local permission/rebind and original deadline. A changed-storage control has a valid live-key proof but is correctly rejected for different metadata; wrong-challenge failures do not stand in for that join.

Two **passing counterexamples** preserve the limitations: an already-signed proof remains client-valid after an unobserved revoke, although the honest server then rejects its grant; a dishonest authorized identity/key holder can still sign a fresh allowed-state claim while ignoring its undisclosed revocation. No proof can manufacture a global revocation/current-state oracle absent from the source trust model. The client may already have disclosed application ciphertext before the honest server's final atomic grant check. Fresh discovery also has an observation-to-use interval, but this experiment does not claim stronger or exact disclosure parity. The entry's address statement is authenticated, not an independent proof of where a malicious entry actually connected or of distinct operators. Real TLS/connection binding remains unimplemented.

The result supports an independently reviewable **conditional byte alternative** to full discovery contents, while refusing current-state/disclosure qualification. It authorizes no live protocol, scope expansion, deadline or resource change.

Reproduce: `node --import tsx scripts/dec026-route-confirmation-offline.ts > /tmp/<fresh-proof-result>.json`. `result.json` retains sanitized checks, byte counts, sensitivities and source/framer hashes only, with no identities, keys, nonces, grants or raw transcripts.

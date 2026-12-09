# DEC-026 paid same-connection cold metadata — offline only

Base `0185e9a`. **This can reduce the cold byte splice in an authorized bounded case; it is not a generally removable cost or a protocol GO.** No live handler, VM procedure, private session, production default or workload is implemented. The experiment opens zero sockets. It retains all original policy/admission, permission, scope, exact reservations, active deadlines and frame gates.

## What is actually removed

Two fresh operation WSS connections remain fully paid, one per hop. Before the client knows an HPKE key it sends a paid fresh metadata query. The entry returns its signed full/compact descriptor/key with fresh audience and its connection nonce; the entry routes a second fresh query to the destination on the destination's actual transient operation connection. The destination reply has its own signature/nonce and returns with the entry's signed exact endpoint/address/connection observation. The client then performs the existing offline two-hop fresh HPKE-key challenge and pinned-identity proof. No socket survives into another operation.

Only the **three additional** cold discovery TCP/TLS sockets are avoided in this hypothetical. This requires an authorized exact endpoint/identity/role and an honest future implementation retaining those actual transient sockets through metadata/proof/application phases. Strict pinned mode cannot eliminate first discovery where no authorized identity binding exists. A URL-only first-use rule would require an explicit baseline-equivalent authority/privacy decision, not arbitrary cross-consent reuse. Any unapproved changed identity/endpoint/role/permission, invalid/unsupported codec/signature/nonce, missing private key, cancellation or expiry retains ordinary refusal/fallback and its full paid work.

## Complete fields and genuine framing

All descriptor fields are retained: version/kind, relay identity/public key, sequence, **all** endpoints, reachability, all five capabilities, all supported groups, capacity/available bytes, both timestamps and untruncated signature. All key fields remain: version/kind, identity/key ID, all65P256public-key bytes, timestamps and signature. The compact array reconstructs the Ed25519 DID and HPKE key ID using the exact existing algorithms; it does not omit authenticated fields. The exact already-paid requested endpoint can be represented by reference0 and reconstructed from the immutable authenticated query context. Every reconstructed descriptor/key passes the original signature validator and deep equality, including a held-out multiple-endpoint/group descriptor.

The fresh metadata envelope additionally signs codec, hop role, complete query hash, actual connection nonce, original deadline and exact endpoint digest. The subsequent challenge uses the reconstructed public key and real P256/HKDF-SHA256/AES128-GCM HPKE; an independent fresh secret plus pinned Ed25519 proof checks possession of that advertised private key. A valid old attestation without the corresponding current test material fails. Connection-nonce AAD prevents metadata from another actual transient connection satisfying the proof. A signed entry address claim still needs the source independent DNS/domain check and is not independent proof of a malicious entry's actual network/operator location.

Actual installed ws Sender.frame and Receiver round-trip every frame, with correct masks and the original frame ceiling. Host framer8.21.3/source hash are explicit; this does not assert the host closure equals the patched Linux image. Thirty-eight offline controls pass in under one second. No keys, identities, nonce/grant values or raw transcripts are published.

| Additional paid metadata frames, both hops | Full original signed fields | Lossless compact fields |
| --- | ---: | ---: |
| Metadata WS bytes, six frames | 4,310 | 2,497 |
| Subsequent proof/carriers/header scenario | 2,135 | 2,135 |
| Combined before new TLS/IP | 6,445 | 4,632 |

There are **four serial logical rounds before application DATA**, compared with two for the warm six-frame confirmation. If C↔E and E↔D RTTs are x/y, metadata adds2x+y and proof adds2x+y:4x+2y before application, plus the still-paid two WSS setups and normal application/policy flow. This is not a speed or deadline claim. All phases share the original ten-second operation deadline.

Cold per-RPC discovery charges become entry5/destination3 (metadata2/1 + proof2/1 + unchanged application1/1). Warm confirmation stays3/2; original fresh discovery+application is3/2 but has five sockets; warmed original publication contacts are1/1 with two sockets. No request/frame is merged into a waived gate. At an isolated60-unit entry/source window, an all-cold sequence supports at most12complete RPCs before any other work, versus20warm-confirmation RPCs. The extra initial720metadata episodes add1,440entry +720destination charges. Global throughput cannot be inferred by dividing across eight workers because the real buckets/overlap and common source remain authoritative.

## Frozen conditional economics

The supplied C11 burst sensitivity has16,324RPCs,24desktop pairs/48stable owner-age-client scopes,720cold pairs, and3,114,560bytes left after the existing2,135+836B/RPC and100MiB reserve. These are supplied scenario inputs, not a measured complete workload or proof all scopes/pairs lived for4h31m.

Replacing720×21,948 cold stream splice with the **additional** metadata WS frames leaves15,813,920(full) or17,119,280(compact) bytes before new metadata TLS/IP/failure costs. A six-additional-TLS-record132B/metadata sensitivity leaves15,718,880/17,024,240. The132B is hypothetical, not residual allocation or a measured new protocol. Ordinary two-WSS cost, original policy/admission and all other frozen costs remain charged. New policy/witness traffic not actually included by the source model remains unknown; metadata is not an authorization cache.

For nominal240cold pairs, the previous29,323,664-byte conditional margin becomes33,556,784(full) or33,991,904(compact), before extra metadata transport. These are splice comparisons, not physical measurements.

The mechanism **cannot simply transmit full metadata on every RPC**: C11 then fails by51,439,320(full) or21,843,908(compact) bytes even before additional metadata TLS/IP. There must be a justified count of cold/refresh episodes. With zero additional transport, the C11 compact point can afford at most6,855additional scheduled metadata episodes, or3,695unexpected refresh+full-rechallenge episodes on already-authorized still-open sockets; those are mutually exclusive frontiers. Ordinary untrusted fallback can cost metadata +21,948cold +10,254new operation WSS splice +2,135proof =38,647(full)/36,834(compact), before further transport/policy. No failed contact or already-paid attempt is refunded.

A signed entry denial after its query costs253WS bytes in the small fixture, plus still-paid setup/TLS/control work. An invalid full reply consumes the full measured reply bytes before refusal; no missing response is assigned zero transport cost. The held-out source-supported descriptor with8×2,048-byte endpoints and64groups has a **single** metadata frame21,929(full)/19,296(compact) bytes; three such replies can exceed the old21,948bundle splice. Thus small-metadata saving is not universal, and unknown/oversized cases retain ordinary fallback rather than silently dropping fields.

## Time, storage and observation are separate

- Descriptor time: default one hour, lazily refreshed when60seconds or less remain. It is not an unconditional hourly packet schedule.
- Key time:15-minute attestations; the getter can rotate when less than35seconds remain and retains old material until actual expiry. Changed current advertisement is not identical to hard invalidity of every old key.
- Storage: public availability is rounded to64KiB. An ordinary changed bucket can update after60seconds; positive→zero can publish immediately. It is not automatically one version/minute.
- Source dependency: `advertisedRelayStorage` reads legacy replicaStorageLedger/operationLog, while private leased-index/generation-mailbox handlers use separate stores. Do **not** equate every client-held write with a storage-driven descriptor event. Any indirect legacy/timer effects still need attribution; this source observation alone is not a measured zero-update guarantee.

Count an observed version only when a contact held an earlier version and is actually used again after that change. Keep K_time/K_storage/K_key and owner/age/rebind/permission epochs separate; coalesce events only with exact evidence. No inference says all720pairs span the entire4h31m or even one full lifetime. Expected descriptor/key boundaries can cause scheduled refresh before a challenge; an unpredicted storage/version change may require an already-paid failed proof and rechallenge, more rounds/gates, or ordinary fallback. Actual exposure intervals/use times and version reasons are missing, so no passing complete byte/deadline forecast follows.

## Correctness, privacy and limitations

Positive checks prove lossless complete signed fields, fresh metadata audience, exact target/pinned identity, advertised key possession and actual WS lengths. Negatives cover dropped signature/field, unknown future codec/version/role bits, altered signed storage, old nonce, known higher sequence, denied local permission before dispatch and after response, authentic unavailable required role, expiry, different valid key identity, another connection and independent address/domain mismatch. All current HTTP/TLS/name/DNS/consent/admission checks remain mandatory future integration boundaries.

The payload is public metadata, but codec choice, earlier selected endpoint, cold/refresh timing, valid changed state versus denial, and extra round trips change the observer view. No static owner/roster/client identifier or cached-version digest is sent; all client nonces/encapsulations remain per-operation. That is not formal key privacy or K6 distribution equality. Public descriptor availability is an existing rounded signal; increased observation/cadence and active selective changes still need review. A malicious authorized signer can serve old valid state and prove possession; this has no global revocation/current-state oracle and no stronger post-proof no-disclosure guarantee than the original. No new cover ACK requirement is introduced.

This supports a **conditional byte alternative** for authorized sparse cold/refresh episodes. It neither proves a throughput/deadline/memory win nor authorizes a live procedure, session or default change.

Reproduce: `node --import tsx scripts/dec026-cold-route-metadata.ts > /tmp/<fresh-cold-model>.json`. `result.json` retains counters, exact lengths, input/source/framer hashes and labeled sensitivities only.

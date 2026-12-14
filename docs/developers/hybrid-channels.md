# Hybrid channels and dual signatures

This is an opt-in pilot protocol. Keep existing clients on the compatibility
profile until both ends have been upgraded. The application protocol has
had implementation review and local interoperability tests. It has not had
an independent cryptographic audit.

## Rollout

| Setting | Effect |
| --- | --- |
| No application settings | Existing v2 offers, responses and receipt formats remain the defaults. An upgraded responder can answer a hybrid channel offer. |
| `RESONANCE_CHANNEL_PQ=require-hybrid` | Node and desktop initiate hybrid consent and refuse new classical establishment. Use Node 24.7+ with native ML-KEM support. |
| `VITE_RESONANCE_CHANNEL_PQ=require-hybrid` | Build the mobile pilot with hybrid initiation and require hybrid consent. Mobile currently establishes a connection. The full disclosure workflow runs on Node and desktop. |
| `RESONANCE_REPLICA_PQ=require-hybrid` | Require hybrid storage receipts on both outbound and reverse links and issue them when storing. Upgrade the replica cohort together. |
| `VITE_RESONANCE_REPLICA_PQ=require-hybrid` | Build mobile volunteers with dual-signed storage receipts in foreground and overnight bundles. |
| `RelayConfig.hybridResponses: true` | Serve dual-signed message envelopes on a dedicated upgraded endpoint. Older parsers reject these envelopes. |
| `RelayClientConfig.hybridResponsePins` | Map each direct URL, including fallbacks, to a trusted pair of did and mlDsa65. Missing pins, classical replies, substituted keys and private-mode use fail closed. |

Keep [transport protection](hybrid-tls.md) enabled separately. Plan capacity
for roughly 7 KiB more per dual proof. The serialized frame limit remains
1 MiB. The direct channel permits 32 instead of 24 chunks only after hybrid
consent. Plaintext and mailbox limits are unchanged.

Run `resonance status --hybrid-identity` to print the local node's public
pair. A relay operator can use `hybridPublicKey` with the relay's own loaded
identity. Distribute trusted keys independently. Keep publication, relationship,
relay and user identities separate to avoid cross-context linkage. Configure
`RelayConfig.replicaPqPins` as a map from relay DID to canonical base64 ML-DSA
public key for durable independent trust. A first verified hybrid receipt also
pins its key in the controller (up to 4096 identities). Automatic pins can be
rebuilt only while the corresponding journal entries survive. A conflicting
historical key stops replay. Investigate before replacing any pin.

Deploy readers before enabling writers. An older client cannot open a hybrid
channel. Removing the setting only changes future negotiations. Established
classical channels remain classical, and established hybrid channels continue
requiring their bound keys. Restart with an upgraded reader to recover pending
hybrid offers and acceptances before expiry. Do not downgrade binaries over
hybrid persisted state. Preserve encrypted backups and retained journals.
Strict or pinned controllers still read old receipts but require a new dual
receipt before counting those replicas as confirmed.

## Wire and security properties

1. A v2 consent offer carries a fresh ML-KEM-768 public key (SPKI) alongside
   the existing X25519 public key. Both messages commit to the suite and
   the respective relationship signing keys. The responder encapsulates once.
   Crossed hybrid offers select the smaller offer ID. Hybrid takes precedence
   over classical when two upgraded initiators cross.
2. HKDF-SHA-256 combines the fixed-length X25519 and ML-KEM secrets, using
   the SHA-256 digest of the canonical offer and pre-confirmation response as
   salt and the versioned suite as info. The first 32 bytes key the existing
   authenticated channel encryption. The remaining 32 key an HMAC over the
   digest. The initiator checks this before activation. Confirmation is
   one-way. The responder persists the acceptance for retry. The initiator
   drops its pending KEM secret from active state after confirmation.
3. Each ML-DSA-65 seed comes from HKDF-SHA-512 of the corresponding existing
   Ed25519 seed, with its public key as salt and a versioned label. This keeps
   DIDs and existing encrypted backups usable. Seed compromise affects both
   keys. ML-DSA signs a domain-separated transcript with both public keys and
   the payload. Ed25519 binds the transcript and ML-DSA signature. The outer
   signature covers the proof. Hybrid channels pin the peer relationship key
   for disclosures and close operations, including offline delivery.
4. The initial match still identifies a publication by its classical key.
   Without a previously trusted PQ binding, first contact relies on classical
   authentication. This migration protects channel content against passive
   recording under the hybrid assumptions. It does not provide a post-quantum
   trust root for first contact, a per-message ratchet, or retroactive secrecy.
   Discovery, publication records, outer mailbox routing, private transport
   envelopes, ICE signalling, inventory evidence, admission and history
   authorizations retain classical components.

The primitives follow [FIPS 203](https://csrc.nist.gov/pubs/fips/203/final)
and [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final). The Resonance
transcript and migration rules are application-specific. Before general
rollout, validate physical devices, key rotation and revocation, sustained
frame loads, energy use and first-contact trust.

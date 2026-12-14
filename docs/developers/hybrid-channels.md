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

## Node v2 invitation review (#71)

Node applications can require an owner decision for each new match. Set the
publication policy **before the first mailbox sync**. The default is
`automatic` for existing applications. Use that policy only for publications
where the owner authorizes automatic responses. The policy survives restart
and applies to all managers using the same store, including unscoped syncs.

```ts
const manager = createPairwiseChannelManagerV2(store, relayClient);
manager.setInvitationPolicy(publicationId, 'review');
await manager.syncMailboxes({
  publicationIds: [publicationId], relationshipIds: [], receiveOnly: true,
});
const pending = manager.listPendingInvitations(publicationId);
```

Show the owner the partner publication, similarity, expiry and suite. Pass
back both IDs from the selected row when the owner acts.

```ts
if (decision === 'accept') {
  await manager.acceptInvitation(selected.matchId, selected.offerId);
} else if (decision === 'decline') {
  manager.declineInvitation(selected.matchId, selected.offerId);
}
```

- Review saves the authenticated offer encrypted before acknowledging its
  envelope. Listing works offline. A pending invitation has no channel,
  relationship keys or direct path. The first live offer stays pinned across
  duplicate delivery and changes back to `automatic`. A stale selection
  cannot approve its replacement.
- `receiveOnly` suppresses pending relationship sends. It has no effect on
  consent. An explicit `initiate(matchId)` authorizes that outgoing match,
  including crossed offers. It cannot bypass a stored invitation. Existing
  channels and previously authorized negotiations keep their original consent.
- Approval persists the exact response before deposit. If the receipt is
  lost, retry an `accept-pending` response with `initiate(matchId)`. Expiry,
  local withdrawal and the configured hybrid policy are checked before
  approval. A relay that knows the peer has withdrawn its publication rejects
  the deposit. A failed deposit cannot activate the local channel.
- Call `manager.cancelPending(matchId)` for `offer-pending`, `offer-sent`
  or `accept-pending`. Cancellation and decline are final for that match on
  this profile, including late replies and new offer IDs. They are local
  decisions. V2 has no recall message for a deposit already sent to a peer.
  Use `close(channelId)` for an active channel.
- Channel approval grants no task permissions and sends no disclosures.
  Applications must independently authorize any task, `sendDisclosure` or
  `openDirect` call. No consent wire format changes are required.

The Node store migrates existing profiles to schema 7 on the next persisted
write. Keep a single writer per profile and upgrade readers before use.
Older readers reject schema 7. The review policy, match identifiers and
refusal markers are local database metadata. Signed offer contents use the
same field encryption as the existing match notices.

The focused `pairwise-recovery.integration.test.ts` regressions use synthetic
matches on a loopback relay. They check two offers on one publication, lost
receipts, restart, refusal, cancellation, expiry and withdrawal with automatic
and reviewed consent. These checks cover local consent only.

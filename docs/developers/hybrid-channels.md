# Hybrid channels and dual signatures

This is an opt-in pilot protocol. Keep existing clients on the compatibility
profile until both ends have been upgraded. The application protocol has
had implementation review and local interoperability tests. It has not had
an independent cryptographic audit.

Applications that release sensitive tasks should also
[verify the participant independently](#verified-first-contact-for-applications).
An active channel and pinned relay replies alone leave that decision open.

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

## Verified first contact for applications

Use an **application-managed, per-relationship binding**. With #67, even
`require-hybrid` plus `hybridResponsePins` lets two previously unknown peers
reach `active`. The pins authenticate direct relay replies. Consent establishes
a channel with the matched publication. The application decides whose tasks,
secrets and capabilities may cross that channel.

### Enroll outside discovery

1. On each side generate a fresh application signing key for this relationship
   only. The [Node example](../../packages/node/src/__tests__/fixtures/verified-first-contact.ts)
   uses `generateSigningKeyPair()` and `hybridPublicKey(key)` from
   `@resonance/core`. Keep it separate from Resonance's own per-relationship,
   publication, profile and relay keys. Retire it when the relationship ends.
2. Independently identify the intended participant and agree on the relationship
   and purpose. For example, meet in person and scan each other's locally
   displayed Ed25519 and ML-DSA-65 public keys. Check both keys in full.
   A remote enrollment path must already authenticate the intended participant
   at the assurance level required by the application. A key supplied by the
   match, the proof itself or an unverified chat cannot bootstrap this trust.
3. Associate that pair with the selected local channel in a private application
   map. Replace whole entries on re-enrollment and never mutate their key bytes.
   Keep application keys, proofs, fingerprints, account names and device
   certificates out of public discovery, relay configuration,
   analytics and logs. A reused key or certificate can link relationships.
   The example exchanges only a challenge and proof over a separate private
   application path. It adds no Resonance frames or stored channel fields.

### Check the live channel before release

Both applications use their own `PairwiseChannelManagerV2.getByChannelId` from
`@resonance/node`. Select the channel locally. This read checks stored consent
signatures and the hybrid binding. Require `active`, a hybrid offer **and**
acceptance, and no pending outbound operation. Refuse missing, inconsistent
or unreadable state. Never export the returned record, which contains secrets.

For each release the verifier generates a fresh 32-byte random challenge.
The signer selects its own relationship and computes the statement locally.
It must never sign a transcript or digest supplied by the requester. The example
uses the existing `createHybridProof` and `verifyHybridProof` APIs with both
independently enrolled public keys. Its application domain is
`example:verified-first-contact:disclosure:v1`. The signed bytes are UTF-8
`JSON.stringify([signerRole, digest, acceptanceId, challenge])` with these fields.

- The signer role is `initiator` or `responder`. Expect the opposite local role.
- The digest is full lowercase hex SHA-256 of
  `hybridConsentTranscriptV1(offer, accept)`. This is the same canonical input
  used in hybrid establishment. It covers the signed offer and pre-confirmation
  response, including the suite, publications, match, channel, relationship
  signing and exchange keys, mailboxes and KEM material.
- `accept.messageId` commits to the final acceptance body including confirmation.
  The transcript helper alone excludes that confirmation, the response ID and
  response signatures. It serializes bytes and does no authentication by itself.
- The challenge is lowercase hex and belongs to one outstanding request only.

After awaiting the proof, reload the local view and check that the binding and
channel are unchanged. Verify the proof against that view before calling
`sendDisclosure`. The example passes a 60-second abort signal by default.
Honor it in the external transport, discard late responses and cancel outstanding
work on revocation or recovery. Perform the reciprocal check before trusting
tasks in the other direction. The proof shows control of the
enrolled key over a particular consent transcript. It does not sign the task
contents, prove human intent or grant permissions. Apply separate local
authorization before releasing secrets, delegating work, executing inbound
requests or allowing direct connectivity that exposes network addresses.

A device-backed signer can attest to the same statement under its independently
verified key if its platform supports that operation. Trust in its display,
user presence, hardware isolation and enrollment requires separate evidence.
The example uses disposable software keys. An Ed25519-only device signature
provides classical assurance. Neither a device signature nor a relay pin upgrades
the classical discovery trust root. A compromised endpoint or enrollment path
can defeat the binding. The one-way confirmation and pilot limits above remain.

### Failure, restart and recovery

- On a missing or changed pin, invalid proof, timeout or channel mismatch, block
  the action. Never learn a replacement from the failed exchange. Leave protocol
  state intact. Gate all application entry points, including incoming dispatch.
  Direct calls to `sendDisclosure` bypass the example.
- Strict negotiation leaves established classical channels usable. Refuse them
  for verified work even after restart. Establish a fresh hybrid relationship
  and verify it independently. Do not edit the database or relabel the old channel.
- On restore, key loss, rotation or suspected compromise, invalidate the private
  mapping and outstanding challenges before reconnecting. Even identical keys
  recovered from encrypted backup convey no old approvals. Re-enroll independently
  and require a new proof. If channel secrets may have leaked, abandon that
  relationship and create fresh keys and consent.
- This gate controls **new releases**. A committed disclosure may retry during
  sync, send or close. Quarantine recovered profiles with pending sends before
  enabling those paths. Withhold background sync and direct sessions until
  policy permits them. Verification cannot retract already submitted work.

### Reproduce with synthetic profiles

From the repository root with Node 24.7+ and dependencies installed, run

```sh
npx vitest run --maxWorkers=1 packages/node/src/__tests__/pairwise-recovery.integration.test.ts -t 'first contact'
```

The [tests](../../packages/node/src/__tests__/pairwise-recovery.integration.test.ts)
use encrypted temporary stores and loopback relays. The pinned hybrid case
simulates independent key enrollment. It rejects missing and changed bindings,
reflection, a different transcript, late and revoked responses, and a replay
after recovery. Only `one` and `two` reach the recipient.
The second case reopens a classical channel under strict policy and releases
nothing. These checks cover the application boundary only. They do not qualify
physical devices, deployment or any v0.4 resource gate.

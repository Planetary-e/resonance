# Opt-in application messages on v2 channels

## Scope and verification

Issue #72 covers local payload retention and transport replay. The existing
disclosure API persists human text after close. The application path must
keep opaque bytes out of chat and preserve receipts across local deletion.
An unapproved handoff, replay after removal or renewed deadline fails this
check. Use synthetic profiles and a loopback relay in classical and hybrid
mode, including restart, cancellation (#68) and expiry (#70). Limit work to
focused tests on Node 24. No execution, application authorization, remote
recall, production qualification or change to K1–K8 is implied.

## Node API

Upgrade both endpoints before enabling this extension. Agree on the protocol
and version out of band. Older readers only understand disclosures and can
stall on new encrypted content. Each owner opts in on an **active** channel.
The policy survives restart in the encrypted channel record. Neither consent
to a channel nor the peer's setting enables the local application.

```ts
const format = { protocol: 'example.binary', version: 1 }
sender.setApplicationPolicy(channelId, { ...format, retention: 'handoff' })
receiver.setApplicationPolicy(channelId, { ...format, retention: 'handoff' })

const expiresAt = Date.now() + 60_000
const messageId = await sender.sendApplication(channelId, {
  kind: 'application', ...format, payload: Buffer.from([0, 255, 1]).toString('base64'),
}, expiresAt)

await receiver.syncMailboxes()
for (const message of receiver.listApplicationMessages(channelId)) {
  if (message.direction !== 'received' || message.protocol !== format.protocol
      || message.version !== format.version || message.messageId !== messageId) continue
  // Record the handoff in the application before releasing its transport copy.
  if (await acceptedDurably(message)) receiver.removeApplicationMessage(channelId, message.messageId)
}
```

The example uses two managers and an application-supplied `acceptedDurably`
check. The receiver can use the
message ID for local idempotency. A real application must check the protocol
and version on every read, decide whether to accept the data, and handle its
own authorization and deduplication. No handler runs automatically. Local
removal sends no acknowledgement to the peer. An application that needs a
reply must define it within its own protocol.

The only accepted content fields are `kind`, `protocol`, `version` and
`payload`. Protocols start with a lowercase ASCII letter and contain 1–64
lowercase ASCII letters, digits, dots or hyphens. Versions are integers
1–65535. Payloads contain 1–8192 bytes in canonical standard base64. The
discriminator and bytes are inside the existing encrypted, sequenced
`channel-message`. Both classical and hybrid channels use their negotiated
keys and existing signatures. The relay has no application parser.
`listMessages`, the direct chat callback and the disclosure-only decoder
never present application data as chat.

A disabled receiver, mismatched protocol or version, or unrecognized
authenticated plaintext produces a denial receipt and advances the inbound
sequence. The receiver drops the bytes, suppresses replays and clears the
relay envelope. It withholds a positive direct receipt. A sender may see
successful relay deposit even for a denied handoff. No transport result
establishes participation, approval, execution, or application acceptance.

## Retention and acknowledgements

| Local policy | Sent | Received |
| --- | --- | --- |
| Disabled (default) | Application sends fail locally | Deny without retaining payload |
| `handoff` | Only the signed encrypted pending operation until transport resolution | Up to eight encrypted handoffs per channel, released by local removal or expiry |
| `history` | Encrypted copy after transport confirmation | Encrypted copy on receipt, retained until explicit removal |

A direct receipt follows local commit. A relay deposit only confirms storage
at the relay. The receiving endpoint commits the handoff, receipt and sequence
together before clearing the relay copy. A full handoff inbox withholds the
receipt and leaves the operation available for retry until expiry. Release
space and sync again. Reading alone never consumes a live handoff. Expired
handoffs are removed on the next list or handoff insertion for that channel.
There is no background eraser. A retained history may grow until its owner
deletes messages and remains available after channel close. Setting a policy
to `null` disables future transfers. Policy changes apply prospectively and
require resolving any pending outbound operation first.

Local removal deletes the payload row for that channel and message ID.
The channel keys, policy, sequence counters and mailbox receipts (envelope
ID, mailbox ID, receipt class and time) survive. While an application row
exists, its channel ID, message ID, encrypted length and handoff expiry
are visible to the local database. SQLite schema 8 adds the separate table.
Older clients cannot reopen an upgraded snapshot. This is logical removal.
SQLite secure deletion clears released content from the current snapshot.
This cannot erase old snapshots, filesystem history, process memory, logs or copies
kept by an application, a relay or another endpoint.

## Pending delivery and recovery

An application send requires an absolute Unix deadline in milliseconds.
The deadline is exclusive, subject to the same relay lifetime cap and local
clock assumptions as a timed disclosure. A send with another operation
pending fails before any dispatch. Sync retries the original signed bytes
and deadline, including after a lost receipt. To stop locally, use
`cancelAndClose(channelId)` before reconnecting. A previous attempt can be
uncertain. Normal close may still retry a live pending operation. Expiry
and cancellation use the same authenticated sequence rules as disclosures.
Neither grants additional time. Neither removes already accepted history.

The local store publishes each snapshot by flushing a private temporary
file and replacing the previous snapshot on the same filesystem. Allow
space for both during a write. The parent directory is flushed on POSIX.
Windows lacks this directory flush in the implementation. A crash can leave
an unpublished temporary copy until the next exclusive open. After a
persistence error reopen the store before attempting further transfers.
The transport never acknowledges an in-memory-only receipt after that error.

## Carrying a first-contact challenge offline

Two independently enrolled peers can use an established hybrid channel for
the control exchange in [verified first contact](hybrid-channels.md#verified-first-contact-for-applications).
Both owners must enable the same dedicated control protocol and version
with `handoff`. Send just the fresh challenge and the opaque proof in
opposite directions. Give each send a deadline within the outstanding
challenge window. Keep the task, enrollment and permissions local.
An offline peer can fetch a live challenge later. If the exchange times out,
discard stale replies and start with a fresh challenge.

Treat the channel as unverified during the exchange. Its contents are visible
to the other endpoint. Never send secrets to establish identity or learn a
trusted key from this path. The signing application must select the relationship
and construct its statement locally. The verifying application must check the
proof against its independent enrollment, current consent transcript and
unconsumed challenge. Recheck revocation and local permissions separately.
Transport receipt, restored keys and a valid proof grant no execution rights.

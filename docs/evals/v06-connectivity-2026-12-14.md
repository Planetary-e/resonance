# Consented connectivity across networks · issue #63

## Scope fixed before implementation

At `adafa49f` the #13/#14 tests exercise a loopback STUN/TURN fixture,
dropped receipts, permission withdrawal and encrypted fallback. They do
not produce comparable observations from two separately operated endpoints.
For K1 delivery and K8 reconnect evidence, use the existing Node CLI's v2
manager and fresh disposable profiles. Preserve the K6 boundary around
address disclosure. No production routing, protocol change, new public
service, private-route opt-in, resource campaign or changed deadline.

Check three ordered disclosures per direction across one interruption and
one store reopen, then one close. Compare both histories, pending state,
watermarks and acknowledgements. Record negotiation, actual route and
commit latency separately. Reject missing, duplicate or reordered entries,
unconfirmed sends and leakage in reports. Exercise local UDP and induced
receipt loss through the existing TURN fixture. Run consent, private-route,
revocation and pending recovery regressions. Use at most two ICE negotiations
per endpoint per attempt and bounded mailbox polling. Keep physical evidence
separate. No second authorized network, devices or independent service
credentials were supplied for this run. No KPI or issue closure follows
from local tests. Account quota and previous cumulative effort unavailable.

## Which clients can participate?

| Client in this revision | Transport for this experiment |
| --- | --- |
| Node CLI on each computer | Encrypted v2 relationship mailboxes by default. Explicit ICE offers IPv4 UDP via STUN, optional TURN over UDP and automatic encrypted mailbox fallback. No peer TCP. |
| Desktop | The v2 channel API uses the pairwise manager without opening ICE. Client-held channels have their own relay path. Neither exposes the CLI's ICE experiment. |
| Android and iOS pilot | WSS relay or configured bridges for publication, matching and consent. Wake notifications prompt a mailbox read. The pilot has no equivalent ICE disclosure/close session. |

Use two Node computers for every row, including cellular. A phone may provide
an authorized hotspot. This measures a tethered computer, not native app
performance. Never run this with a private-route profile. Both participants
must separately authorize network address and timing disclosure to the peer
and configured servers **before** starting. A controlling peer may signal
its address even if the other party never starts ICE.

## Field matrix · pending

No physical attempts. Dashes mean unmeasured. Use one fresh pair per attempt.
Record the network conditions privately with the operators and publish only
the category and whether it was independently confirmed.

| Scenario argument | Required conditions and observation | Attempts / successes | Route, failures, connect and delivery ms |
| --- | --- | --- | --- |
| `home` | Different homes, routers and Internet connections. Confirm Wi-Fi and NAT at both ends. Record whichever route wins. | 0 / 0 | — |
| `mobile-cgnat` | B uses cellular data with Wi-Fi uplink disabled. Require carrier or network operator confirmation of upstream shared IPv4 translation. Hotspot NAT or an address mismatch alone is inconclusive. | 0 / 0 | — |
| `udp-blocked` | B uses an authorized test network whose operator confirms UDP denial throughout, with WSS still reachable. Both negotiations and all sends must use the mailbox. | 0 / 0 | — |
| `handover` | Start on separate Wi-Fi networks. Move B to cellular at the change prompt, confirm the new uplink and keep the channel open. Check the old link, fallback if needed and explicit reconnect. | 0 / 0 | — |
| `independent-turn` | Use a separately operated, approved TURN service with short-lived accounts. Prefer an operator test profile permitting TURN while preventing direct peer UDP. Require TURN delivery in each direction and operator confirmation of allocation. | 0 / 0 | — |

A scenario label is an operator declaration. Neither automatic route
selection nor a configured TURN account proves the topology. If a condition
cannot be established, leave the row unverified. Count failed attempts even
when setup fails. Keep #63 open until field results are reviewed.

## Two-device procedure

1. On A and B use the same reviewed revision, Node 24, locked dependencies
   (`npm ci`) and approved model assets. Use an isolated, trusted WSS test
   relay supporting ordinary v2 publication and relationship mailboxes.
   Agree on a fresh random test group, roles and an authenticated coordination
   channel. Synchronize clocks and privately check their offset before and
   after the attempt. Record the uncertainty in milliseconds. Skip one-way
   timing claims if clock accuracy is unknown or changes during handover.
2. On each host use a private terminal, outside any recording, and a fresh
   directory. CLI prompts may echo. Use disposable passwords. Set `RELAY`
   to the approved WSS URL, `GROUP` to the agreed test group and `TYPE` to
   `offer` on A or `need` on B. From the repository root run the following
   on both machines. Wait until both publications succeed before inbox sync.

   ```sh
   umask 077
   export RESONANCE_DATA_DIR="$(mktemp -d)"
   npm run resonance -- init
   npm run resonance -- publish "bike pump" --type "$TYPE" --group "$GROUP" --relay "$RELAY"
   npm run resonance -- inbox --relay "$RELAY"
   ```

3. Keep the local item ID for withdrawal. Privately verify the sole matching
   pair. Stop on any unexpected match. Have both operators agree before A
   runs `npm run resonance -- connect "$MATCH" --relay "$RELAY"` using its
   local match ID. B's inbox sync can automatically accept the offer. Run
   `npm run resonance -- inbox --relay "$RELAY"` on B then A. Compare the
   active channel IDs privately and stop on mismatch or pending consent.
   Wait for a fresh relay rate window after setup. Close other clients.
4. Save the following locally in a file outside the checkout with owner-only
   permissions (0600 on POSIX, private ACL on Windows). Replace placeholders.
   Use the [ICE configuration](../developers/protocol-v2.md#optional-ice-transport-for-the-node-cli)
   for approved numeric IPv4 servers. Omit `turn` for STUN-only tests.
   Set the opt-in to true only after both operators agree.

   ```json
   {
     "profile": "<absolute RESONANCE_DATA_DIR>",
     "password": "<disposable local password>",
     "channelId": "<active channel ID>",
     "relay": "wss://relay.example.invalid",
     "allowAddressDisclosure": false,
     "ice": {
       "stun": { "host": "192.0.2.1", "port": 3478 },
       "turn": { "host": "192.0.2.2", "port": 3478, "username": "<user>", "password": "<secret>" }
     }
   }
   ```

5. Set `ROLE` to A or B, `SCENARIO` to the row above and `CONFIG` to the
   private file. Start within a few seconds of one another. Each run modifies
   the disposable profile and closes its test channel. Store stdout in a new
   private file on each host. Do not retain terminal transcripts.

   ```sh
   node --import tsx packages/node/scripts/connectivity.ts "$ROLE" "$SCENARIO" "$CONFIG" > result.json
   ```

   Wait until **both** see each prompt before both type `go` within two
   minutes. At `connected` exchange sequence 0. At `change-network-if-planned`
   perform the handover only for that row, then exchange sequence 1 on the
   existing session. At `restart` disconnect, reopen the encrypted store and
   renegotiate. At `reconnected` exchange sequence 2. At `close` A closes
   with sequence 3. B stays available for retries. Each receiver checks up
   to 20 times, waiting 1.5 s between reads. No client deadlines change.
   If permission is withdrawn, interrupt both processes immediately. The
   file is read once. Editing it does not revoke a running session.
6. Retain the two redacted JSON records together. Record interruption or
   missing output manually as a failed pair. After the test withdraw each
   publication with `npm run resonance -- withdraw "$ITEM" --relay "$RELAY"`
   using the local item ID. Confirm acknowledgements, expire TURN access
   and dispose of the private files and test profiles after reconciliation.
   Never attach profiles, keys, CLI output, network logs or raw timestamps.

### Reading a pair

Count one attempt per paired run, never two. Require both exits zero,
`successes=1` on both sides, the topology checks and matching complementary
sequences. Pair A sends 0–3 with B inbound 0–3 and B sends 0–2 with A
inbound 0–2. The runner checks actual commit order, unique local message IDs,
synthetic contents, sequence counters, no pending operation, preserved history
on reopen, closed status and a second empty drain. Retain failed stages and
partial measurements. A successful fallback can still include direct failures.

* `connections` reports each local ICE decision and monotonic elapsed ms
  including signaling or time to select fallback. A mailbox decision means
  ICE failed. It does not establish mailbox delivery.
* `sends` records the successful path per operation and that path's receipt
  time. A peer ACK follows authenticated commit. A deposit ACK only confirms
  relay acceptance. Look up `inbound` on the other host to confirm delivery.
  A lost ACK can produce an ICE commit followed by a mailbox deposit.
* `deliveryMs` runs from the signed operation's creation on the sender to
  durable receiver commit, including polling. It uses two wall clocks. A
  negative sample fails the run. Include clock uncertainty even for positive
  samples. Never substitute a receipt time for missing delivery evidence.

## Local controls and reproduction

These controls use one host, two Node processes, two temporary encrypted
stores, a loopback STUN/TURN fixture and local WebSocket relays. No external
STUN, TURN, cellular, packet filter or NAT was involved. Consent uses the
existing match and lost acceptance fixture. The test copies only the active
channel into each disposable CLI profile. Both profiles use the same
dedicated relationship relay for both connections. This isolates measurement
from the setup relay's per-IP windows. The field procedure instead waits out
the setup window on the authorized relay.

From the root after dependency installation, run the commands below. Allow
loopback listeners. The last filter selects only the two observer reports per
case because normal relay test logs contain ephemeral identifiers. Keep the
test exit status and require six records, even if some observations fail.

```sh
npm run build
./node_modules/.bin/tsc --noEmit --target es2022 --module nodenext --strict --skipLibCheck packages/node/scripts/connectivity.ts
set -o pipefail
RESONANCE_PRINT_CONNECTIVITY=1 ./node_modules/.bin/vitest run --maxWorkers=1 \
  packages/core/src/__tests__/channel-v2.test.ts \
  packages/node/src/__tests__/direct-channel.integration.test.ts \
  packages/node/src/__tests__/pairwise-transport-v2.test.ts \
  packages/node/src/__tests__/pairwise-recovery.integration.test.ts \
  packages/node/src/__tests__/integration.test.ts \
  packages/mobile/src/__tests__/exchange.test.ts | grep '^{"scenario":"loopback"' > local.jsonl
```

The existing direct-channel suite also checks unconfirmed consent, private
routes and live permission withdrawal during TURN retransmission. Withdrawal
blocks the retry and deposit, leaving the operation pending. The offline case
recovers the exact pending operation after both paths fail. The new observer
rejects private configuration fields and missing opt-in before opening a
profile. The negative and paired tests check output for sensitive values.

### Development history

The initial sandbox denied socket binding before any exchange. With permission
to bind loopback, the first combined fixture failed both cases, at the UDP
final drain and on a TURN reconnect send. Counting the shared IP's two
publications, three consent writes including recovery, four ICE descriptions
and two fallback deposits gives 11 writes against 10 per minute. The same
fixture also pooled fetches and ACKs against 30 reads per minute. The reports
identify failed stages, not definitive server causes. A dedicated measurement
relay passed both cases with the same limits. The first composed run passed
39/39. The final run adds a control with no usable mapped candidate to measure
actual mailbox receipt separately from duplicate suppression after ACK loss.

### Final local result · 14 December 2026

Build and standalone type check passed. Six suites passed **40/40** on macOS
arm64 with Node 24.19.0, npm 11.17.0 and Vitest 4.1.11. Base `adafa49f`,
observer Git blob `2adb4a024c11a64066cf40e8f1b67eeb9ca3caa8`, test blob
`7142c7db7aeaf46bf56b93b0a869a3ea24755fde`. One executor, GPT-6, effort
and account quota unavailable at exit. One fixture correction after the
initial failures. No application or protocol code changed.

[Six redacted observations](v06-connectivity-loopback-2026-12-14.jsonl)
are ordered A then B for each row below. These are individual observations,
not performance estimates. Each delivery range includes the close.

| Loopback case | Attempts / successes | Connect then reconnect ms, A / B | Delivery ms | Failures and outcome |
| --- | --- | --- | --- | --- |
| Mapped UDP | 1 / 1 | 7874 then 1152 / 2115 then 1124 | 4–19 | All 7 peer ACKs received |
| Fixture TURN with ACK loss at sequence 1 | 1 / 1 | 2192 then 2197 / 6234 then 7125 | 6–19 | Two direct failures, two successful duplicate deposits, no duplicate commits. Both resumed TURN |
| Unusable mapped port, no TURN | 1 / 1 | 55 then 65 / 56 then 64 | 1511–1529 | All four ICE decisions fell back. All 7 operations arrived via mailbox |

Both histories agreed on each of the 21 operations, including three closes.
No operation remained pending and both relay fixtures drained in each case.
The last control rejects a mapped port during gathering. It does not emulate
a carrier or prove behavior when every UDP packet is dropped.

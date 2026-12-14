# Operating the WSS bridge pilot

A reachable bridge introduces storage volunteers and forwards encrypted operations. A storage volunteer runs the ordinary Resonance matching and mailbox service on loopback. A phone and a storage volunteer each open outbound connections. The bridge can observe their network addresses, destination identity, timing and traffic sizes. Only the storage service opens the destination layer. Signing, replay checks, admission, and storage quotas are applied by the existing handlers.

## Bring participants online

1. Start the storage relay once with a persistent data directory. Record its infrastructure DID from the startup log. For a desktop storage volunteer, enable the existing relay service and use its infrastructure ID. Keep the data directory when changing contacts.
2. Run two separately reachable WSS relays with trusted certificates. Give each its own persistent identity, set its advertised origin in `RELAY_PUBLIC_ENDPOINTS`, and configure the required encrypted identity keystore using `RELAY_IDENTITY_PASSPHRASE_FILE`. The usual public relay DNS and TLS setup applies to these operators.
3. On each bridge set `RELAY_BRIDGE_ENABLED=true` and include the storage DID in `RELAY_BRIDGE_TARGET_IDS`. Set `RELAY_CONTACTS` on the second bridge to the first origin so its signed descriptor is announced over an authenticated link. To enroll bridges as a community, give its operators the same random 32-byte directory key through a private channel. Set it in the bridge policy file described below. Each joining bridge proves membership over its authenticated relay link, bound to the current handshake and both identities. The directory then includes that live bridge automatically. Operators can instead approve individual incoming bridge identities with `RELAY_BRIDGE_PEER_IDS`. Live authenticated outbound bridge contacts also qualify. The CLI identity lists accept comma-separated identifiers. Use separate enrollment decisions for replica placement.
4. On the storage relay set `RELAY_HOST=127.0.0.1` and `RELAY_BRIDGE_SEEDS=wss://first.example/`. Restart it. The storage relay learns additional bridge endpoints from the directory and registers with up to four over outbound WSS. It retains verified identity hints in its data directory for restart. No public certificate or inbound Internet port is needed on this machine. In the desktop app the equivalent is adding `wss://first.example/#bridges` under **Volunteer relay contacts** and enabling **Act as Relay**.
5. Give phones the invitation `wss://first.example/#bridges`. For a pilot build this value can be bundled as `VITE_PILOT_RELAY`. After a successful exchange through a surviving bridge, **Invite someone** in the phone settings shares its identity-pinned address. Keep independent introductions available for fresh installs.

A reachable desktop service behind an operator-configured TLS proxy can publish the bridge role using its existing `RESONANCE_RELAY_PUBLIC_ENDPOINTS` and identity passphrase file. Set `RESONANCE_RELAY_BRIDGE_FILE` before starting the desktop service. Point it to a JSON file such as the following, substituting the actual infrastructure DIDs. The standalone relay accepts the same file via `RELAY_BRIDGE_FILE`. The file enables the role and takes precedence over the environment lists. Restrict its permissions to the operator. Share the directory key only with bridge operators. Key holders can introduce new transit endpoints to this community. Storage identities still require separate enrollment.

```json
{
  "targetIds": ["<storage relay DID>"],
  "peerIds": [],
  "directoryKey": "<64 lowercase hex characters generated with openssl rand -hex 32>"
}
```

Discovery, directory signatures and transport encryption are independent of storage authority. A bridge announcement provides zero storage receipts. Existing posts retain their storage identity when routes change. A phone volunteering background replica storage continues to use its charging, Wi-Fi and scheduling settings. The public bridge role requires a reachable endpoint.

## Daily entry rotation

On a cold start the mobile pilot tries the configured introduction first.
Within the same community's warm directory window (at most 30 seconds), a
new post draws its own entry from the current signed peer descriptors.
It uses a fresh random 32-byte seed and the VRF below with `initial` in
place of a previous DID. Only distinct unexpired identities whose endpoints
survive the pins and contact cap participate. Cached contacts outside that
roster remain available for fallback. One eligible identity wins directly.

The elected bridge must offer the existing storage destination or, for a
new post, the warm directory's default destination. A different target
ordering cannot redirect the post. If necessary the client tries the
previously working contact next. It saves the target before sending, then
saves the seed, UTC day and actual authenticated entry in the encrypted
post. Older posts acquire this state on their next successful exchange.

On the first use in a later UTC day, the client excludes the previous identity
and sorts the remaining distinct known bridge identities. The sr25519 VRF
uses the context `resonance/mobile/bridge-rotation/v1` and UTF-8 JSON
`[day, previousIdentity, sortedIdentities]`. The client verifies the proof
locally and reduces the SHA-512 hash of the 32-byte output point modulo the
candidate count. Multiple URLs for one identity give it one chance in the draw.
The proof, public key and seed stay off the wire. Publishing them could link
visits. This verifies a choice for a given local key and roster. It cannot
prove roster completeness, operator independence or honest key generation.

Candidates still need a signed, current directory and a route to the requested
storage identity. If the chosen bridge fails, the client can try other contacts,
including the prior bridge. It records the successful path. With no known
alternative it can keep using the sole entry. Clock rollback does not trigger a
fresh draw. No timer wakes the phone. A vault write failure stops the exchange
before any further bridge or replica attempts. The original storage service
can still correlate activity on its post, and bridges can correlate addresses
and timing across visits.

## Reproduce the app-protocol check

With Node 24, locked root dependencies and OpenSSL installed, run the following from the repository root in a disposable test directory for certificates.

```sh
certdir=$(mktemp -d)
sh packages/mobile/e2e/overnight-tls.sh "$certdir"
NODE_EXTRA_CA_CERTS="$certdir/test-ca.crt" RESONANCE_EVAL_CERT_DIR="$certdir" \
  node --import tsx packages/eval/scripts/founder-outage/app-bridges.mjs
```

The check uses two TLS bridge servers, the normal mobile publication and consent functions, and a loopback storage volunteer. It discovers the second bridge through the first, stops the first, restarts storage, rejoins with cached identities, and uses an invitation for a fresh participant. It rejects a wrong bridge identity and an unavailable pinned storage identity. For the Linux firewall variant set `RESONANCE_EVAL_SPLIT_443=1`, issue the disposable certificate for both 127.0.0.1 and 127.0.0.2, and block outbound UDP inside an isolated container. Both public-facing test listeners then use TCP 443.

## Replicated mailbox read after origin loss

A mobile bridge client remembers up to five placement identities returned inside its origin's signed response to its authenticated publication-mailbox fetch. This design needs at least one such response before the outage. These identities describe intended placements; stored publication receipts and the arrival of mailbox envelopes are separate events. Fallback only performs an owner-authorized fetch and acknowledges recovered envelopes at the responding replica. New publications, withdrawals and consent deposits continue to use their original target. The placement controller samples authenticated links locally, retains four UTC-day masks per peer, and prefers coverage observed on two of the last three completed days within existing network failure-domain priorities.

Use the same loopback certificate setup as above and replace app-bridges.mjs with app-replica-hours.mjs. The test seeds three days of historical observations, starts four independent storage identities with two overlapping day profiles, publishes through the mobile exchange, and checks three signed storage receipts per publication. It stops the founder, origin, both day peers and the evening peer without handing off state. The remaining bridge and night peer must serve four different encrypted notices previously unseen by the readers. Time includes discovery, decryption, local save callback and remote acknowledgement. The callback emulates device persistence in memory. The final control removes the night peer as well and requires the app to report failure.

## Succession of a public pilot community

An authenticated home relay can send its signed retirement request over its existing outbound relay link. The controller checks the sender, deadline and receipt for the exact publication operation before changing placement. A handoff acknowledgement records acceptance of that change. A durability receipt from the replacement records a separate successful storage operation.

After an owner fetches a public publication mailbox over a registered bridge, the storage relay can sign a seven-day volunteer invitation bound to that bridge. The mobile share action includes this bearer ticket in the URL fragment. A home relay using that invitation proves its own identity and transport key; an existing enrolled storage identity or a confirmed live successor must vouch for the ticket. New volunteer identities do not require individual entries in the operator file. Keep the invitation within the intended community. The bridge limits delegated connections to sixteen and keeps its total limit of thirty-two.

The bridge can become a storage controller for public publication operations when its community has invited successor capacity. It receives the signed public operation, uses normal journaled placement, and forwards it over authenticated links to other eligible homes in the same sponsor family. The data handled in this role includes the public matching fingerprint and publication mailbox address. The bridge lists a new serving identity after a signed storage receipt. Private groups, relationship synchronization and forwarded searches are excluded from the automatically learned outbound bridge role. A new client supplies its own matching publication and receives the match in its own mailbox.

Run `generation-turnover.mjs` with the certificate environment shown above. The test starts four new storage identities after the old publication has three signed receipts. They receive only the shared invitation. Before stopping the original storage controller the test checks successor receipts. A new mobile client process must recover the exact pre-turnover publication through matching, and its own new publication must receive independent successor receipts. Public bridge infrastructure still requires an initial reachable endpoint and community enrollment.

## Issue #12 experiment record · 14 December 2026

K6 observer privacy, mobile WSS entry selection on development `8e38db60`.
The last successful bridge currently gets first priority indefinitely, even
after its cached catalog expires. Desktop private RPCs already draw fresh entries.
Test whether the first exchange in a new UTC day can take a different authenticated
bridge to the **same** storage identity while both bridges are healthy.

- Require a verifiable local draw bound to the day and eligible identities,
  rejection of altered proofs, and no preference for an alias of the previous
  relay over another available identity. Keep first-contact invitations, exact
  retries, signed challenge/response checks and the bounded encrypted fallback.
- Exercise day boundaries, restart, single entry, live WSS routing, outage and
  consent. Stop on a pin bypass, direct downgrade, persistent selection of the
  old healthy entry despite a usable alternative, or exposure of selection
  material on the wire. Retain the 16-contact and existing time limits. Add no
  idle traffic, background job, or public identifier.
- Exclude storage migration, network-wide relay election, ICE (#13), direct
  versus bridged selection (#14), and changes to desktop sampling or DEC-026.
  No K6 or production qualification. One bounded implementation from 09:25 UTC.
  Account quota and historical effort unavailable.

### Local results

Candidate `e7ad9cfee07dd7d8ed99523be2ddc08bdd1af4a9`, macOS, Node
24.19.0, 14 December 2026. All checks passed with local socket access.

| Check | Observation |
| --- | --- |
| `node_modules/.bin/vitest run --maxWorkers=1 packages/mobile/src/__tests__` | 23 tests in seven files, including tampered VRF proofs, changed key and roster, day gaps, aliases and encrypted state restoration. |
| `node_modules/.bin/tsc --noEmit -p packages/mobile/tsconfig.json` | Passed. |
| Vite `build({build:{write:false}})` from `packages/mobile` | 12 outputs in memory. Skips model copying and native packaging. |
| `app-bridges.mjs` as above | A → B → A with both bridges live, aging only the saved day. Observed the actual socket destinations. Simulated vault failure stopped after one challenge and one request despite a replica hint. Original target, founder outage, restart, invitation and mutual consent checks passed. |
| `app-replica-hours.mjs` as above | Four recovered matches with origin offline. No match accepted when the final replica went offline. |

A GPT-6 Astra reviewer at high effort accepted the local selection design on
first static review. One executor correction made vault failures terminal
across replica reads and removed preference order from the public contact
cache. Follow-up review accepted it. The executor's precise model settings
and account counters were unavailable at entry and exit (09:25–09:34 UTC).
No physical device, independent-network or observer-resistance result is
claimed.

## Issue #62 experiment record · 14 December 2026

K6 mobile observer privacy, bounded follow-up to #12 and #11 on development
`adafa49f`. A new post reuses another post's successful entry during a warm
directory window. Test independent initial entry selection within the signed
roster. Preserve the introduction on cold start, storage destination, per-post
UTC rotation, signed replies, consent, scoped placement and withdrawal. Keep
the 16-contact limit, existing deadlines and zero idle requests. Stop on any
pin bypass, exposed selection secret, lost operation or increased private
operation count. No storage migration, transport change, DEC-026 or K6 claim.

Freeze one synthetic phone, three available distinct bridge identities and
one storage relay. Start 24 seconds before UTC midnight. Publish and fetch
12 posts in sequence, revisit each, revisit each after midnight, then withdraw
each. Advance the clock one second per call. Count pairs of distinct initial
publications observable together at one entry (require fewer than 66/66),
same-post entry reuse per day, exact storage identifiers and cross-hop request
IDs. Also record directory and private request counts, bidirectional client
message bytes and median/p95 elapsed call time. Use real signed and encrypted
frames with in-memory relay responders. No chosen queries, classifier or
address anonymization. Check live WSS, outages and scoped receipts separately.
One implementation starting 11:05 UTC, shared weekly usage 17% at entry.

### What observers can link

| Observer | Within a post and across UTC days | Across posts |
| --- | --- | --- |
| One transit bridge | Sees the phone address, destination, times, padded lengths and one fresh private request ID per exchange. It can group a day's visits by address. A later day may use another bridge, but fallback, a sole bridge or subsequent rotation can bring the address back. | Previously the last successful entry inherited all new posts in a warm burst. Independent draws reduce this concentration. The invitation still sees cold starts. Directory challenges and failed attempts also expose the address. A transit-only bridge cannot read the signed post or know the experiment's post labels. |
| Origin or authorized storage replica | The publication ID, signing key, mailbox and signed revisions link operations. The origin verifies mailbox access, and the tombstone names the publication and key. Replicas need continuity to verify scoped updates, sign receipts and retire prior copies. UTC changes leave these facts intact. | Each post has fresh keys and a mailbox. The public fingerprint, group, timestamps, bridge path and match or consent metadata can still suggest relationships. A storage operator sees its bridge connection, without the original client address in the forwarded payload. A bridge acting as a public replica controller also has storage visibility for that role. |
| Cooperating operators | The entry and destination can join each forwarded request exactly on its shared request ID, associating a source address with a signed operation. The ID changes with each fresh envelope. | Bridges can pool address and timing observations. Several DIDs can have one operator. Storage participants can compare copies and fingerprints. Reused addresses, sparse traffic and a small roster can overwhelm entry diversity. |

### Synthetic comparison and local checks

Baseline `9990efa1` extracts the existing random seed call for test control.
Candidate `9da70a59` uses that seed for a post's initial choice and later
rotations. On macOS arm64 with Node 24.19.0 and locked dependencies, run
the following at each revision.

```sh
node_modules/.bin/vitest run --reporter=verbose --silent=false \
  packages/mobile/src/__tests__/bridge-correlation.test.ts -t 'measures cross-post'
```

The paired run used the candidate fixture at both revisions, changing only
the baseline expected distribution to `[12, 0, 0]` and pair count to 66.
The original baseline fixture reports the same counts and bytes, omitting
the subsequent two-day overlap diagnostic. Synthetic relay signing identities
and selection seeds are fixed. Post keys, nonces and HPKE remain fresh.
The evaluator records actual entry endpoints and uses decrypted operations
at the controlled store for ground truth. For each bridge with n initial
publications, count n(n−1)/2 pairs. This measures opportunity for joint
observation. It does not estimate an attacker's accuracy.

| Observation | Before | After |
| --- | ---: | ---: |
| Initial writes by entry A / B / C | 12 / 0 / 0 | 4 / 5 / 3 |
| Pairs sharing an initial entry | 66/66 | 19/66 |
| Pairs sharing any entry over both days | 66/66 | 66/66 |
| Same-day revisits using the initial entry | 12/12 | 12/12 |
| Next-day revisits using the initial entry | 0/12 | 0/12 |
| Distinct storage signing keys / mailboxes | 12 / 12 | 12 / 12 |
| Cross-hop request ID matches | 60/60 | 60/60 |
| Private requests + directory challenges | 60 + 18 | 60 + 31 |
| Client messages in both directions, UTF-8 bytes | 1,658,262 | 1,698,549 |
| Median / p95 per call, ms | 8.29 / 19.54 | 10.34 / 22.13 |

The 47 fewer jointly visible initial pairs cost 13 extra challenges and
40,287 bytes (+2.43%). Each post visits two of three bridges, so every pair
shares at least one across both days. All 12 withdrawals succeeded. Latency
uses performance.now over 48 sequential calls including signing, cryptography
and the responders. The synthetic clock drives protocol dates only. This
single local comparison excludes real RTT, TLS, socket framing, bridge uplinks,
replication traffic and device storage latency. No physical-device or
population-level privacy conclusion follows.

- Mobile TypeScript noEmit, root build and Vite in-memory build passed.
  Vitest with `--maxWorkers=1 packages/mobile/src/__tests__/ packages/relay/src/__tests__/replica-group.integration.test.ts`
  passed 42 tests. Coverage includes aliases, a missing target, reordered
  targets, roster reduction to one bridge, offline consent, group filtering
  and signed withdrawal receipts from three prior placements.
- The live WSS checks above passed. The original store retained the resumed
  withdrawal after founder loss. With three confirmed receipts per post and
  the origin offline, four match reads completed in 2662, 2113, 2120 and
  2092 ms. The control failed to read with the last replica offline.
- GPT-6 Astra at high effort accepted the routing change on first independent
  static review. No required rework. Executor effort setting unavailable.
  Shared weekly usage was 18% at local completion (+1 percentage point,
  including other work). Historical effort is unknown. K6 remains open.

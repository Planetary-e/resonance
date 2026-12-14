# Planetary Resonance

Resonance helps people find someone who needs what they can offer. One person writes “I need a bike pump,” another offers to lend one, and their devices help them find each other. Each person chooses whether to connect. No central account is required.

Resonance has three parts. A personal device holds the original words and decides what to share. Volunteer relays help people discover each other and keep signed records available through outages. A set of evaluations exercises matching, privacy, recovery, and operating costs. The desktop, CLI, and mobile pilot share protocol components and support different stages of this design.

## What works on development

| Starting point | What you can do |
| --- | --- |
| Desktop | Publish and search, review matches, ask for the original post, and grant or deny a request. The desktop combines results from multiple relays and ranks candidates locally. [Desktop implementation and tests](docs/evals/v04-client-held-application-integration-2026-12-03.md) |
| iOS and Android | Write a need or offer offline using the bundled embedding model, publish through a configured relay, and connect by mutual consent. An opted-in phone can also host signed publication replicas. [Mobile pilot](packages/mobile/README.md) |
| CLI | Initialize a personal node, publish, search without adding a post to the index, read the inbox, and manage pairwise channels. The CLI retains its protocol v2 workflow. [Protocol v2](docs/developers/protocol-v2.md) |
| Relay | Run a standalone relay or contribute from a desktop. Configure trusted contacts, storage limits, and eligible volunteers. Relays forward searches across authenticated links and retain signed records in a journal they replay after restart. [Relay operator guide](docs/developers/relay-discovery-v0.3.md) |

## From a match to the original post

On the current desktop path, publishing puts a **signed, expiring search record** on the network. The author’s device keeps the original text, renews the record while active, and can withdraw it. A match lets someone ask for the original. The encrypted request can wait in a mailbox while the author is offline. When the author returns, they can grant or deny it. A grant delivers the original through the private channel, and the receiving device acknowledges it after saving it. Three signed relay receipts support default desktop channel creation. Those receipts establish storage of the agreed records; the author still has to participate to disclose the original. [Application integration](docs/evals/v04-client-held-application-integration-2026-12-03.md) · [Default channel and crash recovery tests](docs/evals/v04-desktop-channel-discovery-recovery-2026-12-09.md)

The publisher is responsible for periodically checking its own active post. For incoming requests, the approved design instead asks the relay to notify the addressed client when it stores a deposit. This distinction matters for both battery use and network traffic. Recovery of a missed notification during an outage is still under evaluation. [Delivery decision and resource budget](delivery/decisions/DEC-026.md) · [Partial-outage experiments](docs/handover/2026-12-07/dec026-partial-outage/README.md)

## Try it on two phones

1. **Connect both phones to the same pilot relay.** A pilot build can include the relay’s secure WebSocket address. Otherwise, enter its `wss://` address in Settings. The relay needs a certificate both phones trust.
2. **Ask on one phone and offer on the other.** Try the bike pump example. The bundled model prepares the post on the device, even offline. Publishing requires a connection. The phone sends a signed matching fingerprint and retains the original wording locally.
3. **Reopen the app or tap Refresh to see the match.** Request a connection on one phone and accept on the other. Either person can leave the match alone. A post expires after seven days, or its author can withdraw it earlier with **Stop matching**.

Pilot builds can offer optional generic push alerts through a separately operated gateway. Reopening the app works even when an alert is lost. [Build and test the mobile pilot](packages/mobile/README.md)

## How the network stays available

A relay compares fingerprints from complementary posts and delivers encrypted match notices. Relays can place signed copies with eligible volunteers, check whether those copies are still present, and repair missing copies. A signed receipt records that a particular relay stored a particular operation. Afternoon availability depends on which holders are reachable then. [Relay discovery and replication](docs/developers/relay-discovery-v0.3.md)

**Helping from a phone is optional.** In Settings, **Help run Resonance** lets a phone store copies when a relay operator has approved its volunteer ID. Background work requires charging and Wi-Fi, and Android also requires the connection to be unmetered. Eligible starts are spread across a 30-minute window, and a busy peer can ask volunteers to back off. Posts and reads start immediately. iOS and Android choose when to grant background time, so an overnight repair can still be missed. [Background scheduling decision](delivery/decisions/DEC-028.md) · [Overnight simulation and assumptions](docs/evals/dec027-overnight-phones.md)

**Finding the first relay.** A bridge-enabled mobile pilot starts from a bundled address or an invitation, verifies a signed directory, and remembers alternative bridges. A volunteer computer can serve posts and mailboxes over outbound WSS. When the first bridge goes offline the phone can reach the same storage relay through another bridge and share a new invitation. Ordinary single-relay pilot URLs are also supported. [Bridge pilot guide](docs/developers/wss-bridges.md) · [First-contact design](delivery/decisions/DEC-027.md)

**When a relay leaves**, placement controllers retain signed receipts, check the exact operations covered by those receipts, and can place missing copies on eligible spares. A graceful shutdown can trigger a handoff. After an abrupt outage the controller allows time for reconnection before replacing a target. Operators can cap storage and refuse new placements. A volunteer behind NAT can receive copies through its outbound link once the controller approves its identity. [Placement, quotas, and handoff](docs/developers/relay-discovery-v0.3.md) · [Five-relay churn tests](docs/developers/churn-harness-v0.3.md)

The bootstrap and scheduling simulations answer different questions. During the first 100 simulated installations, new users with only the founding address could no longer join once it disappeared. In the 10,000-user simulation, four surviving relays achieved three placements within five minutes for 99.55% of offered posts with opens spread over an hour, falling to 3.34% when the same traffic arrived over six minutes. In a separate 100-phone simulation, staggering completed all 1,800 placements on each of 500 nights, yet phone copies covered only 66 of 600 publications on average the next afternoon. Peak traffic and the hours volunteers are reachable both matter when sizing a pilot. [First 100 installations](docs/evals/dec027-first-hundred.md) · [10,000-user load study](docs/evals/dec027-ten-thousand.md) · [Overnight data and energy estimates](docs/evals/dec027-overnight-phones.md)

## Run from source

Use Node.js **24 or newer**, npm, and Git. Clone the development branch to get the mobile pilot and the current relay behavior.

```sh
git clone --branch development https://github.com/Planetary-e/resonance.git
cd resonance
npm ci
```

**Mobile.** Set the pilot relay address when syncing the native projects. Replace the example hostname with your reachable TLS relay. The first build fetches and verifies the pinned model assets. iOS bundles them in the app, and Android delivers the weights in an install-time pack.

```sh
VITE_PILOT_RELAY=wss://relay.example.org npm run sync -w @resonance/mobile
cd packages/mobile
npx cap open ios      # Xcode
# or
npx cap open android  # Android Studio
```

**Local relay and CLI.** From the repository root, start a loopback relay. This address is for clients on the same computer.

```sh
RELAY_HOST=127.0.0.1 RELAY_PORT=9090 RELAY_DATA_DIR=.resonance/relay \
  npm run start --workspace=@resonance/relay
```

In a second terminal at the repository root, initialize your personal node, then publish an offer. Use a second personal node with a separate data directory for a second participant.

```sh
npm run resonance -- init
npm run resonance -- publish --type offer --relay ws://127.0.0.1:9090 \
  "I can lend a bike pump this weekend"
```

To reach several relays, repeat `--relay` with up to five distinct URLs. Each receives the same signed v2 fingerprint record and can correlate that publication with its other copies. The original text and both embedding vectors stay local.

```sh
npm run resonance -- publish --relay wss://one.example.org --relay wss://two.example.org "I need a bike pump"
npm run resonance -- status --relays
npm run resonance -- withdraw <item-id>
```

`status --relays` shows the last replies by item and URL. An acknowledgement records a successful write at that time. A lost reply leaves the result unconfirmed. One acknowledgement marks the item published, and an incomplete set returns exit code 1. Check the history before publishing again, since a new `publish` creates a new item. Use `inbox --relay <url>` separately for each relay.

By default, `withdraw` sends the same signed withdrawal to every tracked destination that still needs to acknowledge it, including those with a lost publication reply. Repeat the command to retry outstanding withdrawals. An explicit `--relay` limits the attempt to the named destinations. For older items without a recorded address, specify the original relay or the CLI uses `ws://localhost:9090`.

Run `npm run resonance -- inbox` to sync encrypted notices. Then use
`npm run resonance -- matches` to see pending matches or
`npm run resonance -- matches --all` to review local history, newest first.
Both views work offline. A match is pending while the notice and local
publication are valid and consent has yet to start. A saved consent offer
or channel counts as handled, even after the channel closes. Reading the
list leaves the status unchanged.

The CLI writes JSON diagnostics to stderr. Use `--log-level debug|info|warn|error`
to select the minimum severity (default `info`). To keep a local copy, choose a
dedicated private directory. For example, run
`npm run --silent resonance -- --log-level debug --log-dir "$HOME/.resonance/cli-logs" status`.
The CLI rotates two files of up to 1 MiB each. Logs reveal command names and
timing. Keep them private. [CLI diagnostics and limits](docs/developers/v0.4-relay-diagnostics.md#personal-node-cli-diagnostics-8-december-14-2026)

**Desktop.** Install the Tauri 2 prerequisites for your platform, then run `npx tauri dev` from `packages/app`. The desktop development backend uses port 9091 for its local relay. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) · [Desktop beta testing guide](docs/testing/v0.3-beta-pilot.md)

## Privacy and pilot evidence

Node clients and native TLS relays prefer hybrid X25519 + ML-KEM-768 for WSS.
Set `RESONANCE_RELAY_TLS=require-hybrid` before startup to require hybrid TLS 1.3.
This protects a [network hop](docs/developers/hybrid-tls.md). Upgraded peers
can separately enable [hybrid end-to-end channels and dual signatures](docs/developers/hybrid-channels.md)
for consent, disclosures, relay replies and replica receipts. Existing channels
keep their original settings. First contact still relies on classical publication keys.

The device keeps the full embedding and private signing keys locally. The author chooses whether to share the original wording with a match. Publications use separate keys. A relay still sees fingerprints and similarity, and a direct connection reveals a network address and timing. Fingerprints can be correlated across contexts. The project is a research pilot, and its privacy and availability results depend on the client, transport, and workload tested. [Protocol and threat model](docs/developers/protocol-v2.md) · [Fingerprint privacy evaluation](docs/evals/scoped-fingerprint-real-2026-10-18.md)

The experimental private transport divides what relays can observe. The entry sees the client’s address and forwards an encrypted request. The destination processes the operation and sees the entry’s address. Cooperating relays can still correlate traffic, and quiet periods provide little cover. Separate work on admission credentials, replay protection, and recovery of operator state remains subject to resource and privacy qualification. [Private transport design](docs/developers/v0.4-private-transport.md) · [Protected admission](docs/developers/v0.4-protected-admission.md) · [Recovery resource review](docs/evals/v04-dec018-resource-rebaseline-review-2026-11-21.md)

## Reproduce the evaluations

DEC-026 evaluates delivery against **1.5 MiB per successful primary operation** and **128 authorizations per owner lifetime**. The traffic accounting includes retries, failures, and background work. Finishing the default desktop exchange with three receipts and meeting the ten-second recovery deadline across outages are separate checks. [Budget definition](delivery/decisions/DEC-026.md) · [Recovery measurements](docs/handover/2026-12-07/dec026-partial-outage/README.md)

From the repository root, `npm run eval:quick` runs the quick evaluation suite. The [evaluation workspace](packages/eval/package.json) lists focused commands for embedding resources, fingerprint leakage, private timing, and witness availability. The [qualification cases](delivery/evals/cases.json) specify workloads and acceptance criteria. The consolidated capability harness has a separate baseline of 56 passing smoke cases across eight suites on revision `de51a006`. See the [platform evaluation corpus and regression harness](eval-corpus/README.md) for reproduction and comparison instructions.

| Question | Where to check |
| --- | --- |
| Can two mobile clients match, reconnect, and consent? | Run `npx vitest run packages/mobile/src/__tests__/exchange.test.ts` from the root. It uses fixed fingerprints. The [mobile guide](packages/mobile/README.md) also covers native inference, process restart, and background execution. |
| Can the default private desktop create a channel? | The [desktop recovery report](docs/evals/v04-desktop-channel-discovery-recovery-2026-12-09.md) records channel creation with three signed replica receipts and recovery after crashes. The separate ten-second foreground recovery target remains open. |
| What happens when volunteers disappear? | Run `npm run test:churn` for controlled relay failures. The [churn guide](docs/developers/churn-harness-v0.3.md) explains the measurements. The [10,000-user simulation](docs/evals/dec027-ten-thousand.md) explores network-scale assumptions. |
| What else has been measured or approved? | Browse the [evaluation reports](docs/evals/), [product decisions](delivery/decisions/), and [roadmap](ROADMAP.md). |

## Contributing

Include the client, platform, revision, and steps to reproduce when reporting a problem. For protocol changes, describe what each participant can observe and what happens if a relay disappears mid-operation. [Contribution guide](docs/developers/contributing.html) · [Open issues](https://github.com/Planetary-e/resonance/issues) · [Desktop releases](https://github.com/Planetary-e/resonance/releases)

Licensed under the [MIT License](LICENSE).

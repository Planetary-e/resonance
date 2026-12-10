# Planetary Resonance

Resonance helps people find someone who needs what they can offer. One person writes “I need a bike pump,” another offers to lend one, and their devices help them find each other. Each person chooses whether to connect. No central account is required.

The `development` branch includes an iOS and Android pilot, a desktop client, a command-line client, and a relay you can run yourself. The mobile pilot needs a reachable relay. Start with two installations and invented posts if you want to try the whole exchange. [Mobile pilot guide](packages/mobile/README.md) · [Desktop releases](https://github.com/Planetary-e/resonance/releases)

## Try it on two phones

1. **Connect both phones to the same pilot relay.** A pilot build can include the relay’s secure WebSocket address. Otherwise, enter its `wss://` address in Settings. The relay needs a certificate both phones trust.
2. **Ask on one phone and offer on the other.** Try the bike pump example. The bundled model prepares the post on the device, even offline. Publishing requires a connection. The phone sends a signed matching fingerprint and retains the original wording locally.
3. **Reopen the app or tap Refresh to see the match.** Request a connection on one phone and accept on the other. Either person can leave the match alone. A post expires after seven days, or its author can withdraw it earlier with **Stop matching**.

Native push notifications are still planned. The mobile guide includes source builds, a walkthrough, and the simulator and emulator checks. [Build and test the mobile pilot](packages/mobile/README.md)

## How the network stays available

A relay compares fingerprints from complementary posts and delivers encrypted match notices. Relays can place signed copies with eligible volunteers, check whether those copies are still present, and repair missing copies. A signed receipt records that a particular relay stored a particular operation. Afternoon availability depends on which holders are reachable then. [Relay discovery and replication](docs/developers/relay-discovery-v0.3.md)

**Helping from a phone is optional.** In Settings, **Help run Resonance** lets a phone store copies when a relay operator has approved its volunteer ID. Background work requires charging and Wi-Fi, and Android also requires the connection to be unmetered. Eligible starts are spread across a 30-minute window, and a busy peer can ask volunteers to back off. Posts and reads start immediately. iOS and Android choose when to grant background time, so an overnight repair can still be missed. [Background scheduling decision](delivery/decisions/DEC-028.md) · [Overnight simulation and assumptions](docs/evals/dec027-overnight-phones.md)

**Finding the first relay** is a separate problem. Today a phone remembers one relay address. The approved bootstrap design lets a new installation ask a founding seed for verifiable contacts, lets a friend share a contact by link or QR code, and lets a returning phone reuse previously verified contacts. These paths still need implementation and testing with the founding seed offline. [First-contact design and pilot comparison](delivery/decisions/DEC-027.md)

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

**Desktop.** Install the Tauri 2 prerequisites for your platform, then run `npx tauri dev` from `packages/app`. The desktop development backend uses port 9091 for its local relay. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) · [Desktop beta testing guide](docs/testing/v0.3-beta-pilot.md)

## Privacy and pilot evidence

The device keeps the full embedding and private signing keys locally. The author chooses whether to share the original wording with a match. Publications use separate keys. A relay still sees fingerprints and similarity, and a direct connection reveals a network address and timing. Fingerprints can be correlated across contexts. The project is a research pilot, and its privacy and availability results depend on the client, transport, and workload tested. [Protocol and threat model](docs/developers/protocol-v2.md) · [Fingerprint privacy evaluation](docs/evals/scoped-fingerprint-real-2026-10-18.md)

| Question | Where to check |
| --- | --- |
| Can two mobile clients match, reconnect, and consent? | Run `npx vitest run packages/mobile/src/__tests__/exchange.test.ts` from the root. It uses fixed fingerprints. The [mobile guide](packages/mobile/README.md) also covers native inference, process restart, and background execution. |
| Can the default private desktop create a channel? | The [desktop recovery report](docs/evals/v04-desktop-channel-discovery-recovery-2026-12-09.md) records channel creation with three signed replica receipts and recovery after crashes. The separate ten-second foreground recovery target remains open. |
| What happens when volunteers disappear? | Run `npm run test:churn` for controlled relay failures. The [churn guide](docs/developers/churn-harness-v0.3.md) explains the measurements. The [10,000-user simulation](docs/evals/dec027-ten-thousand.md) explores network-scale assumptions. |
| What else has been measured or approved? | Browse the [evaluation reports](docs/evals/), [product decisions](delivery/decisions/), and [roadmap](ROADMAP.md). |

Licensed under the [MIT License](LICENSE).

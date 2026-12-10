# Planetary Resonance

[Platform evaluation corpus and regression harness](eval-corpus/README.md)

> **Engineering handover (October 24, 2026): [start at HANDOVER](HANDOVER.md).**
> v0.4 remains incomplete; all K1–K8 are OPEN. The corrected experimental recovery
> candidate has local passing evidence and still needs independent critical review.
> Parent handover verification also passes noEmit over 671 actual source inputs;
> [the portable record](docs/handover/2026-10-24/portable-typecheck-validation.json) distinguishes this from the historical empty log.
> It is not selected by CLI/live service. Transfer the matching dirty/untracked
> working tree; do not assume the local candidate is pushed to GitHub.

**Private, decentralized discovery for complementary needs and offers.**

[Latest release](https://github.com/Planetary-e/resonance/releases/latest) · [Roadmap](ROADMAP.md) · [Protocol v2](docs/developers/protocol-v2.md) · [Open issues](https://github.com/Planetary-e/resonance/issues)

Planetary Resonance is an open-source protocol and application for helping people find one another without giving a central platform a permanent record of who they are, what they need, what they can offer, and whom they contact.

A person writes a need or offer in natural language. Their device turns it into a compact matching fingerprint, publishes it under a key created for that one publication, and keeps the original text and root identity local. A relay compares complementary fingerprints. If two publications match, both people can consent to a fresh pairwise relationship and exchange end-to-end encrypted disclosures through asynchronous mailboxes.

Resonance is currently a **research prototype**, not a production network. The protocol v2 privacy and persistence foundation is implemented, along with configured volunteer-relay replication, bounded relay-to-relay search forwarding, publication and relationship mailbox repair, receipt-authorized batch checks after storage loss, narrow signed state reconciliation, and enforced storage quotas. Private transport and mobile participation remain future milestones. Relationship mailbox replication currently requires connected volunteer links and explicitly configured client fallback URLs for retrieval after an original relay disappears; it does not yet provide a durable receipt minimum.

The inherited public projection/fingerprint path **does not satisfy K5
confidentiality**, as shown by the [failed real-text privacy screen](docs/evals/scoped-fingerprint-real-2026-10-18.md).
The inherited transport **does not satisfy K6 observer privacy**: the
[cooperating-hop screen](docs/evals/private-adversaries-2026-10-18.md) linked all
32 modeled requests. Those fixture results establish limits of the current
paths; they are not Internet-wide attack estimates. Replacement and qualification
remain open in the [handover](HANDOVER.md).

## The goal

Most discovery systems require a platform to know the participants, their intent, their history, and the outcome of their conversations. Resonance explores a different model:

- **People keep their private data.** Raw text, true embeddings, root keys, and conversation plaintext remain on user-controlled devices.
- **The network matches intent.** Natural-language needs are compared with complementary offers rather than exact keywords.
- **Activity has separate identities.** Publications, searches, relay installations, and accepted relationships use independent cryptographic keys.
- **Infrastructure comes from participants.** The target network uses volunteer devices and remains useful through replication and repair when individual relays disappear.
- **Privacy claims stay measurable.** Threat models, leakage boundaries, tests, and evaluation results live beside the implementation.
- **No account or platform tax is required.** The protocol does not require an email address, phone number, central account, or proprietary service.

The long-term aim is a public protocol that communities can operate for mutual aid, work, services, collaboration, local exchange, and other forms of human coordination without creating another behavioral-data platform.

## How it works

```text
1. Describe a need or offer
        │
        ▼
2. Your device embeds the text locally
        │
        ▼
3. Your device creates a 512-bit LSH fingerprint and a new publication key
        │
        ▼
4. A relay stores the signed publication and compares only compatible
   need/offer fingerprints
        │
        ▼
5. A match becomes a relay-signed operation and two encrypted mailbox notices
        │
        ▼
6. Each person decides whether to establish a new pairwise relationship
        │
        ▼
7. Disclosures and channel-close operations travel as end-to-end encrypted,
   signed, sequenced mailbox messages
```

Publications can be renewed or withdrawn with their own signing keys. Relay state is written to an append-only, fsynced journal before acknowledgement and is replayed after a restart. Searches use a new one-use identity, are never inserted into the index, and return publication identifiers rather than user accounts.

## Privacy and trust boundaries

Protocol v2 removes a stable user identifier from relay-visible application messages. That is an important boundary, but it does not make all network activity anonymous.

| Observer | What it can learn | What the protocol does not send it |
| --- | --- | --- |
| Personal node | The user's text, true embeddings, keys, publications, matches, and chosen disclosures | Other users' private local data |
| Relay | Source network address, timing, message size, group, item type, scoped identifiers, fingerprints, similarity, expiry, and mailbox routing metadata | Root identity, raw text, true embeddings, channel plaintext, or private publication/relationship keys |
| Matched peer | Information deliberately disclosed in that pairwise relationship | Unrelated publications, searches, matches, or relationships |
| Network observer | Endpoints, timing, direction, and message sizes | End-to-end encrypted mailbox contents |

Important limits in the current version:

- Similarity matching reveals that some fingerprints are close. Public projection rotation does not make them unlinkable: a [real-model screening experiment](docs/evals/scoped-fingerprint-real-2026-10-18.md) linked 86–97% of a fixed 100-offer population across scopes using the fingerprints and public matrices. Live clients still use the static pilot matrix. Matching-quality and stronger privacy gates remain open.
- A relay or network observer can still correlate requests by IP address, timing, size, and repeated fingerprints. The v0.4 branch implements experimental two-hop transport, padding, bounded batching and entry rotation. These do not establish protection during quiet periods or against colluding operators; independent operator verification and network validation remain open.
- Current clients use one configured relay at a time. That relay can now forward a search across at most two authenticated relay-link hops, consulting up to five connected, group-compatible volunteers per hop when its local index has fewer than the requested number of results. A timeout returns the results available locally and from peers that replied. The relay does not dial unverified peer-exchange hints to answer a search; signed remote scores are relay assertions, not independent match proofs.
- A relay with configured authenticated relay contacts automatically attempts to place each locally submitted publication or tombstone on up to five live eligible volunteer relays. New selections prefer different observed endpoint failure domains—IPv4 `/24`, IPv6 `/48`, or exact DNS hostname—before using another relay in a domain already selected. This reduces obvious shared-network fate but does not prove independent operators or physical locations. The relay records positive signed receipts durably and retries pending configured targets after reconnect or restart. It retains a disconnected target through a configurable outage grace period, then replaces it only when a connected eligible spare can preserve the placement size. A signed `capacity-exhausted` refusal or a receipt-backed signed graceful retirement also removes that target for the exact operation and seeks another configured volunteer. A signed `stale`, `conflict`, or `terminal` refusal authorizes one read-only state request to that exact target; if it returns an unambiguous newer owner-signed operation, the source adopts it locally without automatically placing it elsewhere. Conflicts, unavailable state, `unsupported-group`, and `invalid` remain quarantined until a newer owner-signed operation is accepted locally. Rate limits and persistence failures retain the target for bounded retry. A later publication revision makes a fresh target decision. Until a record has enough receipts, the local relay may still be its only copy.
- A signed receipt proves a relay fsynced one exact operation at one point in time. Receipt-holders are periodically checked over their authenticated link in target-scoped batches of up to 64 receipts; one signed bitmap reports which exact operations remain present, and a missing bit causes a fresh placement attempt. Each query still requires the target's prior signed receipt, so it cannot probe arbitrary publication IDs or enumerate the target's full inventory. This is still a relay's assertion at one moment, not proof that it is continuously online or independently operated. A relay that returns with the same infrastructure identity can repair its copy; a relay that remains offline beyond the grace period can be rotated out when a live spare exists.
- A volunteer relay now enforces an operator-chosen allocation for retained publication state and can return a signed `capacity-exhausted` receipt. It can also cap the allocation attributed to each inbound relay identity. Every new journal row carries explicit `local`, `replica`, or `legacy` provenance, so local state remains outside inbound-peer accounting even if the relay later recreates its infrastructure identity. Unmarked historical rows are conservatively charged to one legacy allocation bucket rather than guessed as local or remote; later updates and tombstones carry the explicit legacy tag so a compactor preserves that accounting. Each quota keeps a 512-byte protected withdrawal reserve for a valid tombstone that arrives before its live predecessor; new live publications cannot consume it. Its public descriptor reports a coarse, rate-limited admission-capacity hint based on retained-state quota and current journal headroom, not measured filesystem free space. Safe compaction removes expired delivery and obsolete repair history, but active matches, placements, unexpired envelopes, and tombstones can still fill the finite journal and stop new writes.
- A relay that shuts down normally sends signed, bounded handoff batches to reachable original placement controllers. Each controller verifies its own receipt for the exact hosted operation, durably excludes the retiring relay, selects a connected spare, queues repair, and signs an acknowledgement. Shutdown waits at most two seconds per reachable controller and reports whether the minimum receipt count already existed elsewhere; it does not wait for the replacement write to finish. Crashes and offline controllers still rely on inventory checks and repair.
- The project does not operate a required fleet of permanent servers. The planned availability model depends on several independently operated volunteer devices.

Read the full [protocol v2 threat model](docs/developers/protocol-v2.md) and [roadmap](ROADMAP.md) before relying on Resonance for sensitive activity.

## Project status

| Area | Status |
| --- | --- |
| Protocol v2 scoped publication, search, and relationship identities | Implemented |
| Signed publication revisions, expiry, withdrawal, and terminal tombstones | Implemented |
| Durable relay journal, restart replay, signed matches, encrypted mailboxes | Implemented |
| Pairwise consent, encrypted disclosures, retries, and channel close | Implemented |
| CLI and Tauri desktop flows | Implemented from current source |
| v0.1 local-data backup and upgrade | Implemented |
| Configured-relay placement, failure-domain preference, signed receipts, persistent repair state, reconnect retry, offline-target replacement, receipt-scoped batch checks, and publication-state quotas | Implemented v0.3 foundation |
| Signed graceful replica handoff | Implemented v0.3 foundation |
| Journal compaction, bounded query forwarding, publication-mailbox replication, match-notice deduplication, desktop background relay service, and five-relay churn harness | Implemented v0.3 foundation |
| Pairwise relationship-mailbox placement, broader churn evaluation, and full resource accounting | Remaining v0.3 work |
| Private two-hop transport and anonymous abuse-control credentials | Experimental two-hop transport and blind tokens implemented on v0.4; membership, durable migration and stronger privacy validation remain open |
| iOS and Android clients | Planned for v0.5 |

The current validation baseline is:

- **More than 300 automated tests** across core, node, relay, storage, migration, and integration flows
- **44/44 evaluation gates passing**
- **93.3% recall** for the evaluated 512-bit LSH configuration at a 0.7 Hamming-similarity threshold
- **2.3 ms p95** for a 10,000-fingerprint Hamming scan on the recorded evaluation machine
- **42.4 ms** relay publication round trip and **134.1 ms** publication-to-encrypted-match delivery in the recorded run

These are development measurements, not service-level guarantees. See the [latest committed evaluation report](docs/evals/eval-2026-09-28-13-43-18.md) for the dataset, platform, thresholds, informational metrics, and complete results.

## Use Resonance

### Download a desktop build

Installers are published on [GitHub Releases](https://github.com/Planetary-e/resonance/releases). Check each release's tag and notes before installing; available packages include an Apple Silicon macOS DMG, a Windows x64 installer, and Linux Debian/RPM packages.

Packaged releases may lag the protocol on `main`. Read the release notes and use the source workflow below when you want the newest protocol behavior.

Friends testing a v0.3 beta should follow the [volunteer test guide](docs/testing/v0.3-beta-pilot.md). Use invented data: network metadata and fingerprints are not yet protected by the planned private transport. A cross-household test needs at least one trusted volunteer with a reachable relay endpoint; the desktop app itself connects outbound only.

The release workflow runs when a version tag is pushed, or when a maintainer starts it manually. Merging source changes into `main` does not immediately replace the downloadable applications.

### Run the current protocol from source

Requirements:

- Node.js 20 or newer
- npm
- Git

Clone, install exactly the locked dependencies, and verify the checkout:

```bash
git clone https://github.com/Planetary-e/resonance.git
cd resonance
npm ci
npm run build
npm test
```

The first embedding test, evaluation, or identity initialization downloads and caches the language model, so the first run takes longer.

### Start a local relay

From the repository root:

```bash
RELAY_HOST=127.0.0.1 \
RELAY_PORT=9090 \
RELAY_DATA_DIR=.resonance/relay \
npm run start --workspace=@resonance/relay
```

For local v0.4 transport testing, set `RESONANCE_EXPERIMENTAL_PRIVATE_ROUTE_URLS` before starting the app server. Give it a comma-separated list with an **entry relay first** and one or more **destination relays after it**. The client contacts the entry to obtain each destination's signed key and refuses a route when it cannot verify the destination response and a different observed IP domain. For DNS-named destinations, it also checks the entry's IP claim against a fresh lookup by the client's resolver. This lookup does not authenticate DNS or prove distinct relay operators, and it exposes the destination hostname to the resolver. Relays fsync short-lived private request replay evidence before forwarding or applying it and reload that evidence after restart. Public endpoints require `wss://`. This mode is experimental; see the [v0.4 roadmap](ROADMAP.md) for its remaining trust limits.

The relay writes its infrastructure identity and operation journal under `RELAY_DATA_DIR`. Stop it with `Ctrl+C`; accepted operations are replayed on the next start.

In the desktop app, enter one or more trusted volunteer relay WebSocket addresses under **Volunteer relay contacts**, then enable **Act as Relay**. The app installs a user-level background job (launchd on macOS, systemd on Linux, Task Scheduler on Windows) that runs the standalone relay independently of the window. It listens only on the local loopback interface and maintains outbound authenticated links to the configured contacts, so it can keep contributing after the graphical app closes without an inbound Internet port. Turning the switch off removes the job. The app reports whether the job is running; contacts are explicit choices, while discovery results remain hints. Platform service installation still needs release-package validation on Windows and Linux.

To expose signed v0.3 discovery metadata, set `RELAY_PUBLIC_ENDPOINTS` to the relay's comma-separated public WebSocket endpoints. Use `RELAY_CONTACTS` for configured relay hints and authenticated outbound links; every contacted relay and every descriptor it returns is verified independently. A relay with contacts and no public endpoint advertises itself as `outbound-only`. `RELAY_PUBLICATION_STORAGE_QUOTA_BYTES` limits retained publication state and must not exceed `RELAY_STORAGE_AVAILABLE_BYTES`; it defaults to that value. `RELAY_REPLICA_STORAGE_PER_RELAY_BYTES` can impose a smaller allocation for each inbound relay identity. The relay-wide and per-relay quotas each keep a 512-byte withdrawal reserve. New rows carry explicit local, replica, or legacy allocation provenance; unmarked historic rows remain in one conservative legacy bucket, reported only through exact local or authorized statistics. The descriptor rounds available capacity down to 64 KiB and updates it at most once a minute; authenticated relay links re-establish on that cadence to receive the latest signed hint. Use it as a placement preference and rely on a signed `capacity-exhausted` response for an exact refusal. A local publication or tombstone creates a durable placement intent, selects up to five live eligible targets from explicit outbound contacts and approved inbound volunteer IDs, and records only positive signed fsync receipts. It retries missing selected targets on reconnect and after restart, while retaining prior targets for updates and tombstones. `RELAY_REPLICA_OFFLINE_REPLACEMENT_MS` sets the outage grace period before an offline selected target may be replaced by a connected eligible spare; it defaults to five minutes and must be at least 100 milliseconds. A replacement is journaled before repair starts and occurs only when the spare preserves the placement size. Receipt-holders receive periodic target-scoped batch checks; only the relay that holds each target's prior signed receipt can ask, and a clear bit in the signed presence bitmap schedules repair. Peer-exchange results are never dialed automatically. See [Relay discovery for v0.3](docs/developers/relay-discovery-v0.3.md) for the protocol, current limits, and trust model.

Set `RELAY_ADMIN_API_KEY` to enable the exact operational `/stats` endpoint. Without it, `/stats` is disabled; the programmatic relay API remains available to an embedding operator.

The authenticated stats report transport ingress and egress, process CPU time, relay data-file bytes, retained mailbox and journal bytes, and the minimum publication, mailbox, and journal quotas needed for accepted state. Transport and CPU totals start again when the relay process restarts; transport counts TCP/WebSocket and HTTP sockets, not LAN-discovery UDP. On restart, a relay refuses a storage quota below retained commitments. The desktop shows the current storage floor before a smaller publication limit can be applied. New-work ingress, CPU, power, and hours controls still limit discretionary admissions; repairs, acknowledgements, and withdrawals continue even if they exceed those budgets.

To allow a directly reachable relay to place copies onto volunteers that connected to it from behind NAT, set `RELAY_INBOUND_REPLICA_TARGET_IDS` on that relay to a comma-separated list of approved relay IDs. Each volunteer can read its own infrastructure ID from the desktop relay status or its local authenticated `/stats` response and share it with the contact it trusts. The direct relay verifies the signed link descriptor and selects only approved, currently connected IDs with the required storage and group capabilities. A successful placement still requires a signed fsync receipt; merely knowing or advertising an ID grants no storage placement.

Run `npm run test:churn` to exercise five outbound-only volunteers through link isolation, abrupt loss, empty-journal repair, controller outage, and reconnection. The command also tests search from an unseeded relay and encrypted notice delivery after the controller and two volunteers stop. The [churn harness guide](docs/developers/churn-harness-v0.3.md) explains the logged measurements and the limits of these local tests.

The current transport is suitable for local development and controlled testing. It is not yet the private, authenticated Internet transport described in the roadmap.

### Use the CLI

Open another terminal in the repository root. Initialize a personal node; omitting `--password` keeps the password out of shell history and prompts for it interactively.

```bash
npm run resonance -- init

# Publish an offer to the local relay
npm run resonance -- publish \
  --type offer \
  --relay ws://127.0.0.1:9090 \
  "Experienced bicycle mechanic available on weekends"

# Search for complementary offers without creating an indexed publication
npm run resonance -- search \
  --type need \
  --relay ws://127.0.0.1:9090 \
  "I need help repairing a bicycle this weekend"

# Fetch encrypted match, consent, and channel mailbox messages
npm run resonance -- inbox --relay ws://127.0.0.1:9090

# Inspect local state
npm run resonance -- status
npm run resonance -- matches
```

A real match requires complementary publications from two personal nodes. To simulate two people on one computer, give each process a different data directory:

```bash
RESONANCE_DATA_DIR=.resonance/alice npm run resonance -- init
RESONANCE_DATA_DIR=.resonance/bob npm run resonance -- init
```

Run subsequent commands with the same `RESONANCE_DATA_DIR` for that participant. After both sides run `inbox`, use the displayed `matchId` and `channelId`:

```bash
RESONANCE_DATA_DIR=.resonance/alice \
  npm run resonance -- connect <matchId> --relay ws://127.0.0.1:9090

RESONANCE_DATA_DIR=.resonance/bob \
  npm run resonance -- inbox --relay ws://127.0.0.1:9090

RESONANCE_DATA_DIR=.resonance/alice \
  npm run resonance -- inbox --relay ws://127.0.0.1:9090

RESONANCE_DATA_DIR=.resonance/alice \
  npm run resonance -- channel <channelId> --relay ws://127.0.0.1:9090
```

Inside a channel, use:

```text
/disclose general <text>
/disclose specific <text>
/disclose identifying <text>
/sync
/status
/close
```

Run `npm run resonance -- --help` or append `--help` to a subcommand for the complete current interface.

### Upgrade v0.1 local data

The upgrade creates a timestamped backup of the encrypted identity and database before opening the old schema. It then gives every active legacy item fresh protocol v2 publication and mailbox keys.

```bash
npm run resonance -- upgrade-v2 --relay ws://127.0.0.1:9090
```

Use `--local-only` to prepare records without contacting a relay. Read the [v0.1 to v0.2 upgrade guide](docs/developers/v0.1-to-v0.2-upgrade.md) before upgrading important local data.

### Run the desktop application from source

Install the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system, including Rust and the required system WebView libraries. Then, from the repository root:

```bash
# The development desktop backend currently expects its relay on port 9091
RELAY_HOST=127.0.0.1 RELAY_PORT=9091 RELAY_DATA_DIR=.resonance/relay \
  npm run start --workspace=@resonance/relay
```

In a second terminal:

```bash
cd packages/app
npx tauri dev
```

The desktop app manages the same personal-node concepts as the CLI and can also start a local relay from the dashboard when its configured relay port is free. Closing the current application stops its supervised backend process.

To create an installer for the current operating system:

```bash
cd packages/app
npx tauri build
```

## CLI reference

| Command | Purpose |
| --- | --- |
| `init` | Create the encrypted root identity, initialize the local database, and prepare the embedding model |
| `publish <text>` | Store a need or offer locally and publish a scoped v2 record |
| `withdraw <itemId>` | Sign and submit a terminal tombstone with the publication key |
| `search <text>` | Run a one-use, non-indexed search for complementary publications |
| `inbox` | Fetch, verify, persist, and acknowledge match, consent, and channel envelopes |
| `matches` | List locally persisted protocol v2 matches |
| `connect <matchId>` | Start the encrypted pairwise-consent exchange for a match |
| `channel <channelId>` | Synchronize and interact with an active pairwise channel |
| `status` | Show local items, matches, channels, identity, and data directory |
| `upgrade-v2` | Back up and migrate legacy local items to unrelated v2 identities |

Networked commands accept `--relay <ws-url>`. Publication and search commands accept `--group <id>` so independently governed communities can keep their matching domains separate.

## Architecture

```text
┌──────────────────────┐                         ┌──────────────────────┐
│ Personal node A      │                         │ Personal node B      │
│                      │                         │                      │
│ raw text + embedding │                         │ raw text + embedding │
│ root and scoped keys │                         │ root and scoped keys │
│ encrypted local DB   │                         │ encrypted local DB   │
└──────────┬───────────┘                         └──────────┬───────────┘
           │ signed publication/search requests            │
           │ 512-bit fingerprints                          │
           ▼                                               ▼
        ┌─────────────────────────────────────────────────────┐
        │ Volunteer relay                                    │
        │                                                     │
        │ Hamming matcher · signed match operations           │
        │ durable journal · encrypted asynchronous mailboxes  │
        └──────────────────────────┬──────────────────────────┘
                                   │ opaque encrypted envelopes
                    ┌──────────────┴──────────────┐
                    │ Fresh pairwise relationship │
                    │ consent · disclosures · close│
                    └─────────────────────────────┘
```

The desktop package contains a personal node and an optional relay role. Their identities, data stores, and lifecycle are separate even when they run on the same device.

## Repository map

```text
packages/
  core/    Cryptography, embeddings, fingerprints, protocol objects, mailboxes
  relay/   WebSocket relay, Hamming index, durable journal, matching and delivery
  node/    CLI, encrypted local store, relay client, migration, pairwise channels
  app/     Tauri desktop shell, React interface, and local Node.js backend
  eval/    Quality, privacy, performance, storage, relay, and channel benchmarks

docs/
  developers/   Protocol, architecture, API, migration, and contribution guides
  evals/        Generated evaluation reports

ROADMAP.md      Sequenced protocol and product milestones
COMPLIANCE.md   Deployment-oriented EU legal and operational notes
```

## Develop and validate changes

From the repository root:

```bash
npm ci
npm run build
npm test
npm run eval:quick
```

Use the quick evaluation whenever a change affects embeddings, fingerprints, thresholds, matching quality, privacy behavior, storage, relay performance, or channel flow. It writes JSON output under `packages/eval/results/` and a Markdown report under `docs/evals/`.

Useful targeted commands:

```bash
npm test --workspace=@resonance/core
npm test --workspace=@resonance/relay
npm test --workspace=@resonance/node
npm run start --workspace=@resonance/relay
```

## Join the community

The project currently collaborates in public through GitHub Issues and pull requests.

- **Ask a question or propose a use case:** [open an issue](https://github.com/Planetary-e/resonance/issues/new) and explain the community, problem, and privacy or availability constraints involved.
- **Report a bug:** include the operating system, Node version, commit or release, exact command, expected behavior, actual behavior, and a minimal log with secrets and personal data removed.
- **Propose a protocol change:** start with an issue. Describe the threat model, relay failure behavior, compatibility impact, and how the change can be evaluated before writing a large implementation.
- **Contribute code or documentation:** choose an open issue, comment that you intend to work on it, create a focused branch, add appropriate tests or evaluation evidence, and open a pull request.
- **Find approachable work:** look for [`good first issue`](https://github.com/Planetary-e/resonance/labels/good%20first%20issue) and [`help wanted`](https://github.com/Planetary-e/resonance/labels/help%20wanted) labels when available.
- **Help with the next network milestone:** test volunteer links and repair across independent networks, plus background-service installation in Windows and Linux packages.

Community norms:

- Discuss ideas and evidence, and treat other participants with respect.
- Never post private keys, identity files, real personal data, or unredacted databases.
- Use synthetic fixtures unless participants have explicitly consented to another dataset.
- State privacy and reliability limits plainly. Avoid presenting prototype behavior as a production guarantee.
- Keep pull requests reviewable and include documentation when behavior or trust boundaries change.

See the [contribution guide](docs/developers/contributing.html), [open issues](https://github.com/Planetary-e/resonance/issues), and [roadmap](ROADMAP.md) for more context.

## Documentation

- [Protocol v2 and threat model](docs/developers/protocol-v2.md)
- [Relay discovery for v0.3](docs/developers/relay-discovery-v0.3.md)
- [Experimental v0.4 volunteer history operation](docs/developers/v0.4-volunteer-history-operations.md)
- [Experimental protected-owner recovery](docs/developers/v0.4-owner-history-recovery.md)
- [Actual v0.4 application exercise and resource limits](docs/evals/v04-real-app-2026-10-18.md)
- [Fingerprint quality and failed cross-scope privacy gate](docs/developers/v0.4-fingerprint-evaluation.md)
- [v0.1 to v0.2 upgrade guide](docs/developers/v0.1-to-v0.2-upgrade.md)
- [Architecture](docs/developers/architecture.html)
- [How Resonance works](docs/how-it-works.html)
- [Privacy model](docs/privacy.html)
- [Use cases](docs/use-cases.html)
- [Evaluation report](docs/evals/eval-2026-09-16-10-12-37.md)
- [Security audit](docs/security-audit-2026-03-26.md)
- [EU compliance notes](COMPLIANCE.md)

Some HTML documentation still describes the v0.1 pilot. The protocol v2 specification, upgrade guide, roadmap, tests, and current source are authoritative where they differ.

## License

[MIT](LICENSE). You may use, study, modify, and distribute the software under the license terms.

## About

Planetary Resonance is part of the [Planetary Project](https://github.com/Planetary-e), an effort to build decentralized infrastructure that returns agency and data control to the people who use it.

Created by Marcos Cuevas in Barcelona and developed in public with its contributors.

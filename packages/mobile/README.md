# Resonance mobile pilot

The React and Capacitor projects for iOS and Android share a local composer, the desktop embedding model, and the protocol v2 publication and consent formats. Each installation keeps its post text and signing keys encrypted with a device-protected storage key. The relay receives signed fingerprints. Reopening the app or tapping Refresh retrieves matches. This build requires a reachable pilot relay and supports explicit connection requests and acceptance.

## Build

From the repository root, install the locked dependencies with `npm ci`. To package a pilot invitation with the app, set `VITE_PILOT_RELAY` to the relay’s `wss://` address when building. Without it, enter the address under Settings. Use a valid TLS certificate trusted by both phones.

```sh
npm run sync -w @resonance/mobile
cd packages/mobile
npx cap open ios
# or
npx cap open android
```

Xcode builds the iOS app. The Android Gradle project uses the SDK declared in `android/variables.gradle`. The build fetches the pinned FP32 weights and tokenizer once and verifies their SHA-256 digests. The verified build cache is reusable offline. iOS bundles the model in the app. Android moves the weights to the matching_model install-time AI pack during Capacitor sync. Build an Android App Bundle and install its generated splits together when testing Play delivery. Both clients prepare the first post with local assets. A relay connection is needed to publish it.

## Verify the exchange

Use two separate installations with the same relay. Ask for a bike pump on one, wait for “Looking for matches”, and close the app. Offer a bike pump on the other. Reopen the first, request a connection, accept on the second, and reopen the first again. Both should show “Connected”. The same flow works when the offer arrives first. Stop matching withdraws the signed publication. Posts otherwise expire after seven days.

Run the relay integration check with `npx vitest run packages/mobile/src/__tests__/exchange.test.ts`. It covers both arrival orders, persistence before mailbox acknowledgement, mutual consent, and withdrawal. This test uses fixed fingerprints to isolate delivery behavior. Physical-device performance and live provider delivery still need verification.

For the on-device inference and recovery check, boot two iPhone simulators and run `npm run test:ios -w @resonance/mobile -- <requester-simulator-id> <helper-simulator-id>` after syncing. It installs fresh test bundles that block internet fetches, verifies the first device saves a post before the relay starts, and then relaunches that device to publish the saved post. It terminates the requester before the offer arrives and verifies both installations recover the same connection. It uses a temporary loopback relay and needs no push credentials.

Add `--wake` after the two simulator IDs to register a synthetic APNs address from WebKit. The harness verifies a single encrypted wake after the requester stops, drops the wake, then requires the same consent and replica checks. This runs entirely on loopback.

## Device storage

The iOS vault key lives in Keychain. Android wraps its vault key with a dedicated Android Keystore AES-GCM key in a private, backup-excluded file. Both platforms use the unlocked key to encrypt posts and their publication, mailbox and relationship secrets. The Android worker has its own separate Keystore key. On upgrade, the app reads the previous plugin format, checks that the new vault key reopens, then removes the old preference. This also handles legacy installations where the plugin fell back to base64 storage. Migration cannot undo any earlier exposure.

## Optional notifications

On a configured build choose **Settings → Allow alerts** and grant the OS permission. A compatible relay can ask a separate gateway to display “Open the app to check for updates.” Tap to reopen the app, or use Refresh in the foreground. An alert grants no access and never accepts a connection. Delivery still uses signed mailbox reads and saves each result before acknowledging it.

Alerts are off by default. The gateway and Apple or Google learn the receiving device and delivery time. The gateway can link alerts for one device. Use independent operators and leave alerts off if that exposure is unacceptable. **Turn off alerts** requests native unregistration and refreshes the mailboxes without tickets. If offline, an outstanding ticket can remain usable until the next successful read or expiry, at most 24 hours. An alert already in flight may arrive.

[Configure the independent gateway, app and relay](gateway/README.md)

## Volunteer phones

With a pilot relay configured, open Settings and enable **Help run Resonance**. This creates a separate volunteer identity for that relay. The first volunteer connection is spread over a 30-minute window. A pending slot survives reactivation, and a busy relay can request a cooldown. Posting and reading start immediately while the volunteer link waits. The phone opens an outbound authenticated connection during an eligible foreground session or a native background grant. It can hold up to 128 signed publication records and answer scoped searches; publication withdrawals take precedence over earlier copies. Turning helping off closes the link. Existing copies stay encrypted on the device so they can be verified again when helping resumes.

The pilot relay must advertise its reachable WSS endpoint and support relay links and publication replication. To authorize placement, include the phone’s volunteer ID from Settings in the controller’s existing `RELAY_INBOUND_REPLICA_TARGET_IDS` configuration. The originating relay keeps its own copy when a phone goes offline. Mailboxes and notifications continue to be handled by the existing relay infrastructure.

### Overnight repair

When helping is on, iOS requests a BGProcessingTask and Android schedules a persisted JobService. Each opportunity lasts up to 90 seconds. Background volunteering requires external power and Wi-Fi even when the user allows battery or cellular use in the foreground. Android also requires unmetered Wi-Fi. The operating system controls timing. The app does not load the matching model to repair copies.

The iOS worker uses URLSession and JavaScriptCore with the shared signing and replication code. Foreground and background sessions use the same encrypted, atomic volunteer file. Android runs a packaged worker separately from the activity. A Web Lock protects its encrypted volunteer store when execution changes hands.

After syncing, run `python3 packages/mobile/e2e/ios-overnight.py <disposable-booted-simulator-id>` to test the iOS worker. The fixture installs a temporary loopback CA and requests a UIKit background assertion after the scene goes to the background. It verifies a signed repair and reopens the app to check the stored record. A physical charging iPhone is required to qualify the overnight BGProcessing scheduler.

### Charging and battery measurement

Helping is opt-in and uses Wi-Fi by default. Switching to cellular pauses volunteering until Wi-Fi returns, unless **Allow cellular data** is enabled in the volunteer settings. Offline or unknown connections pause volunteering in either mode. The default **Only while plugged in** preference starts volunteering on external power while the app is active and closes the link on unplug or app deactivation. A full battery on external power qualifies. Unknown power state keeps the relay paused. Clear the preference to explicitly allow volunteering on battery.

Measure the additional drain on a physical handset using paired runs. Keep the same screen open, brightness, Wi-Fi signal, app build, temperature, and workload. Finish model preparation before recording. Use wireless debugging and unplug the handset. Temporarily allow volunteering on battery for the enabled runs; restore the charging-only preference afterward.

1. Record a 30-minute baseline with helping off.
2. Repeat with helping enabled and the relay connected but idle.
3. Repeat with an approved volunteer under representative traffic. Record the successful placements, searches, and bytes transferred alongside the trace. Verify the controller actually uses the phone.
4. Repeat the comparisons in reverse order. Report the mean paired differences and the spread across runs, separately for idle and active traffic.

On iPhone, use Instruments Power Profiler’s overall system battery consumption per hour. Subtract the baseline rate from each enabled rate to obtain additional percentage points per hour. On supported Android devices, use Android Studio Power Profiler’s device energy readings over the same intervals: divide total mWh by elapsed hours and subtract baseline mW. Record the device model, OS and radio alongside each result. A simulator can verify transitions but cannot measure handset battery drain.

The Android pilot workflow builds a debug App Bundle, checks the FP32 model inside its install-time pack, installs the device-specific splits on an emulator, and exercises the composer with Wi-Fi and cellular data disabled. It checks that the first post survives a process restart. A second test enables helping, returns to Home, kills the pilot process, publishes to a local TLS relay, and asks JobScheduler to run the persisted job. The relay checks the signed receipt against the enrolled ID and the original publication signature.

## Joining through volunteer bridges

A bridge invitation ends in `#bridges`, or in `#bridges=did:key:…` when it names the expected bridge identity. Enter the complete WSS invitation in Settings or bundle it in `VITE_PILOT_RELAY`. A build can carry additional independent WSS introductions in the comma-separated `VITE_PILOT_BRIDGE_SEEDS` for its bundled community. An ordinary pilot URL continues to use its original relay.

The app challenges a bridge and verifies its signed directory. It remembers the addresses and identities of other bridges in that community. Before sending a post it saves the identity of the selected storage relay with the post. Each bridge forwards an encrypted request to that relay over the volunteer’s outbound connection. If a bridge disappears the app can reach the same storage identity through another bridge. When storage itself is unavailable the post waits. A signed storage acknowledgement is required before the app marks it published.

On the first exchange for a post each new UTC day, the phone tries a different known bridge if possible. It verifies the random choice locally and keeps the previous bridge available during outages. Rotation adds no background connections. A single reachable bridge can still see repeated visits, and the same storage relay continues to serve the post.

After a successful exchange, open Settings and use **Invite someone** to share the address and identity of the recently working bridge. A new installation can use that invitation after the original seed goes offline. The recipient pastes it in Settings. Physical-device suspension and corporate proxy policies still need testing. [Operating a bridge pilot](../../docs/developers/wss-bridges.md)

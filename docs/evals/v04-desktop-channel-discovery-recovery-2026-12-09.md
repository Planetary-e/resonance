# Desktop channel creation and recovery, December 9, 2026

The default private desktop now creates a channel with three signed replica receipts. The requester observes the channel, the owner can deny one content request and grant another, and the requester receives the original text. The four-crash desktop test also drains the pending acknowledgement after restart.

The earlier comparison below records the failure that led to the fix. In later runs, newly accepted private publication writes returned an authenticated observation of the exact current stored operation. This removed redundant cold publication lookups while keeping each independent private operation fresh. The three-receipt channel check then passed with the default configuration.

The composed recovery run subsequently reached a different failure after both clients restarted and renewed their leases. The shared discovery limit can leave a requester waiting longer than the 45-second recovery observation when a private route is restored. In one trace the requester still had 19 unreserved tokens at that point. Three-receipt channel creation and the remaining recovery checkpoint are separate results.

## Why the acknowledgement stalled

When the destination was offline, indirect discovery returned WebSocket close 4004, private_destination_unavailable. The runtime previously applied its 60-second shared quota cooldown to both that outcome and an explicit rate_limited refusal. Restoring the destination therefore left an acknowledged local inbox item waiting for a timer. The correction at cc6b83ee applies the shared cooldown to rate-limit refusals. An entry propagates a downstream quota refusal even if its retry hint is absent or invalid. Both cases continue to use fresh discovery on the next eligible operation.

The test named “replays offline deposit, recipient inbox, and ACK commits with one logical request and no new spend” passed in 46.48 seconds including setup and four process deaths. It checks the recovered inbox, cleared pending ACK and sender observation.

## Initial comparison

The comparison used the desktop lifecycle integration suite with three real destination relays, two entries, the fixture's normal 64-token wallets and unchanged production rate limits. The tracer recorded runtime calls and their outcomes. Neither trace qualified for complete physical accounting.

| Observation | Default private desktop | Publication-only reuse enabled |
| --- | --- | --- |
| Requester deposits the original request | 3 successful deposits | 3 successful deposits |
| Owner deposits the channel reply | All 3 refused during discovery | 3 successful deposits, three-receipt assertion passed |
| Requester observes the channel | Channel creation returned HTTP 503 | Passed |
| Last checkpoint | Discovery rate limit on channel creation | Reopened both clients, renewed the first publication, then timed out recovering a second publication |

In the initial default trace the clients performed 12 successful publication lookups and six successful publication submits across two publications. Each publication was looked up, written and verified on three fronts. Destination selection already retained identities. The repeated wire discovery occurred in the transport for these separate RPCs. The default run with only the acknowledgement fix also failed on all three owner deposits.

In the scoped comparison, each publication call could use still-valid contacts for its own independently selected entry and exact destination. Later operations still authenticated fresh contacts. The later failed publication reported a rate-limit refusal on one route and no unreserved wallet tokens on two others. This is a separate failure from channel creation.

## Reproduction

Build from the repository root. Set a different attribution output for each run. The tracer writes synthetic fixture data to that file.

```sh
npm run build
npx vitest run --maxWorkers=1 packages/app/src/server/__tests__/client-held-crash-barriers.integration.test.ts -t 'replays offline deposit'
RESONANCE_TEST_PRIVATE_ATTRIBUTION_OUTPUT=/tmp/channel-default.json npx vitest run --maxWorkers=1 packages/app/src/server/__tests__/client-held-lifecycle.integration.test.ts -t 'desktop vertical'
RESONANCE_TEST_PUBLICATION_CONTACT_REUSE=1 RESONANCE_TEST_PRIVATE_ATTRIBUTION_OUTPUT=/tmp/channel-scoped.json npx vitest run --maxWorkers=1 packages/app/src/server/__tests__/client-held-lifecycle.integration.test.ts -t 'desktop vertical'
```

The scope remains opt-in. It changes what an observer sees on repeated exchanges and cannot detect a change in what a destination advertises between the original proof and later use. The comparison establishes a bounded channel result. The default channel fix uses fresh exchanges and leaves that experimental contact scope disabled.

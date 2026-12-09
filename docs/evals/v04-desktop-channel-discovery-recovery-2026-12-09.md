# Desktop channel creation and recovery, December 9, 2026

The four-crash desktop test drained the pending acknowledgement after restart. The default private desktop still exhausted discovery capacity during channel creation. Enabling the existing publication-only contact scope let the owner obtain all three signed receipts and the requester observe the channel in one comparison run.

## Why the acknowledgement stalled

When the destination was offline, indirect discovery returned WebSocket close 4004, private_destination_unavailable. The runtime previously applied its 60-second shared quota cooldown to both that outcome and an explicit rate_limited refusal. Restoring the destination therefore left an acknowledged local inbox item waiting for a timer. The correction at cc6b83ee applies the shared cooldown to rate-limit refusals. An entry propagates a downstream quota refusal even if its retry hint is absent or invalid. Both cases continue to use fresh discovery on the next eligible operation.

The test named “replays offline deposit, recipient inbox, and ACK commits with one logical request and no new spend” passed in 46.48 seconds including setup and four process deaths. It checks the recovered inbox, cleared pending ACK and sender observation.

## Where the discovery budget went

The comparison used the desktop lifecycle integration suite with three real destination relays, two entries, the fixture's normal 64-token wallets and unchanged production rate limits. The tracer recorded runtime calls and their outcomes. Neither trace qualified for complete physical accounting.

| Observation | Default private desktop | Publication-only reuse enabled |
| --- | --- | --- |
| Requester deposits the original request | 3 successful deposits | 3 successful deposits |
| Owner deposits the channel reply | All 3 refused during discovery | 3 successful deposits, three-receipt assertion passed |
| Requester observes the channel | Channel creation returned HTTP 503 | Passed |
| Last checkpoint | Discovery rate limit on channel creation | Reopened both clients, renewed the first publication, then timed out recovering a second publication |

In the initial default trace the clients performed 12 successful publication lookups and six successful publication submits across two publications. Each publication was looked up, written and verified on three fronts. Destination selection already retained identities. The repeated wire discovery occurred in the transport for these separate RPCs. The corrected default run also failed on all three owner deposits.

In the scoped comparison, each publication call could use still-valid contacts for its own independently selected entry and exact destination. Later operations still authenticated fresh contacts. The later failed publication reported a rate-limit refusal on one route and no unreserved wallet tokens on two others. This is a separate failure from channel creation.

## Reproduction

Build from the repository root. Set a different attribution output for each run. The tracer writes synthetic fixture data to that file.

```sh
npm run build
npx vitest run --maxWorkers=1 packages/app/src/server/__tests__/client-held-crash-barriers.integration.test.ts -t 'replays offline deposit'
RESONANCE_TEST_PRIVATE_ATTRIBUTION_OUTPUT=/tmp/channel-default.json npx vitest run --maxWorkers=1 packages/app/src/server/__tests__/client-held-lifecycle.integration.test.ts -t 'desktop vertical'
RESONANCE_TEST_PUBLICATION_CONTACT_REUSE=1 RESONANCE_TEST_PRIVATE_ATTRIBUTION_OUTPUT=/tmp/channel-scoped.json npx vitest run --maxWorkers=1 packages/app/src/server/__tests__/client-held-lifecycle.integration.test.ts -t 'desktop vertical'
```

The scope remains opt-in. It changes what an observer sees on repeated exchanges and cannot detect a change in what a destination advertises between the original proof and later use. The comparison establishes a bounded channel result. A default rollout needs a decision on those freshness and privacy differences.

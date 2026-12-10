# Configured 64-token content and paid-scan controls

This bounded host WSS control uses two real private relays, normal certificate verification, configured blind-token admission, and two independent durable wallets with the original 64-token allowance. No production allowance, quota, route, retry or API behavior changes. It is not a workload, physical receipt, K6 result or qualification pass.

The runtime receives two requests through an actual private poll/handoff and durably acknowledges both. Both requests are scoped to the registered channel. Denying the first prevents grant and original disclosure. Granting the second sends the exact retained original through a separately registered real private requester poll; its receipt is durable before the signed ACK. The first request remains undisclosed.

The distinguishing negatives are deliberately separate:

- A fresh third send with no pending recipient poll returns `counterparty_offline` while both wallets have inventory and no observed rate gate has refused.
- Fifty-eight additional, local-only owner reservations exhaust that wallet to 64 reserved / zero available, without transmission. The subsequent runtime poll throws `no unreserved tokens`; destination admission counts do not increase. Contact discovery still incurs three allowed discovery units before capability preparation. This is not a claim of zero network cost.
- Synthetic competing load fills the observed default 60-unit discovery gates locally. A fresh fourth send then fails with an independently observed gate refusal and no additional destination admission decision. No thresholds are changed; this does not establish historical cooldown causation.

`host-wss-control.json` retains only fixed labels, numeric counts/times, source hash and aggregate API byte counters. It includes all failures and setup in those counters, but does not reconcile packets or estimate a campaign. The final destination decisions are search accepted 2, publication-write accepted 1, mailbox-fetch accepted 3 and mailbox-deposit accepted 4. Offline admission is still charged. The empty/cooldown negatives do not become false successes.

The app regression separately proves that the already durable owner match can create its original reply without an inbox scan or full run; repeated initiation and restart reuse the same durable reply without another lookup/deposit/scan. Consent withdrawal remains a failure. Three sequential explicit refreshes at the same clock tick still cause fifteen mailbox fetches across five replicas. Explicit freshness and unsolicited discovery remain unchanged. No app production edit is warranted merely to repair an already quiet durable initiation path.

The frozen owner reduction finds 64 paid inner application frames, with 64 distinct run-local exchange and frame values: search 10, publication 5, mailbox 37, content 12. Frames 26–35 are ten mailbox frames at +257.008–258.313 seconds. Frames 36–41 include five mailbox frames at +259.692–259.862 seconds and an interleaved content frame. This alone does not identify mailbox subtype, originating local API, accepted spends or retained wallet balance. Historical strict semantic failures and incomplete ownership bounds stay red. Input SHA-256 values are retained; identifiers and equality material are discarded.

Healthy source lower bound: one owner publication consumes 15 paid operations (10 searches + 5 writes). A fresh five-front inbox sweep consumes five owner tokens. The healthy single offline ACK uses the maintenance path and consumes no blind token, although it costs wire bytes and gate capacity. Thus nine sweeps already leave only four of 64 tokens; the tenth requires 65 total before any other paid work. This is a source count, not the retrospective balance of the frozen owner.

Validation: configured WSS control 1 passed (27 other cases skipped), app reply replay suite 19 passed, offline reduction controls 3 passed, node TypeScript check passed. The WSS test took 32.06 seconds including local issuance of 128 tokens. All fixture relays were stopped.

Reproduce from repository root (choose a new output file; evidence writes are exclusive):

```sh
NODE_EXTRA_CA_CERTS=packages/relay/src/__tests__/fixtures/tls/test-ca.crt \
  RESONANCE_TEST_CONTENT_HANDOFF_OUTPUT=/tmp/configured64-new.json \
  npx vitest run packages/node/src/__tests__/private-content-handoff.integration.test.ts -t 'separates configured 64'
npx vitest run packages/app/src/server/__tests__/client-held-reply-replay.integration.test.ts
python3 -m unittest discover -s scripts -p 'test_dec026_paid_owner_frames.py' -v
npx tsc --noEmit -p packages/node/tsconfig.json
python3 scripts/dec026-paid-owner-frames.py PRIVATE_EDGES PRIVATE_ARTIFACT NEW_OUTPUT
```

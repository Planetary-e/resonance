# Expired partner generation recovery

The ordinary content-request path supplied a known partner's type to a search API whose input is the querying item's type and whose results have the complementary type. After the saved partner lease expired, a real fresh successor of the same type was therefore excluded. A same-publication semantic successor changed to the other type could instead be selected.

The production correction is limited to `currentPartnerIndex`: invert the known target type before calling `findClientHeldIndex`. All callers were inspected. Initial `requestClientHeldOffline` already supplies the requester type and remains correct; the only caller of `currentPartnerIndex` is `requestClientHeldContent`. The existing helper's retained-index complementary-type/activity checks and runtime's signed result/group/epoch/type validation remain unchanged.

## Ordinary-path evidence

The test initializes/unlocks a real session, uses its real encrypted channel state, and invokes the ordinary exported `requestClientHeldContent` method with an actual `ClientHeldRuntime`. Five independent `LeasedIndexStore` instances supply signed results through the existing test-only memory transport. The content request is actually created and sent through that fixture; its generation ID must equal the refreshed generation. Embedding initialization is stubbed to avoid downloading a model, and the admission provider is fixed test data. This is not a WSS or wallet-spend/online-delivery qualification.

A refresh must be submitted before its predecessor expires: the relay correctly rejects a same-semantic refresh submitted after expiry. The test stores a legally accepted refresh before expiry, then requests content after the channel's saved predecessor has expired. Fresh `need` and `offer` targets recover through five appropriately complementary queries. Absence, withdrawal, wrong-type successor and expired-only state create no content request. An active retained successor and an already active channel partner preserve their no-query paths.

Against the old source, the same valid fixture had 7 failures/5 passes: fresh recovery failed, wrong-type recovery incorrectly succeeded, and query-direction assertions failed. With the correction all 12 tests and root build pass. No timers, search limits, admission rules, retry policy or consent state were changed. On the five-store cold recovery arm, the fix corrects the type of the same five search calls; it does not add a new read stage. A valid cached successor now uses the intended zero-query path instead of incorrectly falling through to five searches. These local method counts are not measured physical savings.

This fix does not add a fresh global withdrawal check to active cached leases. Existing active-lease fast paths remain; expired recovery relies on the existing bounded search across selected replicas, and fails closed if no active matching target is returned. A missing result is not proof that no fresh copy exists elsewhere or outside the search's existing limit. A withdrawn state in all selected stores is excluded; this test does not assert new cross-replica withdrawal consistency.

## Frozen target lookups, separately measured

The committed V8 capture `docs/handover/2026-12-05/dec026-mailbox-status/composed-8c9b6f8.json` is byte-identical to `/private/tmp/dec026-composed-verified-v8.json` (SHA-256 `529976f240537eb4585bced5c6ba2a3baa7a4e1675f74f3a007fb618a69477ec`). Its ledger is complete with 3566 records, zero overflow/errors/missing lifecycles/occurrence mismatches. Method ancestry is complete; 16 unscoped desktop events remain explicitly reported. `qualifiedCoverage` stays false.

| Role | `offline-target` attempts | Target requests actually sent | Signed request bytes | Signed response bytes |
| --- | ---: | ---: | ---: | ---: |
| Owner | 9 | 8 | 9200 | 11016 |
| Requester | 7 | 5 | 5750 | 6890 |
| Total | 16 | 13 | 14950 | 17906 |

Each of the 13 transmitted target lookups has one signed application-request phase and one private-entry DATA request, with a returned signed response. Two other attempts were discovery-refused and one was classified `other`; none emitted target DATA. Their discovery/failure traffic remains in the retained phase receipt and must not be discarded from a workload cost model. Nine transmitted lookups have scheduled ancestry, three direct/open and one manual.

These are runtime `currentTargetIndex` exact publication-ID lookups under `processOfflineRequest`, not the app's complementary partner search. The frozen capture also contains two generic `search` scopes and two signed search requests, but that label alone does not distinguish `currentPartnerIndex` from initial discovery or ordinary search callers. It cannot certify that this expired-partner recovery branch ran in V8.

At the desktop-to-entry observer boundary, the 13 target exchanges contain 201435 request DATA bytes and 145769 response DATA bytes (347204 total). Signed bodies are nested and must not be added to those bytes. This is not a both-hop, socket, TLS, or packet total, nor a prediction that every canonical mailbox operation performs five target lookups.

The reproducible analyzer checks phase/request count agreement and exact task ancestry. Its output retains numeric phase evidence for all 16 attempts in `docs/handover/2026-12-05/partner-generation-recovery/frozen-target-lookups.json`.

```sh
npx vitest run --config scripts/dec026-partner-recovery.config.ts
npm run build
python3 scripts/dec026-target-lookup-evidence.py
```

Independent read-only review by the measurement agent found no blocker in the complement correction or controls; no new freshness/consent guarantee was inferred. No full smoke or campaign was run. Validation source hashes are in the adjacent `validation.json` receipt.

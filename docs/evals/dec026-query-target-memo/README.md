# Canonical warmup target lookup and query memo

No product change is justified by the proposed role mismatch. The quantitative desktop fixture overrides `embedForMatching(text, _itemType, _prefix)` and returns `fixedEmbedding(text)`. Both canonical warmups use identical text, with complementary need/offer roles. Publication hashes the unperturbed embedding with the fixed shared projection matrix; privacy perturbation is stored locally and does not change this fingerprint. Even the ordinary rewriting rules leave the synthetic `DEC-025 live … pair …` text unchanged. This source result does not assume that arbitrary semantically matching need/offer text has equal fingerprints or that a real model is numerically deterministic across every environment.

The existing retained-target path requires target fingerprint equality with the source query, complementary role, and a valid signed active lease. Fresh lookup can return a nonidentical threshold match; the caller subsequently checks similarity≥0.65. This asymmetry can cause repeated searches for **general nonidentical** matches. It does not show a miss for the canonical same-text native fixture.

## Anonymous retained-input audit

The reducer verifies frozen source behavior using each capture's Git source, verifies actual signed retained indexes, and joins reciprocal channel/publication bindings only in memory. It exports no identifier, fingerprint, private equality digest, key or payload.

| Capture ordinal | Ready warmups | Mailbox operations / distinct pairs | Repeated mailbox operations on same pair | Reciprocal signed snapshots | Unique observed pairs with equal fingerprints |
| --- | ---: | ---: | ---: | ---: | ---: |
|0|4|2/2|0|1|1/1|
|1|4|2/2|0|3|1/1|
|2|4|2/2|0|3|1/1|

All observed pairs also have complementary roles and equal group/epoch. Fourteen index signature checks support seven snapshot comparisons; repeated snapshots are not additional independent pairs. Some attempts have no reciprocal channel snapshot (3,1,1 respectively), so those attempts supply no extra pair proof. These inputs are retained native comparators, not a new protected/model/evaluator run. Actual `clientHeldSearchIndexes` hit/eviction events were not recorded. Zero repeated mailbox operations in these six-operation samples means they cannot demonstrate repeated-pair cache savings.

## Offline old-versus-memo control

The script uses original signed index creation/parsing/activity checks and a real `LeasedIndexStore` with a signed withdrawal. It copies the old retained predicate and fresh-lookup junction; it does not pretend to run the entire application search or protected read. Fresh responses are supplied by the bounded fixture, including the real store's current state for withdrawal.

Eight repeated exact queries make **one** fresh search under both OLD and the conservative query memo. The seven later queries already hit OLD. Three repeated nonidentical threshold matches make **three** fresh searches under both. The conservative memo has capacity 10, preserves the canonical retained map, and rechecks the old predicate plus exact canonical signed target bytes. Query keys bind the source fingerprint, querying type and target publication in the current fixed public/pilot-static-v1 session scope. Lock/new-session clears the memo together with the old retained map. There is no cross-session, group/epoch-general or public wire cache.

The control distinguishes wrong-source/type/target keys, poisoned and cross-target signed memo bytes, signature/activity checks, expiry equality, canonical target replacement, session reset and FIFO eviction. Identical results continue after eviction. This memo deliberately adds **zero saved paid searches** beyond OLD and offers no material product benefit.

A broader query-keyed memo is rejected. For a nonidentical threshold match, OLD performs a fresh search on the next query. After a real signed withdrawal, the real relay store returns no current target and OLD refuses; a naive query memo can still return the older time-valid signed target. Similarly, refresh or replacement can change what the new search would return. A cache entry cannot prove that current search result, current policy eligibility, placement or quota is unchanged.

The existing equality path can itself return an older signed candidate after an unseen remote withdrawal. The conservative memo returns exactly that same candidate, and the control separately verifies that the current real store has no eligible target. Neither candidate return authorizes the protected operation. Fresh destination checks, generation/proof/withdrawal handling, consent and paid admission remain independent and unchanged. Known local facts must never be overridden by a memo; this experiment does not manufacture new freshness evidence or relax those checks.

## Reproduction

```sh
npx tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck scripts/dec026-query-target-memo-control.ts
npx tsx scripts/dec026-query-target-memo-control.ts \
 /tmp/dec026-native-control.DyeoUB \
 /tmp/dec026-native-control.xDOoK8 \
 /tmp/dec026-native-control.pKpooB > /tmp/dec026-query-target-memo.json
```

The complete offline control has 36 assertions. Run without capture arguments for only the synthetic signed-target controls. Source hashes bind the experiment. No network sockets, model download/inference, token redemption, protected read, runtime patch, freshness change, quota change or full evaluator is performed.

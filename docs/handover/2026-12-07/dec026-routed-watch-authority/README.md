# Funded receipt-watch destination and restart

Exercise one fixture origin with the original signed deposits, configured blind admission, independently issued watch coupons, durable recipient inbox and original journal. The separately priced WSS route uses the same destination action. This local control checks an ACK after installation, an ACK before installation, independent grants in one origin, an attempted second use of a coupon, exact repeat, withdrawal, and a writer killed between the paid deposit commit and watch activation. A later recovery may finish the reserved local intent only while the original signed grant and its publication remain current. Preserve the original foreground deadline and distinguish a ticket from a recipient ACK. Keep all issuer, role and original protected-read charges.

The fixture uses one encrypted registry per origin/issuer epoch and one writer per registry. The first source arm retained up to 128 simultaneous watches. The revised whole-origin fixture retains up to 512 simultaneous watches and 2,048 historical coupon bindings. It verifies the original source in pages of eight up to 8,192 events; exhaustion and expiry fail closed. Timings and byte totals for the routed comparison are reported separately. Source-side private event inputs are constructed within a disposable directory.

## Observations

The 23-check control paid for three original deposits, three recipient fetches and three sender proof fetches. The original verifier also recognized one exact deposit replay. Three independently issued watch coupons funded three distinct watches. The negative control reserved an additional original wallet capability for an attempted duplicate and failed before the verifier spent it. The early ACK and late ACK both reached the correct local ticket index. A repeated ACK produced no additional ordinal. Each recipient durably recorded its incoming request before signing, and each sender proof read returned its exact, independently verified recipient signature. [Source receipt](result.json)

A child destination process used the configured verifier and blind coupon issuers over local IPC. It killed itself with SIGKILL after the original mailbox journal committed and the separate coupon reservation became durable. On reopen, the watch stayed inactive. The recipient then fetched and acknowledged the original deposit. A fresh request after the original ten-second boundary failed even when the caller supplied a later deadline. Explicit background repair recovered only the already-authorized reservation, using the current original deposit and committed ACK. Its result retained `originalSuccess: false`. Signed withdrawal fenced previously queued receipts and subsequent recovery.

The destination checks a compact standalone installation against a 32-byte reference to an already durable original frame. It authenticates the signed reference and watch coupon before traversing the original journal. The combined transaction carries the original paid frame and watch together. Both forms use the same exact reopened scope, route and key before the destination signs confirmation. Expired entries can leave the live table while their coupon-to-grant bindings remain. A full table refuses further installation. Single-host file durability, available issuer keys and independently recoverable current publication authority are preconditions. Across-origin coupon coordination, issuer rotation, a lease-long owner funding campaign, full idle CPU/memory, real packet accounting and full workload timing remain open. The journal traversal and registry snapshot have visible CPU and storage costs that a wire-price sample does not bound.

Reproduce from the repository root with Node 24 and the locked dependencies.

```sh
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-routed-watch-authority-control.ts
node --import tsx scripts/dec026-routed-watch-authority-control.ts
```

## Full origin footprint and source continuation

The frozen workload can retain 334 distinct sender grants **at one origin**. Its 128-owner allowance counts issued owner authorizations. Applying that number as a limit on all grants across unrelated senders was a fixture sizing error. The revised diagnostic sets a 512-row origin capacity. It preserves the 1 MiB encrypted file limit, the 2,048 spent-coupon binding limit, and every owner and requester issuance rule.

| Retained live grants | Retained spent bindings | Actual reopened encrypted file |
| ---: | ---: | ---: |
| 334 | 334 | 363,970 B |
| 512 | 512 | 557,871 B |
| 512 | 2,048 | 832,303 B |

Every representative row retained a distinct 32-byte ticket key, route, original identifiers and a pending ACK hash. The checkpoint reopened with every row intact. One more live grant or spent binding was refused. These are storage-capacity observations with seeded rows. Only the distinct funded operations in the source control can establish admission and service. The ledger currently rewrites its encrypted checkpoint for every mutation. Full-cohort CPU and flush write amplification remain unpriced. [Measured capacity](capacity.json)

The original source file also passed a separate test beyond the prior 128-page limit. The real store accepted 1,017 distinct, legitimately signed historical withdrawals, then one configured paid deposit and its durably received, owner-signed ACK. After reopen, the issuer recovered the exact paid frame and ACK through 129 source pages. The original source journal measured 1,495,126 B and the single paginated lookup took 20.76 ms on this host. A prematurely expired operation refused to claim coverage. Startup now scans the original journal once for all active watches that still need a pending event. An original history exceeding the bounded traversal stays incomplete. [Original cursor test](capacity.json)

The complete 23-check source/restart arm also passed on the revised source. An initial capacity-control setup rejected its own lease that exceeded the original seven-day maximum by one second, before the registry or journal comparison. The corrected setup uses the existing seven-day limit. All measured arms and source hashes are retained. [Source rerun](full-front-source.json)

```sh
node --import tsx scripts/dec026-routed-watch-capacity-control.ts
```

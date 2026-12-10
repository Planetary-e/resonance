# Independently funded receipt watch alongside its original deposit

This **offline, request-only representation and admission control** targets the1,670 separately modeled sender receipt-watch registrations. It does not change product/session code, run sockets, reduce an authorization allocation or qualify a workload. The1,910 publication-side registrations remain unmeasured. Both original deposit funding and a separate genuine blind receipt-watch coupon remain necessary.

## Exact operation and authority

The carrier uses a fixed `DWR1` marker and bounded length fields, followed by the exact original paid deposit frame, a sender-signed receipt grant, the canonical coupon and a32-byte ticket key. It avoids duplicating JSON/base64 expansion of the original frame. The grant uses the existing fixture `fixture-request-receipt-grant` primitive and binds original sender, front identity/endpoint, generation, request identifier, exact deposit digest, exact whole original frame digest, original request expiry, receipt direction, route,16-emission limit, coupon digest and ticket-key digest. The key uses the existing receipt-domain derivation. It never gives the sender owner/inbox read authority.

Actual core entry and destination HPKE encode/open recover every original byte. The original action remains `mailbox-deposit`, its original capability/binding is verified by the configured admission verifier, and the original `depositPreauthorized` method commits the store. A separately issued RSA blind wake coupon is cryptographically verified, then reserved for exactly one grant in a bounded encrypted local ledger. One ordinary capability and one independent coupon are charged; there is no quota saving or transferred presentation. This is a single-coupon/single-front issuer-ledger model, not a distributed coupon double-spend service or production grant permission.

Before activation, the original exact deposit must exist after reopening the actual durable `MailboxGenerationStore`. Current generation/withdrawal and original expiry are rechecked around asynchronous work. Attempts share one fixed absolute10-second budget; it is not reset for the explicit retry. The signed request/grant lifetime is separately60seconds. Tests reject a pre-aborted attempt and an abort after asynchronous coupon verification without activating or committing a deposit. The old stock frame parser rejects the new carrier; there is no automatic original-only downgrade or silent successful grant.

## Measured request representation

| Field | Original deposit | Augmented deposit+watch | Difference |
| --- | ---: | ---: | ---: |
| Application bytes |13,281|14,730|+1,449|
| Destination payload before padding |17,924|19,856|+1,932|
| Destination padded plaintext |32,768|32,768|0|
| Serialized client-to-entry request |59,183|59,183|0|
| Serialized entry-to-destination request |44,025|44,025|0|

These are actual serialized HPKE request lengths, not observed TCP/packet traffic. The added grant/coupon/key fits unused padding in this synthetic deposit shape. Larger payloads can cross a bucket; no all-input equivalence follows. Applying the measured zero request delta to1,670 same-shape bundles gives zero incremental **request** bytes, not a claim that1,670 complete RPC prices can already be subtracted. No response carrier or signed activation confirmation has been encoded/measured. The original deposit receipt alone must not be interpreted as confirmation that a watch activated.

If a later integrated protocol establishes atomic or recoverable confirmation, sharing the existing request could avoid a separate cold discovery/transport exchange. Its response, feature negotiation, issuer distribution, failure/recovery, CPU/storage and any independent action-level rate obligations remain priced separately. Counting one packet must not silently collapse two protected funding/rate obligations. This control establishes no service-time, rate-unit, TLS setup or source-window saving.

## Non-atomic boundary and negative evidence

The ordinary spend history, original mailbox journal and coupon/grant ledger are separate commits. An injected interruption **after durable deposit and before activation** leaves the exact deposit stored and coupon reserved, but grant inactive. Reopen preserves that state. An explicit retry under the same fixed deadline receives the ordinary admission replay, confirms the exact durable duplicate deposit, then activates once. Further exact replay spends no second coupon and creates no second activation. A differently signed receipt route cannot consume the already-bound coupon.

This demonstrates wire/admission feasibility and a recoverable local sequence only. It is not crash-atomic activation, a process-crash test, an automatic retry protocol or proof that a client could distinguish partial success over the network. A production joint commit/confirmation decision remains open. Abort or failure does not refund any already committed token/coupon.

Twenty-six assertions pass, including fresh signed wrong front/endpoint/generation/request/expiry/direction/emission limit/key/coupon, wrong owner signer, altered carrier, real invalid coupon verification, wrong ordinary action, abort, inactive-before-deposit, interrupted activation, reopen/replay and actual signed withdrawal. The configured verifier records one accepted deposit, two exact replays and one rejected wrong-action probe. The coupon ledger records one reservation and one activation. Strict TypeScript checks pass. No timings are presented as performance measurements.

## Reproduction

```sh
candidate=$(mktemp /tmp/dec026-deposit-watch.XXXXXX)
node --import tsx scripts/dec026-deposit-watch-control.ts "$candidate"
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-deposit-watch-format.ts scripts/dec026-deposit-watch-control.ts
```

The retained numeric result pins the codec/control and reused coupon/ticket helper hashes. Fresh keys, coupons, original signed bytes and private ledger state stay in a disposable local directory and are removed after the run. Only numeric/fixed outcome fields and hashes are exported. No network, native evaluator, campaign, production activation or K6/DEC-026 acceptance is implied. Old holders' knowledge of a ticket key and destination-visible linkage between an original deposit and its same-front watch remain part of the unqualified privacy analysis.

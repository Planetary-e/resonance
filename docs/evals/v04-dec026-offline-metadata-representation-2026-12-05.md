# Offline exact signed metadata representation

This experiment encodes and reconstructs the original signed descriptor and transport-key objects, then uses their existing validators. It adds no protocol handler, session, network or default. Fifty-five distinguishing controls pass; the two scripts also pass strict standalone TypeScript checking. An initial type-check caught the installed ws declaration omitting its runtime Sender export; the control now loads that actual export through createRequire. No behavior or evidence threshold changed.

The descriptor representation is139 binary bytes: static-anchor digest, all five numeric fields, all capabilities and reachability, and the original64-byte signature. Its JSON carrier is192bytes; adding it to the modeled existing proof response costs193 actual WebSocket bytes. The separately signed key is162 binary/222 carrier/223 incremental WebSocket bytes. All original fields/signatures roundtrip exactly. Static endpoint/group/identity data are authenticated when the full descriptor is reconstructed, not trusted as unsigned authority. Source-limit eight2048-byte endpoints and64 escaped128-byte groups also roundtrip, but grow the static anchor from234 to32,992JSON bytes.

Controls reject each altered dynamic field/signature/key region, malformed lengths/flags, unknown static anchor, wrong identity/endpoint, known sequence rollback, signed expiry, wall clock before issuance, original monotonic deadline and role/permission withdrawal. A real fresh HPKE challenge succeeds with the reconstructed current key and fails with the still-time-active previous private key. Abstract fresh-nonce/socket/original-deadline proof commitments reject metadata/key substitution and replay; these are not real connection-bound grants. Prior keys remain accepted by current source while still held and active: latest-generated-key-only acceptance is not a baseline requirement.

## Conditional C11 arithmetic

The existing proof and100MiB other reserve stay charged. Replacing, rather than additionally paying, the original660/720 cold bundles frees21,011,200/18,917,120bytes for all replacement metadata. The table charges three descriptor copies per RPC and thirteen anchor/key copies per owner metadata scope: three entries once plus five destinations across both hops. Independent entry selection remains unchanged.

| Scenario | Nominal | Burst |
|---|---:|---:|
| RPCs |16,244|16,324|
| Metadata owner scopes |44|48|
| Every-RPC descriptor increments |9,405,276B|9,451,596B|
| Short-fixture static anchors |136,136B|148,512B|
| One uniform key epoch: remaining |11,342,232B|9,177,860B|
| Nineteen uniform key epochs: remaining |9,046,224B|6,673,124B|
| Source-limit stress anchors: remaining before keys |−7,267,788B|−11,123,980B|

**Every remaining figure excludes new metadata requests, routing wrappers, additional records/segments, possession rounds, failures and static-anchor churn.** The short-fixture representation-only frontier is89/66 uniform key epochs; it is not an implemented transcript or passing design. Sending full keys every RPC instead costs another10,867,236/10,920,756bytes; burst already exceeds its replacement allowance before anchors or transport. Separate descriptor response frames/records with one ACK each cost1,006bytes/RPC in the explicit packetization sensitivity, versus579 inline descriptor bytes/RPC. Inline packet fit is unmeasured.

Source keys last15minutes and refresh below35seconds remaining; ordinary descriptor refresh is one hour minus its last minute, with64KiB storage changes rate-limited to one minute and immediate full-storage transitions. Descriptor deltas price storage/sequence changes on every response, but static changes require paid new anchors. Additional metadata requests also consume unchanged gates: under the illustrative one-query-per-relay-per-epoch scenario, nineteen uniform epochs imply at least308/313 entry windows and306/311minutes between favorable boundary windows. That longer elapsed time can itself cause more key epochs. Actual per-relay duty/lifetime timing is the missing input; nineteen epochs for every short-lived owner is only sensitivity, not observation.

A finite candidate cache would bound exact relay anchors to8 per owner scope, retain at most2 still-active keys per relay, and erase on stop/rebind/explicit age bound. Two keys is a candidate cap, not a proven server invariant: current asynchronous refresh is not visibly singleflight. Overflow, restart or repeated rotation must fail closed or pay separately authorized recovery, never silently extend the deadline or redirect entry choice. Active malicious churn has no finite successful-traffic upper bound.

The full geometry independently exceeds the fixed64-token owner inventory: one15-token warmup plus five tokens per healthy owner scan permits nine complete scans before other work. Twenty-two/twenty-four owners support at most198/216 scans, versus334. Minimum total token needs are2,000/2,030 against1,408/1,536available. ACK is maintenance and consumes no token, although its bytes and rate charge remain. This representation does not solve funding.

Static hashes describe public relay state; no client retained-version identifier is sent by this representation. Conditional missing-key requests and their timing can still reveal cache history or permit selective-failure tagging. Original admission, exact operation binding, authorization, actual address/DNS checks, independent entry draw, one-use socket grants and deadline guards remain necessary. No K3/K6, performance, memory or acceptance qualification follows.

Reproduce into a fresh path:

```sh
DEC026_METADATA_REPRESENTATION_OUTPUT="$(mktemp -u /tmp/dec026-metadata.XXXXXX.json)" node --import tsx scripts/dec026-metadata-representation-control.ts
npx tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --esModuleInterop --skipLibCheck --strict scripts/dec026-metadata-representation.ts scripts/dec026-metadata-representation-control.ts
```

The generator refuses existing output (`wx`). Retained result includes input/source hashes,55control labels, measured encodings and every conditional price; no keys, identities, nonce or transcript contents are exported.

Independent read-only review found the abstract proof helper needed an explicit post-proof scope rebind check. It now rechecks relay, endpoint, role, signed freshness and known sequence before acceptance; five distinguishing controls reject those changes. The original50-control receipt remains as `initial-result.json`, and the reviewed55-control receipt retains its own source hashes. Numeric sizes and scenario values are unchanged.

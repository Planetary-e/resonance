# Paid ordinary transport: raw / RSC1 A/B

Fixture-only positive representation control, **not DEC-026 qualification**. Four source-pinned real runs exited0 with empty stderr; standalone strict TypeScript passed. Each arm passed15wrapper checks plus the unchanged paced driver's original assertions. No product file, quota, private-session path or evaluator changed. No native capture ran.

The standalone `scripts/dec026-paid-rsc1-control.ts` loads the external, read-only `dec026-paced-feed-path.ts` from Capacity commit `cac132a`. Its required SHA256 is `c9cb2c1093d51cb3d53fbe53f9210128ffd3e3420e3c7a58c5f1c293f2ce4dd5`. No copy of that driver is added by this commit. Driver dependencies are hashed before/after; original private-envelope/forward parser sources must equal this checkout. WS constructor resolution must be identical across the driver, server and private client. WS implementation and wrapper/codec source hashes are retained.

Only four original private DATA transmissions per RPC change: C→E entry request, E→D authenticated forward, D→E response, E→C forwarded response. The unchanged RSC1 codec packs one canonical base64 prefix, saving2722B each. An explicitly invoked process patches only its own WS send/message boundary and restores the original methods in `finally`. A bounded, process-local HMAC-indexed ledger compares each actual reconstructed receive with the exact original sender bytes **before every original message listener/parser**. Original signatures, HPKE, parser, admission, TLS, fresh metadata, limiter and active deadlines still run. Keys, digests and raw frame bytes are discarded rather than exported. Metadata and shared-feed messages are untouched. No default activation exists.

| Matched cohort | Raw / RSC1 original RPCs | Raw / RSC1 DATA occurrences | RSC1 exact restores | Exact DATA saving | Offered RPC encrypted TCP payload, raw→RSC1 | Proxy difference/mailbox | Strict-close failures, raw/RSC1 |
|---|---:|---:|---:|---:|---:|---:|---:|
|1pair|16 /16|64 /64|64|174,208B|1,848,397→1,674,193B|174,204B|1 /1|
|2pairs|32 /32|128 /128|128|348,416B|3,696,867→3,348,435B|174,216B|0 /0|

All selected frames are eligible; fallback and outstanding ledger counts are zero. Each direction independently has16/32transmissions and exact actual receives. RSC1 saves43,552/87,104B per direction. The exact within-arm DATA reduction is **174,208B/mailbox**, exceeding the requested93,000B target by81,208B for this observed sixteen-RPC mailbox shape. The two-pair arms genuinely overlap: their common active intervals are2244/4067ms. Each uses five deposits, five fresh recipient fetches, five signed recipient ACKs and one fresh sender ACK fetch per pair. All original encrypted stores reopen with one inbox row/pair, no pending local ACK and the exact durable sender ACK. No cross-front receive shortcut removes a required ACK.

Original backend charges are unchanged between representations: one pair has48entry discovery +32destination discovery +1destination search; two pairs96+64+2. Genuine configured admissions accepted are11/22 (five deposits and six paid reads per pair), with no replay/refusal. Eight calibration contacts are separately retained in setup, not silently deleted. Initial publication and wake authority are locally preinstalled; funding issuance is local and its network bytes are not measured.

Transport accounting is independent of the codec ledger. The original transparent proxies observe80/160offered RPC streams and eight setup streams, including their TLS/HTTP upgrade/metadata/DATA/teardown. They count each physical hop once via frontend incoming plus backend incoming data; no endpoint double count. Both two-pair arms pass all strict natural-close predicates. The one-pair arms each retain one actual strict transient-close failure despite every endpoint closing. Those remain red: their observed totals are not complete physical upper bounds. Neither pair is a packet/native audit; IP/TCP headers, retransmissions and deployment network behavior are absent. WS header fields in the wrapper are a formula, not a second socket byte measurement.

The feed is separately charged. All arms retain31signed held feed streams. One-pair raw/RSC1 used2/2ticks and197,030/197,035B. Two-pair raw/RSC1 used3/4ticks and217,593/238,162B. Thus the two-pair codec run incurred one additional feed tick; do not claim a speed improvement or silently remove its20,569B observed feed premium. With all observed RPC streams plus the complete feed, the two-pair totals are3,970,479→3,642,613B, a327,866B reduction (163,933B/mailbox). This includes setup and the extra tick once. Active intervals were raw2345/3029ms versus RSC14186/4067ms; one sample per arm is not a latency distribution or causal performance conclusion.

Original source capacity, complete workload waiting time, independently funded per-desktop inventory, new grant/registration authority, revoke/reconnect/gap behavior, RSS/CPU, privacy and every DEC-026 gate remain independent. Binary/text and carrier-size observables need version/privacy/rollout review. A future ineligible conditional fallback disqualifies uniform-carrier claims. The prior48-arm codec experiment is reference only; none of its bytes are spliced into this A/B.

## Reproduction

Use the unchanged driver source with its dependencies in a separate checkout. The driver is imported only after exact digest verification and retains its own original source hashes in each receipt. Both arms include identical local eligibility/roundtrip instrumentation; the raw comparator is not an uninstrumented performance baseline.

```sh
paid_driver=/absolute/checkout/scripts/dec026-paced-feed-path.ts
paid_driver_sha=c9cb2c1093d51cb3d53fbe53f9210128ffd3e3420e3c7a58c5f1c293f2ce4dd5
node_modules/.bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-paid-rsc1-control.ts
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 1 --mode raw > /tmp/raw-one.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 1 --mode rsc1 --baseline /tmp/raw-one.json > /tmp/rsc1-one.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode raw > /tmp/raw-two.json
node --import tsx scripts/dec026-paid-rsc1-control.ts --driver "$paid_driver" --driver-sha "$paid_driver_sha" --pairs 2 --mode rsc1 --baseline /tmp/raw-two.json > /tmp/rsc1-two.json
```

[summary.json](summary.json) gives anonymous numeric counts, overlap, source hashes and accounting. [raw-one.json](raw-one.json), [rsc1-one.json](rsc1-one.json), [raw-two.json](raw-two.json) and [rsc1-two.json](rsc1-two.json) retain complete sanitized driver counters and strict-close failures. No raw application logs, addresses, identifiers, capabilities, signatures, keys or transport fingerprints are published. Independent offline checks verified exact method multisets,64/128sent/received counts, all original reopened outcomes, all actual rate decisions, unchanged source hashes and positive two-pair overlap.

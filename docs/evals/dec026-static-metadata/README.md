# Schema-only static metadata slots

Preflight-only trial from `e0f2b25`. This adds a fixture flag, not a product protocol, session hook or default. The dictionary is 931 bytes of literal public field names, enum names and JSON syntax. It has no corpus, descriptor snapshot, key, address, membership list, downloaded roster or runtime training input. Every process uses the same source constant. The original whole-roster dictionary mode remains a separate control.

## Fixed representation

| Public phase | Fixed DATA bytes per frame | Occurrences per operation |
|---|---:|---:|
| Peer request | 320 | 2 |
| Entry response | 2,816 | 1 |
| Indirect request | 384 | 1 |
| Destination response | 1,024 | 1 |
| Indirect response | 1,280 | 1 |

Total metadata is **6,144 DATA bytes**, **6,180 WebSocket bytes**. Phase is selected by the predeclared state machine; the decoder rejects a different phase, malformed length, nonzero suffix, dictionary mismatch, digest mismatch, invalid UTF-8 or restored size over 65,536 bytes. The encoding returns exact original signed JSON before the original parser, fresh challenge, descriptor, active key and scope checks. No signatures, metadata frames, authorizations or original actions are removed. A slot overflow sends the same phase-sized explicit unavailable carrier, then fails incomplete; there is no dynamic size choice, retry or downgrade.

Each successful control uses a fresh trusted TLS handshake on C–E and E–D, one operation on those connections, the original independently selected entry, fresh nonces, original destination DNS/address separation and permission checks, original nested encrypted application bytes, genuine configured blind admission, and the original signed application reply. Entry/destination gates remain **3/2**, and application debit is **1**. The unchanged DATA reference injects metadata keys and is only a cost baseline, not an authorized complete operation. Its setup is already charged when adding the measured metadata marginal; do not charge setup twice.

Eight random relay identities are generated anew. After constructing the static dictionary, all eight descriptors and transport keys are rotated without changing it. The five successful paired paths use independent preselected IID entry draws. The entry supplies itself and all five destinations, not a smaller response invented for compression. Five negative WSS arms cover wrong dictionary, a deliberately oversized valid signed descriptor response, withdrawn forwarding permission, cancellation, and the original ten-second deadline. They present no application capability and do not fall back. The oversized response contains 64 valid random supported-group names per descriptor and passes the original signed active-response validation before refusal. Codec-only controls additionally distinguish phase, digest, length, unavailable and incompressible inputs.

## Evidence and limits

`control.json` retains all 20 numeric arms, per-hop counter closure, paired differences, phase compression sizes, source hashes and fixed labels. Fifteen arms succeed (five each DATA reference, full fresh metadata and static metadata). Every successful stream has independent frontend/backend natural end and close, no socket error/forced cleanup, zero residues and matching read/write counters. Failed arms terminate boundedly and are separately reported; no clean natural-drain claim applies to them. The legacy `proxyLosslessDrainAttested:false` remains because this is not a universal proof for every failure. `successfulArmsNaturalCloseAttested:true` and per-arm `closedHops` carry the narrower measured proof.

The observed marginal is a paired difference of closed encrypted TCP payload counts. It includes independent TLS variation but excludes IP/TCP headers, retransmissions and deployment variability. It is not a deployment-wide upper bound, a full workload forecast, resource qualification or privacy acceptance. The final capture measured **6,310–6,313 bytes** of marginal encrypted TCP payload across five pairs, below the requested 6.5 kB target in this finite fixture. It passed **608 harness assertions** plus codec-only negative checks. The valid oversized entry response compressed to **12,467 bytes**, beyond its **2,773-byte** compressed capacity, and failed explicitly. Numeric results are independently summarized in `summary.json`; the first exploratory receipt is not substituted for the final source capture.

These slots cover the measured configured descriptors, not every legally valid descriptor. Valid oversized metadata is an explicit availability failure, not successful compression. Old peers must use their original supported protocol from the outset; no safe negotiation or compatibility rollout is established. Static public schema removes snapshot membership/update distribution, but same-operation socket linkage, phase lengths, support/version membership, and failure/timing behavior remain observable. This changes neither the outstanding requester funding problem nor fresh scope requirements. Fixed lengths alone do not prove K6. There is no cross-operation state or metadata freshness authority in the dictionary.

## Reproduction

Run in the repository root with its locked dependencies and fixture CA:

```sh
npx tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck scripts/dec026-static-metadata-codec.ts scripts/dec026-operation-contact-collapse.ts
candidate=$(mktemp /tmp/dec026-static-metadata.XXXXXX)
npx tsx scripts/dec026-operation-contact-collapse.ts --nested-data --static-schema > "$candidate"
python3 scripts/dec026-static-metadata-summary.py "$candidate"
```

Fresh identities, timestamps, ports and TLS vary; compare partitions and invariants, not byte-identical receipts. Never overwrite archived measured rows on rerun. No production hooks or native evaluator were executed.

Independent read-only review found no blocker within this finite-fixture scope; the reviewer ran no tests or builds and retained the length/cohort/failure/privacy limitations above.

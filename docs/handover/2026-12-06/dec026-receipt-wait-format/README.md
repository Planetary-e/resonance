# Offline signed receipt-wait format feasibility

The isolated candidate adds explicit sender-signed intent for the exact existing ACK-fetch query, chosen destination identity/endpoint and original signed expiry. It carries the **unchanged original frame bytes**, including the independently paid admission capability. The original sender request key signs a separate domain; hashes bind both the complete original bytes and parsed signed query. There are no product changes, sockets, hold-resource grants or automatic fallback.

**14 checks pass**, plus strict TypeScript checking. Actual core entry and destination HPKE seal/open paths recover the exact application bytes. An actual configured blind-admission verifier accepts the original capability once and then recognizes its exact same-binding replay from the decoded candidate. This is one spend viewed through two representations, not two fresh authorizations. Synthetic valid query identifiers are used; no stored request, receipt or mailbox visibility is claimed.

| Request representation | Original | Explicit opt-in | Difference |
| --- | ---: | ---: | ---: |
| Application bytes | 1,298 | 2,277 | +979 |
| Destination payload before padding | 1,948 | 3,252 | +1,304 |
| Destination padded plaintext | 8,192 | 8,192 | 0 |
| Serialized client-to-entry request | 15,495 | 15,495 | 0 |
| Serialized entry-to-destination request | 11,257 | 11,257 | 0 |

These are request representations, not TLS, TCP, packet or complete RPC prices. Measurements are ordered destination then entry in the receipt. Response bytes and held duration are not changed or measured by this control. The finite fixture fits the existing padding bucket; larger original frames may cross a bucket. No universal size-equivalence or K6 conclusion follows. The destination explicitly learns that this sender requested waiting, and legacy peers reject the unknown frame. That rejection does not supply authenticated feature negotiation or justify a retry/downgrade.

Negative controls reject a wrong destination identity/endpoint, expiry, a not-yet-active query, modified signature/expiry/query/admission, extra fields and a different intent signer. Tampered representations traverse actual two-hop HPKE before the new decoder rejects them. Existing signature verification and the original capability remain authoritative; signed intent alone grants **no operator authority to hold a connection**. It also cannot prove the original local monotonic budget. The signed query has its original ten-second lifetime while the existing HPKE envelope independently retains its thirty-second bound. Cancellation, actual private-client timeout, queue capacity, current generation, durable ACK visibility and final send checks remain separate integrated obligations covered only where the other controls explicitly exercise them.

The candidate is not wired to the evaluation waiter: timed fixtures still use their documented out-of-band opt-in. This control only demonstrates that explicit authenticated intent can be represented and recovered without a request padding increase for the tested shape. It does not retrospectively make those timed runs wire-authorized.

## Reproduction

Run from the checkout root and write to a fresh candidate output; do not overwrite the retained receipt.

```sh
candidate=$(mktemp /tmp/dec026-receipt-wait-format.XXXXXX)
node --import tsx scripts/dec026-receipt-wait-format-control.ts "$candidate"
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-receipt-wait-format.ts scripts/dec026-receipt-wait-format-control.ts
```

The runner creates fresh keys, an isolated encrypted configured issuer/wallet/spend history, then removes that private temporary state. Only whitelisted numeric outcomes and source hashes are exported. The retained result records the exact source identities. Fresh random identities/credentials are not exported, and no secret or raw query is retained in this receipt.

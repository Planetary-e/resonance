# Signed activation reply: isolated offline feasibility

The new control passes 46 assertions and strict TypeScript checking. It preserves the original 26-check request-only source and receipt at `../dec026-deposit-watch-bundle/`. No product code or network transport was changed or executed.

The original destination-signed stored-deposit response is retained byte-for-byte inside a separately signed activation response. Activation binds the exact deposit, original paid frame, independently funded grant, coupon and ticket-key digests, destination and endpoint, original expiry, and the actual fresh private request ID and response-key digest. Issuing the confirmation requires reopened original mailbox data, reopened active grant state and the current original generation. The original delivery-ACK query still returns `pending`: activation is not recipient delivery.

| Actual serialized representation | Original | Augmented | Delta |
|---|---:|---:|---:|
| Signed reply application bytes | 1,090 | 2,877 | 1,787 |
| Padded reply plaintext | 8,192 | 8,192 | 0 |
| HPKE ciphertext incl. tag | 8,208 | 8,208 | 0 |
| Destination → entry private response | 11,213 | 11,213 | 0 |
| Entry → client private response | 11,213 | 11,213 | 0 |

These are actual `createPrivateResponseV1` / `openPrivateResponseV1` results. The existing protocol seals one end-to-end response and forwards the identical ciphertext over both hops; there is no invented second response encryption. Both serialized transmissions are charged. Request-side application delta remains 1,449 B and both serialized request-hop deltas are zero for this fixture. Zero delta is conditional on these padding classes, not an all-input bound or an observed TLS/RPC saving.

The actual configured ordinary verifier accepted one deposit and recognized three exact replays; a wrong action was rejected. The independent genuine blind coupon was reserved once and activated once. A deliberately injected interruption after the original durable deposit leaves the grant inactive and cannot obtain a positive confirmation. An explicit exact retry reopens both stores and can complete activation, with no second coupon or ordinary reservation. This interruption control is not a process-kill/atomic-commit test.

Negative controls cover unsupported stock response parsing, old ciphertext under a fresh request, an old signed confirmation reencrypted under a fresh response key, changed front/endpoint/grant/frame/key, original deadline and request expiry, wrong signer, altered confirmation, actual signed withdrawal at issuance, and known local withdrawal at consumption. The destination signs an as-of statement: an unknown subsequent remote withdrawal is not solved by cryptography. Destination state predicates are supplied from this fixture's actual reopened stores; the helper is not a production authority service.

The original deposit/spend and grant ledger remain separate durable transactions. No atomic cross-journal activation, distributed coupon-spend authority, production feature negotiation, runtime dispatch guard, whole-operation deadline enforcement, TLS/packet price, or service availability is established. Stock peers reject the new reply; no silent success or automatic downgrade is modeled. Publication-side grants remain unmeasured. The 1,670 sender-registration projection is a same-shape economic sensitivity only and removes no authorization units.

Reproduce from repository root (write a fresh candidate, never overwrite this receipt):

```sh
node node_modules/typescript/bin/tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck --esModuleInterop scripts/dec026-watch-activation-reply.ts scripts/dec026-watch-activation-control.ts
candidate=$(mktemp /tmp/dec026-watch-activation.XXXXXX)
node --import tsx scripts/dec026-watch-activation-control.ts "$candidate"
```

`result.json` retains only numeric counters, fixed labels and source hashes; fresh secrets and encrypted test state are removed after the run. Random identifiers/signatures can change application lengths between reproductions. Compare padding/serialized costs with their recorded inputs rather than replacing historical rows.

## Independent review correction

`result.json` remains the original 46-check observation. Independent read-only review found that the signing helper accepted an `active` boolean without verifying that reopened ledger activation belonged to the exact grant in the proposed confirmation. The original single-grant measurement was valid, but that helper could incorrectly sign another valid, unactivated grant for the same deposit.

The corrected helper compares the reopened ledger binding against SHA-256 of the exact destination, endpoint and signed grant bytes before signing. Those signed grant bytes include the exact deposit/request/generation, original paid frame, original expiry, coupon digest and ticket-key digest. Known withdrawal/current-generation checks remain mandatory. A distinguishing control activates A, then supplies a different valid sender-signed grant B whose ordinary receive path rejects the coupon binding; the confirmation helper now also rejects B.

`bound-grant-result.json` is the separate corrected-source observation: 47 assertions and strict TypeScript pass. All response sizes and funding counts above reproduced unchanged. This corrects exact-grant selection, not the disclosed non-atomic transaction or production authority limitations.

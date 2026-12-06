# Deterministic extended static-metadata carrier

Separate preflight-only follow-up to `3267734`; the prior static receipt is unchanged. `--static-extended` broadens valid wider-descriptor handling without changing authorization, original signed bytes, phase count, rate gates, application payment or retry policy. This is not a product hook or K6 approval.

## Public length rule

The carrier uses only the already-public phase and original serialized UTF-8 byte length L:

| Phase | Original-length cutoff | Small fixed carrier |
|---|---:|---:|
| Peer request | 512 | 320 |
| Entry response | 8,192 | 2,816 |
| Indirect request | 768 | 384 |
| Destination response | 2,048 | 1,024 |
| Indirect response | 2,560 | 1,280 |

For L above the cutoff and at most 65,536, the encoder **always** sends the exact raw original serialized bytes, with a 41-byte header and zero suffix to `256 × ceil((41 + L)/256)` bytes. It does not first try compression. The header carries fixed magic, expected phase, original length and an integrity digest; the original parser/signature verification remains authoritative. Decode checks exact derived carrier length, phase, raw digest, UTF-8 and zero suffix. A large original cannot masquerade as the small class. The receiver neither learns nor selects an extended class from a compression ratio.

At or below cutoff, the previous fixed schema-only compressed slot remains. It may explicitly reject a valid input that does not fit. It never switches to a larger class or retries based on that failure. Thus successful extended size is deterministic, while **small-class availability is not universal**. This retained limitation is measured rather than hidden.

## Distinguishing controls

The real WSS extended arm sends a valid signed entry response containing six descriptors with 64 independent supported-group names each. The same kind of response was refused by the prior static-only slot. Its original 24,141 bytes now occupy a 24,320-byte raw carrier, and the operation completes with entry 3/destination 2 gate units and one genuine independently checked application debit. No extra round or discovery is introduced. Its total metadata is 27,648 DATA bytes; this larger case does **not** inherit the 6.5 kB marginal claim of the standard fixture.

Two separately signed, canonical, valid entry responses have identical original 5,776-byte lengths. Their supported-group lists have equal entry counts and string lengths but differ in compressibility. The repeated-content version fits the 2,816-byte small slot; the random high-entropy version explicitly fails. Both remain in the same public length class. The retained numeric receipt records the two compressed sizes. This falsifies any assertion that all inputs indistinguishable by legacy length fit the tiny slot.

A second canonical pair uses 128-byte supported-group names: both originals are 9,872 bytes, and both are carried raw in 9,984-byte extended slots regardless of entropy. Original response parsing and signatures are checked. Offline negatives distinguish phase, digest, truncation, invalid original-length class, nonzero suffix, and restored-size cap.

The full receipt contains 16 healthy arms and 4 failures, with standard five-path full/static/reference comparison retained and the added successful wider-roster arm. Wrong dictionary, permission withdrawal, cancellation and original deadline still fail incomplete without application spend or downgrade. All successful arms retain cold trusted TLS, independent frozen entry draws, current-key/proof checks, original nested DATA, real admission and natural stream closure with matched counters/zero residue. The original 5-negative static receipt remains evidence for its old refusal behavior.

## Scope

The static dictionary remains 931 literal schema bytes, with zero snapshots or runtime dictionary inputs. Eight identities are fresh, and eight descriptor/key rotations occur after dictionary construction. Supported groups and roster length are public metadata, but length mapping, support-cohort membership, same-operation linkage, timing and explicit failure remain observer distinctions. This control makes no privacy-equivalence inference.

There is no general compatibility claim: legacy peers require their existing supported protocol from the outset. The 65,536 restored-byte ceiling remains narrower than all potentially legal legacy metadata; larger inputs remain unsupported. The small-class counterexample also remains a real availability limitation. This is a genuine broadening for the measured valid larger class, not universal admissibility. A fully total representation would need a public-length-derived raw-capable class for small inputs too, sacrificing their current byte saving, or a separately proved worst-case encoding bound.

`control.json` is the frozen sanitized source-hashed numeric capture; `summary.json` validates partitions and extracts results. TCP measurements are encrypted stream payload with naturally closed healthy connections, not IP/retransmission totals or deployment-wide bounds. Failed connections are charged separately without a natural-close claim. No native evaluator, wallet issuance change or session implementation ran.

## Reproduction

```sh
npx tsc --noEmit --target es2022 --module nodenext --moduleResolution nodenext --strict --skipLibCheck scripts/dec026-extended-metadata-codec.ts scripts/dec026-operation-contact-collapse.ts
candidate=$(mktemp /tmp/dec026-extended-metadata.XXXXXX)
npx tsx scripts/dec026-operation-contact-collapse.ts --nested-data --static-extended > "$candidate"
python3 scripts/dec026-extended-metadata-summary.py "$candidate"
```

Keep fresh results separate from archived rows. Random identities, signature contents, timestamps and TLS make numeric compression/stream observations vary; fixed length rules and safety assertions must continue to hold.

Final source capture passed **655 harness assertions** plus codec-only negatives. Standard metadata marginal was **6,310–6,313 encrypted TCP bytes**. The wider arm completed in **52.17 ms**, with **27,648 metadata DATA bytes** and **69,393 total encrypted TCP payload bytes** including its application and cold setup. The small same-length pair compressed to **848 / 3,910 bytes**; the latter exceeds the small slot's 2,773-byte compression capacity.

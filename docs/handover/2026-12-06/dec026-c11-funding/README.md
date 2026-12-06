# C11 authorization and funding decision

This is an offline source audit and conditional arithmetic, not an authorized page protocol, a current-wallet implementation, or a passing forecast. It complements the positive joint byte subtotal: byte savings do not establish the right to replace individual protected fetches.

## What the frozen control establishes

`scripts/dec026-coded-deposit-page.ts` keeps full original deposits in five independent stores and encrypts each coded share to its recipient mailbox key. Four distinct correct sources reconstruct the exact signed deposit; the existing store checks generation keys, expiry and withdrawal and produces the original authenticated ACK. The retained control rejects wrong decryption keys, three shares, duplicate/corrupt sources, wrong signer, nonce, interval, expiry and overflow. A caller knowing only publication A's private key cannot decrypt B's independently encrypted share. Merely knowing B's public key does not supply that secret. This is confidentiality evidence for the coded representation, **not server authorization of a multi-publication fetch**.

Current `createOfflineFetchRequestV1`/`verifyOfflineFetchRequestV1` bind a signature to one publication key, publication, generation and mailbox. The relay checks the current generation/quarantine and authorizes `mailbox-fetch` against that exact request before returning its mailbox. The coded-page script has no analogous admitted global-page request, multi-owner proof or issuer policy. Its claim of unchanged deposit admission binding concerns reconstructed deposits, not a new read entitlement.

A genuinely public, recipient-encrypted global page could avoid claiming ownership of other publications while retaining plaintext confidentiality. But permitting one ordinary paid request to return this new global ciphertext view is a separately authorized scope. It additionally requires review of metadata exposure, retention/revocation, and active-generation eligibility. Sending all ownership proofs instead would associate previously independent publications and still does not establish one debit's authority. Neither is an existing safe shortcut.

## Why eligible coverage is not yet demonstrated

C11 is capacity 11, four-source reconstruction. Existing acceptance permits deposits surviving at only one to three fronts, including the grader's three-receipt case. Those records cannot be reconstructed from their available shares. Honest partial placement is sufficient for this counterexample; no Byzantine premise is needed. A singleton share is not proof of an empty mailbox. An ordinary independently authorized fetch remains necessary on uncertain coverage. Overflow, cold start, missed intervals and retirement also need a complete cut or fallback.

The frozen receipt explicitly leaves per-front mutation journals, complete cuts, one-to-three-front residue/fallback, new publication seeding, authorization and deadlines unresolved. This does not prove all future page schemes impossible. It proves no current receipt authorizes crediting C11 with successful replacement of the fixed contract's fresh scans. Relay omission is an existing availability limitation; this audit adds no requirement to prove honest storage cryptographically. Honest partial writes and stale cursors already expose the missing completeness mechanism.

## Wallet frontier

A complete 48-offer lifecycle has 415 other paid operations, plus an optional 80 for one sender ACK pass per mailbox. There are 16 statuses. Hypothetically pay five page units per status, **including unsuccessful page attempts**, and retain ordinary per-front reads whenever coverage is ineligible.

| Resident sequence | Ordinary inbox units | All-fallback total including ACK | All-eligible total | Minimum favorable whole-round successes | Minimum favorable individual-front successes |
|---|---:|---:|---:|---:|---:|
| 1 through 16 | 680 | 1,255 | 575 | 4 / 16 | 16 / 80 |
| 2 through 17 | 760 | 1,335 | 575 | 5 / 16 | 21 / 80 |

Only 449 ordinary fallback units fit after 495 fixed units and 80 attempted page units. Required avoided reads are therefore 231 or 311. A successful whole round at residency N saves 5N, while each successful front saves N. Minima favor the latest, highest-residency successes: three late rounds save only 225 in the first case, and four save only 310 in the second. Individual-front minima are arithmetic relaxations, **not sufficient reconstruction/coverage conditions**. An arbitrary 25% or 31.25% success rate does not guarantee these savings. With advance knowledge that avoids paying failed page attempts, the optimistic minima become three/four whole rounds; that knowledge is unimplemented. Omitting ACKs gives two/three rounds, a weaker subset bound.

All-eligible leaves 449 units before excluded target lookups, content, retries, seeding, catchup and background. There is no observed or proved eligible-page success rate. Existing evidence therefore cannot certify wallet feasibility even though the arithmetic admits a conditional funded design.

The frozen C11 compact representation is 402,675 both-hop DATA bytes per five-page round, or 6,442,800 for 16 rounds. This is an older codec size control, not the new joint codec or physical traffic. It must replace the corresponding scans in a joint cost ledger, not be added while also retaining them. The revised 997-good budget is 1,568,145,408 bytes; transport, failed pages and paid fallback remain charged. No byte promotion follows from this funding calculation.

## Reproduction

Run from the repository root:

```sh
python3 -B scripts/dec026-c11-funding.py > /tmp/dec026-c11-funding-candidate.json
cmp /tmp/dec026-c11-funding-candidate.json docs/handover/2026-12-06/dec026-c11-funding/result.json
```

The script asserts the distinguishing thresholds and retains source hashes. Frozen crypto controls were inspected, not rerun or relabeled as new evidence. No protected transport, wallet, runtime or session source changed; no native workload ran.

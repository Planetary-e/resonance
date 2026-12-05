# Offline five-front root equality control

This control is **not ready for integration**. It proves conditional as-of-cut equality and prices the missing metadata/proof work. The simple public-root construction is deliberately privacy red: a party that can inspect public root contents can distinguish a known-empty/small candidate set. A public epoch or salt does not hide that dictionary. No runtime/protocol changes, sockets, session, workload or privacy pass are introduced.

Reproduce with `npx tsx scripts/dec026-five-front-root-control.ts > NEW_RESULT`. The complete offline assertion control passed after native-release. It includes a real configured blind-token reservation/spend verification, original signed fetch validation and original recipient parsing/ACK validation at a controlled clock. This is not a real relay handler or empirical deadline test. The trusted producer construction is not a general untrusted wire parser; a future parser additionally needs exact safe-integer/range/size validation.

## Exact eligible scope

Every front independently exhausts its own bounded resident snapshot for one exact public cut. Its signed statement commits the roster, encoding, full sparse root, public epoch/previous cut/cut/expiry, fixed capacity and complete page bounds. There are exactly five selected signers. A front never signs the collector's intersection. The public collector rotates by epoch modulo five and contributes its own statement locally; four other fronts each send one operator-funded signed statement and receive a signed receipt. Missing, stale, incomplete, duplicate, equivocated or different statements cannot produce an equality certificate.

The chosen replica is that collector. It serves only its own locally resident original records under the original caller's signed mailbox request, fresh paid admission, active publication/generation and consent checks. The fixed full Merkle leaf proof binds the entire scoped list to the agreed root; subset membership alone is insufficient. The original signed deposit bytes, admission binding, recipient parsing, durable receipt and signed ACK are unchanged. Metadata statements never authorize an owner-triggered peer payload read.

A certificate is only an as-of-cut attestation. The cut must close at or after the refresh's start and be unexpired at actual read; re-signing an old root is not freshness. Post-cut arrivals remain outside that proof. Fixed wall-clock epochs do not synchronize independent arrival boundaries: an accepted deposit can straddle two front cuts, leaving their frozen roots different forever for that epoch. A real barrier/frontier protocol would be new charged work, not waiting until the old root changes. No such protocol is assumed here.

Conditional controls pass for exact equality, full scoped reconstruction, three-of-five partial replicas, missing/duplicate signer, old duplicate/different unsolicited request, one-source ACK-cleared divergence, equivocation, stale cut, incomplete pagination/overflow, tampered subset/truncated proof and lock/revoke gates. The capacity uses the original 64-row fetch parser limit. Larger/multiple pages stay incomplete; no claim that arbitrary legal populations fit one page. All five signers deliberately lying about exhaustive storage remains an irreducible trust limit; signatures prove attestations, not remote honesty.

## Serialized cost

Each fixed signed statement is 256 bytes: 160 common bytes, 32 signer bytes and a 64-byte signature. Five signatures share the same body in a 480-byte certificate. A conservative fixed sparse path is 8,192 bytes. Binary read overhead is 8,672 bytes; the actual contiguous-base64 JSON overhead is 11,593 bytes. No free compressed empty paths are assumed.

The actual public statement JSON frame is 403 bytes and its signed receipt 271 bytes. Four pushes cost 2,696 DATA bytes per epoch on a direct public operator transport, before WebSocket framing, upgrades, TLS, physical packet bytes, failures or retries. Privately routing each same push through the compact two-hop carrier costs 39,138 DATA bytes per RPC, or 156,552 per epoch. Operator funding pays those four RPCs; it does not erase their rate/byte cost or substitute an owner identity.

Only the original **N1 owner** read is replaced. Requester C11 pages and all other costs remain untouched. From the frozen signed request/response sizes 1,355/13,052:

| Owner phase | Compact both-hop DATA |
| --- | ---: |
| One old populated fetch | 60,986 B |
| Five old populated fetches | 304,930 B |
| One equality-certified fetch, binary or JSON proof | 104,674 B |
| Conditional saving per healthy owner operation | 200,256 B |
| Conditional saving over 334 operations, before metadata | 66,885,504 B |

Five-second public epochs over 1,800 seconds require 1,440 operator pushes: 970,560 B direct DATA or 56,358,720 B privately routed DATA. Net healthy DATA saving is then 65,914,944 B direct or 10,526,784 B privately routed, before every residual/failure/other workload cost. At the separate 16,200-second rate-floor sensitivity, private metadata costs 507,228,480 B and eliminates that saving. This is a duration sensitivity, not a measured campaign time. Operator epochs continue with no owner trigger or readers.

At five seconds the metadata alone submits 48 RPCs/minute. Public rotation averages 9.6 per front; a conservative full-minute collector bound is twelve incoming pushes per front before other traffic. Three cold entry discovery units per privately routed push can impose 144 units/minute on one unlucky shared entry, exceeding its normal 60 cap even before workload traffic. Independent random entry selection is preserved. Average distribution is not an admission guarantee. Thirty/sixty-second epochs reduce metadata demand but cannot always supply a new cut plus collection/read inside the original ten-second refresh deadline. Five seconds also guarantees no collection/read bound when gates, transport or a front stall.

## Gaps, fallback and original owner allowance

No eligible certificate before an owner read means the ordinary complete five-front scan, still 5 tokens / 304,930 B. A failed optimized read followed by five ordinary reads costs up to 6 tokens / 409,604 B in this populated size scenario. If the first read independently qualifies as one complete ordinary front read, it may be retained and only four others fetched: 5 tokens / 348,618 B. A bad or incomplete first read cannot be credited that way. All attempts share the original absolute deadline and cancellation; metadata waiting cannot reset a ten-second fallback budget.

For sixteen healthy one-read mailbox outcomes, original owner funding is 15 warmup + 16 reads = 31 tokens, leaving 33 of 64. At most eight four-extra-token fallbacks fit; a ninth fails. If a failed attempt must be followed by five full reads, at most six such five-extra-token fallbacks fit. Content and maintenance reduce these margins. Global equality failure is expected under the current partial-write/one-source ACK rules, so the healthy case does not repair the worst-case funding bound. Explicit full refresh always remains available subject to its original quota and honest failure.

## Separately priced directory variant

Different global roots are never called equal. A broader candidate could pre-distribute each signer's complete authenticated per-mailbox commitment directory independently of user reads. The collector would return five **independent** complete scoped proofs and locally reconstruct every signer's exact subset from originals it already holds. ACK-cleared subsets may differ; none may be omitted. A missing original, unknown signer/cursor, missing baseline/cut, stale/overflowed directory or revoked/expired caller scope remains incomplete or uses the old scan. No targeted peer query or remote protected payload is free.

This variant is priced but not implemented or privacy approved. Five fixed paths plus independent roots/signatures add 41,568 binary bytes. The one-owner binary reply costs 192,058 compact DATA bytes; naive JSON costs 366,818 and is already larger than the five old fetches. The binary conditional owner saving is 37,699,248 B over 334 operations, before directories.

A fixed full directory lower-bound layout is 256 bytes plus `N * (36 + 32*r)`, with N scope slots and r retained row digests per slot; it excludes protocol/transport and extra authorization evidence. Actual JSON directory carrier sizes are retained. At five-second epochs for 1,800 seconds, N64/r16 costs 68,310,720 direct DATA bytes for four pushes/receipts, already more than the owner binary saving. N378/r1 costs 50,328,000. N64/r1 costs 9,328,320 but cannot be assumed to cover sixteen retained old duplicates or the complete global population. Fixed padding/capacity is required; variable occupancy sizes are not a free privacy optimization.

Incremental directories might reduce that expense, but need a durable exhaustive initial directory and every intervening authenticated cut, paid cold/missed-cut recovery, fixed cover/padding and explicit overflow. An arrivals-only journal similarly cannot certify current absence without its complete durable baseline, every cut and ACK/expiry/conflict/withdrawal semantics. A reset/import/new key or old cursor is not a new-key birth proof. Those controls and physical costs are unimplemented and not granted by this lower bound.

The directory additionally gives its collector per-front presence/link information and stable internal row equality; that is new observer knowledge requiring independent review. Hiding roots with a shared operator secret adds provisioning/rotation, peer trust and cross-front failure-view questions. Neither a public salt, encrypted transport, the existing positive ACK nor a healthy matching example establishes the required joint observer equivalence. The plain root's known-empty counterexample remains red.

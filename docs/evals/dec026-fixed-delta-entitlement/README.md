# Fixed deltas and infrastructure union: verified offline decision

Neither authored control is ready to replace the receiver's five-front sweep. Both ran successfully after host release, with zero sockets, no evaluator, no existing capability redemption and no production changes. The fixed-delta model passes ten defensive control groups; the union serializer validates the original signed sync request/parser at 0/1/2/8 events for deposits and ACKs plus an index repair frame. It does not execute sync, admission, replication, store mutation or a live group barrier.

Reproduce from repository root:

```sh
npx tsx scripts/dec026-fixed-delta-control.ts > NEW_DELTA_RESULT
npx tsx scripts/dec026-union-sync-wire-cost.ts > NEW_UNION_RESULT
```

## Fixed per-scope deltas

Each front independently derives a scope/closed-epoch key from its own secret PRF key. A keyed label and fixed authenticated-encryption payload hide the scope and add/remove row digests. Empty epochs carry the same padded number of fresh dummy slots. There is no public deterministic empty-set root, stable recipient tag, occupancy count or overflow bit. Scope completeness is reported only inside the current private opener. Other operators can receive the opaque global pages without receiving another front's scope key.

The tested format uses eight slots per front per five-second epoch, two row changes per scoped slot, 204 bytes per slot, a signed 1,824-byte page and a 192-byte signed closed-epoch opener. The real primitives are SHA-256/HMAC, authenticated secretbox and signatures. The original signed owner fetch is validated in the synthetic entitlement gate. This is a proposed model, not an accepted new production endpoint or a proof of remote honesty.

An opener is limited to an already closed epoch and binds the exact caller request/page. A revoked reader with an old legally obtained opener cannot use it for the next epoch and is denied a new opener. No scope/master key or future epoch key is granted. Previously authorized historical knowledge cannot be erased. The model also rejects an unpaid gate, missing future cut, cold/imported key without a complete durable baseline, missing history, a chain fork, missing protected body, local lock and global/per-scope overflow. A known ACK can remove a known row at one front while other fronts retain it: independent sets are reconstructed without requiring identical global roots.

Membership is protected information. Under the unchanged policy, one body read plus four independent **current protected membership** checks still costs five owner units. Replacing the four gates with an opener sealed to a retained mailbox key would substitute past key possession for fresh admission; publisher-side active-index checks alone do not prove a recipient's fresh anonymous paid entitlement. That would be a new push/lease authorization contract, not preservation of current checks. Therefore the model still needs 95 owner units for warmup plus sixteen sweeps, against the original 64. This is the decisive funding blocker.

The complete global metadata must also reach each reader, without a recipient-tag query. Every missed epoch is included; an imported/restored state cannot jump to the latest page. At the final application boundary, all five cursors must reach the requested fresh cutoff under the same deadline and resident-key roster before a complete result is committed. This model checks individual front steps and their failures, not that whole application transaction. It grants no new-key birth fence or free baseline.

| Missed five-second epochs | Metadata delivered to reader | Total compact both-hop DATA for one body read + four entitlement reads | Delta from five old populated fetches |
| --- | ---: | ---: | ---: |
| 1 | 9,120 B | 261,226 B | −43,704 B |
| 2 | 18,240 B | 261,226 B | −43,704 B |
| 3 | 27,360 B | 348,610 B | +43,680 B |
| 12 | 109,440 B | 523,370 B | +218,440 B |
| 60 | 547,200 B | exceeds original response limit | complete authorized fallback required |

The comparison is only the original N1 owner populated request/reply size 1,355/13,052 and the compact carrier. Old five-fetch DATA is 304,930 B. Operator publication frames are 2,488 B plus the separately signed 271-byte receipt. Four pushes each epoch cost 3,972,960 direct DATA bytes over 1,800 seconds, including empty epochs; the 16,200-second sensitivity costs 35,756,640 B. All framing/setup/TLS/packet bytes, retries, cold cache and other workload traffic remain additional.

Even the favorable one/two-epoch case saves only 14,597,136 DATA bytes over 334 owner operations before operator metadata. After the 1,800-second operator stream, 10,624,176 B remain for every omitted cost. That is at most 7,377.9 residual bytes per 1,440 operator pushes if nothing else consumes margin. At 16,200 seconds, operator DATA alone exceeds this healthy owner saving. Longer history already loses before operator cost. No retained full-workload gap/churn schedule or ten-second completion bound is established.

Eight simultaneous source owners fit the eight-slot count only if no unrelated expiry, ACK, generation or withdrawal changes compete for slots and no scope exceeds two net row changes. The source workload has 1,670 five-replica additions, 334 healthy one-source ACK removals and potentially 1,336 later expiry removals, not a proven per-epoch bound. Those overlaps remain a falsifier; overflow is unknown, never empty success. Replacing a complete history with a fresh current per-scope state query would be a different protocol and still requires the four current gates.

The PRF/encryption construction removes the tested plain-root dictionary mechanism and confines future opener access. It does not establish full joint observer equivalence: range/age, current admission, denial, fallback, fixed-cap overflow, issuer/entry/front views and key lifecycle remain independent review requirements. No privacy/K6 approval or runtime recommendation is made.

## Infrastructure union source path

See [the source review](union-source-review.md) for the actual `OFFLINE_SYNC_FRAME_TYPE` authority, admission, observed-remove, cursor and missing-loop findings. The separate serializer measures the current source representation rather than assuming a compact ACK delta exists.

The fixture's full signed original deposit is 12,416 B, ACK is 759 B and representative syntactic admission is 699 B. That admission contains only source-format widths: it is not valid evidence, is never redeemed and proves no target admission. The historical index repair frame is 1,607 B.

| Current signed sync shape | Direct request + empty signed reply DATA |
| --- | ---: |
| Empty sync | 888 B |
| One deposit event | 14,045 B |
| One ACK event, including full original/evidence | 14,807 B |
| Two ACK events | 28,727 B |
| Eight ACK events | 112,247 B |

At four peers, 334 event-driven recipient ACKs require 1,336 full ACK-event deliveries: 19,782,152 DATA bytes before positive applied-frontier evidence, full catch-up, transport and retries. Those are event-driven byte counts, not a fixed-rate hiding stream.

For fixed five-second epochs over 1,800 seconds, the conservative eight-transfer collector fan-in/fan-out scenario costs:

| ACK event capacity per transfer | Direct DATA |
| --- | ---: |
| 0 | 2,557,440 B |
| 1 | 42,644,160 B |
| 2 | 82,733,760 B |
| 8 | 323,271,360 B |

The total ceiling from replacing five populated owner reads with one is 81,477,296 B over 334 operations, before any client certificate or other cost. Two-event fixed transfers already exceed it; eight-event transfers are much larger. One-event transfers cannot drain an eight-ACK burst in the original ten seconds at a five-second cadence. Thirty-second cadence reduces bytes but cannot guarantee a fresh cutoff in ten seconds. These scenarios do not prove a viable topology, selected epoch or observer-equivalent stream. All-to-all twenty-transfer results and longer sensitivities are retained in the JSON.

Precise source blockers remain: the deposit does not sign a five-front roster; a group needs explicit authorized provenance. Target repair can require independently valid new admission for absent records. Sync RPC success is not a durable input-frontier acknowledgement. Journal compaction has no adequate incarnation/gap proof for the new cutoff claim. There is no demonstrated continuous mailbox union loop or fresh all-origin completeness barrier. A one-front-only accepted write followed by partition prevents complete empty at the others.

A separate compact reference or union-barrier protocol might change the cost, but none was implemented or credited here. These controls therefore give a bounded negative decision for the authored designs, not permission to relax authorization, funding, deadline, observer or completeness requirements.

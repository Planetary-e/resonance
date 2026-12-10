# Owner wallet exhaustion in a completed four-attempt run

**DEC-026 remains NO-GO.** The bounded evaluator on `aa67805c2dba3beddcac663195183b1b2ff1d071` reached its normal result and returned exit 1. Both publications, both searches, both mailbox deliveries, exact replay and invalid-admission rejection passed. One of four content exchanges delivered the original and durably acknowledged its grant within the ten-second deadline. [Operation results](result-summary.json)

| Content attempt | Capacity wait | Active time | Owner tokens available before → after | Observed outcome |
|---|---:|---:|---:|---|
| 1 | 44.994 s | 10.001 s | 15 → 12 | Owner retained a grant with delivery outcome unknown. No empty-wallet exception. |
| 2 | 0.002 s | 2.404 s | 12 → 9 | Original delivered and grant acknowledged. |
| 3 | 48.990 s | 10.000 s | 1 → 0 | Owner allocator refused a mailbox deposit. Grant delivery outcome remained unknown at the cutoff for this attempt. |
| 4 | 60.244 s | 10.002 s | 0 → 0 | The owner started empty and refused two additional mailbox fetches during the attempt. |

Eight owner units were consumed between attempts two and three. The first grant later reached the used state after its deadline. At cleanup the real owner allocator had counted 11 empty-wallet refusals for deposits and 14 for fetches. Counts include background work and retries from the first observed wallet snapshot. Each refusal is a local decision and can occur before any destination admission. [Wallet and timer observations](timers-and-wallets.json)

The requester outside the selected content pair emitted five paid searches after its last local HTTP response, compared with 144 over that boundary in the prior run. Its four maintenance timer firings had no pending retry keys when they fired. These are two runs with independent route draws. This comparison cannot assign a fraction of the saving to any individual retry repair. [Prior control](../dec026-bundled-six-f1e9a0d/README.md)

All 7,936 packet directions reconciled in the native audit, totaling 38,163,871 mapped workload IP bytes. Capture ownership was complete and all 13 sampled processes closed. Peak aggregate RSS was 1,030,864,896 bytes. Replicating the simultaneous four-desktop contribution four times while retaining the actual parent and eight relays gives a maximum scenario of 2,089,889,792 bytes, 57,593,856 below 2 GiB. Additional resident publications or burst load can consume that margin. The original socket audit still reports unexplained post-close payload. The relay semantic ledger passed, and one desktop ledger failed to associate two connection records. [Physical audit](physical/summary.json) · [Conditional memory calculation](conditional-memory.json)

The owner allocation remains 64, the requester allocation 256 and the supervisor limit 600 seconds. The command used `--bundled-native --publication-contacts --content-handoff --scoped-content-status --jitless-workers --identity-kdf-lane`. It retained the original publication scheduler. The healthy full workload still requires at least 592 additional owner authorizations in nominal or 494 in burst to complete every fresh five-front inbox read before content and retries. [Full workload calculation](../dec026-owner-funding/README.md)

From the repository root, replay the public physical evidence with `python3 scripts/dec026-public-physical-receipt.py verify docs/handover/2026-12-05/dec026-bundled-six-aa67805/physical`. With the original private run directory, reproduce the post-HTTP counts and cleanup counters with `python3 scripts/dec026-bounded-capacity-trace.py PRIVATE_RUN`.

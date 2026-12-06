# Revised resource-budget preflight

The owner selected **1,572,864 bytes per good primary operation** and **128 owner authorizations per lifetime** before the measurements. The two requesters use the same inventory formula as the original comparator, which issues 256 each for this workload. This six-primary development control includes full startup, four content exchanges, an exact replay, invalid admission and teardown. Each run draws its own normal routes. The separate full-workload forecast uses 1,002 offers and at least 997 good operations.

## Budget-only baseline

Source `b5c24d0` reached normal completion with exit 1. Five of six primary operations passed. The first publication committed on five stores but completed only 13 of its 15 planned exchanges and remained uncertain after a discovery-capacity refusal. All four content exchanges delivered the expected original and durably acknowledged the grant within 2.482–5.605 seconds. All four grants returned HTTP 200 on their first attempt. The owner started the first with 78 available and ended the fourth with 60. The ordinary grant-recovery read was never needed. This is one independently drawn run. [Numeric result](baseline/result.json)

| Measured baseline cost | Bytes |
| --- | ---: |
| Private entry request, destination forwarding and application response DATA | 17,650,843 |
| Direct and indirect discovery DATA | 2,922,272 |
| Relay socket bytes outside attributed DATA | 8,117,219 |
| Desktop local HTTP | 433,003 |
| **Total at the evaluator network boundary** | **29,123,337** |

The five good operations give **5.555 MiB per good** against 1.5. Even deleting all 17,650,843 private DATA bytes on paper leaves 11,472,494 bytes from the other measured categories, or 2.188 MiB per good with those categories held fixed. This is a sensitivity for this sample. Actual frame size can also affect transport overhead. The independent IP audit mapped 32,260,020 workload bytes and reconciled all 6,458 packet directions. The original strict socket verifier still reported a failure. [Replayable physical evidence](baseline/physical/summary.json)

## Reproduction

The budget-only native command is:

```sh
bash scripts/run-dec026-native-preflight.sh --execute --bundled-native \
  --publication-contacts --content-handoff --scoped-content-status \
  --jitless-workers --identity-kdf-lane --publication-vector-six \
  --single-grant-recovery-six --revised-budget-six
```

With the retained private run, regenerate its public numeric summary using `python3 scripts/dec026-revised-budget-receipt.py PRIVATE_RUN`. For the archived public packet receipt, run `python3 scripts/dec026-public-physical-receipt.py verify docs/handover/2026-12-06/dec026-revised-budget/baseline/physical`.

## Guarded comparator design

Before running the guarded control, the baseline showed concurrent background mailbox work from both members of the publishing pair during primary publication 0. The guarded control budgets one five-relay maintenance scan beside each startup publication and two beside a primary publication. For each scan it holds 15 discovery units on each possible entry and two per destination alongside the original frozen publication choices. Outstanding reservations survive window resets. The relay continues to enforce its 60-unit limit and other background work continues normally. An impossible draw fails with its required source counts and is retained. The allowance prices these observed overlaps. Other scans and future arrivals can still consume capacity.

The owner also protects one independently payable response slot before polling. The guarded control records actual wallet hold acquisitions and conversions to paid reservations. A reservation is distinct from delivery or durable acknowledgement. Both controls use the same 128-owner inventory, 1.5 MiB cutoff, 10-second active deadline and original success rules.

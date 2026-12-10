# DEC-027 · Founder outage during the first 100 installations

**Result.** Sharing known public relay addresses kept existing members connected when enough operators had joined before the founding server disappeared. Direct installs carrying only the founder URL had zero successful joins after its permanent loss. Community-hosted relay participation produced a wide range of outcomes.

## Scenario results

Each row replays 400 seeded populations of 100 people for 30 days. The founder goes permanently offline after 14 days except in the early-loss case (after four days). Joined counts include pre-outage users. Join percentages count arrivals after the outage who connected by day 30, including people who never retried. Reconnection counts previously joined users who attempted at least one online session after loss. The final two columns count trials with at least one successful session on **each** of the last seven days, and trials where a session reached three distinct public relay identities on **each** of those days.

| Scenario | Ever joined, median (10th–90th percentile) | Direct joins after loss | Invited joins after loss | Returning users reconnected | Active every final day | Three reachable every final day |
|---|---:|---:|---:|---:|---:|---:|
| single server | 66 (60–72) | 0.0% | 0.0% | 0.0% | 0/400 | 0/400 |
| current single url | 66 (60–72) | 0.0% | 0.0% | 0.0% | 0/400 | 0/400 |
| sharing only | 84 (78–87) | 0.0% | 77.4% | 100.0% | 400/400 | 400/400 |
| sharing and updated app | 98 (96–99) | 89.0% | 97.5% | 100.0% | 400/400 | 400/400 |
| one surviving operator | 97 (95–99) | 89.0% | 95.4% | 99.9% | 400/400 | 0/400 |
| early founder loss | 74 (68–80) | 57.5% | 74.3% | 57.5% | 400/400 | 0/400 |
| community 2pct | 96 (64–99) | 64.0% | 68.2% | 67.3% | 294/400 | 119/400 |
| community 5pct | 98 (95–99) | 85.9% | 93.4% | 94.2% | 389/400 | 334/400 |
| common provider outage | 97 (94–99) | 86.3% | 95.0% | 94.5% | 400/400 | 400/400 |

## Workload and assumptions

These are scenario inputs for a pilot without measured adoption data. The probabilities are hypotheses. Paired scenarios reuse arrivals, retry schedules, offline periods, invitation preferences, application-version draws and host outages.

- The first installation starts at hour zero; 99 more arrive during the first 21 days. Sixty-five percent seek a friend's invitation. The model picks a previously joined member and one address from their cache; a stale contact is possible. If nobody can issue a hint, the arrival uses the direct path. Invitations can be redeemed while the sender is offline.
- The first retry is after 1, 4 or 12 hours. Later app sessions are 8, 24, 48 or 72 hours apart. Each scheduled session has a 12% chance of lacking connectivity; after each scheduled attempt there is a 4.5% chance the user stops returning. Retry timing and churn are independent of success. All participants share one community and can form invitations across it.
- In the planned rollout, independent public hosts attempt to join after 3, 6, 9 and 12 days. They initially know the founder. Every six hours, online relays exchange known addresses with one reachable known peer. Clients learn reachable contacts on successful opens. Each public host has a 0.3% hourly chance of a 2–12 hour outage. The common-provider case additionally takes every surviving host offline for 48 hours at founder loss.
- The single-server control provisions no additional hosts. The current single-URL control provisions hosts but clients only know the founder. Sharing-only enables invitations and remembered contacts; direct installs still bundle only A. The updated-app scenarios give 90% of new installs B as a fallback starting on day 11. Earlier installs retain their original bundle. The one-survivor case provisions B alone.
- In the community cases there are no scheduled replacement operators. Each **successfully joined person** independently has a 2% or 5% chance of provisioning a separate publicly reachable server after 24 hours, using contacts actually learned. B can appear in the bundle 48 hours after its scheduled activation and no earlier than day 11. Regular phones can sleep; outbound-only volunteers never count as public seeds. The operator percentages describe people willing and able to run a public host, not people tapping the phone's volunteer switch.

## Interpretation and limits

Three reachable identities is an optimistic availability check. The model does not execute signatures, placement, receipt collection, storage repair, private routing or matching. It assumes honest relay hints, stable addresses and valid identities; ordinary outage failures remove reachability. It does not model malicious introductions, a geographically divided social graph, congestion or address rotation. Daily activity can be sustained by a small surviving subset. Inspect the cohort outcomes alongside the final-week counts.

The observations support recruiting independent public operators early and distributing their addresses through both invitations and the app. Before retiring a real founder, repeat DEC-027's direct-install, invited-install and returning-user tests on devices, then exercise actual three-receipt placement and recovery with the serving relay offline.

Reproduce from the repository root with `python3 scripts/dec027-first-hundred.py`. The [machine-readable receipt](dec027-first-hundred.json) includes cohort counts, retry-session success, conditional three-relay availability, and the seed range. The [driver](../../scripts/dec027-first-hundred.py) accepts `--seed`, `--trials` and `--output`.

# DEC-027 · Overnight phone replicas and next-afternoon availability

Across 500 simulated nights, 100 opted-in phones using staggered starts completed all 1,800 placements every night. At 15:00 the following day an average of 68 copies were immediately reachable, covering 66 of 600 publications. On 26 afternoons no phone holding a copy could serve one. Count phones toward live capacity only while their links are usable.

## Results

Nightly means. One job stores one signed publication on one phone and returns an acknowledgement. Each publication requests three distinct phones. The controller's original and any permanently online relay copies are excluded from afternoon coverage.

| Scenario | Jobs completed / 1,800 | Nights all jobs completed / 500 | Reachable copies at 15:00 | Publications with at least one reachable phone copy / 600 |
|---|---:|---:|---:|---:|
| Same requested start, OS launches within 15 seconds | 744 | 0 | 28 | 28 |
| App spreads requested starts over 30 minutes | 1,800 | 500 | 68 | 66 |
| Same requested start, OS itself spreads launches over 15 minutes | 1,800 | 500 | 68 | 65 |
| Staggered, 45% fewer OS grants in expectation | 1,793 | 451 | 67 | 65 |
| Staggered, afternoon charging probability reduced to 12.5% | 1,800 | 500 | 33 | 33 |
| Staggered, afternoon charging probability raised to 50% | 1,800 | 500 | 134 | 125 |

In the main staggered case the 10th–90th percentile range was 16–126 reachable copies. About 80 phones stored at least one copy during the night. About 3.6 of all 100 were eligible and connected at the afternoon snapshot. In these 500 baseline draws no publication had all three phone copies simultaneously reachable at that instant. An unreachable copy remains stored in the model. Availability over a longer retrieval window would answer a different question.

## Data and energy

| Mean per enrolled phone per night | Synchronized | Staggered |
|---|---:|---:|
| Bidirectional network data | 37.8 KiB | 42.9 KiB |
| Incremental device energy while on external power | 4.81 mWh | 6.14 mWh |
| Connection attempts | 5.95 | 2.27 |

For staggered starts the fleet transferred about 4.19 MiB and used 0.614 Wh of incremental device energy. Averaging the nightly 95th-percentile phone gives 76.7 KiB and 10.9 mWh. The model schedules zero relay work on battery. It has no charging-circuit or state-of-charge model. Physical battery percentage, heat, charger losses, screen use and OS housekeeping require handset measurements.

The [frame sample](dec027-phone-frame-sizes.json) measures UTF-8 JSON with 100 publications using the repository's real signing/serialization code. Median payloads were 688 bytes for a record, 1,072 bytes for a placement frame and 693 bytes for its receipt. The simulation assumes an additional 160 bytes per job and 4 KiB per connection attempt in both directions combined. These overheads include approximated control and transport traffic; they are not packet captures. Raising setup overhead to 12 KiB would bring the staggered estimate to about 61 KiB per enrolled phone.

Energy is a scenario calculation: 1.8 joules per connection attempt including tail, plus 1 watt of incremental power during accepted service time. For the same workload, changing those coefficients to 0.5 J and 0.3 W, or to 5 J and 2 W, yields about 1.8–13.2 mWh per enrolled phone. This sensitivity range is not a measured confidence interval.

## Workload and boundaries

- Run 500 paired seeds, 2700–3199. The cohort has 50 iPhones and 50 Android phones. Each plugs in between 21:00 and midnight and unplugs between 05:00 and 08:00. Up to four background opportunities are requested at 23:00, 01:00, 03:00 and 05:00. Cellular is disabled for relaying.
- Each opportunity independently has a 55% iOS or 75% Android execution grant probability, a 95% Wi-Fi probability and 12–60 seconds available before expiration, further clipped by unplug time. These are hypothetical scheduler inputs. The current mobile pilot only relays in the foreground. This models a future bounded background worker; it does not demonstrate OS approval or handset eligibility.
- Staggering shifts the requested start before the OS grant; it consumes no granted execution time waiting for a turn. A single controller admits four concurrent batches. Busy phones retry with jitter at most twice within their grant. An admitted link takes two seconds to set up and 0.75 seconds per acknowledged write, up to 16 jobs. Pending publications are rotated to distribute copies across distinct phones. Each starts empty with the pilot's 128-slot limit. Writes that fit are assumed durable; crashes, packet loss and receipt loss are outside this model.
- At 15:00, 25% of phones are assumed plugged in, 80% on Wi-Fi, and an eligible phone has a 15% iOS or 25% Android probability of being runnable. A live link succeeds with probability 95%. Ten groups of ten phones also share independent 5% site-outage probabilities. These afternoon inputs are assumptions, not observations. One snapshot checks whether the existing outbound link can serve the stored record immediately. It generates no synthetic wake-up.
- The synchronized comparison deliberately stresses aligned OS grants. When the OS already disperses starts over 15 minutes, it also clears the workload. The size of the staggering benefit depends on real launch timing, controller capacity and night workload.

## Reproduce

From the repository root, run `python3 scripts/dec027-overnight-phones.py` for the [full receipt](dec027-overnight-phones.json). The [simulator](../../scripts/dec027-overnight-phones.py) accepts seed, trial count and output path overrides. In a built checkout, run `node --import tsx scripts/dec027-phone-frame-sizes.ts` to repeat the [signed-frame measurement](../../scripts/dec027-phone-frame-sizes.ts).

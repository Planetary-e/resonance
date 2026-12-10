# DEC-027 · Heavy use with 10,000 mobile users

The experiment starts with an established network and permanently removes the founder before traffic arrives. The [first hundred installations](dec027-first-hundred.md) cover the earlier growth phase. This experiment asks whether surviving public relays can perform useful work after discovery.

**Finding.** With four surviving relays, 99.55% of offered posts reached three modeled placements within five minutes when 60,000 opens were spread over an hour. Compressing the same 60,000 opens into six consecutive minutes reduced placement to 3.34%, although 99.55% of sessions still opened. Eight surviving relays reached 85.88% placement under that surge; twelve reached 99.55%. These counts are candidates for a real deployment test under the stated workload.

## Workload and results

Twenty paired random populations per scenario, seeds 2700–2719. A successful open needs both a contact exchange and a foreground read. A successful post needs an origin write and a modeled placement at each of three distinct remote relays. Percentages include every offered session or post from its scheduled start, including failed discovery, offline users and unfinished retries. The last column is the observed range across trials.

| Scenario | Open by 5 min | Three placements by 10 s | Three placements by 5 min | 5-min trial range |
|---|---:|---:|---:|---:|
| Founder address only | 0.00% | 0.00% | 0.00% | 0.0–0.0% |
| One open per user spread over one hour | 99.55% | 87.55% | 99.57% | 99.3–99.9% |
| One-minute surge, four survivors | 99.55% | 16.28% | 64.19% | 56.3–72.8% |
| One-minute surge, four slower survivors | 99.55% | 0.26% | 1.04% | 0.5–1.9% |
| One-minute surge, four faster survivors | 99.55% | 16.26% | 88.41% | 81.5–91.9% |
| Six opens per user over one hour, four survivors | 99.55% | 87.69% | 99.55% | 99.5–99.7% |
| Six consecutive surge minutes, four survivors | 99.55% | 2.75% | 3.34% | 3.1–3.6% |
| Six consecutive surge minutes, eight survivors | 99.55% | 31.57% | 85.88% | 79.4–92.6% |
| Six consecutive surge minutes, twelve survivors | 99.55% | 87.69% | 99.55% | 99.5–99.7% |
| Six opens per user over one hour, eight survivors | 99.55% | 87.69% | 99.55% | 99.5–99.7% |
| One-minute surge, eight survivors | 99.55% | 79.77% | 99.57% | 99.3–99.9% |
| One-minute surge, two survivors | 99.55% | 0.00% | 0.00% | 0.0–0.0% |
| One-minute surge, 500 users per public IP | 78.98% | 16.48% | 52.59% | 40.6–59.7% |

**Population.** There are 9,000 returning users with previously learned alternatives and 1,000 first-time users. Of fresh users, 65% try an invitation, with an 85% chance of a reachable hint; 90% have an updated app with a surviving fallback. Direct installs use the fallback if available. Missing routes stay missing within the observation window. The single-URL control retains no alternative. In repeated sessions the same people retain their endpoints, invitation type and source IP. Users pick a home from known hosts; fresh users relying on the bundled fallback concentrate there. All surviving relays otherwise remain reachable. Outbound-only phones never count as public servers.

**Traffic.** Every open generates one discovery exchange and one read. Independently, 30% of sessions offer a new post. A session has a 12% chance of starting offline and deferring 15–180 seconds. The burst schedules 10,000 opens across 60 seconds. The sustained hour schedules each user once per ten-minute interval. The repeated surge schedules each user once per minute for six minutes, then allows up to five minutes from each offer to finish. This last case is a stress envelope for synchronized clients. It is not a forecast of typical human behavior. Reads, writes and replica placements share capacity. Successful partial placements persist across retries.

**Resource assumptions.** The model applies the relay's fixed-window allowances (60 discoveries, 30 reads/searches and 10 publications per source IP per minute, 120 replica operations per sending relay per receiving relay per minute). A limited caller retries after the window, with up to 3 seconds of jitter. The base case groups 25 people per public IP; the carrier case groups 500. Separately, each relay serves an assumed 100 equal-cost operations per second, with a two-second queue budget, 80 ms exchange overhead and jittered overload retries. The sensitivity runs use 25 and 400 operations/s. These are scenario parameters; they are not measured device capacities. See [server defaults](../../packages/relay/src/server.ts) and [window accounting](../../packages/relay/src/rate-limiter.ts).

**Why four saturate.** Four healthy relays have 12 directed origin-to-target links. At 120 placements per link per minute, their ideal continuous ceiling is 1,440 replica operations or 480 three-placement posts per minute. A surge offers about 3,000 posts per minute. Eight healthy relays have a corresponding ideal ceiling of 2,240 posts/minute. Twelve have 5,280. These are arithmetic upper bounds before skew, other replica traffic and system costs. Five-minute completion can include catch-up after a surge ends. The simulation reserves no capacity for background repair and assumes every accepted placement succeeds; some production configurations also target more than three copies.

**Actual relay check.** A separate loopback probe sent 512 fresh discovery requests at concurrency 16 from one source IP to a single default relay. It verified 60 signed responses, received 452 explicit rate-limit responses and saw no other errors. A new request after 61 seconds verified successfully. This confirms one modeled limiter and its recovery; it does not calibrate total operations per second or replica throughput. [Probe source](../../scripts/dec027-shared-ip-probe.ts) · [Measured receipt](dec027-shared-ip-probe.json)

**Qualification boundary.** Per-stage work and links are synthetic. Placement success counts modeled acknowledgements, with no executable three-signature or durable-write check. Private routing, admission cryptography, hot-group matching, payload sizes, persistent disk growth, churn during load and full repair traffic can change the outcome. The workload covers foreground opens and posts; it does not establish production delivery, battery life, resource cost or availability during continuous outages.

Reproduce with `python3 scripts/dec027-ten-thousand.py --output /tmp/dec027-load.json`. The [driver](../../scripts/dec027-ten-thousand.py) accepts trial and seed overrides. The [receipt](dec027-ten-thousand.json) records each trial's original offers, completions, rate-limit counts, queue refusals and latency summaries. For the live check, run `node --import tsx scripts/dec027-shared-ip-probe.ts /tmp/new-probe.json` in a built checkout; allow 61 seconds for cooldown.

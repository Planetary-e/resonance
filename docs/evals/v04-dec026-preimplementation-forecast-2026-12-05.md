# DEC-026 executable pre-implementation forecast, 9d757e3

This is an offline scenario model and an input gate for the next design control.
It does not pass the forecast required before private-session implementation or
restart the stopped campaign. It identifies numerical room for a different
message schedule, and the measurements needed to distinguish that schedule from
an optimistic zero-background assumption. No rates, deadlines, privacy padding,
replica count, qualification shape or good-operation denominator changes.

## Workload and source-derived structure

The evaluator specifies 1,002 operations, round-robin 334 publish / 334 search /
334 mailbox, five replicas, nominal concurrency two and burst concurrency eight.
At 99.5% nominal success, at least **997** operations must be good; their budget
is **1,045,430,272 B**. Content has four additional required-success attempts,
whose bytes remain charged without adding four to this denominator. Their setup,
request, grant, poll, durable ACK, failure and retry traffic needs its own reserve.
The 10,000 seeded relay publications are not 10,000 active desktop publications.

A successful new publication uses lookup, submit and verification on each of five
replicas: **15** semantic private routes. Search uses **5**. Mailbox **30** in
`expectedPairTokenCount` is a provisioning estimate, not an observed upper bound.
The model brackets it with **25** (one target lookup, deposit, recipient fetch,
recipient ACK and sender ACK-fetch on each replica, no repetitions) and **35**
(the evaluator's 105-entry-unit reservation divided by three). The latter is
also not a proven semantic bound. Extra generations, partial outcomes, retries,
empty polls, policy observation/proofs and startup are additional.

Pairs retire after 48 operations. Nominal's two workers require 22 pairs; burst's
eight workers require 24. Each starts two actual publications: nominal therefore
adds **660** publication routes before any other cold work. Do not model all 334
new publications as resident in a single desktop, or treat setup as free.

The runtime already skips unchanged ready publication reconciliation until due,
retains successful destination receipts and skips generations with durable ACKs.
Those savings cannot be claimed again. `receiveOffline` still checks every live
publication generation (up to eight) across its selected relays when inbox
maintenance runs; a successful scheduled run is gated for 60 seconds, manual
runs can use the content interval, and failure can schedule retry after one second.
It is not a guaranteed once-per-minute timer: scheduling depends on outstanding
work. Active content polling is another bounded but potentially repeating stream.
Exact invocation/duty counts are the largest missing workload input.

## Reproducible byte scenarios

`python3 scripts/dec026-preimplementation-forecast.py` emits the committed
[JSON](dec026-preimplementation-forecast-2026-12-05.json), pins its input hashes,
and checks strict fixed-window boundaries. It never opens sockets or runs a desktop.
Output remains `qualificationPass:false`, including arithmetically fitting rows.

Costs are imported from two distinct controls, never presented as measurements
of the forecast workload:

- Existing-format small private exchange (64/4,096 B plaintext per direction):
  **26,708 B entry + 23,318 B destination = 50,026 B DATA**.
- 7,000 B request/reply probe: **41,272 + 34,242 = 75,514 B DATA**.
  Larger search results and metadata can cross this bucket; no measured workload
  body distribution supports assuming every route is small.
- One fresh empty-search WSS control: **46,850 + 35,394 = 82,244 encrypted
  TCP-stream B**, including discovery and measured setup. Applying that to every
  semantic route is explicitly a search-sized scenario. It excludes IP/TCP packet
  overhead and local application traffic and is not a universal per-route minimum.

Nominal foreground plus 660 cold-publication routes, at 997 good:

| Mailbox route scenario | Fresh search-sized MiB/good | Small private DATA only | Larger private DATA only |
| --- | ---: | ---: | ---: |
| 25 | 1.234 | 0.751 | 1.133 |
| 30 | 1.366 | 0.831 | 1.254 |
| 35 | 1.497 | 0.911 | 1.375 |

The private-DATA-only columns assign discovery, setup and all transport/local
residuals zero cost; they are useful headroom tests, not complete reuse forecasts.
In the middle scenario only **176,978,912 B** remain, equivalent to **3,537** extra
small private exchanges if every other omitted obligation were free. The entire
budget admits at most **20,897** small private exchanges, or **12,711** fresh
search-sized exchanges. Current middle foreground+cold is **17,360**.

A finite stress budget makes the optimism visible:

```
python3 scripts/dec026-preimplementation-forecast.py \
  --extra-routes 1500 --reserve-bytes 104857600
```

The 1,500 extra exchanges and 100 MiB reserve are explicit assumptions, not
observations. They can represent failures/background/content and all remaining
local/startup/setup/transport work respectively, with no overlapping charges.
Small-DATA scenarios become **0.923 / 1.003 / 1.083 MiB/good** for 25/30/35 mailbox
routes. The first leaves **80,625,732 B**; the middle exceeds budget by
**2,917,688 B**. That is a viable *numerical target* for reducing repeated work,
not evidence that the actual lifecycle fits those reserves. `--seconds` and
`--unmodeled-bytes-per-second` expose time-dependent work; zero is never a measured
absence. Count all active wait, background, cold, failed and content work within
the actual qualification measurement boundary; do not silently erase it.

## Architecture discrimination

1. **Unchanged small-body fresh routes:** even the 25-route mailbox scenario fails
   before background. For middle mix, foreground+cold routes would need to fall
   from 17,360 to at most 12,711 (**26.78%**) even with all other traffic free.
   This is decisive only for the stated search-sized cost scenario.
2. **Discovery/setup reuse alone:** small-body arithmetic has room, but larger
   bodies erase it before extra work. A session forecast must retain current
   DATA, charge periodic route/key validation, cancellation, reconnect and bounded
   resident state, and demonstrate a finite background budget. Existing historical
   unchanged-count/body/local counterfactuals already fail; do not substitute the
   new ideal counts for those observations.
3. **Reduce repeated semantics first:** measure/coalesce duplicate concurrent
   receiver fetch/ACK-fetch work only within the same authorized destination and
   scope. Retain all generation, consent, expiry and durable ACK checks. Completed
   calls, required verification and independent publication scopes are not
   duplicates. The one-pass25 versus provisioning30 difference saves **1,670**
   small routes, **83,543,420 B**, enough to change the finite stress example from
   fail to arithmetic fit. This does not prove that five routes per mailbox are
   redundant in current execution; that is the next discriminating measurement.
4. **Batch representation, optional later design control:** two independent
   3,500 B-or-smaller bodies plus metadata fitting the measured 7,000 B envelope
   could replace two 50,026 B exchanges by one75,514 B exchange: **24.53% DATA
   saving** for those eligible pairs. Eligibility is unmeasured. Dependent
   lookup/write/verification cannot be combined this way. Cross-publication
   correlation, individual authentication/admission, errors, payload limits and
   shared deadlines require review before any protocol design. No batch format
   or protocol has been implemented here.

## Fixed windows, deadlines and memory

The executable model charges each semantic route to an entry caller bucket and
the destination transport-IP bucket, counting both physical hops once. Default
is the shared host/NAT destination-caller topology. It assumes three entry relays,
five destinations, balanced assignment and initially empty discovery windows.
Every current fresh route charges three entry and two destination units; the
hypothetical no-discovery route still charges one at each relay. No rate changes.
Nested policy queries are excluded only for the fresh-wallet no-observer fixture;
an observer-enabled candidate must add its extra routes/charges.

For round-robin burst eight and mailbox30, demand is 120/135/145 semantic routes
across the three starting offsets. Current fresh assignment produces discovery
refusals even with no background. Omitting discovery would fit those balanced
bursts, but the busiest entry can retain only **11 units** at145 routes. Eight
simultaneous mailbox30 operations still fail even without discovery (240 routes,
80 per entry). These are explicit timing/topology scenarios, not measured offered
schedules; the current scheduler may defer offerings. At exactly60,000 ms the old
window still applies; reset starts at60,001 ms. A refusal with a full minute left
cannot be repaired within an already active10-second operation. Other action
limits, pre-existing windows, policy work and background can only consume further
headroom; this discovery-only checker is not a complete scheduler proof.

The original10-second budget and6-second warm p95 remain. Three sequential
publication waves allow only3.333 seconds average per wave within10 seconds;
five one-pass mailbox waves allow2 seconds, excluding other work. Neither average
proves a percentile. Missing inputs are service distributions under the proposed
counts, queue/registration delay and cancellation/timeout paths. No deadline is
reset by the model.

Relay512 MiB and application2 GiB RSS limits are recorded. Incremental retained
route/poll memory, transport buffers, crypto working sets, baseline process tree
and model residency are unknown. Frame-byte sums cannot certify RSS. CPU/physical
energy/privacy gates remain unmodeled, not waived. Thus no full passing forecast
is claimed and no private sessions or campaign are authorized by this artifact.

## Evidence coverage and next bounded input

The retained destination lifecycle has62 private entry requests,62 forwarded
requests and48 response frames per hop. Raw role/phase aggregates are reproduced
in the JSON. They include setup/maintenance/retries/failed work, two missing
lifecycles and harness discovery; they do not supply a complete per-operation
success/background partition. Nested application/admission/padding costs must
not be added to raw frames. These observations cannot establish the one-pass
count forecast or be scaled to1002 operations.

The next bounded offline/control input should be an exact operation DAG for one
publish, one full mailbox and one content grant, plus a fixed-duration idle/wait
slice at actual pair cardinality. Retain each semantic invocation's method,
existing privacy scope, dependency, signed request/response lengths, outcome,
background trigger, original deadline and mapped relay/IP window; export only
numeric sizes and opaque local equality groups. This makes duplicate fetches,
large result bodies and elapsed-time background directly countable. Include
failed, cancelled and partial attempts. No full workload is needed to first test
whether mailbox30 can safely approach25 and whether the 100 MiB/1500-route stress
budget is credible. Until those inputs and memory/latency budgets close, the
result is a quantified design target rather than GO or proven global infeasibility.

## Opt-in input capture for the bounded desktop vertical

With the existing lifecycle fixture, set both
`RESONANCE_TEST_PRIVATE_ATTRIBUTION_OUTPUT` to a fresh output path and
`RESONANCE_TEST_FORECAST_TRACE=1`. The child desktop inherits this switch. The
existing output gains `operationForecast`: per-method signed request/response
size histograms, numeric destination/existing-scope equality groups, parent
runtime tasks, scheduled/manual trigger classification and phase timing. The
existing12,000-record and1 MiB output bounds still apply; overflow/incomplete
records invalidate full coverage. No new runtime or wire behavior is enabled.

Instrumentation lives exclusively in test fixtures. Parent edges represent call
ancestry, not all causal dependencies or serialized execution. External status/API
initiators remain unknown unless separately labeled; direct/open and scheduled/
manual work are distinguished without inferring user intent. Existing-scope
label equality is not signed-byte equality and grants no dedup permission.
Signed application sizes include their admission field; they must never be
added to raw DATA or other nested layers. Semantic inner events use `local_only`;
request/response size classification follows the actual signed cost fields.
Every runtime scope retains its success/failure category and missing task/method
terminals, parent links and invalid size observations are explicitly counted.
Observer callback failures are reported without changing the wrapped result.
This capture adds forecast inputs; it does not repair physical ledger coverage.

The mailbox-specific continuation also labels `refreshMailboxes` as status work
and observes `startMailboxPass`/`processMailboxes`. Shared original promises retain
identity: a status caller joining an existing full run records an
`awaitsTaskSequence` edge to the original task instead of relabeling its network
work as new status traffic. Recovery desktop roles are now explicit constructor
arguments, including `death-owner`; filenames no longer choose attribution role
or private entry route. Historical receipts are unchanged.

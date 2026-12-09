# Independent 0791 cutoff diagnosis

Retained input `/tmp/dec026-native-control.k47HYm`, candidate `0791a0be3b4978581b7794f0bc9ae2d6367af061`. Read-only post-run analysis; no new run, VM activation, proof repair or changed original result. Reproduce the sanitized arithmetic with:

```sh
python3 scripts/dec026-interruption-analysis.py /tmp/dec026-native-control.k47HYm
```

The interruption checkpoint was synchronously captured before abort/cleanup. It reports all six ordinary operations completed/good, zero ordinary failed/in-flight, and interruption at **content / attempt-4-capacity**. The fourth content exchange had not acquired its offered reservation or started its active deadline.

Total checkpoint phase history is 599.858 seconds: initialization/relay startup 1.489s, load including pair setup and offers 374.073s, explicit discovery completion quiet 60.006s, exact replay 0.872s, failed-admission probe 0.707s, and content 162.710s. Content includes 135.632s of capacity offer waits (including 23.967s of the interrupted final wait) and 27.078s of other phases. Earlier content attempt capacity waits were 55.528s and 56.133s. These waits count in full lifecycle elapsed/physical/memory costs; they are not active application latency or free work.

At the last source refresh for the final wait, entry slot5 had 29 accepted active discovery units. The current content reservation is35, so `29+35=64>60`. Its authoritative source epoch expired 44.159s after the wait began, still about20.192s after the cutoff. The scheduler correctly could not grant that reservation before the epoch ended; no old completion-based quiet delay is needed to explain this wait. At cutoff, background work had raised that entry's active accepted count to57. No relay discovery refusal occurred during the wait. Other source buckets/ongoing work may delay a later grant further; this is not a predicted successful grant time or proof that a different smaller reservation is safe.

The35-unit reservation is the evaluator's existing `ceil(105/3)` content policy, a scheduling guard rather than a proven maximum for arbitrary independent entry draws/background traffic. Favorable draws could hypothetically consume fewer units, but bypassing the guard based on a retrospective favorable guess would change the experiment. No resource-capacity waiver or new pacing policy follows from this diagnosis.

There is a separate active-helper issue: attempt3's grant/requester-receive phase took14.533s; its total non-capacity phases including subsequent failure snapshots took16.258s. That exceeds the enclosing original10s exchange budget. A phase includes joined/concurrent APIs and error processing, so it is **not** evidence that any particular API's response latency was14.533s. It also cannot be promoted into an on-time good exchange. The recorded failure snapshots indicate the attempt took its error path; the interrupted checkpoint does not retain complete content outcomes, and no inferred content-good denominator is supplied.

The final physical result independently reports native reconciliation, while capture ownership remains incomplete. Neither it nor a partial semantic summary completes the interrupted workload or supplies missing namespace/qualification evidence. The original failure and input files remain untouched.

# Seq3 source capacity diagnosis and bounded publication offer repair

Base: `0185e9a`. This is a retrospective of the original failed named six-operation diagnostic, plus host-only deterministic controls. No integrated run, new capture, VM, authorization change, or outcome repair.

## Retained facts

`retrospective.json` is reproduced with:

```sh
python3 scripts/dec026-publish-source-window.py /tmp/dec026-native-control.c5uRnC/artifacts/client-held-session-preflight-bundled-six-nominal-run-1.json
```

The input SHA-256 is retained. The output contains only slots, aggregate counts and relative times. The monotonic API endpoints are mapped through an actual relay-evidence wall/monotonic pair. Relay admission timestamps have millisecond resolution. Counts are overlap facts, not an assignment of each discovery charge to an API or desktop.

Publish seq3 returned in 1,574.77ms, originally **uncertain**, with five accepted signed publication commits but unresolved readback/local discovery cooldown. Entry discovery slots 5/6/7 had 27/36/45 active accepted units before its API, accepted another 33/24/15, then each exhausted its 60-unit limit; 2/7/7 refused observations occurred before the response. Destination slots had no discovery refusal. Overlapping destination inner requests contain ten search-kind requests (including lease lookups), five publication submissions, and eight mailbox requests. Prior mailbox seq2's final response precedes seq3's start by 2.638ms; this does not establish that independent maintenance ended.

## Minimal changed boundary

The existing evaluator reserves `ceil(45/3)=15` discovery units per source for a publication. An independent fresh entry draw does not bound demand at fifteen for that entry. A cold publication's five initial lookups, five exact submits and five readbacks can charge up to forty-five discovery units to one entry. The **named bounded six only** now reserves forty-five against every possible source before entering active application latency. At the retained seq3 starting counts, this admission would wait for capacity rather than assert fifteen units suffice. This does not predict the eventual response under a different schedule.

The explicit conservative option defaults off; only `boundedSix` passes it. Campaign nominal/burst pacing and other operation weights are unchanged and remain unqualified by this control. Eight-worker scheduling, fresh entry selection, ordinary authentication/admission, active/offered clocks, global runtime cooldown, all five actual readbacks, and exact diagnostic replay are unchanged. Legitimate independently started background work still consumes capacity; this is not a universal bound on all resident traffic or a full campaign qualification.

## Distinguishing controls

- Original average policy admits with 45 already consumed at one entry; a concentrated 45-unit publication then fails actual `RateLimiter.checkMany`. The conservative policy waits until that authoritative window ends and admits the same 45 units. The new assertion fails on original weighting and passes on the candidate. Existing startup/cancellation and two-worker ownership controls also pass (five total).
- Ordinary public runtime sparse publish/bind/resume, five real in-memory relay stores: hold the publication submit, fire its real pending one-second timer, and join its run. The timer performs neither an extra lookup nor a mailbox fetch before foreground completion; total lookups remain ten, submits five. It then performs five ordinary mailbox reads. This falsifies the proposed duplicate timer explanation in that ordering, so no production timer suppression was added.
- An already-started ordinary mailbox pass can overlap a new publication. Its actual five fetches remain chargeable, and both operations complete; this forbids treating publication reservations as all resident traffic.

Validation: full runtime suite 66/66; startup/bounded controls 5/5; root `npm run build` passes. These are host/memory controls, not physical network or timing qualification. The original uncertain result remains unchanged.

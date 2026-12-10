# DEC-026 destination gate attribution — December 5, 2026

## Frozen bounded contract

Parent blocker: unresolved private forwarding and desktop recovery failures in
DEC-026 / K1. Add an opt-in destination admission observation, then run one
unchanged first desktop lifecycle scenario. Preserve all protocol messages,
discovery limits, ten-second operation deadlines, application retries and all
qualification stop rules. No DEC-026 workload or second lifecycle run.

Reuse existing opt-in semantic observers for evaluator-only equality matching.
Match one destination gate observation to exactly one raw frame on its local
observer socket, one identical full frame sent by an entry, and exactly one
private-entry exchange in a traced desktop runtime scope. Treat missing,
duplicate or repeated identifiers/frames as unknown or ambiguous, without a
timestamp fallback. Keep a per-run HMAC key and all digests/socket labels in
memory only; export only evaluator roles, stages, counts, uniqueness and numeric
measurements. Bound the evidence buffer, report overflow and observer failures,
and erase matching material after export.

Retain numeric semantic/message and socket-lifecycle aggregates by role/layer,
phase, traffic class and direction. Count each hop from its relay-inbound endpoint
once; keep other endpoints separate. Socket-stream/TLS plaintext counters and
semantic sums are not independently captured physical bytes. Preserve missing
HTTP/WS partitions as missing rather than deriving them from a residual.

Controls must prove an actual discovery refusal, generic wire behavior,
observer-exception cleanup and opt-in absence, plus duplicate/false-match
rejection. A local control is not historical causation or full qualification.

## Result and what it establishes

The one lifecycle run failed after 126.16 seconds, before restart or renewal.
The second content request did not appear in the owner's inbox within the
unchanged fifteen-second wait. Its eventual HTTP 503 reported
`counterparty_offline`. This is a separate outcome from the earlier gate
observation below. The retained polling gap and retry refusal distinguish how
an online owner can miss this request, without establishing exact relay poll
registration times or all later discovery-gate causes.

The destination independently observed one actual discovery-capacity refusal,
with 10,900 ms remaining in its existing window. In memory, one raw incoming
forward on that gate's local socket equalled one full outgoing entry frame.
There was one matching entry failure, one matching desktop private-entry
exchange and one runtime scope: owner `content-poll`, incarnation 1, sequence 12.
The poll lasted 345.80 ms and returned the generic forwarding failure. This
association used frame/exchange equality and scope ownership, without a time
fallback. It is **unique-observed** evidence, with qualification explicitly false.

The frozen export did not retain target-specific lifecycle coverage. The global
ledger lacks two lifecycle records, so complete socket-coverage attribution is
withheld. The direct gate event, the observed shared operation scope, and the
later HTTP 503 remain distinct facts. Nothing here establishes the cause of the
older paused-publication verification failure.

Relative to the observed gate:

| Observation | Start (ms) | Finish (ms) | Result |
| --- | ---: | ---: | --- |
| Gate advertised cooldown | 0 | 10,900 | Existing destination discovery window |
| Previous owner content poll, sequence 25 | 56,718.978 | 59,992.691 | Success |
| Requester content request, sequence 29 | 59,573.588 | 60,519.313 | Success |
| Owner content ACK, sequence 27 | 60,002.710 | 60,519.942 | Success |
| Later requester content request, sequence 30 | 60,559.748 | 60,943.574 | Failed; eventual HTTP 503 was counterparty offline |
| Next owner content poll, sequence 30 | 62,051.125 | 72,051.459 | Scope active; returned other failure |
| Subsequent requester retry, sequence 33 | 67,085.884 | 67,401.596 | Discovery refusal |

The later request began 49,659.748 ms after the earlier gate's advertised cooldown
ended. The intervening successful request and ACK prevent treating that earlier
refusal as the established cause of the later inbox deadline.

There is a 2,058.434 ms gap between the previous owner's poll scope finishing
and its next poll scope starting. The later requester send lies wholly inside
that gap. The relay's new-delivery guard returns `counterparty_offline` when
there is no matching pending recipient poll, so an online owner is not enough
to accept a new delivery. This is consistent with the send falling between its
owner's polls. Desktop scope boundaries do not identify the exact times when
the relay registered or removed a matching poll.

The retry's entire client scope lies inside the next owner poll's active scope,
but the client reported discovery refusal. No independent gate event was joined
to that retry; its limiting hop or bucket is not established by the earlier gate
observation. The polling gap, first send's counterparty-offline result, and later
retry refusal must remain separate from the earlier owner's capacity refusal.

## Privacy, uniqueness and coverage

The bounded export contains 2,304 of at most 12,000 records and is under 1 MiB.
Overflow, observer errors, duplicate lifecycles and raw/wire occurrence
mismatches are zero. All 607 retained lifecycles have valid wire observations;
two raw-observed sockets lack a lifecycle record. Global completeness is false.
The per-target lifecycle status was not separately exported, so it remains
unknown. No raw endpoint, external identifier, private payload, HMAC value or key
is exported. Evaluator-owned keys are zeroed, and in-memory matching maps are
released after export. Default operation installs no new observer or log.

The final matcher refuses duplicate destination gates on the same local socket,
repeated destination frames across sockets, duplicate entry frames, reused entry
exchanges, repeated desktop exchanges, missing scopes, observer errors and
buffer overflow. The schema names a successful observed join
`unique-observed`; it never marks coverage qualified. The original frozen schema
used the word `exact`; the retained artifact records this correction and preserves
the unchanged observed count rather than promoting it to accepted coverage.

## Numeric accounting

The existing observers retained these closed-socket API totals. Each row uses
only its relay-inbound endpoint. Other endpoints remain separate corroboration
in the artifact and are not added to these totals.

| Observed endpoint group | Closed sockets | Socket-stream read + write bytes | WebSocket DATA payload bytes |
| --- | ---: | ---: | ---: |
| Two entry inbound endpoints | 206 | 2,014,248 | 1,946,466 |
| Destination inbound endpoint | 135 | 1,548,059 | 1,503,286 |

These are incomplete endpoint observations at the socket-stream boundary, not
packet totals or TLS ciphertext. They include existing harness descriptor
discovery. Message aggregates separately retain role, frame kind, nested layer,
phase, direction, traffic class, outcome and semantic costs. Nested semantic
layers are not added as physical traffic. Inbound HTTP upgrade snapshots are
missing, and the schema cannot separately partition HTTP handshake, WebSocket
framing or control bytes. Those fields remain unavailable; no residual is
assigned to a session saving.

## Reproduction and validation

[Sanitized result and source identities](../handover/2026-12-05/destination-attribution.json)
retain the single-run command, frozen and final source SHA-256 values, outcome,
privacy/uniqueness/coverage status and numeric aggregates. The
[run-source delta](../handover/2026-12-05/destination-attribution-run-setup.patch)
reconstructs the exact frozen candidate from the final source in an isolated
copy. Applying it reproduced all nine frozen source hashes. Later changes only
made helper loading explicitly opt-in, corrected the privacy comment, narrowed
the schema wording, and rejected duplicate gate observations. No second
lifecycle ran after review.

- `npm run build`: PASS.
- Frozen real gate and matching controls before the lifecycle: 18/18 PASS.
- Affected composed transport/gate/matcher suite: 46/46 PASS in 62.32 seconds.
- After final schema/duplicate-gate review, affected gate and matcher controls:
  19/19 PASS in 2.98 seconds. Unchanged transport paths were not rerun.
- Source-delta reproduction, bounded export privacy checks and
  `git diff --check`: PASS.

The production change is observation only. Relay enforcement, private messages,
client-visible uncertainty, thresholds, application retries and all qualification
stop rules are unchanged. DEC-026 remains NO-GO.

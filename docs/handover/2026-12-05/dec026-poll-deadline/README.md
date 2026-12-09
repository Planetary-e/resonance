# Poll expiry and private response completion

Base: `6ab96ad` (production source from `0185e9a`). Parent identified retained c5uRnC asymmetric occurrences 153/159/165 with replies approximately 9.47/9.62/9.65 seconds after downstream open, within milliseconds of entry close. These observations motivate a prospective repair; the original failed receipt is unchanged and no semantic or physical gate is waived.

## Proven source defects

The ordinary relay `CONTENT_POLL` handler captured `now`, awaited admission, then set a timer for `request.expiresAt - now`. An admission wait therefore extended the actual timer beyond the signed expiry. It also could register an expired poll, release retained content after a late admission, or leave an orphan pending poll when the socket closed during admission. The repair rechecks actual current time and socket state after admission and uses remaining signed lifetime for the timer. Admission still runs and accepted spends are not refunded because the poll subsequently expires.

The private poll already checked its enclosing operation after parsing the reply. Its `validated()` diagnostic, however, could record accepted before that last deadline check. The repair adds the same enclosing operation check inside the content validation callback, before the accepted terminal. It retains the final check. No outer timeout is increased, no new retry is introduced, and signed exact retries are unchanged.

Original source comparison: four of the five new relay controls fail (the unchanged admission refusal stays green); the late private-response control fails specifically because its terminal is accepted although its API rejects. Restoring the candidate makes all seven green.

## Bounded-only receive window

Default desktop polling remains ten seconds. An explicit private-route environment opt-in selects an eight-second signed receive window. Only the staged named six-offer diagnostic sets it; the receipt records `contentPollHoldMs` and unchanged `privateOperationMs:10000`. Both initial and handoff successor polls use the existing runtime `contentPollMs` option. Ordinary campaign profiles and direct routes retain their defaults.

This reserves nominal two-second completion headroom from signing relative to the enclosing ten-second operation. Discovery/admission consume the eight-second window; the relay does not restart it. Return routing, queues, clock disagreement or a stalled event loop can still exceed the remaining time. The unchanged operation deadline then rejects. This is not a guarantee of transport drain, packet closure or online delivery.

The signed maximum receive window falls 20%. Frame count, signature count and admission price per poll do not change; the expiry retains the same JSON digit width. If a hypothetical continuously available receiver immediately replaced every completely held empty poll, poll/admission demand could rise from 6 to 7.5 per minute (25%). This is not a forecast of the actual runtime: its existing five-second poll cadence, retries/backoff, handoff budget, other work and partial windows remain operative and chargeable. A timeout does not acquire a free token or create a helper retry. Availability in the removed final two seconds is sacrificed; later legitimate sends can be refused as offline until the next real registration.

## Controls and limits

- Five real ordinary WS relay-handler controls with deterministic admission gate/clock: 600ms admission consumes 600ms of a 1000ms signed window (400ms timer); decisions at or after expiry register nothing; late refusal remains admission refusal; close-during-admission registers nothing.
- Two matched real private two-hop response controls: a controlled destination substitutes a valid signed/encrypted content response, then the client parser either finishes on time or advances its monotonic clock past the original ten seconds before validation completion. On time returns the exact bytes/accepted diagnostic; late rejects with timeout/unknown and no accepted terminal. This controlled destination substitution tests local validation, not honest content delivery.
- Public runtime 8000/10000ms cases sign the selected window, report expiry without immediate helper replay, and stop further polls after consent withdrawal. Full runtime suite: 68/68.
- Existing shared private-operation timeout/cancellation controls plus relay/default helper controls: 10/10. Root build passes.

All controls are host-only. Ordinary handler controls use real loopback WS with a test verifier; private controls use the existing real two-hop fixture with a controlled signed response. They are not native/packet reconciliation or configured-wallet qualification. The full existing private-client integration file additionally exposed seven failures in unrelated WS send-corruption/lost-response fixtures; the poll cases pass. A representative unrelated failure was checked against original source separately; no full-suite green claim is made.

## Separate follow-up: delayed cleanup does not extend dispatch availability

The additional six controls retain the actual pending/delivery records while deliberately withholding their timer cleanup callbacks. Five fail on `fd50ca1`, with one unexpired exact-byte positive already passing. The follow-up makes all eleven ordinary handler controls pass:

- A matching pending poll at its exact expiry or one millisecond later is unavailable, even if its record remains in the map.
- A sender that arrived while the poll was valid cannot use it when sender admission finishes at its expiry.
- An operation whose own signed expiry passed during sender admission is refused as expired; it is not delivered and then allowed to time out later.
- A valid operation just before poll expiry still reaches that receiver unchanged.
- A fresh poll does not receive an expired retained operation whose cleanup callback was delayed; it genuinely registers instead.

The follow-up checks current signed send expiry after admission, filters pending polls and retained operations by their own expiry, uses remaining time for delivery cleanup, and rechecks expiry at actual pending delivery. It leaves accepted exact-operation/delivery identity, admission spends, signed retries, ACK obligations and outer budgets unchanged. No readiness is inferred from a map entry or timer that has not fired. Root build and the eleven focused controls pass. No VM or integrated smoke was started; these are deterministic handler controls, not evidence that the historical asymmetric sockets drained.

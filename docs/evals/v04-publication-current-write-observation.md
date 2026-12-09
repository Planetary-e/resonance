# Fresh publication write observation candidate

Parent blocker: repeated publication readback spends the bounded development
wallet after restart and paused publication. This candidate adds a fresh current
placement observation to a successful private write response. It does not change
route discovery, rate limits, existing write admission or three-receipt delivery.

The existing operation frame and ACK schema remain unchanged. A versioned success
message binds an exact submitted-operation digest only after persistence and an
actual current-publication lookup agree. It is emitted only for an accepted new
write with a configured admission verifier. Admission-free duplicates, historical
replays, open relays and direct clients retain their original responses. It reveals
no other operation or new unpaid current-status observation. Existing
clients may ignore the message; clients receiving legacy ACKs perform ordinary
readback. Only the authenticated, one-use HPKE private response can supply the
observation. Both the transport and runtime bind the authenticated responder DID
to the selected relay, so a new identity at the same endpoint cannot supply its
observation. No reusable contact, observation or authorization cache is added.

Acceptance: current versus historical duplicate, legacy fallback, malformed or
substituted observation, failed/unknown write, exact independently selected relay
placement, and authenticated private transport controls. A component pass does not
qualify the complete 64-token lifecycle or any production/resource/privacy gate.

The focused transport fixture uses real trusted two-hop WSS and request-bound
synthetic admission. It preserves five discovery charges and one publish charge
per new write and tests actual persistence, current-read mismatch, old-client and
legacy-result compatibility, open relays, historical duplicates, persistence
failure, wrong signed responder/ref/digest, replayed encrypted response and
authenticated refusal provenance. A signed owner-pause refusal from the sole
selected destination carries its publication ID and verified relay identity.
The client can defer immediate genesis readback only when every selected relay
returns that specific pre-apply refusal. The next attempt reconciles normally.

The separate five-relay runtime control removes five readback calls when every
new write supplies its exact current observation; mixed/unknown/mismatched
results still read the missing relay, and legacy results read all five. A later
explicit reconciliation reads all five afresh. These are method counts, not
measured full-wallet or physical-network qualification.

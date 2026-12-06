# Maintenance discovery cost and empty-runtime correction

This follow-up removes the avoidable discovery preceding the empty-publication no-op in326e04c. `refreshClientHeldPublicationBindings` now checks owner cancellation and publication count **before** destination refresh. An empty runtime starts zero bootstrap discovery calls and zero rebinds; two consecutive maintenance calls distinguish this from the prior helper. Existing content-channel maintenance still runs normally after the helper returns; no publication binding exists for this helper to repair.

For nonempty runtimes, a complete authenticated destination cache starts zero **bootstrap** discovery calls. Equal publication bindings cause zero rebinds. Ordinary mailbox operations still perform their own fresh private transport discovery/authentication. The patch does not reuse private-operation descriptors, TLS sessions, response keys or admission authorization across operations. A destination identity cache is not a cache of currently valid signed transport keys.

## Structural count and deadline model

For one configured entry with a working authorized route, a bootstrap identity discovery performs two client→entry WSS exchanges: entry contact/transport-key discovery, then indirect destination discovery. The entry contacts the destination once to authenticate its descriptor/transport key. Thus a successful missing-destination probe costs two entry discovery charges and one destination discovery charge; an entry directory refusal may cost the two entry exchanges without a destination contact. With E configured entry fallbacks, a fast-failing probe may try up to2E entry exchanges andE destination contacts, not an assumed constant two globally.

`discoverClientHeldDestinations` supplies a2,000ms abort per URL, processes URLs sequentially and caps the configured list at five. M missing routes can therefore add approximately2M seconds of discovery wait plus local scheduling/cleanup before ordinary maintenance. Timers are not strict wall-clock guarantees. Each `discoverPrivateDestinationId` also has its unchanged internal ten-second private-operation ceiling, but the outer two-second signal is the tighter probe limit. This pre-maintenance phase is **outside** the subsequently started mailbox RPC's own ten-second budget; a ten-second total GET/status guarantee does not follow. No deadline was extended or declared passed by this receipt.

Failed/partial discovery attempts retain the existing failure backoff:1s,2s,4s,8s,16s,30s (then30s), measured from attempt completion. Calls within backoff start no discovery. Retry is demand-driven by later entry-point calls; there is no new retry timer. Successful completion resets the backoff. A partial nonempty runtime still attempts missing routes when eligible so a client doing only maintenance can recover its fifth destination; eliminating that probe entirely would defer repair until another activation/search/publication entry point. Empty runtimes have no such publication obligation and now skip it.

After bootstrap, one ordinary fresh private RPC on a single working entry performs two discovery exchanges plus its application exchange at the entry, and one destination contact plus the forwarded application exchange at the destination. That is three entry-side and two destination-side connections/charges for that ordinary scenario, before policy observation, proofs, retries or fallback. A five-replica read therefore has15 entry-side and10 destination-side connections in that scenario. Repeating reads at the same relay is not removed by this patch. For N resident publications, a one-live-generation requester scan still has5N ordinary fetches; up to eight retained live generations per publication and other mailbox/ACK work can add further work. These are source-derived request counts, not a physical network forecast.

## Actual bounded WSS control

`maintenance-control.json` contains exact current source hashes, ordinal stage counts and actual encrypted TCP socket-stream bytes across the client-entry and entry-destination fixture endpoints. No packet/IP/TCP overhead, power or latency acceptance is claimed. Certificate validation stays enabled. The destination numbers below are summed over the five configured destination endpoints; the synthetic relays have no configured blind-admission verifier.

| Stage | Client-entry connections | Entry-destination connections | Client-entry stream B | Entry-destination stream B |
| --- | ---: | ---: | ---: | ---: |
| Initial four authenticated, fifth unavailable | 10 | 4 | 82,479 | 27,657 |
| Immediate call within backoff | 0 | 0 | 0 | 0 |
| Reopened legacy cache, fifth still unavailable | 2 | 0 | 15,097 | 0 |
| Fifth authorized, recovery after backoff | 2 | 1 | 17,473 | 6,914 |

Initial bootstrap took242.892ms in this control; fifth recovery took1,077.573ms **including the existing one-second backoff**. These are observations on this host/control, not worst-case deadlines. Counts and byte deltas come from actual endpoint socket counters; stage close events may include in-flight shutdown bytes, so this is not independently reconciled packet evidence. No allocation uses expected frame size.

The full client trace still accounts for every one of29 announced sockets as connected only to the entry. The actual five-destination search selects exactly five, rejects zero routes, and the recovered binding changes once across two helper calls. This follows the earlier real WSS control rather than an integrated six-operation rerun.

Validation after the correction:8/8 focused app controls pass in3.67s; root TypeScript build passes. Earlier full55-test runtime and63-test affected composition remain green evidence for the unchanged runtime queue. The original binding receipt remains unchanged as historical evidence; this follow-up supersedes its explicit empty-runtime discovery cost.

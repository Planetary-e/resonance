# Missing lifecycle versus zero-DATA teardown

The b61b758 vertical retained one missing lifecycle. The collector's definition
is precise: a socket has at least one observed raw DATA event, but no matching
lifecycle callback. It cannot be relabeled as zero-DATA teardown. The older export
retains no role/phase class for that missing socket, so its specific endpoint and
source cause are unknown. A separate killed-sender recovery with corrected roles
having zero missing lifecycles does not retroactively close the earlier socket.

New diagnostics export bounded grouped dispositions: evaluator role, observer
role, raw phases/directions, terminal outcomes, scoped runtime method/outcome,
observed DATA counts/bytes and actual close-event evidence where present. Socket
identifiers, endpoints, hashes, keys, payloads and close reason strings remain
unexported. The existing overall record cap still bounds state. Closing callbacks
now retain numeric WebSocket close code and booleans for sent/received close frame
and underlying destroyed state. These fields do not certify packet closure.

The groups distinguish DATA-without-lifecycle, DATA-with-lifecycle, actual
zero-DATA-closed, closed-with-unobserved-or-unknown-DATA, and non-DATA-events-without-
lifecycle. Missing lifecycle/occurrence/observer checks remain unchanged. A missing
callback has no invented close reason. A closed socket whose wire parser saw DATA
but whose raw ledger did not is not classified zero-DATA.

Seventeen attribution/forecast tests passed, including explicit missing-DATA,
zero-DATA and missing-raw counterexamples and no identifier export. A real local WS
connection that upgraded then closed without application DATA retained close1000,
both close-frame flags, destroyed transport and zero sent/received DATA messages;
its API byte total was nonzero. Root build passed. This is diagnostic correctness,
not a WSS traffic or physical qualification measurement.

No speculative runtime shutdown fix is included. Two candidate mechanisms remain
unproven: process shutdown before a client's asynchronous close callback/IPC is
flushed, and relay outbound teardown finishing after the collector finalizes.
The next bounded trace's disposition groups must locate the actual observed
class before choosing a source correction. Do not mask either mechanism with a
zero-DATA exemption or a fixed sleep and declare coverage restored. Historical
receipts remain unchanged.

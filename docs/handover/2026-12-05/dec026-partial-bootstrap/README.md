# Independent a1ea904 partial bootstrap control

Five focused controls pass; root TypeScript build passes. No production changes are included in this bootstrap-control commit and no integrated smoke ran.

The real WSS case runs one signed-descriptor entry and five destinations, with only four initially authorized in the entry's observed directory. A separate disposable client process calls actual `refreshClientHeldDestinations`, persists/reopens actual encrypted desktop destination state with four entries, and recovers the fifth via its authorized private route. It exercises immediate backoff, singleflight, independently cancelled waiter and an actual `ClientHeldRuntime.searchDetailed` selecting exactly five destinations with zero rejected routes.

The client independently subscribes to Node's `net.client.socket` channel. Every announced outgoing socket is observed connected, and every actual peer port is the entry port; all destination sockets originate from the separate parent relay process. No application client contacts a destination directly. This proves this controlled process trace, not all future traffic. Bootstrap discovery calls visit all five once, then only missing fifth on reopening/recovery. The real operation still performs its ordinary transport authentication; those are not falsely counted as eliminated discovery work. `control.json` contains ordinal/count evidence only.

Four additional deterministic lifecycle tests distinguish initiating-caller cancellation from follower cancellation, forced full refresh retaining only independently refreshed identities, backoff and later incremental repair, preservation of identity evidence arriving during a flight, and owner/session cancellation preventing persistence.

Limits: WSS certificates and signed descriptors are authenticated; this control does not configure blind-token admission, protected spend history, a learned model, actual desktop API embedding, packet accounting or operation qualification. Runtime transport uses real relays under their unconfigured-admission fixture policy. The persisted legacy partial selection is the actual desktop destination cache, not yet an existing publication binding. Source review identifies that distinction: refresh updates the cache; publish/unlock paths explicitly rebind existing publications, while search and ordinary mailbox maintenance do not. A separate production follow-up is needed to propagate recovered routes to those bindings safely.

Reproduce from repository root:

```sh
DEC026_PARTIAL_BOOTSTRAP_RECEIPT=/tmp/dec026-partial-bootstrap.json node_modules/.bin/vitest run packages/app/src/server/__tests__/dec026-partial-bootstrap-wss.integration.test.ts packages/app/src/server/__tests__/dec026-partial-bootstrap-lifecycle.test.ts
npm run build
```

Fixture setup corrections before the pass: scheduling batch10ms honors the existing minimum; the parent relay process trusts the existing synthetic CA for its WSS forwarding. Certificate verification remains enabled. No baseline failure was reclassified as a product defect. The final five-test composition completed in3.31s on Darwin/Node24.19.

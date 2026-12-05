# Settled-generation mailbox status route reduction

Base b61b758. A foreground `refreshMailboxes()` first fetches and verifies sender
ACKs as before. If the durable outbox is acknowledged and **every retained
generation has a durable ACK**, displaying that receipt no longer synchronously
looks up the target's current index. This display does not promise current target
placement or readiness. Original expiry still precedes the exemption. Unresolved
or conflicting generations continue through the existing lookup/redeposit/drain
path. No admission, wire format, privacy, rate, deadline or replica changes.

Full scheduled/manual runs retain generation maintenance. A full run joining a
lighter foreground pass waits for one shared full follow-up, including when that
foreground pass already finished its outbox scan. An existing full pass remains
shareable. Follow-up failures are not converted to successful status completion.

## Measured method calls

The same test executed public runtime methods against five independent real
`LeasedIndexStore`/`MailboxGenerationStore` instances and encrypted desktop stores,
first before the change, then after. Transport is in-memory and admission is the
existing fixed-test verifier: these are method counts and semantic/persistence
controls, **not physical-byte, managed-wallet or private-route measurements**.
The [before](../handover/2026-12-05/settled-ack-status/before.json) and
[after](../handover/2026-12-05/settled-ack-status/after.json) receipts pin runtime
source hashes. Existing receipts are never overwritten by reproduction.

| Phase | Before | After |
| --- | --- | --- |
| Initial sender deposit | 5 deposits | 5 deposits |
| Unacknowledged sender status | 5 ACK-fetch + 5 target lookup | unchanged |
| Owner receives and writes ACK | 5 inbox fetch + 1 ACK write | unchanged |
| Newly settled sender status | 5 ACK-fetch + 5 target lookup | 5 ACK-fetch |
| Already settled status | 5 target lookup | zero calls |
| Full maintenance | 5 target lookup | unchanged |
| Restarted status | 5 target lookup | zero calls |
| Expired status | zero calls | unchanged |

Restart still performs its full opening run; this cost is retained separately.
One owner ACK write is sufficient for the actual existing path, which already
fetches all five sender ACK routes and validates agreement; this experiment does
not change that behavior. Do not assume five recipient ACK writes in the
forecast merely because there are five replicas.

A successful one-pass deposit/receive/newly-settled status sequence drops from
**21 to16 semantic calls** in this control (5 deposit +5 inbox fetch +1 ACK write
+5 sender ACK-fetch +formerly5 target lookup). It excludes API target discovery,
publication/startup, background, content and failures. Repeated status adds no
sender target lookups after settlement; receiver inbox work remains. Five avoided
small-body private exchanges would represent250,130 B of DATA in the prior
50,026 B/exchange representation scenario, not measured savings here.

## Validation and reproduction

The full runtime suite passed **47/47**, including five-replica method accounting,
restart/expiry, unacknowledged status, old-generation conflicting signed ACKs and
drain behavior through both status/full entry points, and full scheduled/manual
maintenance joining a lighter pass after its outbox scan. The join controls persist
the original ACK before advancing the target generation, then verify the full
follow-up creates the successor deposit. They do not assume an uncollected old
ACK survives a subsequent owner re-ACK unchanged. Root build passed.

Run the candidate control with a fresh path:

```
RESONANCE_TEST_SETTLED_ACK_OUTPUT="$(mktemp /tmp/settled-ack.XXXXXX)" \
  ./node_modules/.bin/vitest run packages/node/src/__tests__/client-held-runtime.test.ts \
  -t 'measures settled ACK status'
```

The baseline receipt was captured on b61b758 before modifying runtime source,
using the same test and `RESONANCE_TEST_SETTLED_ACK_BASELINE=1`. This switch only
selects the old test expectation; it cannot switch production runtime behavior.
Run it only against that original runtime source. A bounded real configured
private vertical remains necessary to measure physical savings and coexisting
maintenance. The parent is separately restoring due publication renewal to
foreground status; that integration must retain this full-pass guarantee.

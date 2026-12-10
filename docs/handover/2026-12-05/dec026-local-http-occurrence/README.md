# Local HTTP diagnostic request occurrences

Each actual local HTTP request now receives its own run-keyed diagnostic exchange value, assigned at `observeMessage` entry from the process-local connection and request ordinal. Its request, response and terminal records share that value even when the response finishes before the request body's end callback. Equal bodies and application request IDs on separate HTTP requests no longer imply a shared terminal outcome.

This corrects the observer defect proven in `0185e9a`: four content API terminal records with two accepted and two rejected outcomes shared one body-derived exchange value across three observed sockets, including two separate requests on one keepalive connection. Their captured request frame values and lengths matched. The frozen receipt remains unchanged and its local ledger remains failed. [Historical evidence](../dec026-bundled-six-0185e9a/semantic-failures.json)

The change affects only the existing opt-in local HTTP observer. It adds one bounded numeric request counter per observed connection and computes a keyed process-local label. Nothing is transmitted on the wire. Body frame digests, payload byte measurements, request/response streams, application request IDs, admission, routing, retries and deadlines remain unchanged. Missing diagnostic keys or exhausted counters record observer failure without changing the response path. The existing terminal-conflict validator is unchanged: contradictory outcomes within one actual HTTP request still fail.

Three distinguishing pure-event controls failed on the original source: equal bodies on separate sockets, repeated keepalive calls with differing statuses, and response completion before request-body completion. All five controls pass after the change. The two remaining controls prove a real contradiction within one HTTP request still fails and missing diagnostic-key failure leaves response writes unchanged. They create no sockets or workload. The existing bounded localhost Node HTTP split/coalesced/keepalive compatibility test also passes; it creates no relays, app session, VM or campaign. Core/relay/node type checks pass. [Checks and source hashes](checks.json)

```sh
./node_modules/.bin/vitest run packages/eval/src/__tests__/local-http-occurrence.offline.test.ts
./node_modules/.bin/vitest run packages/eval/src/__tests__/client-held-integrated-resources.test.ts -t 'uses real Node HTTP semantics for split, coalesced, and keepalive traffic'
./node_modules/.bin/tsc -b packages/core packages/relay packages/node --pretty false
```

This is a prospective observer correction, not a historical reclassification or full semantic pass. The three asymmetric destination response directions remain failed: their complete destination oracle records a response and their complete entry-outbound oracle records none received. No live six-operation rerun was performed for this fix.

# Local HTTP close-event timestamp repair

The frozen `dec026-native-control.pKpooB` relay ledger is valid; local ordinal 0
has exactly two `missing_connection` failures. The other three local ledgers are
valid. Every desktop observer reports zero errors and no overflow.

The retained events are present, not lost DATA. Connections 11 and 15 each record
zero bytes, zero HTTP requests and zero transport frames. Their sole lifecycle
event was timestamped 7 and 12 microseconds after the captured socket close.
Because these accepted TCP connections never carried HTTP, there is no earlier
raw event anchoring that observer to its physical lifetime. The strict ledger
correctly rejects the out-of-window timestamp. `diagnosis.json` retains only
numeric/enum facts and hashes of the original evidence inputs.

`IntegratedLocalHttpTelemetry.emitLifecycle` now uses the close instant already
captured by the real socket close callback. Missing close observations fail
closed. This changes neither socket counters nor ledger matching tolerances and
never invents request/DATA events. Historical evidence is not rewritten or
reclassified; the prospective fix needs a new measurement to establish its effect
in the evaluator.

Validation:

- Seven offline HTTP occurrence controls, including deterministic zero-request
  close timestamp, unchanged rejection of a lifecycle stamped seven microseconds
  late, and rejection of missing DATA despite a correct close timestamp.
- One actual local TCP/HTTP control: empty accepted connection beside a real HTTP
  exchange; both independently close and reconcile through the public ledger.
- Combined integrated resource/HTTP suite: 36/36 passed with normal TLS
  verification and the fixture CA explicitly trusted. Earlier attempts without
  the correct CA failed certificate verification (and late failed-WSS observer
  events contaminated the following HTTP test); those attempts are not passes.
- Root `npm run build` passed. Independent read-only review found no blocker;
  the reviewer did not execute tests.

Reproduce from the repository root:

```sh
NODE_EXTRA_CA_CERTS="$PWD/packages/relay/src/__tests__/fixtures/tls/test-ca.crt" npx vitest run packages/eval/src/__tests__/client-held-integrated-resources.test.ts packages/eval/src/__tests__/local-http-occurrence.offline.test.ts packages/eval/src/__tests__/local-http-empty.integration.test.ts
npm run build
```

No native evaluator, qualifying workload, PR or acceptance gate was changed.
